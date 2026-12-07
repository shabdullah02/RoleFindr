# ADR 0005: In-process resume parser

- Status: Accepted
- Date: 2026-12-01
- Supersedes: ResumeIQ parsing decisions in ADR 0001 and
  [the ResumeIQ parse contract](../resumeiq-parse-contract.md)

## Context

Resume uploads currently depend on a separately hosted ResumeIQ `/parse`
service. This adds a service URL and API key to deployment configuration and
puts file extraction outside the existing backend. The backend already uses
Gemini and has a `ResumeParser` interface, asynchronous upload flow, review
step, and `MasterResume` persistence boundary.

## Decision

Implement `GeminiResumeParser` behind `ResumeParser`. Extract text locally from
PDF with pdfplumber and DOCX with python-docx, including DOCX table cells. Send
only the extracted text to Gemini using schema-constrained JSON output, the
configured `GEMINI_API_KEY`, and `GEMINI_PARSE_MODEL`. The default model
is `gemini-4-hydrogen`, listed by Google's model documentation as a stable
model with structured-output support as of 2026-12-01:
[model details](https://aistudio.google.com/docs/models/gemini-4-hydrogen),
[structured output](https://aistudio.google.com/docs/structured-output).

Resume text is untrusted input. The extraction prompt explicitly treats it as
data, and the parser validates the JSON structure and rejects candidate names,
employers, or degrees absent from the source text after Unicode and
punctuation/whitespace normalization. Missing facts remain empty. Resume text
and model responses must never be logged. Gemini interactions are sent with
response storage disabled.

Parsing is bounded to 5 MiB input, 30 PDF pages, 20 MiB uncompressed DOCX data,
10,000 DOCX archive entries, and 100,000 extracted characters. Encrypted,
unreadable, damaged, scanned/no-selectable-text, and unsupported files fail
with a clear permanent error; no OCR is attempted. Only request timeouts,
HTTP 429 and HTTP 5xx are retryable, using the existing Celery retry
schedule. Upload, polling, review, and MasterResume flows remain unchanged.

Add `python manage.py parse_resume <path>` for local inspection. It prints
JSON Resume data and does not persist the file or parsed result.

## Consequences

- Remove `RESUMEIQ_URL`, `RESUMEIQ_API_KEY`, and `ResumeIQParser`.
- The existing Gemini API key is used for parsing; the model is configurable
  with `GEMINI_PARSE_MODEL`.
- Resume text is sent to Google Gemini after local extraction. Apply the
  project's Gemini data-handling and retention requirements to this use.
- Install pdfplumber 0.11.11 (MIT) and python-docx 1.2.0 (MIT), with their
  runtime dependencies documented in the implementation change.
- Extraction is text-only; scanned PDFs require a text-based PDF or DOCX.
- `docs/resumeiq-parse-contract.md` is retained as historical documentation
  and is superseded by this ADR.
