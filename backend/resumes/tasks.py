from celery import shared_task

from resumes.parsers import ResumeParseError
from resumes.services import run_parse


@shared_task(bind=True, max_retries=3)
def parse_resume_task(self, upload_id):
    try:
        return run_parse(upload_id)
    except ResumeParseError as exc:
        if not exc.retryable:
            raise
        countdown = min(15 * (2**self.request.retries), 120)
        raise self.retry(exc=exc, countdown=countdown) from exc
