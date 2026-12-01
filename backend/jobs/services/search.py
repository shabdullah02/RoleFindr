"""On-demand "Find jobs": limits, 6-hour cache, ingest, descriptions, scoring."""
import hashlib
import json
import logging

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import transaction
from django.utils import timezone

from jobs.models import Job, JobSearch, Profile
from jobs.services import budget
from jobs.services.descriptions import fill_descriptions
from jobs.services.filters import check_job, norm
from jobs.services.ingest_linkedin import BudgetExceeded, ingest_linkedin
from jobs.services.quota import QuotaExceeded
from jobs.services.scoring import score_jobs_for_user
from jobs.sources.linkedin import LinkedInBlocked, LinkedInGuestSource
from resumes.models import MasterResume

logger = logging.getLogger(__name__)


class SearchRejected(Exception):
    def __init__(self, detail: str, status_code: int):
        super().__init__(detail)
        self.detail = detail
        self.status_code = status_code


class CacheExpired(Exception):
    pass


def _saved_profile(user) -> Profile:
    return Profile.objects.filter(user=user).first() or Profile(user=user)


def normalize_params(data: dict, profile: Profile) -> dict:
    """Request values override the saved Profile for this search only."""

    def pick(key, fallback):
        value = data.get(key)
        return fallback if value is None else value

    titles = [norm(t) for t in pick("titles", profile.titles or []) if norm(t)]
    locations = profile.locations or []
    query = norm(data.get("query") or (titles[0] if titles else ""))
    if not query:
        raise SearchRejected("query or at least one title is required", 400)
    return {
        "query": query,
        "location": norm(data.get("location") or (locations[0] if locations else "Pakistan")),
        "remote_pref": pick("remote_pref", profile.remote_pref),
        "titles": titles,
        "blocklist": [norm(t) for t in pick("blocklist", profile.blocklist or []) if norm(t)],
        "page": 1,
    }


def cache_key(params: dict) -> str:
    """Title and blocklist filters run after the cache, so they are not in the key."""
    parts = [params[k] for k in ("query", "location", "remote_pref", "page")]
    return "jobsearch:" + hashlib.sha256(json.dumps(parts).encode()).hexdigest()


def searches_used_today(user) -> int:
    return JobSearch.objects.filter(
        owner=user,
        uses_budget=True,
        created_at__date=timezone.now().date(),
    ).count()


def start_search(user, data: dict) -> JobSearch:
    """Validate limits and create a pending JobSearch. Makes no LinkedIn request."""
    params = normalize_params(data, _saved_profile(user))
    if not MasterResume.objects.filter(user=user).exists():
        raise SearchRejected("save your resume before searching", 400)
    cached = cache.get(cache_key(params)) is not None
    with transaction.atomic():
        get_user_model().objects.select_for_update().get(pk=user.pk)
        if not cached:
            if searches_used_today(user) >= settings.JOB_SEARCH_MAX_PER_USER_PER_DAY:
                raise SearchRejected("you have used today's search limit", 429)
            if budget.remaining("search") == 0:
                raise SearchRejected("the platform's daily LinkedIn limit is used up", 429)
        return JobSearch.objects.create(
            owner=user,
            normalized_params=params,
            uses_budget=not cached,
        )


class _Recorder:
    def __init__(self, inner):
        self.inner = inner
        self.external_ids: list[str] = []

    def fetch(self, *args, **kwargs):
        jobs = self.inner.fetch(*args, **kwargs)
        self.external_ids = [job.external_id for job in jobs]
        return jobs


def _find_job_ids(search: JobSearch, source) -> list[int]:
    params = search.normalized_params
    key = cache_key(params)
    cached = cache.get(key)
    if cached is not None:
        search.uses_budget = False
        return cached
    if not search.uses_budget:
        raise CacheExpired
    recorder = _Recorder(source or LinkedInGuestSource())
    ingest_linkedin(params["query"], params["location"], source=recorder)
    ids = list(
        Job.objects.filter(source="linkedin", external_id__in=recorder.external_ids)
        .values_list("id", flat=True)
    )
    if ids:
        cache.set(key, ids, settings.JOB_SEARCH_CACHE_SECONDS)
    return ids


def run_search(search_id: int, *, source=None, fetch=None, scorer=None) -> None:
    claimed = JobSearch.objects.filter(
        pk=search_id,
        status=JobSearch.Status.PENDING,
    ).update(status=JobSearch.Status.RUNNING)
    if not claimed:
        return
    search = JobSearch.objects.select_related("owner").get(pk=search_id)
    try:
        job_ids = _find_job_ids(search, source)
        params = search.normalized_params
        saved_profile = _saved_profile(search.owner)
        profile = Profile(
            user=search.owner,
            titles=params["titles"],
            locations=[params["location"]],
            remote_pref=params["remote_pref"],
            blocklist=params["blocklist"],
            score_threshold=saved_profile.score_threshold,
        )
        if search.uses_budget:
            extra = {"fetch": fetch} if fetch else {}
            fill_descriptions(profile, job_ids=job_ids, **extra)
        matched = [
            job.id
            for job in Job.objects.filter(
                id__in=job_ids,
                status=Job.Status.OPEN,
            ).order_by("id")
            if check_job(job, profile).passed
        ]
        if matched:
            resume = MasterResume.objects.filter(
                user=search.owner,
            ).order_by("-version").first()
            (scorer or score_jobs_for_user)(
                search.owner,
                resume.json_resume,
                resume.version,
                profile=profile,
                job_ids=matched,
            )
        search.result_job_ids = matched
        search.status = JobSearch.Status.COMPLETED
    except BudgetExceeded:
        search.uses_budget = False
        _fail(search, "the platform's daily LinkedIn limit is used up")
    except QuotaExceeded as exc:
        search.uses_budget = False
        if exc.kind == "embedding":
            _fail(search, f"daily embedding limit reached ({exc.limit})")
        elif exc.kind == "llm_score":
            _fail(search, f"daily LLM score limit reached ({exc.limit})")
        else:
            _fail(search, f"daily {exc.kind} limit reached ({exc.limit})")
    except CacheExpired:
        _fail(search, "cached results expired, please search again")
    except LinkedInBlocked:
        logger.warning("job search %s: blocked by LinkedIn", search_id)
        _fail(search, "LinkedIn blocked the request, try again later")
    except Exception:
        logger.exception("job search %s failed", search_id)
        _fail(search, "search failed")
    search.save(
        update_fields=["status", "result_job_ids", "error", "uses_budget"],
    )


def _fail(search: JobSearch, message: str) -> None:
    search.status = JobSearch.Status.FAILED
    search.error = message
