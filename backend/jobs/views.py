from datetime import UTC, datetime, time, timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from rest_framework import serializers
from rest_framework.authentication import SessionAuthentication
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from jobs.models import (
    Application,
    ApplicationEvent,
    Job,
    JobMatch,
    JobSearch,
    PerUserDailyQuota,
    Profile,
)
from jobs.services.import_url import JobImportError, import_job_url
from jobs.services.quota import QuotaExceeded, limit_for
from jobs.services.search import SearchRejected, searches_used_today, start_search
from jobs.tasks import run_search_task, tailor_application_task
from resumes.models import MasterResume, TailoredResume


class SearchRequest(serializers.Serializer):
    query = serializers.CharField(required=False, max_length=100)
    location = serializers.CharField(required=False, max_length=100)
    remote_pref = serializers.ChoiceField(
        required=False,
        choices=Profile.RemotePref.values,
    )
    titles = serializers.ListField(
        required=False,
        max_length=10,
        child=serializers.CharField(max_length=100),
    )
    blocklist = serializers.ListField(
        required=False,
        max_length=50,
        child=serializers.CharField(max_length=100),
    )


class SearchCreateView(APIView):
    authentication_classes = [SessionAuthentication]  # noqa: RUF012
    permission_classes = [IsAuthenticated]  # noqa: RUF012

    def get(self, request):
        searches = JobSearch.objects.filter(
            owner=request.user,
        ).order_by("-created_at", "-pk")
        return Response([
            {
                "id": search.id,
                "status": search.status,
                "error": search.error,
                "created_at": search.created_at,
                "result_count": len(search.result_job_ids or []),
            }
            for search in searches
        ])

    def post(self, request):
        body = SearchRequest(data=request.data)
        body.is_valid(raise_exception=True)
        try:
            search = start_search(request.user, body.validated_data)
        except SearchRejected as exc:
            return Response({"detail": exc.detail}, status=exc.status_code)
        transaction.on_commit(lambda: run_search_task.delay(search.id))
        return Response({"id": search.id, "status": search.status}, status=202)


class SearchDetailView(APIView):
    authentication_classes = [SessionAuthentication]  # noqa: RUF012
    permission_classes = [IsAuthenticated]  # noqa: RUF012

    def get(self, request, pk):
        search = JobSearch.objects.filter(
            pk=pk,
            owner=request.user,
        ).first()
        if not search:
            return Response({"detail": "not found"}, status=404)
        return Response({
            "id": search.id,
            "status": search.status,
            "error": search.error,
            "params": search.normalized_params,
            "result_job_ids": search.result_job_ids,
            "created_at": search.created_at,
        })


class JobImportRateThrottle(UserRateThrottle):
    scope = "job_import"


class JobImportRequest(serializers.Serializer):
    url = serializers.CharField(max_length=2048)


class JobImportView(APIView):
    authentication_classes = [SessionAuthentication]  # noqa: RUF012
    permission_classes = [IsAuthenticated]  # noqa: RUF012
    throttle_classes = [JobImportRateThrottle]  # noqa: RUF012

    def post(self, request):
        body = JobImportRequest(data=request.data)
        body.is_valid(raise_exception=True)
        try:
            job, matches = import_job_url(request.user, body.validated_data["url"])
        except JobImportError as exc:
            return Response({"detail": exc.detail}, status=exc.status_code)
        except QuotaExceeded as exc:
            return Response(
                {"detail": f"daily {exc.kind} limit reached ({exc.limit})"},
                status=429,
            )
        return Response({
            "job": {
                "id": job.id,
                "title": job.title,
                "company_name": job.company_name,
                "location": job.location,
                "remote": job.remote,
                "url": job.url,
                "description": job.description,
            },
            "matches": matches,
        })


class InboxPagination(PageNumberPagination):
    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100


class InboxJobSerializer(serializers.ModelSerializer):
    class Meta:
        model = Job
        fields = (
            "title",
            "company_name",
            "location",
            "remote",
            "url",
            "apply_url",
            "posted_at",
        )


class InboxApplicationSerializer(serializers.ModelSerializer):
    job = InboxJobSerializer(read_only=True)

    class Meta:
        model = Application
        fields = ("id", "status", "job")

    def to_representation(self, application):
        representation = super().to_representation(application)
        match = JobMatch.objects.filter(
            user=application.user,
            job=application.job,
        ).order_by("-resume_version", "-scored_at").first()
        representation.update({
            "score": match.llm_score if match else None,
            "matched_skills": match.matched_skills if match else [],
            "gaps": match.gaps if match else [],
            "rationale": match.rationale if match else "",
        })
        return representation


