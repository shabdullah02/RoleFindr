import pytest
from celery.exceptions import Retry

from resumes.parsers import ResumeParseError
from resumes.tasks import parse_resume_task


def test_task_retries_retryable_parser_errors(monkeypatch):
    retry_calls = []

    def fail(_upload_id):
        raise ResumeParseError("timeout", retryable=True)

    def retry(**kwargs):
        retry_calls.append(kwargs)
        return Retry("retry scheduled")

    monkeypatch.setattr("resumes.tasks.run_parse", fail)
    monkeypatch.setattr(parse_resume_task, "retry", retry)

    with pytest.raises(Retry) as exc:
        parse_resume_task.run(1)

    assert str(exc.value) == "retry scheduled"
    assert retry_calls[0]["exc"].retryable
    assert retry_calls[0]["countdown"] == 15


def test_task_does_not_retry_nonretryable_parser_errors(monkeypatch):
    def fail(_upload_id):
        raise ResumeParseError("HTTP 401")

    monkeypatch.setattr("resumes.tasks.run_parse", fail)

    with pytest.raises(ResumeParseError, match="HTTP 401"):
        parse_resume_task.run(1)
