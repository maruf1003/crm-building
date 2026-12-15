from django.urls import path
from rest_framework.routers import DefaultRouter

from . import views
from .dashboard import DashboardView
from .reports import PaymentsReportView, ScheduleReportView

router = DefaultRouter()
router.register("projects", views.ProjectViewSet, basename="project")
router.register("blocks", views.BlockViewSet, basename="block")
router.register("apartments", views.ApartmentViewSet, basename="apartment")
router.register("clients", views.ClientViewSet, basename="client")
router.register("sales", views.SaleViewSet, basename="sale")
router.register("installments", views.InstallmentViewSet, basename="installment")
router.register("payments", views.PaymentViewSet, basename="payment")
router.register("documents", views.DocumentViewSet, basename="document")
router.register("audit", views.AuditLogViewSet, basename="audit")

urlpatterns = [
    path("dashboard/", DashboardView.as_view(), name="dashboard"),
    path("reports/schedule.xlsx", ScheduleReportView.as_view(), name="report-schedule"),
    path("reports/payments.xlsx", PaymentsReportView.as_view(), name="report-payments"),
    *router.urls,
]
