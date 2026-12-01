import hashlib
import http.client
import ipaddress
import json
import re
import socket
import ssl
import threading
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from urllib.parse import quote, urljoin, urlsplit, urlunsplit

from bs4 import BeautifulSoup
from django.conf import settings
from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime

from jobs.models import Job, Profile
from jobs.services import budget
from jobs.services.scoring import score_jobs_for_user
from resumes.models import MasterResume

REDIRECT_STATUSES = {301, 302, 303, 307, 308}
LINKEDIN_HOSTS = {"linkedin.com", "www.linkedin.com"}
LINKEDIN_JOB_ID = re.compile(r"/jobs/view/(\d+)(?:/|$)", re.IGNORECASE)
_DNS_SLOTS = threading.BoundedSemaphore(4)


class JobImportError(Exception):
    def __init__(self, detail: str, status_code: int = 400):
        super().__init__(detail)
        self.detail = detail
        self.status_code = status_code


class LinkedInDescriptionBudgetExceeded(JobImportError):
    def __init__(self):
        super().__init__("the platform's daily LinkedIn description limit is used up", 429)


@dataclass(frozen=True)
class ValidatedTarget:
    url: str
    scheme: str
    host: str
    port: int
    path: str
    family: int
    socktype: int
    proto: int
    sockaddr: tuple


@dataclass(frozen=True)
class JobPage:
    url: str
    html: str
    target: ValidatedTarget


@dataclass(frozen=True)
class PageResponse:
    status: int
    headers: dict[str, str]
    body: bytes


def _system_resolve(host: str, port: int, timeout: float):
    if not _DNS_SLOTS.acquire(blocking=False):
        raise JobImportError("host resolution capacity is temporarily unavailable", 503)

    result = {}
    completed = threading.Event()

    def lookup():
        try:
            result["addresses"] = socket.getaddrinfo(
                host,
                port,
                type=socket.SOCK_STREAM,
            )
        except OSError as exc:
            result["error"] = exc
        finally:
            _DNS_SLOTS.release()
            completed.set()

    thread = threading.Thread(target=lookup, daemon=True)
    try:
        thread.start()
    except RuntimeError as exc:
        _DNS_SLOTS.release()
        raise JobImportError("host resolution could not be started", 503) from exc
    if not completed.wait(timeout):
        raise JobImportError("the job page host lookup timed out", 504)
    if "error" in result:
        raise result["error"]
    return result["addresses"]


