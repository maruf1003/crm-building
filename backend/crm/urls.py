from django.urls import path
from rest_framework.routers import DefaultRouter

from . import views
from .dashboard import DashboardView
from . import portal
from .reports import PaymentsReportView, ScheduleReportView
from .uploads import UploadTokenView

router = DefaultRouter()
router.register("projects", views.ProjectViewSet, basename="project")
router.register("blocks", views.BlockViewSet, basename="block")
router.register("apartments", views.ApartmentViewSet, basename="apartment")
router.register("tours", views.ApartmentTourViewSet, basename="tour")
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
    path("uploads/token/", UploadTokenView.as_view(), name="upload-token"),
    path("my/", portal.MyCabinetView.as_view(), name="my-cabinet"),
    path("my/notifications/", portal.MyNotificationsView.as_view(), name="my-notifications"),
    path("push/key/", portal.PushKeyView.as_view(), name="push-key"),
    path("push/subscribe/", portal.PushSubscribeView.as_view(), name="push-subscribe"),
    path("my/telegram/", portal.MyTelegramView.as_view(), name="my-telegram"),
    path("telegram/webhook/", portal.TelegramWebhookView.as_view(), name="telegram-webhook"),
    path("cron/reminders/", portal.ReminderCronView.as_view(), name="cron-reminders"),
    path("clients/<int:pk>/portal-access/", portal.ClientPortalAccessView.as_view(), name="client-portal-access"),
    *router.urls,
]
