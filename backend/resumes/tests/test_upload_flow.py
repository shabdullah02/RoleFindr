import pytest
from django.contrib.auth import get_user_model
from django.core.files.base import ContentFile
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from resumes import views
from resumes.models import ResumeUpload
from resumes.parsers import ParsedResume, ResumeParseError
from resumes.services import run_parse, save_master


@pytest.fixture(autouse=True)
def media(settings, tmp_path):
    settings.MEDIA_ROOT = str(tmp_path)


def make_user(email):
    return get_user_model().objects.create_user(email=email, password="pw-12345-xyz")


def make_upload(user):
    return ResumeUpload.objects.create(
        user=user,
        file=ContentFile(b"%PDF-1.4 x", name="cv.pdf"),
        original_filename="cv.pdf",
    )


class FakeParser:
    def __init__(self, result=None, exc=None):
        self.result, self.exc = result, exc

    def parse(self, filename, content):
        if self.exc:
            raise self.exc
        return self.result


def client_for(user):
    c = APIClient()
    c.force_authenticate(user)
    return c


@pytest.mark.django_db
def test_upload_queues_parse_after_commit(
    monkeypatch, django_capture_on_commit_callbacks
):
    calls = []
    monkeypatch.setattr(views.parse_resume_task, "delay", lambda i: calls.append(i))
    c = client_for(make_user("a@example.com"))
    with django_capture_on_commit_callbacks(execute=True):
        r = c.post(
            "/api/resume/upload",
            {"file": SimpleUploadedFile("cv.pdf", b"%PDF-1.4 x")},
            format="multipart",
        )
    assert r.status_code == 202 and calls == [r.json()["id"]]


@pytest.mark.django_db
def test_upload_rejects_wrong_content():
    c = client_for(make_user("a@example.com"))
    r = c.post(
        "/api/resume/upload",
        {"file": SimpleUploadedFile("cv.pdf", b"hello")},
        format="multipart",
    )
    assert r.status_code == 400


@pytest.mark.django_db
def test_upload_rejects_files_over_size_limit():
    client = client_for(make_user("large@example.com"))

    response = client.post(
        "/api/resume/upload",
        {
            "file": SimpleUploadedFile(
                "cv.pdf",
                b"%PDF" + b"x" * views.MAX_BYTES,
            ),
        },
        format="multipart",
    )

    assert response.status_code == 413
    assert ResumeUpload.objects.count() == 0


@pytest.mark.django_db
def test_upload_hourly_cap(monkeypatch, settings):
    monkeypatch.setattr(views.parse_resume_task, "delay", lambda i: None)
    settings.RESUME_MAX_UPLOADS_PER_HOUR = 5
    u = make_user("a@example.com")
    for _ in range(settings.RESUME_MAX_UPLOADS_PER_HOUR):
        make_upload(u)
    r = client_for(u).post(
        "/api/resume/upload",
        {"file": SimpleUploadedFile("cv.pdf", b"%PDF-1.4 x")},
        format="multipart",
    )
    assert r.status_code == 429


@pytest.mark.django_db
def test_run_parse_success():
    up = make_upload(make_user("a@example.com"))
    run_parse(up.id, parser=FakeParser(ParsedResume("t", {"basics": {"name": "Jane"}})))
    up.refresh_from_db()
    assert up.status == "parsed" and up.parsed_json["basics"]["name"] == "Jane"


@pytest.mark.django_db
def test_run_parse_defaults_to_gemini_resume_parser(monkeypatch):
    calls = []

    class FakeGeminiParser:
        def parse(self, filename, content):
            calls.append((filename, content))
            return ParsedResume("Jane", {"basics": {"name": "Jane"}})

    monkeypatch.setattr("resumes.services.GeminiResumeParser", FakeGeminiParser)
    upload = make_upload(make_user("gemini@example.com"))

    run_parse(upload.id)

    upload.refresh_from_db()
    assert calls == [("cv.pdf", b"%PDF-1.4 x")]
    assert upload.status == "parsed"
    assert upload.parsed_json["basics"]["name"] == "Jane"


@pytest.mark.django_db
def test_run_parse_permanent_failure_does_not_raise():
    up = make_upload(make_user("a@example.com"))
    run_parse(up.id, parser=FakeParser(exc=ResumeParseError("HTTP 401")))
    up.refresh_from_db()
    assert up.status == "failed" and "401" in up.error


@pytest.mark.django_db
def test_run_parse_retryable_failure_raises_for_celery():
    up = make_upload(make_user("a@example.com"))
    with pytest.raises(ResumeParseError):
        run_parse(
            up.id, parser=FakeParser(exc=ResumeParseError("timeout", retryable=True))
        )
    up.refresh_from_db()
    assert up.status == "failed"


@pytest.mark.django_db
def test_master_versions_increment_and_get_returns_latest():
    u = make_user("a@example.com")
    save_master(u, {"basics": {"name": "v1"}})
    c = client_for(u)
    r = c.put(
        "/api/resume/master", {"json_resume": {"basics": {"name": "v2"}}}, format="json"
    )
    assert r.status_code == 201 and r.json()["version"] == 2
    assert c.get("/api/resume/master").json()["json_resume"]["basics"]["name"] == "v2"


@pytest.mark.django_db
def test_other_users_cannot_read_an_upload():
    up = make_upload(make_user("a@example.com"))
    r = client_for(make_user("b@example.com")).get(f"/api/resume/upload/{up.id}")
    assert r.status_code == 404


@pytest.mark.django_db
def test_other_users_cannot_attach_upload_to_master():
    upload = make_upload(make_user("a@example.com"))
    upload.status = ResumeUpload.Status.PARSED
    upload.save(update_fields=["status"])

    response = client_for(make_user("b@example.com")).put(
        "/api/resume/master",
        {
            "json_resume": {"basics": {"name": "Reviewed"}},
            "upload_id": upload.pk,
        },
        format="json",
    )

    assert response.status_code == 404


@pytest.mark.django_db
def test_master_review_requires_successfully_parsed_upload():
    user = make_user("a@example.com")
    upload = make_upload(user)

    response = client_for(user).put(
        "/api/resume/master",
        {
            "json_resume": {"basics": {"name": "Reviewed"}},
            "upload_id": upload.pk,
        },
        format="json",
    )

    assert response.status_code == 409


@pytest.mark.django_db
def test_resume_upload_file_has_no_public_url_or_route():
    upload = make_upload(make_user("a@example.com"))

    def public_url(file):
        return file.url

    with pytest.raises(NotImplementedError, match="public URLs"):
        public_url(upload.file)

    response = client_for(upload.user).get(f"/media/{upload.file.name}")
    assert response.status_code == 404


@pytest.mark.django_db
def test_upload_response_does_not_expose_file_url(
    monkeypatch, django_capture_on_commit_callbacks
):
    monkeypatch.setattr(views.parse_resume_task, "delay", lambda upload_id: None)
    client = client_for(make_user("a@example.com"))
    with django_capture_on_commit_callbacks(execute=True):
        response = client.post(
            "/api/resume/upload",
            {"file": SimpleUploadedFile("cv.pdf", b"%PDF-1.4 x")},
            format="multipart",
        )

    assert response.status_code == 202
    assert "url" not in response.data


@pytest.mark.django_db
def test_upload_requires_csrf_token():
    client = APIClient(enforce_csrf_checks=True)
    client.force_login(make_user("csrf@example.com"))

    response = client.post(
        "/api/resume/upload",
        {"file": SimpleUploadedFile("cv.pdf", b"%PDF-1.4 x")},
        format="multipart",
    )

    assert response.status_code == 403