def _resolve_target(
    url: str,
    resolver=None,
    timeout: float | None = None,
) -> ValidatedTarget:
    if not isinstance(url, str) or not url or len(url) > 2048:
        raise JobImportError("provide a valid job page URL")
    if "\\" in url or any(
        ord(char) < 32 or ord(char) == 127 or char.isspace() for char in url
    ):
        raise JobImportError("the job page URL contains invalid characters")

    try:
        parsed = urlsplit(url)
        scheme = parsed.scheme.lower()
        if scheme not in {"http", "https"}:
            raise JobImportError("only http and https job page URLs are allowed")
        if not parsed.hostname or parsed.username is not None or parsed.password is not None:
            raise JobImportError("the job page URL must have a hostname and no credentials")
        host = parsed.hostname.rstrip(".").encode("idna").decode("ascii").lower()
        if "%" in host or host == "localhost" or host.endswith((".localhost", ".local")):
            raise JobImportError("private and local job page addresses are not allowed")
        default_port = 443 if scheme == "https" else 80
        port = parsed.port or default_port
    except (UnicodeError, ValueError) as exc:
        raise JobImportError("the job page URL is malformed") from exc

    if port != default_port:
        raise JobImportError("job page URLs must use the standard HTTP or HTTPS port")

    try:
        if resolver is not None:
            addresses = resolver(host, port, type=socket.SOCK_STREAM)
        else:
            resolution_timeout = min(
                timeout or getattr(settings, "JOB_IMPORT_TIMEOUT_SECONDS", 10),
                30,
            )
            try:
                address = ipaddress.ip_address(host)
            except ValueError:
                addresses = _system_resolve(host, port, resolution_timeout)
            else:
                sockaddr = (
                    (str(address), port, 0, 0)
                    if address.version == 6
                    else (str(address), port)
                )
                family = socket.AF_INET6 if address.version == 6 else socket.AF_INET
                addresses = [
                    (family, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", sockaddr)
                ]
    except (OSError, socket.gaierror) as exc:
        raise JobImportError("the job page host could not be resolved", 502) from exc
    if not addresses:
        raise JobImportError("the job page host has no usable address", 502)

    validated = []
    for family, socktype, proto, _canonname, sockaddr in addresses:
        try:
            address = ipaddress.ip_address(sockaddr[0].split("%", 1)[0])
        except (ValueError, AttributeError, IndexError) as exc:
            raise JobImportError("the job page host resolved to an invalid address", 400) from exc
        if not _is_public_address(address):
            raise JobImportError("private, loopback, and link-local addresses are not allowed")
        if socktype != socket.SOCK_STREAM:
            continue
        validated.append((family, socktype, proto, sockaddr))

    if not validated:
        raise JobImportError("the job page host has no usable address", 502)

    path = quote(parsed.path or "/", safe="/%:@!$&'()*+,;=-._~")
    if parsed.query:
        path += "?" + quote(parsed.query, safe="/?%:@!$&'()*+,;=-._~")
    canonical_url = urlunsplit((scheme, parsed.netloc, parsed.path, parsed.query, ""))
    family, socktype, proto, sockaddr = validated[0]
    return ValidatedTarget(
        url=canonical_url,
        scheme=scheme,
        host=host,
        port=port,
        path=path,
        family=family,
        socktype=socktype,
        proto=proto,
        sockaddr=sockaddr,
    )


def _is_linkedin(host: str) -> bool:
    return host in LINKEDIN_HOSTS or host.endswith(".linkedin.com")


def _is_public_address(address: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped:
        address = address.ipv4_mapped
    return (
        address.is_global
        and not address.is_private
        and not address.is_loopback
        and not address.is_link_local
        and not address.is_multicast
        and not address.is_unspecified
        and not address.is_reserved
    )


def _open_pinned_socket(target: ValidatedTarget, timeout: float):
    sock = socket.socket(target.family, target.socktype, target.proto)
    sock.settimeout(timeout)
    try:
        sock.connect(target.sockaddr)
    except Exception:
        sock.close()
        raise
    return sock


class _PinnedHTTPConnection(http.client.HTTPConnection):
    def __init__(self, target: ValidatedTarget, timeout: float):
        super().__init__(target.host, target.port, timeout=timeout)
        self.target = target

    def connect(self):
        self.sock = _open_pinned_socket(self.target, self.timeout)


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, target: ValidatedTarget, timeout: float):
        super().__init__(
            target.host,
            target.port,
            timeout=timeout,
            context=ssl.create_default_context(),
        )
        self.target = target

    def connect(self):
        raw_socket = _open_pinned_socket(self.target, self.timeout)
        try:
            self.sock = self._context.wrap_socket(
                raw_socket,
                server_hostname=self.target.host,
            )
        except Exception:
            raw_socket.close()
            raise


def _interrupt_connection(connection):
    sock = connection.sock
    if sock is not None:
        try:
            sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        sock.close()


def _request_target(
    target: ValidatedTarget,
    timeout: float,
    max_bytes: int,
) -> PageResponse:
    connection_class = (
        _PinnedHTTPSConnection if target.scheme == "https" else _PinnedHTTPConnection
    )
    connection = connection_class(target, timeout)
    timer = threading.Timer(timeout, _interrupt_connection, args=(connection,))
    timer.daemon = True
    timer.start()
    try:
        connection.request(
            "GET",
            target.path,
            headers={
                "Accept": "text/html,application/xhtml+xml",
                "Accept-Encoding": "identity",
                "Connection": "close",
                "Host": f"[{target.host}]" if ":" in target.host else target.host,
                "User-Agent": "RoleFindr job importer",
            },
        )
        response = connection.getresponse()
        headers = {key.lower(): value for key, value in response.getheaders()}
        if headers.get("content-encoding", "identity").lower() not in {"", "identity"}:
            raise JobImportError("compressed job pages are not supported", 422)
        content_length = headers.get("content-length")
        if content_length:
            try:
                if int(content_length) > max_bytes:
                    raise JobImportError("the job page exceeds the allowed size", 413)
            except ValueError as exc:
                raise JobImportError("the job page has an invalid content length", 502) from exc
        body = response.read(max_bytes + 1)
        if len(body) > max_bytes:
            raise JobImportError("the job page exceeds the allowed size", 413)
        return PageResponse(response.status, headers, body)
    except JobImportError:
        raise
    except TimeoutError as exc:
        raise JobImportError("fetching the job page timed out", 504) from exc
    except (OSError, http.client.HTTPException) as exc:
        raise JobImportError("the job page could not be fetched", 502) from exc
    finally:
        timer.cancel()
        connection.close()


def fetch_job_page(
    url: str,
    *,
    before_request=None,
    resolver=None,
    requester=None,
    initial_target: ValidatedTarget | None = None,
    timeout: float | None = None,
) -> JobPage:
    max_bytes = min(max(getattr(settings, "JOB_IMPORT_MAX_BYTES", 1_000_000), 1), 2_000_000)
    timeout = min(
        getattr(settings, "JOB_IMPORT_TIMEOUT_SECONDS", 10)
        if timeout is None
        else timeout,
        30,
    )
    if timeout <= 0:
        raise JobImportError("fetching the job page timed out", 504)
    max_redirects = min(max(getattr(settings, "JOB_IMPORT_MAX_REDIRECTS", 3), 0), 5)
    current_url = url
    target = initial_target
    redirects = 0
    linkedin_budget_spent = False
    start = time.monotonic()

    while True:
        if target is None:
            remaining = timeout - (time.monotonic() - start)
            if remaining <= 0:
                raise JobImportError("fetching the job page timed out", 504)
            target = _resolve_target(
                current_url,
                resolver=resolver,
                timeout=remaining,
            )
        current_url = target.url
        if _is_linkedin(target.host) and not linkedin_budget_spent:
            if before_request is not None:
                before_request()
            linkedin_budget_spent = True

        remaining = timeout - (time.monotonic() - start)
        if remaining <= 0:
            raise JobImportError("fetching the job page timed out", 504)
        request = requester or _request_target
        try:
            response = request(target, remaining, max_bytes)
        except TimeoutError as exc:
            raise JobImportError("fetching the job page timed out", 504) from exc
        except (OSError, http.client.HTTPException) as exc:
            raise JobImportError("the job page could not be fetched", 502) from exc
        if len(response.body) > max_bytes:
            raise JobImportError("the job page exceeds the allowed size", 413)

        if response.status in REDIRECT_STATUSES:
            location = response.headers.get("location")
            if not location:
                raise JobImportError("the job page returned an invalid redirect", 502)
            if redirects >= max_redirects:
                raise JobImportError("the job page redirected too many times", 502)
            current_url = urljoin(current_url, location)
            redirects += 1
            target = None
            continue
        if response.status != 200:
            raise JobImportError(
                f"the job page returned HTTP {response.status}",
                502 if response.status >= 500 else 422,
            )
        content_type = response.headers.get("content-type", "").split(";", 1)[0].lower()
        if content_type and content_type not in {"text/html", "application/xhtml+xml"}:
            raise JobImportError("the URL did not return an HTML job page", 422)
        return JobPage(
            current_url,
            response.body.decode("utf-8", errors="replace"),
            target,
        )


def _plain_text(value) -> str:
    if not isinstance(value, str):
        return ""
    soup = BeautifulSoup(value, "html.parser")
    for node in soup(["script", "style", "noscript", "template", "svg"]):
        node.decompose()
    return re.sub(r"\s+", " ", soup.get_text(" ", strip=True)).strip()


def _jsonld_job_posting(soup):
    def find_job(value):
        if isinstance(value, list):
            for item in value:
                found = find_job(item)
                if found:
                    return found
        elif isinstance(value, dict):
            kinds = value.get("@type", [])
            if isinstance(kinds, str):
                kinds = [kinds]
            if "JobPosting" in kinds:
                return value
            for key in ("@graph", "mainEntity", "itemListElement"):
                found = find_job(value.get(key))
                if found:
                    return found
        return None

    for script in soup.select('script[type="application/ld+json"]'):
        try:
            found = find_job(json.loads(script.string or script.get_text()))
        except (json.JSONDecodeError, TypeError):
            continue
        if found:
            return found
    return {}


def _meta_content(soup, *selectors) -> str:
    for selector in selectors:
        node = soup.select_one(selector)
        if node and node.get("content"):
            return node["content"]
    return ""


def _location_text(value) -> str:
    if isinstance(value, list):
        return ", ".join(filter(None, (_location_text(item) for item in value)))
    if not isinstance(value, dict):
        return _plain_text(str(value)) if value else ""
    address = value.get("address", value)
    if isinstance(address, str):
        return _plain_text(address)
    if not isinstance(address, dict):
        return ""
    return ", ".join(
        part
        for part in (
            _plain_text(address.get("addressLocality", "")),
            _plain_text(address.get("addressRegion", "")),
            _plain_text(address.get("addressCountry", "")),
        )
        if part
    )


def parse_job_page(page: JobPage) -> dict:
    soup = BeautifulSoup(page.html, "html.parser")
    posting = _jsonld_job_posting(soup)
    title = _plain_text(posting.get("title", "")) or _plain_text(
        _meta_content(soup, 'meta[property="og:title"]', "meta[name='title']")
    )
    if not title and soup.title:
        title = _plain_text(soup.title.get_text())

    description = _plain_text(posting.get("description", ""))
    if not description:
        description = _plain_text(
            _meta_content(
                soup,
                'meta[property="og:description"]',
                'meta[name="description"]',
            )
        )
    if not description:
        main = soup.select_one("main, article")
        if main:
            for node in main(["script", "style", "noscript", "template", "svg"]):
                node.decompose()
            description = _plain_text(main.get_text(" ", strip=True))

    organization = posting.get("hiringOrganization")
    if isinstance(organization, list):
        organization = organization[0] if organization else {}
    company = (
        _plain_text(organization.get("name", ""))
        if isinstance(organization, dict)
        else ""
    ) or _plain_text(_meta_content(soup, 'meta[property="og:site_name"]'))
    location = _location_text(posting.get("jobLocation", ""))
    remote = "TELECOMMUTE" in str(posting.get("jobLocationType", "")).upper()

    if not title or not description:
        raise JobImportError("the page did not contain a job title and description", 422)

    posted_at = None
    date_posted = posting.get("datePosted")
    if isinstance(date_posted, str):
        posted_at = parse_datetime(date_posted)
        if posted_at is None:
            parsed_date = parse_date(date_posted)
            if parsed_date is not None:
                posted_at = datetime.combine(parsed_date, datetime.min.time(), tzinfo=UTC)
        elif timezone.is_naive(posted_at):
            posted_at = timezone.make_aware(posted_at)

    return {
        "title": title[:500],
        "company_name": company[:300],
        "location": location[:500],
        "remote": remote,
        "description": description[:20_000],
        "posted_at": posted_at,
    }


def _job_identity(url: str, host: str) -> tuple[str, str]:
    parsed = urlsplit(url)
    linkedin = _is_linkedin(host)
    source = "linkedin" if linkedin else "user_import"
    if linkedin:
        match = LINKEDIN_JOB_ID.search(parsed.path)
        if match:
            return source, match.group(1)

    netloc = host
    if parsed.port:
        netloc = f"{host}:{parsed.port}"
    canonical = urlunsplit(
        (parsed.scheme.lower(), netloc, parsed.path or "/", parsed.query, "")
    )
    return source, hashlib.sha256(canonical.encode()).hexdigest()


def import_job_url(user, url: str, *, scorer=None) -> tuple[Job, list[dict]]:
    resume = MasterResume.objects.filter(user=user).order_by("-version").first()
    if resume is None:
        raise JobImportError("save your resume before importing a job URL", 400)
    timeout = min(max(getattr(settings, "JOB_IMPORT_TIMEOUT_SECONDS", 10), 1), 30)
    fetch_started = time.monotonic()
    target = _resolve_target(url, timeout=timeout)
    source, external_id = _job_identity(target.url, target.host)
    cached = Job.objects.filter(source=source, external_id=external_id).first()

    if cached is not None and cached.description and cached.status == Job.Status.OPEN:
        job = cached
    else:
        remaining = timeout - (time.monotonic() - fetch_started)
        if remaining <= 0:
            raise JobImportError("fetching the job page timed out", 504)

        def reserve_linkedin_description():
            if not budget.consume("description"):
                raise LinkedInDescriptionBudgetExceeded

        page = fetch_job_page(
            url,
            before_request=reserve_linkedin_description,
            initial_target=target,
            timeout=remaining,
        )
        fields = parse_job_page(page)
        if len(page.url) > 1000:
            raise JobImportError("the final job page URL is too long", 422)
        source, external_id = _job_identity(page.url, page.target.host)
        job, _created = Job.objects.update_or_create(
            source=source,
            external_id=external_id,
            defaults={
                **fields,
                "url": page.url,
                "apply_url": page.url,
                "fetched_at": timezone.now(),
                "description_fetched_at": timezone.now(),
                "status": Job.Status.OPEN,
            },
        )

    profile, _ = Profile.objects.get_or_create(user=user)
    matches = (scorer or score_jobs_for_user)(
        user,
        resume.json_resume,
        resume.version,
        profile=profile,
        job_ids=[job.id],
    )
    return job, matches
