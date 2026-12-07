# backend/config/urls.py
from django.contrib import admin
from django.urls import include, path

from core.views import health
from jobs.views import (
    ApplicationApproveView,
    ApplicationDetailView,
    ApplicationRejectView,
    InboxView,
    PreferencesView,
    QuotaView,
)

urlpatterns = [
    path("api/auth/", include("allauth.headless.urls")),
    path("api/jobs/", include("jobs.urls")),
    path("api/resume/", include("resumes.urls")),
    path("api/inbox", InboxView.as_view()),
    path("api/applications/<int:pk>", ApplicationDetailView.as_view()),
    path("api/applications/<int:pk>/approve", ApplicationApproveView.as_view()),
    path("api/applications/<int:pk>/reject", ApplicationRejectView.as_view()),
    path("api/quota", QuotaView.as_view()),
    path("api/preferences", PreferencesView.as_view()),
    path("admin/", admin.site.urls),
    path("api/health", health),
]
