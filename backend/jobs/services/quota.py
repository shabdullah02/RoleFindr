from datetime import UTC, datetime

from django.conf import settings
from django.db import transaction

from jobs.models import PerUserDailyQuota

LIMIT_SETTINGS = {
    "embedding": "DAILY_EMBEDDING_LIMIT",
    "llm_score": "DAILY_LLM_SCORE_LIMIT",
    "tailoring": "DAILY_TAILORING_LIMIT",
}

DEFAULT_LIMITS = {
    "embedding": 200,
    "llm_score": 20,
    "tailoring": 5,
}


class QuotaExceeded(Exception):
    def __init__(self, kind: str, limit: int):
        super().__init__(f"{kind} daily limit reached ({limit})")
        self.kind = kind
        self.limit = limit


def limit_for(kind: str) -> int:
    if kind not in LIMIT_SETTINGS:
        raise ValueError(f"unknown quota kind: {kind}")
    return getattr(
        settings,
        LIMIT_SETTINGS[kind],
        DEFAULT_LIMITS[kind],
    )


def consume(user, kind: str) -> bool:
    """Atomically reserve one unit of a per-user daily Gemini quota."""
    limit = limit_for(kind)
    today = datetime.now(tz=UTC).date()

    with transaction.atomic():
        quota, _ = PerUserDailyQuota.objects.get_or_create(
            user=user,
            day=today,
            kind=kind,
        )
        PerUserDailyQuota.objects.select_for_update().get(pk=quota.pk)
        if quota.used >= limit:
            raise QuotaExceeded(kind, limit)
        quota.used += 1
        quota.save(update_fields=["used"])
    return True


def remaining(user, kind: str) -> int:
    today = datetime.now(tz=UTC).date()
    quota = PerUserDailyQuota.objects.filter(
        user=user,
        day=today,
        kind=kind,
    ).first()
    used = quota.used if quota else 0
    return max(limit_for(kind) - used, 0)
