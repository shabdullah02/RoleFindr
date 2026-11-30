# backend/jobs/services/budget.py
from datetime import UTC, datetime

from django.conf import settings
from django.db import transaction

from jobs.models import BudgetLock, ScrapeLog

LIMITS = {
    "search": "LINKEDIN_MAX_SEARCHES_PER_DAY",
    "description": "LINKEDIN_MAX_DESCRIPTIONS_PER_DAY",
}
DEFAULTS = {"search": 3, "description": 40}


def _limit_for(kind: str) -> int:
    return getattr(settings, LIMITS[kind], DEFAULTS[kind])


def consume(kind: str) -> bool:
    """
    Inside transaction.atomic(), get_or_create the BudgetLock row for today (UTC)
    and kind, then select_for_update it.
    Count ScrapeLog rows of that kind with at__date=today.
    If the count is at or above the limit, return False. Otherwise create a ScrapeLog and return True.
    """
    today = datetime.now(tz=UTC).date()
    limit = _limit_for(kind)

    with transaction.atomic():
        lock, _ = BudgetLock.objects.get_or_create(day=today, kind=kind)
        BudgetLock.objects.select_for_update().filter(pk=lock.pk).exists()

        used = ScrapeLog.objects.filter(kind=kind, at__date=today).count()
        if used >= limit:
            return False

        ScrapeLog.objects.create(kind=kind)
        return True


def remaining(kind: str) -> int:
    """Return remaining budget for kind for today (UTC)."""
    today = datetime.now(tz=UTC).date()
    limit = _limit_for(kind)
    used = ScrapeLog.objects.filter(kind=kind, at__date=today).count()
    return max(limit - used, 0)
