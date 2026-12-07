import json
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError

from resumes.parsers import MAX_FILE_BYTES, GeminiResumeParser, ResumeParseError


class Command(BaseCommand):
    help = "Parse a PDF or DOCX resume and print JSON Resume data without saving it."

    def add_arguments(self, parser):
        parser.add_argument("path", type=Path, help="Path to a PDF or DOCX resume")

    def handle(self, *args, **options):
        path: Path = options["path"]
        try:
            with path.open("rb") as resume_file:
                content = resume_file.read(MAX_FILE_BYTES + 1)
        except OSError:
            raise CommandError("unable to read the resume file") from None

        try:
            parsed = GeminiResumeParser().parse(path.name, content)
        except ResumeParseError as error:
            raise CommandError(str(error)) from None

        self.stdout.write(json.dumps(parsed.json_resume, ensure_ascii=False, indent=2))
