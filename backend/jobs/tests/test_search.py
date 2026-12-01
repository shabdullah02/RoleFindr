"""No network and no Gemini: source, description fetch and scorer are fakes."""
from unittest.mock import patch

import pytest
from django.contrib.auth import get_user_model
from django.core.cache import cache
from rest_framework.test import APIClient

from jobs.models import JobSearch, ScrapeLog
from jobs.services.search import SearchRejected, run_search, start_search
from jobs.sources.base import NormalizedJob
from jobs.sources.linkedin import LinkedInBlocked
from resumes.models import MasterResume

pytestmark = pytest.mark.django_db
BODY = {"query": "python developer", "location": "Pakistan"}


@pytest.fixture(autouse=True)
def _config(settings):
    settings.CACHES = {
        "default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}
    }
    settings.JOB_SEARCH_MAX_PER_USER_PER_DAY = 1
    settings.JOB_SEARCH_CACHE_SECONDS = 600
    settings.LINKEDIN_MAX_SEARCHES_PER_DAY = 3
    settings.LINKEDIN_MAX_DESCRIPTIONS_PER_DAY = 40
    cache.clear()


def make_user(email):
    user = get_user_model().objects.create_user(
        email=email,
        password="test-pass-123",
    )
    MasterResume.objects.create(
        user=user,
        json_resume={"basics": {}},
        version=1,
    )
    return user


class FakeSource:
    def __init__(self):
        self.calls = 0

    def fetch(self, *args, **kwargs):
        self.calls += 1
        url = "https://www.linkedin.com/jobs/view/1234567"
        return [NormalizedJob(
            external_id="1234567",
            title="Python Developer",
            location="Lahore, Pakistan",
            remote=False,
            url=url,
            apply_url=url,
            description="",
            posted_at=None,
            company_name="Acme",
        )]


def run(search, source, scored=None):
    def scorer(*args, **kwargs):
        if scored is not None:
            scored.append(kwargs["job_ids"])

    run_search(
        search.id,
        source=source,
        fetch=lambda url: "Python and Django",
        scorer=scorer,
    )
    search.refresh_from_db()
    return search


def test_run_completes_and_scores_only_this_search():
    scored = []
    search = run(
        start_search(make_user("a@x.com"), BODY),
        FakeSource(),
        scored,
    )
    assert search.status == JobSearch.Status.COMPLETED
    assert len(search.result_job_ids) == 1
    assert scored == [search.result_job_ids]


def test_cache_hit_spends_no_budget_and_no_user_limit():
    source = FakeSource()
    first = make_user("a@x.com")
    second = make_user("b@x.com")
    run(start_search(first, BODY), source)
    hit = run(start_search(second, BODY), source)
    again = run(start_search(first, BODY), source)
    assert source.calls == 1
    assert ScrapeLog.objects.filter(kind="search").count() == 1
    assert hit.uses_budget is False
    assert again.status == JobSearch.Status.COMPLETED


def test_cache_hit_spends_no_description_budget():
    source = FakeSource()
    run(
        start_search(make_user("a@x.com"), {**BODY, "titles": ["designer"]}),
        source,
    )
    hit = run(start_search(make_user("b@x.com"), BODY), source)
    assert hit.status == JobSearch.Status.COMPLETED
    assert hit.result_job_ids == []
    assert ScrapeLog.objects.filter(kind="description").count() == 0


def test_user_limit():
    user = make_user("a@x.com")
    start_search(user, BODY)
    with pytest.raises(SearchRejected) as exc:
        start_search(user, {**BODY, "query": "react developer"})
    assert exc.value.status_code == 429


def test_global_limit(settings):
    settings.LINKEDIN_MAX_SEARCHES_PER_DAY = 0
    with pytest.raises(SearchRejected) as exc:
        start_search(make_user("a@x.com"), BODY)
    assert exc.value.status_code == 429


def test_resume_required():
    user = get_user_model().objects.create_user(
        email="n@x.com",
        password="test-pass-123",
    )
    with pytest.raises(SearchRejected) as exc:
        start_search(user, BODY)
    assert exc.value.status_code == 400


def test_block_fails_the_run_with_a_message():
    class Blocked:
        def fetch(self, *args, **kwargs):
            raise LinkedInBlocked("429")

    search = run(start_search(make_user("a@x.com"), BODY), Blocked())
    assert search.status == JobSearch.Status.FAILED
    assert "blocked" in search.error.lower()
    assert search.uses_budget is True


def test_redelivered_task_does_nothing():
    source = FakeSource()
    search = run(start_search(make_user("a@x.com"), BODY), source)
    run(search, source)
    assert source.calls == 1


def test_post_returns_202_and_queues_after_commit(
    django_capture_on_commit_callbacks,
):
    client = APIClient()
    client.force_authenticate(make_user("a@x.com"))
    with (
        patch("jobs.views.run_search_task.delay") as delay,
        django_capture_on_commit_callbacks(execute=True),
    ):
        response = client.post("/api/jobs/search", BODY, format="json")
    assert response.status_code == 202
    delay.assert_called_once_with(response.json()["id"])


def test_post_without_csrf_token_is_rejected():
    client = APIClient(enforce_csrf_checks=True)
    client.force_login(make_user("a@x.com"))
    assert client.post("/api/jobs/search", BODY, format="json").status_code == 403
    assert JobSearch.objects.count() == 0


def test_other_user_gets_404():
    search = start_search(make_user("a@x.com"), BODY)
    client = APIClient()
    client.force_authenticate(make_user("b@x.com"))
    assert client.get(f"/api/jobs/search/{search.id}").status_code == 404


def test_embedding_limit_sets_clear_job_search_error(settings, monkeypatch):
    settings.DAILY_EMBEDDING_LIMIT = 0
    monkeypatch.setattr(
        "jobs.services.scoring._get_genai_client",
        lambda: object(),
    )
    search = start_search(make_user("quota@x.com"), BODY)

    run_search(
        search.id,
        source=FakeSource(),
        fetch=lambda url: "Python and Django",
    )

    search.refresh_from_db()
    assert search.status == JobSearch.Status.FAILED
    assert "daily embedding limit reached (0)" == search.error
