import ipaddress
import json
import socket
from threading import Event
from unittest.mock import patch

import pytest
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.utils import timezone
from rest_framework.test import APIClient

from jobs.models import Job, ScrapeLog
from jobs.services import import_url
from jobs.services.import_url import (
    JobImportError,
    LinkedInDescriptionBudgetExceeded,
    PageResponse,
    ValidatedTarget,
    fetch_job_page,
    import_job_url,
    parse_job_page,
)
from resumes.models import MasterResume

pytestmark = pytest.mark.django_db

PUBLIC_IP = "8.8.8.8"


def fake_resolver(mapping=None):
    mapping = mapping or {}

    def resolve(host, port, type):
        try:
            address = ipaddress.ip_address(host)
        except ValueError:
            address = ipaddress.ip_address(mapping[host])
        family = socket.AF_INET6 if address.version == 6 else socket.AF_INET
        sockaddr = (
            (str(address), port, 0, 0)
            if address.version == 6
            else (str(address), port)
        )
        return [(family, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", sockaddr)]

    return resolve


def target(url="https://careers.example/jobs/1", host="careers.example", ip=PUBLIC_IP):
    return ValidatedTarget(
        url=url,
        scheme="https",
        host=host,
        port=443,
        path="/jobs/1",
        family=socket.AF_INET,
        socktype=socket.SOCK_STREAM,
        proto=socket.IPPROTO_TCP,
        sockaddr=(ip, 443),
    )


def html_page(title="Software Engineer", description="Build useful software"):
    posting = {
        "@context": "https://schema.org",
        "@type": "JobPosting",
        "title": title,
        "description": f"<p>{description}</p><script>bad()</script>",
        "hiringOrganization": {"name": "Example Co"},
        "jobLocation": {
            "address": {
                "addressLocality": "Lahore",
                "addressCountry": "Pakistan",
            }
        },
    }
    return (
        "<html><script type='application/ld+json'>"
        + json.dumps(posting).replace("<", "\\u003c")
        + "</script></html>"
    ).encode()


@pytest.fixture(autouse=True)
def _job_import_settings(settings):
    settings.CACHES = {
        "default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}
    }
    settings.JOB_IMPORT_MAX_BYTES = 100_000
    settings.JOB_IMPORT_TIMEOUT_SECONDS = 5
    settings.JOB_IMPORT_MAX_REDIRECTS = 2
    cache.clear()


@pytest.mark.parametrize(
    "url,mapping",
    [
        ("file:///etc/passwd", {}),
        ("ftp://careers.example/jobs/1", {}),
        ("http://user:pass@careers.example/jobs/1", {}),
        ("http://careers.example/jobs\\one", {}),
        ("http://careers.example/jobs/\x7f", {}),
        ("http://localhost/jobs/1", {}),
        ("http://worker.localhost/jobs/1", {}),
        ("http://printer.local/jobs/1", {}),
        ("http://127.0.0.1/jobs/1", {}),
        ("http://2130706433/jobs/1", {"2130706433": "127.0.0.1"}),
        ("http://10.1.2.3/jobs/1", {}),
        ("http://169.254.169.254/latest/meta-data/", {}),
        ("http://[::1]/jobs/1", {}),
        ("http://[fe80::1]/jobs/1", {}),
        ("http://[fc00::1]/jobs/1", {}),
        ("http://0.0.0.0/jobs/1", {}),
        ("http://224.0.0.1/jobs/1", {}),
        ("http://[::]/jobs/1", {}),
        ("http://[ff02::1]/jobs/1", {}),
        ("http://[::ffff:127.0.0.1]/jobs/1", {}),
        ("http://[64:ff9b::a9fe:a9fe]/jobs/1", {}),
        ("http://[2002:a9fe:a9fe::1]/jobs/1", {}),
        ("https://internal.example/jobs/1", {"internal.example": "192.168.1.20"}),
        ("https://mixed.example/jobs/1", {"mixed.example": "8.8.8.8"}),
    ],
)
def test_blocked_addresses_and_schemes_never_reach_requester(url, mapping):
    def forbidden_request(*_args):
        pytest.fail("blocked URLs must not reach the network requester")

    resolver = fake_resolver(mapping)
    if "mixed.example" in mapping:
        resolver = lambda host, port, type: [
            *fake_resolver({"mixed.example": "8.8.8.8"})(host, port, type),
            *fake_resolver({"mixed.example": "127.0.0.1"})(host, port, type),
        ]

    with pytest.raises(JobImportError):
        fetch_job_page(url, resolver=resolver, requester=forbidden_request)


@pytest.mark.parametrize(
    "url",
    [
        "http://careers.example:8080/jobs/1",
        "http://careers.example:8443/jobs/1",
    ],
)
def test_nonstandard_ports_are_rejected_before_resolution(url):
    def forbidden_resolver(*_args, **_kwargs):
        pytest.fail("nonstandard ports must be rejected before DNS resolution")

    with pytest.raises(JobImportError, match="standard"):
        fetch_job_page(url, resolver=forbidden_resolver)


def test_public_dns_result_is_pinned_for_the_connection():
    seen = []

    def request(target, _timeout, _max_bytes):
        seen.append(target.sockaddr[0])
        return PageResponse(200, {"content-type": "text/html"}, html_page())

    page = fetch_job_page(
        "https://careers.example/jobs/1",
        resolver=fake_resolver({"careers.example": "93.184.216.34"}),
        requester=request,
    )
    assert seen == ["93.184.216.34"]
    assert page.target.sockaddr[0] == "93.184.216.34"


def test_pinned_socket_connects_to_the_validated_address(monkeypatch):
    class FakeSocket:
        def __init__(self):
            self.connected_to = None
            self.timeout = None

        def settimeout(self, timeout):
            self.timeout = timeout

        def connect(self, address):
            self.connected_to = address

        def close(self):
            pass

    sock = FakeSocket()
    monkeypatch.setattr(import_url.socket, "socket", lambda *_args: sock)
    validated = target(ip="93.184.216.34")

    assert import_url._open_pinned_socket(validated, 2) is sock
    assert sock.connected_to == ("93.184.216.34", 443)
    assert sock.timeout == 2


def test_https_keeps_hostname_for_tls_verification(monkeypatch):
    validated = target()
    raw_socket = object()

    class FakeTLSContext:
        server_hostname = None

        def wrap_socket(self, sock, *, server_hostname):
            assert sock is raw_socket
            self.server_hostname = server_hostname
            return "wrapped"

    context = FakeTLSContext()
    monkeypatch.setattr(
        import_url,
        "_open_pinned_socket",
        lambda _target, _timeout: raw_socket,
    )
    connection = import_url._PinnedHTTPSConnection(validated, 2)
    connection._context = context
    connection.connect()

    assert context.server_hostname == "careers.example"
    assert connection.sock == "wrapped"


def test_system_dns_lookup_is_time_limited(monkeypatch, settings):
    settings.JOB_IMPORT_TIMEOUT_SECONDS = 1
    release_lookup = Event()
    monkeypatch.setattr(
        import_url.socket,
        "getaddrinfo",
        lambda *_args, **_kwargs: release_lookup.wait(5),
    )
    try:
        with pytest.raises(JobImportError, match="lookup timed out") as exc:
            import_url._resolve_target("https://careers.example/jobs/1")
        assert exc.value.status_code == 504
    finally:
        release_lookup.set()


def test_redirect_target_is_resolved_and_validated_before_request():
    requested_hosts = []

    def request(target, _timeout, _max_bytes):
        requested_hosts.append(target.host)
        if target.host == "careers.example":
            return PageResponse(
                302,
                {"location": "http://127.0.0.1/private"},
                b"",
            )
        pytest.fail("the blocked redirect target must not be requested")

    with pytest.raises(JobImportError, match="private"):
        fetch_job_page(
            "https://careers.example/jobs/1",
            resolver=fake_resolver({"careers.example": PUBLIC_IP}),
            requester=request,
        )
    assert requested_hosts == ["careers.example"]


def test_redirect_revalidates_and_pins_each_public_host():
    resolved = []
    requested = []

    def resolver(host, port, type):
        resolved.append(host)
        return fake_resolver({
            "careers.example": "8.8.8.8",
            "jobs.example": "1.1.1.1",
        })(host, port, type)

    def request(target, _timeout, _max_bytes):
        requested.append(target.sockaddr[0])
        if target.host == "careers.example":
            return PageResponse(302, {"location": "https://jobs.example/post"}, b"")
        return PageResponse(200, {"content-type": "text/html"}, html_page())

    page = fetch_job_page(
        "https://careers.example/jobs/1",
        resolver=resolver,
        requester=request,
    )
    assert resolved == ["careers.example", "jobs.example"]
    assert requested == ["8.8.8.8", "1.1.1.1"]
    assert page.target.host == "jobs.example"


def test_redirect_to_linkedin_reserves_description_budget_before_fetch():
    order = []

    def request(target, _timeout, _max_bytes):
        order.append(f"request:{target.host}")
        if target.host == "careers.example":
            return PageResponse(
                302,
                {"location": "https://www.linkedin.com/jobs/view/123"},
                b"",
            )
        return PageResponse(200, {"content-type": "text/html"}, html_page())

    def reserve():
        order.append("reserve-linkedin")

    fetch_job_page(
        "https://careers.example/jobs/1",
        resolver=fake_resolver({
            "careers.example": "8.8.8.8",
            "www.linkedin.com": "1.1.1.1",
        }),
        requester=request,
        before_request=reserve,
    )
    assert order == [
        "request:careers.example",
        "reserve-linkedin",
        "request:www.linkedin.com",
    ]


def test_redirect_scheme_is_rechecked_before_network():
    calls = []

    def request(target, _timeout, _max_bytes):
        calls.append(target.host)
        return PageResponse(302, {"location": "file:///etc/passwd"}, b"")

    with pytest.raises(JobImportError, match="http and https"):
        fetch_job_page(
            "https://careers.example/jobs/1",
            resolver=fake_resolver({"careers.example": PUBLIC_IP}),
            requester=request,
        )
    assert calls == ["careers.example"]


def test_redirect_count_is_capped():
    calls = []

    def request(target, _timeout, _max_bytes):
        calls.append(target.host)
        return PageResponse(
            302,
            {"location": f"https://careers.example/jobs/{len(calls) + 1}"},
            b"",
        )

    with pytest.raises(JobImportError, match="redirected too many"):
        fetch_job_page(
            "https://careers.example/jobs/1",
            resolver=fake_resolver({"careers.example": PUBLIC_IP}),
            requester=request,
        )
    assert len(calls) == 3


def test_page_size_is_capped():
    from django.conf import settings

    settings.JOB_IMPORT_MAX_BYTES = 100
    with pytest.raises(JobImportError, match="exceeds"):
        fetch_job_page(
            "https://careers.example/jobs/1",
            resolver=fake_resolver({"careers.example": PUBLIC_IP}),
            requester=lambda *_args: PageResponse(
                200,
                {"content-type": "text/html"},
                b"x" * 101,
            ),
        )


def test_fetch_timeout_is_reported():
    with pytest.raises(JobImportError, match="timed out") as exc:
        fetch_job_page(
            "https://careers.example/jobs/1",
            resolver=fake_resolver({"careers.example": PUBLIC_IP}),
            requester=lambda *_args: (_ for _ in ()).throw(TimeoutError()),
        )
    assert exc.value.status_code == 504


def test_request_timer_interrupts_a_blocked_connection(monkeypatch):
    interrupted = Event()

    class FakeSocket:
        def shutdown(self, _how):
            interrupted.set()

        def close(self):
            interrupted.set()

    class BlockingConnection:
        def __init__(self, _target, _timeout):
            self.sock = FakeSocket()

        def request(self, *_args, **_kwargs):
            assert interrupted.wait(1)

        def getresponse(self):
            raise TimeoutError

        def close(self):
            pass

    http_target = ValidatedTarget(
        url="http://careers.example/jobs/1",
        scheme="http",
        host="careers.example",
        port=80,
        path="/jobs/1",
        family=socket.AF_INET,
        socktype=socket.SOCK_STREAM,
        proto=socket.IPPROTO_TCP,
        sockaddr=(PUBLIC_IP, 80),
    )
    monkeypatch.setattr(import_url, "_PinnedHTTPConnection", BlockingConnection)
    with pytest.raises(JobImportError, match="timed out") as exc:
        import_url._request_target(http_target, 0.02, 100)
    assert interrupted.is_set()
    assert exc.value.status_code == 504


def test_job_page_is_sanitized_to_plain_text():
    parsed = parse_job_page(
        import_url.JobPage(
            "https://careers.example/jobs/1",
            html_page().decode(),
            target(),
        )
    )
    assert parsed["title"] == "Software Engineer"
    assert parsed["company_name"] == "Example Co"
    assert parsed["location"] == "Lahore, Pakistan"
    assert parsed["description"] == "Build useful software"
    assert "<" not in parsed["description"]
    assert "bad()" not in parsed["description"]


def make_user(email="candidate@example.com"):
    user = get_user_model().objects.create_user(email=email, password="test-pass-123")
    MasterResume.objects.create(user=user, json_resume={"basics": {}}, version=1)
    return user


def test_import_deduplicates_before_scoring_and_scores_only_one_job(monkeypatch):
    user = make_user()
    current_target = target()
    monkeypatch.setattr(
        import_url,
        "_resolve_target",
        lambda *_args, **_kwargs: current_target,
    )
    network_calls = []
    monkeypatch.setattr(
        import_url,
        "_request_target",
        lambda *_args: network_calls.append(True)
        or PageResponse(200, {"content-type": "text/html"}, html_page()),
    )
    scored = []

    def scorer(_user, _resume, _version, **kwargs):
        scored.append(kwargs["job_ids"])
        return [{"job_id": kwargs["job_ids"][0]}]

    job, matches = import_job_url(user, current_target.url, scorer=scorer)
    duplicate, second_matches = import_job_url(user, current_target.url, scorer=scorer)

    assert job.pk == duplicate.pk
    assert Job.objects.count() == 1
    assert len(network_calls) == 1
    assert scored == [[job.pk], [job.pk]]
    assert matches == second_matches == [{"job_id": job.pk}]
    assert job.description == "Build useful software"


def test_linkedin_description_budget_is_reserved_before_fetch(monkeypatch, settings):
    user = make_user()
    settings.LINKEDIN_MAX_DESCRIPTIONS_PER_DAY = 1
    linkedin_target = target(
        url="https://www.linkedin.com/jobs/view/1234567",
        host="www.linkedin.com",
    )
    monkeypatch.setattr(
        import_url,
        "_resolve_target",
        lambda *_args, **_kwargs: linkedin_target,
    )
    network_calls = []
    monkeypatch.setattr(
        import_url,
        "_request_target",
        lambda *_args: network_calls.append(True)
        or PageResponse(200, {"content-type": "text/html"}, html_page()),
    )

    job, _matches = import_job_url(user, linkedin_target.url, scorer=lambda *_a, **_k: [])

    assert job.source == "linkedin"
    assert job.external_id == "1234567"
    assert network_calls == [True]
    assert ScrapeLog.objects.filter(kind="description").count() == 1


def test_linkedin_budget_exhaustion_prevents_fetch(monkeypatch, settings):
    user = make_user()
    settings.LINKEDIN_MAX_DESCRIPTIONS_PER_DAY = 0
    linkedin_target = target(
        url="https://www.linkedin.com/jobs/view/1234567",
        host="www.linkedin.com",
    )
    monkeypatch.setattr(
        import_url,
        "_resolve_target",
        lambda *_args, **_kwargs: linkedin_target,
    )
    monkeypatch.setattr(
        import_url,
        "_request_target",
        lambda *_args: pytest.fail("budget must be reserved before fetching"),
    )

    with pytest.raises(LinkedInDescriptionBudgetExceeded):
        import_job_url(user, linkedin_target.url, scorer=lambda *_a, **_k: [])
    assert ScrapeLog.objects.filter(kind="description").count() == 0


def test_linkedin_cached_job_is_free_and_not_fetched(monkeypatch):
    user = make_user()
    linkedin_target = target(
        url="https://www.linkedin.com/jobs/view/1234567",
        host="www.linkedin.com",
    )
    monkeypatch.setattr(
        import_url,
        "_resolve_target",
        lambda *_args, **_kwargs: linkedin_target,
    )
    job = Job.objects.create(
        source="linkedin",
        external_id="1234567",
        title="Software Engineer",
        company_name="Example Co",
        description="Build useful software",
        url=linkedin_target.url,
        apply_url=linkedin_target.url,
        fetched_at=timezone.now(),
    )
    monkeypatch.setattr(
        import_url.budget,
        "consume",
        lambda _kind: pytest.fail("a cached job must not spend description budget"),
    )
    monkeypatch.setattr(
        import_url,
        "_request_target",
        lambda *_args: pytest.fail("a cached job must not be fetched"),
    )

    imported, _matches = import_job_url(
        user,
        linkedin_target.url,
        scorer=lambda *_a, **_k: [],
    )
    assert imported.pk == job.pk


def test_import_requires_saved_resume_before_resolving_url(monkeypatch):
    user = get_user_model().objects.create_user(
        email="no-resume@example.com",
        password="test-pass-123",
    )
    monkeypatch.setattr(
        import_url,
        "_resolve_target",
        lambda *_args, **_kwargs: pytest.fail("must reject before DNS resolution"),
    )
    with pytest.raises(JobImportError, match="save your resume"):
        import_job_url(user, "https://careers.example/jobs/1")


def test_post_is_authenticated_and_rate_limited(monkeypatch):
    monkeypatch.setattr(
        "jobs.views.JobImportRateThrottle.rate",
        "1/hour",
        raising=False,
    )
    cache.clear()
    user = make_user()
    job = Job.objects.create(
        source="user_import",
        external_id="deduped",
        title="Software Engineer",
        description="Build useful software",
        url="https://careers.example/jobs/1",
        apply_url="https://careers.example/jobs/1",
        fetched_at=timezone.now(),
    )
    client = APIClient()
    assert client.post(
        "/api/jobs/import-url",
        {"url": job.url},
        format="json",
    ).status_code == 403

    client.force_authenticate(user)
    with patch(
        "jobs.views.import_job_url",
        return_value=(job, [{"job_id": job.pk}]),
    ) as importer:
        first = client.post(
            "/api/jobs/import-url",
            {"url": job.url},
            format="json",
        )
        second = client.post(
            "/api/jobs/import-url",
            {"url": job.url},
            format="json",
        )
    assert first.status_code == 200
    assert first.json()["job"]["id"] == job.pk
    assert second.status_code == 429
    importer.assert_called_once()


def test_post_uses_session_auth_csrf():
    user = make_user()
    client = APIClient(enforce_csrf_checks=True)
    client.force_login(user)
    response = client.post(
        "/api/jobs/import-url",
        {"url": "https://careers.example/jobs/1"},
        format="json",
    )
    assert response.status_code == 403
