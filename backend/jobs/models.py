# backend/jobs/models.py
from django.conf import settings
from django.db import models
from pgvector.django import VectorField


class Company(models.Model):
    class Ats(models.TextChoices):
        GREENHOUSE = "greenhouse"
        ASHBY = "ashby"
        WORKABLE = "workable"

    name = models.CharField(max_length=200)
    ats_type = models.CharField(max_length=16, choices=Ats.choices)
    slug = models.CharField(max_length=200)
    active = models.BooleanField(default=True)

    class Meta:
        constraints = [  # noqa: RUF012
            models.UniqueConstraint(
                fields=["ats_type", "slug"],
                name="uniq_company_ats_slug",
            )
        ]

    def __str__(self):
        return f"{self.name} ({self.ats_type}:{self.slug})"


class Job(models.Model):
    class Status(models.TextChoices):
        OPEN = "open"
        CLOSED = "closed"

    class ApplyMethod(models.TextChoices):
        EASY_APPLY = "easy_apply"
        EXTERNAL_FORM = "external_form"
        EMAIL = "email"
        UNKNOWN = "unknown"

    source = models.CharField(max_length=32)
    external_id = models.CharField(max_length=255)
    company = models.ForeignKey(Company, null=True, blank=True, on_delete=models.SET_NULL)
    company_name = models.CharField(max_length=300, blank=True)
    title = models.CharField(max_length=500)
    description_fetched_at = models.DateTimeField(null=True, blank=True)
    location = models.CharField(max_length=500, blank=True)
    remote = models.BooleanField(default=False)
    url = models.URLField(max_length=1000)
    apply_url = models.URLField(max_length=1000)
    apply_method = models.CharField(max_length=16, choices=ApplyMethod.choices, default=ApplyMethod.UNKNOWN)
    description = models.TextField(blank=True)  # plain text; never render third-party HTML
    posted_at = models.DateTimeField(null=True, blank=True)
    fetched_at = models.DateTimeField()
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.OPEN)
    embedding = VectorField(dimensions=768, null=True, blank=True)  # Gemini text-embedding-004

    class Meta:
        constraints = [  # noqa: RUF012
            models.UniqueConstraint(
                fields=["source", "external_id"],
                name="uniq_job_source_external",
            )
        ]
        indexes = [  # noqa: RUF012
            models.Index(fields=["company", "status"]),
        ]

class Profile(models.Model):
    class RemotePref(models.TextChoices):
        ANY = "any"
        REMOTE_ONLY = "remote_only"
        ONSITE_ONLY = "onsite_only"

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    titles = models.JSONField(default=list, blank=True)
    locations = models.JSONField(default=list, blank=True)
    remote_pref = models.CharField(max_length=12, choices=RemotePref.choices, default=RemotePref.ANY)
    salary_floor = models.PositiveIntegerField(null=True, blank=True)
    blocklist = models.JSONField(default=list, blank=True)
    work_auth = models.CharField(max_length=100, blank=True)
    notice_period = models.CharField(max_length=50, blank=True)
    links = models.JSONField(default=dict, blank=True)
    score_threshold = models.PositiveSmallIntegerField(default=70)


