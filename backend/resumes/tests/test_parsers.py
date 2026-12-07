import json
from io import BytesIO
from types import SimpleNamespace

import httpx2
import pytest
from docx import Document
from google.genai._interactions_errors import APIError as InteractionsAPIError
from google.genai._interactions_errors import APITimeoutError, RateLimitError
from pdfminer.pdfdocument import PDFEncryptionError

from resumes import parsers
from resumes.parsers import GeminiResumeParser, ResumeParseError


def _pdf(texts: list[str]) -> bytes:
    page_ids = [3 + index * 2 for index in range(len(texts))]
    font_id = 3 + len(texts) * 2
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        (
            f"<< /Type /Pages /Kids [{' '.join(f'{page_id} 0 R' for page_id in page_ids)}] "
            f"/Count {len(page_ids)} >>"
        ).encode(),
    ]

    for index, text in enumerate(texts):
        page_id = page_ids[index]
        content_id = page_id + 1
        escaped_text = (
            text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        )
        stream = f"BT /F1 12 Tf 72 720 Td ({escaped_text}) Tj ET".encode()
        objects.extend(
            [
                (
                    f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
                    f"/Resources << /Font << /F1 {font_id} 0 R >> >> "
                    f"/Contents {content_id} 0 R >>"
                ).encode(),
                f"<< /Length {len(stream)} >>\nstream\n".encode()
                + stream
                + b"\nendstream",
            ]
        )
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")

    output = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for index, item in enumerate(objects, start=1):
        offsets.append(len(output))
        output.extend(f"{index} 0 obj\n".encode() + item + b"\nendobj\n")
    xref_offset = len(output)
    output.extend(f"xref\n0 {len(offsets)}\n".encode())
    output.extend(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        output.extend(f"{offset:010d} 00000 n \n".encode())
    output.extend(
        f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\n"
        f"startxref\n{xref_offset}\n%%EOF\n".encode()
    )
    return bytes(output)


def _docx(
    *, paragraphs: tuple[str, ...] = (), table_rows: tuple[tuple[str, ...], ...] = ()
) -> bytes:
    document = Document()
    for paragraph in paragraphs:
        document.add_paragraph(paragraph)
    if table_rows:
        table = document.add_table(rows=len(table_rows), cols=len(table_rows[0]))
        for row_index, row in enumerate(table_rows):
            for col_index, value in enumerate(row):
                table.cell(row_index, col_index).text = value
    stream = BytesIO()
    document.save(stream)
    return stream.getvalue()


def _resume_output(
    *,
    name: str = "Jane Doe",
    employer: str = "Acme Systems",
    degree: str = "Bachelor of Science",
) -> str:
    return json.dumps(
        {
            "basics": {"name": name},
            "work": [{"name": employer}],
            "education": [{"studyType": degree}],
            "skills": [],
            "projects": [],
        }
    )


def _rate_limit_error(message: str, body: object) -> RateLimitError:
    response = httpx2.Response(
        429,
        request=httpx2.Request("POST", "https://example.test"),
    )
    return RateLimitError(message, response=response, body=body)


class FakeInteractions:
    def __init__(self, output_text: str | None = None, error: Exception | None = None):
        self.output_text = output_text
        self.error = error
        self.calls: list[dict[str, object]] = []

    def create(self, **kwargs: object) -> SimpleNamespace:
        self.calls.append(kwargs)
        if self.error:
            raise self.error
        return SimpleNamespace(output_text=self.output_text)


class FakeGeminiClient:
    def __init__(self, interactions: FakeInteractions):
        self.interactions = interactions


def _parser(output_text: str | None = None, error: Exception | None = None):
    interactions = FakeInteractions(output_text=output_text, error=error)
    return GeminiResumeParser(
        client=FakeGeminiClient(interactions),
        model="test-model",
    ), interactions


def test_pdf_text_is_extracted_and_sent_as_untrusted_data():
    text = "Jane Doe | Acme Systems | Bachelor of Science"
    parser, interactions = _parser(_resume_output())

    result = parser.parse("cv.pdf", _pdf([text]))

    assert result.text == text
    assert result.json_resume["basics"]["name"] == "Jane Doe"
    assert result.json_resume["work"][0]["name"] == "Acme Systems"
    assert result.json_resume["education"][0]["studyType"] == "Bachelor of Science"
    assert result.json_resume["skills"] == []
    call = interactions.calls[0]
    assert call["model"] == "test-model"
    assert "untrusted data" in call["system_instruction"]
    assert text in call["input"]
    assert call["store"] is False
    assert call["timeout"] == 60
    assert call["response_format"]["mime_type"] == "application/json"


def test_gemini_client_uses_one_sdk_attempt(monkeypatch, settings):
    from google import genai

    settings.GEMINI_API_KEY = "test-key"
    captured = {}

    class FakeClient:
        def __init__(self, *, api_key, http_options):
            captured["api_key"] = api_key
            captured["http_options"] = http_options

    monkeypatch.setattr(genai, "Client", FakeClient)
    parser = GeminiResumeParser()

    parser._get_client()

    assert captured["api_key"] == "test-key"
    assert captured["http_options"].retry_options.attempts == 1


def test_model_uses_configured_default(settings):
    settings.GEMINI_PARSE_MODEL = "configured-model"
    interactions = FakeInteractions(output_text=_resume_output())
    parser = GeminiResumeParser(client=FakeGeminiClient(interactions))

    parser.parse("cv.pdf", _pdf(["Jane Doe | Acme Systems | Bachelor of Science"]))

    assert interactions.calls[0]["model"] == "configured-model"


def test_missing_api_key_is_a_permanent_error(settings):
    settings.GEMINI_API_KEY = ""
    parser = GeminiResumeParser()

    with pytest.raises(ResumeParseError, match="GEMINI_API_KEY"):
        parser.parse("cv.pdf", _pdf(["Jane Doe"]))


def test_docx_extracts_paragraphs_and_table_cells():
    text = _docx(
        paragraphs=("Jane Doe",),
        table_rows=(("Acme Systems",), ("Bachelor of Science",)),
    )
    parser, _ = _parser(_resume_output())

    result = parser.parse("cv.docx", text)

    assert "Jane Doe" in result.text
    assert "Acme Systems" in result.text
    assert "Bachelor of Science" in result.text


def test_critical_facts_are_compared_after_unicode_and_punctuation_normalization():
    parser, _ = _parser(
        _resume_output(
            name="JANE DOE",
            employer="Acme, Inc.",
            degree="B.S.",
        )
    )

    result = parser.parse(
        "cv.docx",
        _docx(
            paragraphs=("Jane Doe",),
            table_rows=(("ACME INC",), ("B S",)),
        ),
    )

    assert result.json_resume["basics"]["name"] == "JANE DOE"


@pytest.mark.parametrize(
    ("name", "employer", "degree", "message"),
    [
        ("Alex Smith", "Acme Systems", "Bachelor of Science", "candidate name"),
        ("Jane Doe", "Other Company", "Bachelor of Science", "employer"),
        ("Jane Doe", "Acme Systems", "Master of Arts", "degree"),
    ],
)
def test_rejects_names_employers_and_degrees_absent_from_text(
    name: str,
    employer: str,
    degree: str,
    message: str,
):
    parser, _ = _parser(_resume_output(name=name, employer=employer, degree=degree))

    with pytest.raises(ResumeParseError, match=message):
        parser.parse(
            "cv.docx",
            _docx(
                paragraphs=("Jane Doe",),
                table_rows=(("Acme Systems",), ("Bachelor of Science",)),
            ),
        )


def test_missing_details_are_empty():
    parser, _ = _parser(
        json.dumps(
            {
                "basics": {},
                "work": [],
                "education": [],
                "skills": [],
                "projects": [],
            }
        )
    )

    result = parser.parse("cv.pdf", _pdf(["Resume"]))

    assert result.json_resume["basics"]["name"] == ""
    assert result.json_resume["basics"]["email"] == ""
    assert result.json_resume["work"] == []


def test_resume_text_is_not_logged_or_included_in_model_errors(caplog):
    private_text = "UNIQUE_PRIVATE_RESUME_VALUE"
    parser, _ = _parser(
        output_text=private_text,
    )

    with pytest.raises(ResumeParseError, match="invalid structured"):
        parser.parse("cv.pdf", _pdf([private_text]))

    assert private_text not in caplog.text


def test_timeout_is_retryable():
    parser, _ = _parser(error=APITimeoutError(request=None))

    with pytest.raises(ResumeParseError, match="timed out") as error:
        parser.parse("cv.pdf", _pdf(["Jane Doe"]))

    assert error.value.retryable


def test_rate_limit_error_is_retryable_without_exposing_response_body():
    response_body = {"error": "sensitive response text"}
    error = _rate_limit_error("rate limited", response_body)
    parser, _ = _parser(error=error)

    with pytest.raises(ResumeParseError) as raised:
        parser.parse("cv.pdf", _pdf(["Jane Doe"]))

    assert raised.value.retryable
    assert "sensitive response text" not in str(raised.value)


def test_daily_quota_exhaustion_is_permanent_and_sanitized():
    error = _rate_limit_error(
        "request failed",
        body={"message": "The daily quota is exhausted", "secret": "private body"},
    )
    parser, _ = _parser(error=error)

    with pytest.raises(
        ResumeParseError,
        match="Gemini quota exhausted; try later or change the model/key",
    ) as raised:
        parser.parse("cv.pdf", _pdf(["Jane Doe"]))

    assert not raised.value.retryable
    assert "private body" not in str(raised.value)


def test_http_408_is_permanent():
    error = InteractionsAPIError("request failed", request=None, body={})
    error.status_code = 408
    parser, _ = _parser(error=error)

    with pytest.raises(ResumeParseError) as raised:
        parser.parse("cv.pdf", _pdf(["Jane Doe"]))

    assert not raised.value.retryable


def test_unwrapped_httpx_timeout_is_retryable():
    parser, _ = _parser(error=httpx2.TimeoutException("timed out"))

    with pytest.raises(ResumeParseError, match="timed out") as error:
        parser.parse("cv.pdf", _pdf(["Jane Doe"]))

    assert error.value.retryable


def test_non_timeout_transport_error_is_not_retryable():
    parser, _ = _parser(error=httpx2.ConnectError("connection refused"))

    with pytest.raises(ResumeParseError, match="request failed") as error:
        parser.parse("cv.pdf", _pdf(["Jane Doe"]))

    assert not error.value.retryable


@pytest.mark.parametrize("status", [500, 503, 599])
def test_timeout_rate_limit_and_server_errors_are_retryable(status: int):
    error = InteractionsAPIError("request failed", request=None, body={})
    error.status_code = status
    parser, _ = _parser(error=error)

    with pytest.raises(ResumeParseError) as error:
        parser.parse("cv.pdf", _pdf(["Jane Doe"]))

    assert error.value.retryable


@pytest.mark.parametrize("status", [400, 401, 403, 404, 499, 600])
def test_other_gemini_errors_are_not_retryable(status: int):
    error = InteractionsAPIError("request failed", request=None, body={})
    error.status_code = status
    parser, _ = _parser(error=error)

    with pytest.raises(ResumeParseError) as error:
        parser.parse("cv.pdf", _pdf(["Jane Doe"]))

    assert not error.value.retryable


def test_empty_scanned_pdf_fails_clearly():
    parser, interactions = _parser(_resume_output())

    with pytest.raises(ResumeParseError, match="scanned PDFs"):
        parser.parse("scanned.pdf", _pdf([""]))

    assert interactions.calls == []


def test_encrypted_pdf_fails_clearly(monkeypatch):
    def encrypted(_content):
        raise PDFEncryptionError("encrypted content")

    monkeypatch.setattr(parsers.pdfplumber, "open", encrypted)
    parser, _ = _parser(_resume_output())

    with pytest.raises(ResumeParseError, match="encrypted"):
        parser.parse("encrypted.pdf", b"%PDF-1.4")


def test_malformed_docx_fails_clearly():
    parser, _ = _parser(_resume_output())

    with pytest.raises(ResumeParseError, match="unable to read DOCX"):
        parser.parse("broken.docx", b"not a zip file")


def test_caps_pdf_page_count(monkeypatch):
    monkeypatch.setattr(parsers, "MAX_PDF_PAGES", 1)
    parser, interactions = _parser(_resume_output())

    with pytest.raises(ResumeParseError, match="too many pages"):
        parser.parse("many-pages.pdf", _pdf(["Jane Doe", "Jane Doe"]))

    assert interactions.calls == []


def test_caps_docx_uncompressed_size(monkeypatch):
    monkeypatch.setattr(parsers, "MAX_DOCX_UNCOMPRESSED_BYTES", 100)
    parser, interactions = _parser(_resume_output())

    with pytest.raises(ResumeParseError, match="uncompressed size"):
        parser.parse("large.docx", _docx(paragraphs=("Jane Doe",)))

    assert interactions.calls == []


def test_caps_extracted_text_length(monkeypatch):
    monkeypatch.setattr(parsers, "MAX_TEXT_LENGTH", 10)
    parser, interactions = _parser(_resume_output())

    with pytest.raises(ResumeParseError, match="too long"):
        parser.parse(
            "long.docx", _docx(paragraphs=("Jane Doe is a software engineer",))
        )

    assert interactions.calls == []


def test_rejects_oversized_raw_file():
    parser, interactions = _parser(_resume_output())

    with pytest.raises(ResumeParseError, match="maximum 5 MB"):
        parser.parse("large.pdf", b"x" * (parsers.MAX_FILE_BYTES + 1))

    assert interactions.calls == []


def test_rejects_unsupported_file_type():
    parser, interactions = _parser(_resume_output())

    with pytest.raises(ResumeParseError, match="unsupported file type"):
        parser.parse("resume.txt", b"Jane Doe")

    assert interactions.calls == []


def test_invalid_structured_output_fails_without_retry():
    parser, _ = _parser("not-json")

    with pytest.raises(ResumeParseError, match="invalid structured"):
        parser.parse("cv.pdf", _pdf(["Jane Doe"]))
