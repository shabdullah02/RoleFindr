from celery import shared_task

from jobs.services.search import run_search
from jobs.services.tailoring import run_tailoring


@shared_task
def run_search_task(search_id: int) -> None:
    run_search(search_id)


@shared_task
def tailor_application_task(application_id: int) -> int:
    return run_tailoring(application_id).pk
