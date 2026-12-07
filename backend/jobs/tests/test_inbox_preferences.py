import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIClient

from jobs.models import Application, ApplicationEvent, Job, Profile

pytestmark = pytest.mark.django_db


@pytest.fixture
def user():
    return get_user_model().objects.create_user(
        email="inbox@example.com",
        password="test-pass-123",
    )


@pytest.fixture
def job():
    return Job.objects.create(
        source="linkedin",
        external_id="inbox-job-1",
        company_name="Example Co",
        title="Software Engineer",
        location="Lahore",
        url="https://example.com/jobs/1",
        apply_url="https://example.com/apply/1",
        fetched_at=timezone.now(),
    )


def authenticated_client(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def test_inbox_is_paginated_and_only_returns_inbox(user, job):
    client = authenticated_client(user)
    Application.objects.create(user=user, job=job)
    second_job = Job.objects.create(
        source="linkedin",
        external_id="inbox-job-2",
        title="Backend Engineer",
        url="https://example.com/jobs/3",
        apply_url="https://example.com/apply/3",
        fetched_at=timezone.now(),
    )
    Application.objects.create(user=user, job=second_job)
    dismissed_job = Job.objects.create(
        source="linkedin",
        external_id="dismissed-job",
        title="Dismissed role",
        url="https://example.com/jobs/2",
        apply_url="https://example.com/apply/2",
        fetched_at=timezone.now(),
    )
    Application.objects.create(
        user=user,
        job=dismissed_job,
        status=Application.Status.DISMISSED,
    )

    response = client.get("/api/inbox?page_size=1")

    assert response.status_code == 200
    assert response.data["count"] == 2
    assert len(response.data["results"]) == 1
    assert response.data["next"] is not None


@pytest.mark.parametrize(
    ("path", "new_status", "timestamp_field"),
    [
        ("approve", Application.Status.APPROVED, "approved_at"),
        ("reject", Application.Status.DISMISSED, None),
    ],
)
def test_inbox_transition_records_event(user, job, path, new_status, timestamp_field):
    application = Application.objects.create(user=user, job=job)

    response = authenticated_client(user).post(
        f"/api/applications/{application.pk}/{path}",
        {},
        format="json",
    )

    assert response.status_code == 200
    application.refresh_from_db()
    assert application.status == new_status
    assert application.tailoring_status == (
        Application.TailoringStatus.RUNNING
        if new_status == Application.Status.APPROVED
        else Application.TailoringStatus.NONE
    )
    if timestamp_field:
        assert getattr(application, timestamp_field) is not None
    event = ApplicationEvent.objects.get(application=application)
    assert event.user == user
    assert event.event_type == ApplicationEvent.EventType.STATUS_CHANGED
    assert event.from_status == Application.Status.INBOX
    assert event.to_status == new_status
    if new_status == Application.Status.DISMISSED:
        inbox_response = authenticated_client(user).get("/api/inbox")
        assert inbox_response.data["count"] == 0


def test_transition_from_non_inbox_returns_conflict(user, job):
    application = Application.objects.create(
        user=user,
        job=job,
        status=Application.Status.APPROVED,
    )

    response = authenticated_client(user).post(
        f"/api/applications/{application.pk}/reject",
        {},
        format="json",
    )

    assert response.status_code == 409
    assert not ApplicationEvent.objects.filter(application=application).exists()


def test_other_users_application_is_not_found(user, job):
    other_user = get_user_model().objects.create_user(
        email="other@example.com",
        password="test-pass-123",
    )
    application = Application.objects.create(user=user, job=job)

    response = authenticated_client(other_user).post(
        f"/api/applications/{application.pk}/approve",
        {},
        format="json",
    )

    assert response.status_code == 404
    application.refresh_from_db()
    assert application.status == Application.Status.INBOX
    assert not ApplicationEvent.objects.filter(application=application).exists()


def test_transition_requires_csrf_token(user, job):
    application = Application.objects.create(user=user, job=job)
    client = APIClient(enforce_csrf_checks=True)
    client.force_login(user)

    response = client.post(
        f"/api/applications/{application.pk}/approve",
        {},
        format="json",
    )

    assert response.status_code == 403
    application.refresh_from_db()
    assert application.status == Application.Status.INBOX


def test_preferences_get_and_put(user):
    client = authenticated_client(user)

    get_response = client.get("/api/preferences")
    assert get_response.status_code == 200
    assert get_response.data["score_threshold"] == 70

    payload = {
        "titles": ["Backend Engineer"],
        "locations": ["Lahore"],
        "remote_pref": Profile.RemotePref.REMOTE_ONLY,
        "salary_floor": 100000,
        "blocklist": ["agency"],
        "work_auth": "Pakistan",
        "notice_period": "30 days",
        "links": {"github": "https://github.com/example"},
        "score_threshold": 80,
    }
    put_response = client.put("/api/preferences", payload, format="json")

    assert put_response.status_code == 200
    for key, value in payload.items():
        assert put_response.data[key] == value
    profile = Profile.objects.get(user=user)
    assert profile.score_threshold == 80


def test_preferences_put_requires_csrf_token(user):
    client = APIClient(enforce_csrf_checks=True)
    client.force_login(user)

    response = client.put("/api/preferences", {"titles": ["Engineer"]}, format="json")

    assert response.status_code == 403
