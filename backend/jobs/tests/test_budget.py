# backend/jobs/tests/test_budget.py
import pytest

from jobs.models import BudgetLock, ScrapeLog
from jobs.services import budget


@pytest.mark.django_db
def test_budget_stops_at_limit(settings):
    settings.LINKEDIN_MAX_SEARCHES_PER_DAY = 2
    assert budget.consume("search") is True
    assert budget.consume("search") is True
    assert budget.consume("search") is False
    assert budget.remaining("search") == 0
    assert ScrapeLog.objects.filter(kind="search").count() == 2


@pytest.mark.django_db
def test_failed_fetch_still_costs_unit(settings):
    """Calling consume before an attempted fetch consumes budget even if fetch fails."""
    settings.LINKEDIN_MAX_SEARCHES_PER_DAY = 1
    assert budget.consume("search") is True

    # Simulate fetch failure in caller
    try:
        raise RuntimeError("Fetch failed")
    except RuntimeError:
        pass

    assert budget.remaining("search") == 0
    assert budget.consume("search") is False


@pytest.mark.django_db
def test_sequential_calls_at_limit_one(settings):
    settings.LINKEDIN_MAX_SEARCHES_PER_DAY = 1
    res1 = budget.consume("search")
    res2 = budget.consume("search")
    assert res1 is True
    assert res2 is False
    assert BudgetLock.objects.count() == 1