class ApplicationDetailSerializer(InboxApplicationSerializer):
    tailoring_status = serializers.CharField(read_only=True)
    claims_check_flags = serializers.SerializerMethodField()

    class Meta(InboxApplicationSerializer.Meta):
        fields = InboxApplicationSerializer.Meta.fields + (
            "tailoring_status",
            "claims_check_flags",
        )

    def get_claims_check_flags(self, application):
        try:
            tailored = application.tailored_resume
        except TailoredResume.DoesNotExist:
            return []
        claims_check = tailored.claims_check
        if not isinstance(claims_check, dict):
            return []
        flags = claims_check.get("flags", [])
        return flags if isinstance(flags, list) else []


class InboxView(APIView):
    authentication_classes = [SessionAuthentication]  # noqa: RUF012
    permission_classes = [IsAuthenticated]  # noqa: RUF012
    pagination_class = InboxPagination

    def get(self, request):
        applications = Application.objects.filter(
            user=request.user,
            status=Application.Status.INBOX,
        ).select_related("job").order_by("-created_at", "-pk")
        paginator = self.pagination_class()
        page = paginator.paginate_queryset(applications, request, view=self)
        serializer = InboxApplicationSerializer(page, many=True)
        return paginator.get_paginated_response(serializer.data)


class ApplicationDetailView(APIView):
    authentication_classes = [SessionAuthentication]  # noqa: RUF012
    permission_classes = [IsAuthenticated]  # noqa: RUF012

    def get(self, request, pk):
        application = Application.objects.filter(
            pk=pk,
            user=request.user,
        ).select_related("job").first()
        if application is None:
            return Response({"detail": "not found"}, status=404)
        return Response(ApplicationDetailSerializer(application).data)


class QuotaView(APIView):
    authentication_classes = [SessionAuthentication]  # noqa: RUF012
    permission_classes = [IsAuthenticated]  # noqa: RUF012

    def get(self, request):
        now = datetime.now(tz=UTC)
        searches_limit = settings.JOB_SEARCH_MAX_PER_USER_PER_DAY
        searches_remaining = max(
            searches_limit - searches_used_today(request.user),
            0,
        )
        today = now.date()
        reset_at = datetime.combine(
            today + timedelta(days=1),
            time.min,
            tzinfo=UTC,
        )
        return Response({
            "remaining_searches": searches_remaining,
            "limits": {
                "searches": searches_limit,
                "llm_scores": limit_for(PerUserDailyQuota.Kind.LLM_SCORE),
                "tailorings": limit_for(PerUserDailyQuota.Kind.TAILORING),
            },
            "reset_at": reset_at.isoformat().replace("+00:00", "Z"),
        })


class ApplicationTransitionView(APIView):
    authentication_classes = [SessionAuthentication]  # noqa: RUF012
    permission_classes = [IsAuthenticated]  # noqa: RUF012
    target_status = ""

    def post(self, request, pk):
        with transaction.atomic():
            application = Application.objects.select_for_update().filter(
                pk=pk,
                user=request.user,
            ).first()
            if application is None:
                return Response({"detail": "not found"}, status=404)
            if application.status != Application.Status.INBOX:
                return Response(
                    {"detail": "only inbox applications can be approved or rejected"},
                    status=409,
                )

            old_status = application.status
            application.status = self.target_status
            update_fields = ["status", "updated_at"]
            if self.target_status == Application.Status.APPROVED:
                application.tailoring_status = Application.TailoringStatus.RUNNING
                application.approved_at = timezone.now()
                application.resume_version = (
                    MasterResume.objects.filter(user=request.user)
                    .order_by("-version")
                    .values_list("version", flat=True)
                    .first()
                )
                update_fields.extend([
                    "approved_at",
                    "resume_version",
                    "tailoring_status",
                ])
            application.save(update_fields=update_fields)
            ApplicationEvent.objects.create(
                user=request.user,
                application=application,
                event_type=ApplicationEvent.EventType.STATUS_CHANGED,
                from_status=old_status,
                to_status=application.status,
            )
            if self.target_status == Application.Status.APPROVED:
                transaction.on_commit(
                    lambda: tailor_application_task.delay(application.pk),
                )

        return Response(InboxApplicationSerializer(application).data)


class ApplicationApproveView(ApplicationTransitionView):
    target_status = Application.Status.APPROVED


class ApplicationRejectView(ApplicationTransitionView):
    target_status = Application.Status.DISMISSED


class PreferencesView(APIView):
    authentication_classes = [SessionAuthentication]  # noqa: RUF012
    permission_classes = [IsAuthenticated]  # noqa: RUF012

    def get(self, request):
        profile, _ = Profile.objects.get_or_create(user=request.user)
        return Response(PreferencesSerializer(profile).data)

    def put(self, request):
        profile, _ = Profile.objects.get_or_create(user=request.user)
        serializer = PreferencesSerializer(
            profile,
            data=request.data,
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)


class PreferencesSerializer(serializers.ModelSerializer):
    class Meta:
        model = Profile
        exclude = ("id", "user")
