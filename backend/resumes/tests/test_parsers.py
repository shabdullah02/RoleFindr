import pytest
import requests

from resumes.parsers import ResumeIQParser, ResumeParseError


class R:
    def __init__(self, status=200, body=None):
        self.status_code, self._body = status, body

    def json(self):
        if isinstance(self._body, Exception):
            raise self._body
        return self._body


def parser(resp=None, exc=None):
    def post(*a, **k):
        if exc:
            raise exc
        return resp
    return ResumeIQParser(base_url="http://iq/", api_key="k", post=post)


def test_parse_ok_and_normalizes():
    body = {"extracted_text": "Jane", "json_resume": {"basics": {"name": "Jane"}}}
    out = parser(R(200, body)).parse("cv.pdf", b"x")
    assert out.text == "Jane" and out.json_resume["basics"]["name"] == "Jane"
    assert out.json_resume["work"] == [] and out.json_resume["skills"] == []


def test_parse_request_contract():
    calls = []

    def post(url, **kwargs):
        calls.append((url, kwargs))
        return R(200, {
            "extracted_text": "Resume text",
            "json_resume": {"basics": {}},
        })

    ResumeIQParser(
        base_url="https://resumeiq.example/",
        api_key="test-key",
        post=post,
        timeout=30,
    ).parse("cv.pdf", b"pdf bytes")

    assert calls == [(
        "https://resumeiq.example/parse",
        {
            "headers": {"X-API-Key": "test-key"},
            "files": {"file": ("cv.pdf", b"pdf bytes")},
            "timeout": 30,
        },
    )]


def test_http_error_raises():
    with pytest.raises(ResumeParseError, match="401") as exc:
        parser(R(401, {})).parse("cv.pdf", b"x")
    assert not exc.value.retryable


def test_unreachable_raises():
    with pytest.raises(ResumeParseError, match="unreachable") as exc:
        parser(exc=requests.Timeout()).parse("cv.pdf", b"x")
    assert exc.value.retryable


def test_connection_error_is_not_retryable():
    with pytest.raises(ResumeParseError) as exc:
        parser(exc=requests.ConnectionError()).parse("cv.pdf", b"x")
    assert not exc.value.retryable


@pytest.mark.parametrize("status", [429, 500, 503, 599])
def test_rate_limit_and_server_errors_are_retryable(status):
    with pytest.raises(ResumeParseError) as exc:
        parser(R(status, {})).parse("cv.pdf", b"x")
    assert exc.value.retryable


@pytest.mark.parametrize("status", [400, 401, 403, 404, 499, 600])
def test_other_http_errors_are_not_retryable(status):
    with pytest.raises(ResumeParseError) as exc:
        parser(R(status, {})).parse("cv.pdf", b"x")
    assert not exc.value.retryable


def test_bad_shape_raises():
    with pytest.raises(ResumeParseError, match="shape"):
        parser(R(200, {"nope": 1})).parse("cv.pdf", b"x")


def test_extracted_text_must_be_a_string():
    with pytest.raises(ResumeParseError, match="unexpected shape"):
        parser(R(200, {"json_resume": {}, "extracted_text": None})).parse("cv.pdf", b"x")


def test_unconfigured_raises(monkeypatch):
    monkeypatch.delenv("RESUMEIQ_URL", raising=False)
    monkeypatch.delenv("RESUMEIQ_API_KEY", raising=False)
    with pytest.raises(ResumeParseError, match="not configured"):
        ResumeIQParser().parse("resume.pdf", b"test")
