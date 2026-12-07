from datetime import datetime, timedelta

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIClient

from jobs.models import (
    Application,
    Job,
    JobMatch,
    JobSearch,
)
from resumes.models import TailoredResume

pytestmark = pytest.mark.django_db


@pytest.fixture
def user():
    return get_user_model().objects.create_user(
        email="read-api@example.com",
        password="test-pass-123",
    )


@pytest.fixture
def job():
    return Job.objects.create(
        source="linkedin",
        external_id="read-api-job",
        company_name="Example Co",
        title="Software Engineer",
        location="Lahore",
        remote=True,
        url="https://example.com/jobs/1",
        apply_url="https://example.com/apply/1",
        posted_at=timezone.now(),
        fetched_at=timezone.now(),
    )


def authenticated_client(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def test_inbox_returns_flat_match_shape_in_newest_first_order(user, job):
    older = Application.objects.create(user=user, job=job)
    other_job = Job.objects.create(
        source="linkedin",
        external_id="read-api-job-2",
        title="Backend Engineer",
        url="https://example.com/jobs/2",
        apply_url="https://example.com/apply/2",
        fetched_at=timezone.now(),
    )
    newer = Application.objects.create(user=user, job=other_job)
    JobMatch.objects.create(
        user=user,
        job=job,
        llm_score=87,
        matched_skills=["Python"],
        gaps=["Kubernetes"],
        rationale="Strong backend experience",
        resume_version=1,
    )
    other_user = get_user_model().objects.create_user(
        email="other-inbox-api@example.com",
        password="test-pass-123",
    )
    Application.objects.create(user=other_user, job=job)
    JobMatch.objects.create(
        user=other_user,
        job=job,
        llm_score=99,
        resume_version=1,
    )
    Application.objects.filter(pk=older.pk).update(
        created_at=timezone.now() - timedelta(days=1),
    )

    response = authenticated_client(user).get("/api/inbox")

    assert response.status_code == 200
    assert response.data["count"] == 2
    results = response.data["results"]
    assert [item["id"] for item in results] == [newer.pk, older.pk]
    assert set(results[1]) == {
        "id",
        "status",
        "job",
        "score",
        "matched_skills",
        "gaps",
        "rationale",
    }
    assert set(results[1]["job"]) == {
        "title",
        "company_name",
        "location",
        "remote",
        "url",
        "apply_url",
        "posted_at",
    }
    assert all(
        results[1]["job"][key] == value
        for key, value in {
            "title": job.title,
            "company_name": job.company_name,
            "location": job.location,
            "remote": job.remote,
            "url": job.url,
            "apply_url": job.apply_url,
        }.items()
    )
    assert datetime.fromisoformat(results[1]["job"]["posted_at"]) == job.posted_at
    assert results[1]["score"] == 87
    assert results[1]["matched_skills"] == ["Python"]
    assert results[1]["gaps"] == ["Kubernetes"]
    assert results[1]["rationale"] == "Strong backend experience"
    assert results[0]["score"] is None
    assert results[0]["matched_skills"] == []


def test_application_detail_includes_tailoring_and_claims_flags(user, job):
    application = Application.objects.create(
        user=user,
        job=job,
        status=Application.Status.APPROVED,
        tailoring_status=Application.TailoringStatus.FAILED,
    )
    TailoredResume.objects.create(
        application=application,
        json_resume={},
        claims_check={
            "passed": False,
            "flags": ["unsupported skill: Go"],
        },
        model="gemini-test",
    )

    response = authenticated_client(user).get(
        f"/api/applications/{application.pk}",
    )

    assert response.status_code == 200
    assert response.data["id"] == application.pk
    assert response.data["status"] == application.status
    assert response.data["job"]["title"] == job.title
    assert response.data["score"] is None
    assert response.data["matched_skills"] == []
    assert response.data["gaps"] == []
    assert response.data["rationale"] == ""
    assert response.data["tailoring_status"] == "failed"
    assert response.data["claims_check_flags"] == ["unsupported skill: Go"]


def test_application_detail_without_tailored_resume_reports_none(user, job):
    application = Application.objects.create(user=user, job=job)

    response = authenticated_client(user).get(
        f"/api/applications/{application.pk}",
    )

    assert response.status_code == 200
    assert response.data["tailoring_status"] == "none"
    assert response.data["claims_check_flags"] == []


def test_application_detail_hides_other_users_application(user, job):
    other_user = get_user_model().objects.create_user(
        email="other-read-api@example.com",
        password="test-pass-123",
    )
    application = Application.objects.create(user=user, job=job)

    response = authenticated_client(other_user).get(
        f"/api/applications/{application.pk}",
    )

    assert response.status_code == 404


def test_search_history_is_owner_scoped_newest_first_with_result_count(user):
    older = JobSearch.objects.create(
        owner=user,
        normalized_params={"query": "older"},
        result_job_ids=[1],
    )
    newer = JobSearch.objects.create(
        owner=user,
        normalized_params={"query": "newer"},
        status=JobSearch.Status.FAILED,
        error="search failed",
        result_job_ids=[2, 3],
    )
    JobSearch.objects.filter(pk=older.pk).update(
        created_at=timezone.now() - timedelta(days=1),
    )
    other_user = get_user_model().objects.create_user(
        email="other-search-api@example.com",
        password="test-pass-123",
    )
    JobSearch.objects.create(
        owner=other_user,
        normalized_params={"query": "private"},
    )

    response = authenticated_client(user).get("/api/jobs/search")

    assert response.status_code == 200
    assert [item["id"] for item in response.data] == [newer.pk, older.pk]
    assert response.data[0]["status"] == JobSearch.Status.FAILED
    assert response.data[0]["error"] == "search failed"
    assert response.data[0]["result_count"] == 2
    assert set(response.data[0]) == {
        "id",
        "status",
        "error",
        "created_at",
        "result_count",
    }
    assert response.data[1]["result_count"] == 1


@pytest.mark.parametrize(
    "path",
    ["/api/inbox", "/api/applications/1", "/api/jobs/search"],
)
def test_read_endpoints_require_session_authentication(path):
    response = APIClient().get(path)

    assert response.status_code in {401, 403}


def test_quota_endpoint_is_removed():
    response = APIClient().get("/api/quota")

    assert response.status_code == 404
