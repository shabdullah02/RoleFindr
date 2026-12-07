import json

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError

from resumes.parsers import ParsedResume, ResumeParseError


def test_command_prints_parsed_json_without_saving(monkeypatch, tmp_path):
    seen = []

    class FakeParser:
        def parse(self, filename, content):
            seen.append((filename, content))
            return ParsedResume(
                text="Jane Doe",
                json_resume={"basics": {"name": "Jane Doe"}},
            )

    monkeypatch.setattr(
        "resumes.management.commands.parse_resume.GeminiResumeParser",
        FakeParser,
    )
    resume_path = tmp_path / "resume.docx"
    resume_path.write_bytes(b"synthetic file")

    from io import StringIO

    output = StringIO()
    call_command("parse_resume", str(resume_path), stdout=output)

    assert seen == [("resume.docx", b"synthetic file")]
    assert json.loads(output.getvalue()) == {"basics": {"name": "Jane Doe"}}


def test_command_exits_with_clear_error_on_gemini_timeout(monkeypatch, tmp_path):
    class TimeoutParser:
        def parse(self, filename, content):
            raise ResumeParseError("Gemini resume parsing timed out", retryable=True)

    monkeypatch.setattr(
        "resumes.management.commands.parse_resume.GeminiResumeParser",
        TimeoutParser,
    )
    resume_path = tmp_path / "resume.docx"
    resume_path.write_bytes(b"synthetic file")

    with pytest.raises(CommandError, match="Gemini resume parsing timed out"):
        call_command("parse_resume", str(resume_path))
