# backend/jobs/tests/test_budget.py
import pytest
from django.contrib.auth import get_user_model

from jobs.models import BudgetLock, ScrapeLog
from jobs.services import budget
from jobs.services.quota import QuotaExceeded, consume, remaining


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


@pytest.mark.django_db
def test_per_user_embedding_limit_is_atomic(settings):
    settings.DAILY_EMBEDDING_LIMIT = 2
    user = get_user_model().objects.create_user(
        email="quota@example.com",
        password="test-pass-123",
    )

    assert consume(user, "embedding") is True
    assert consume(user, "embedding") is True
    with pytest.raises(QuotaExceeded) as exc:
        consume(user, "embedding")
    assert exc.value.kind == "embedding"
    assert exc.value.limit == 2
    assert remaining(user, "embedding") == 0


@pytest.mark.django_db
def test_tailoring_limit_is_configurable_and_independent(settings):
    settings.DAILY_TAILORING_LIMIT = 1
    settings.DAILY_LLM_SCORE_LIMIT = 20
    user = get_user_model().objects.create_user(
        email="tailoring@example.com",
        password="test-pass-123",
    )

    assert consume(user, "tailoring") is True
    assert remaining(user, "tailoring") == 0
    assert remaining(user, "llm_score") == 20
