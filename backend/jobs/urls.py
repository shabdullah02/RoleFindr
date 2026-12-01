from django.urls import path

from jobs.views import JobImportView, SearchCreateView, SearchDetailView

urlpatterns = [
    path("search", SearchCreateView.as_view()),
    path("search/<int:pk>", SearchDetailView.as_view()),
    path("import-url", JobImportView.as_view()),
]