class JobMatch(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    job = models.ForeignKey(Job, on_delete=models.CASCADE)
    embed_score = models.FloatField(null=True, blank=True)
    llm_score = models.PositiveSmallIntegerField(null=True, blank=True)
    matched_skills = models.JSONField(default=list, blank=True)
    gaps = models.JSONField(default=list, blank=True)
    rationale = models.TextField(blank=True)
    resume_version = models.PositiveIntegerField()
    scored_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [  # noqa: RUF012
            models.UniqueConstraint(
                fields=["user", "job", "resume_version"],
                name="uniq_jobmatch_user_job_resume",
            )
        ]


class Application(models.Model):
    class Status(models.TextChoices):
        INBOX = "inbox"
        APPROVED = "approved"
        READY = "ready"
        SUBMITTED_PENDING_CONFIRM = "submitted_pending_confirm"
        APPLIED = "applied"
        INTERVIEW = "interview"
        OFFER = "offer"
        REJECTED = "rejected"
        WITHDRAWN = "withdrawn"
        FAILED = "failed"
        DISMISSED = "dismissed"

    class TailoringStatus(models.TextChoices):
        NONE = "none"
        RUNNING = "running"
        DONE = "done"
        FAILED = "failed"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="applications",
    )
    job = models.ForeignKey(
        Job,
        on_delete=models.CASCADE,
        related_name="applications",
    )
    status = models.CharField(
        max_length=32,
        choices=Status.choices,
        default=Status.INBOX,
    )
    tailoring_status = models.CharField(
        max_length=8,
        choices=TailoringStatus.choices,
        default=TailoringStatus.NONE,
    )
    resume_version = models.PositiveIntegerField(null=True, blank=True)
    cover_letter = models.TextField(blank=True)
    notes = models.TextField(blank=True)
    approved_at = models.DateTimeField(null=True, blank=True)
    ready_at = models.DateTimeField(null=True, blank=True)
    applied_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [  # noqa: RUF012
            models.UniqueConstraint(
                fields=["user", "job"],
                name="uniq_application_user_job",
            )
        ]
        indexes = [  # noqa: RUF012
            models.Index(fields=["user", "status"]),
        ]

    def __str__(self):
        return f"{self.user_id} - {self.job.title} ({self.status})"


class ApplicationEvent(models.Model):
    class EventType(models.TextChoices):
        CREATED = "created"
        STATUS_CHANGED = "status_changed"
        APPLY_SESSION_CREATED = "apply_session_created"
        APPLY_SESSION_REVOKED = "apply_session_revoked"
        DEVICE_CREATED = "device_created"
        DEVICE_REVOKED = "device_revoked"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="application_events",
    )
    application = models.ForeignKey(
        Application,
        on_delete=models.CASCADE,
        related_name="events",
        null=True,
        blank=True,
    )
    event_type = models.CharField(
        max_length=32,
        choices=EventType.choices,
    )
    from_status = models.CharField(max_length=32, blank=True)
    to_status = models.CharField(max_length=32, blank=True)
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]  # noqa: RUF012
        indexes = [  # noqa: RUF012
            models.Index(fields=["user", "created_at"]),
            models.Index(fields=["application", "created_at"]),
        ]


class ScrapeLog(models.Model):
    kind = models.CharField(max_length=20)  # search | description
    at = models.DateTimeField(auto_now_add=True)


class BudgetLock(models.Model):
    day = models.DateField()
    kind = models.CharField(max_length=20)

    class Meta:
        constraints = [  # noqa: RUF012
            models.UniqueConstraint(
                fields=["day", "kind"],
                name="uniq_budgetlock_day_kind",
            )
        ]


class JobSearch(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending"
        RUNNING = "running"
        COMPLETED = "completed"
        FAILED = "failed"

    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="job_searches",
    )
    normalized_params = models.JSONField()
    status = models.CharField(
        max_length=10,
        choices=Status.choices,
        default=Status.PENDING,
    )
    result_job_ids = models.JSONField(default=list, blank=True)
    error = models.CharField(max_length=300, blank=True)
    uses_budget = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [  # noqa: RUF012
            models.Index(
                fields=["owner", "created_at"],
                name="jobs_jobsea_owner_i_2a4c92_idx",
            ),
        ]


class PerUserDailyQuota(models.Model):
    class Kind(models.TextChoices):
        EMBEDDING = "embedding"
        LLM_SCORE = "llm_score"
        TAILORING = "tailoring"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="daily_quotas",
    )
    day = models.DateField()
    kind = models.CharField(max_length=20, choices=Kind.choices)
    used = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = [  # noqa: RUF012
            models.UniqueConstraint(
                fields=["user", "day", "kind"],
                name="uniq_user_quota_day_kind",
            )
        ]
