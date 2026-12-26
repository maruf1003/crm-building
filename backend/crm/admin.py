from django.conf import settings
from django.contrib import admin
from django.utils.html import format_html

from .models import Apartment, ApartmentTour, AuditLog, Block, Client, Document, Installment, Payment, Project, Sale
from .services import reallocate


class BlockInline(admin.TabularInline):
    model = Block
    extra = 0
    fields = ("name", "floors", "entrances", "completion_date", "model_3d")
    show_change_link = True


@admin.register(Project)
class ProjectAdmin(admin.ModelAdmin):
    list_display = ("name", "address", "status", "created_at")
    list_filter = ("status",)
    search_fields = ("name", "address")
    inlines = [BlockInline]


class ApartmentInline(admin.TabularInline):
    model = Apartment
    extra = 0
    fields = ("number", "entrance", "floor", "rooms", "area", "price_per_m2", "price", "finish", "status")
    show_change_link = True


@admin.register(Block)
class BlockAdmin(admin.ModelAdmin):
    list_display = ("name", "project", "floors", "entrances", "completion_date", "has_3d")
    list_filter = ("project",)
    search_fields = ("name", "project__name")
    inlines = [ApartmentInline]

    @admin.display(boolean=True, description="3D")
    def has_3d(self, obj):
        return bool(obj.model_3d or obj.tour_url)


@admin.register(Apartment)
class ApartmentAdmin(admin.ModelAdmin):
    list_display = ("number", "block", "entrance", "floor", "rooms", "area", "price", "finish", "status_badge")
    list_filter = ("block__project", "block", "status", "rooms", "finish", "entrance")
    search_fields = ("number", "block__name", "block__project__name")
    list_select_related = ("block__project",)
    list_per_page = 50

    @admin.display(description="Статус", ordering="status")
    def status_badge(self, obj):
        colors = {"free": "#1B2A41", "reserved": "#E4572E", "sold": "#8A94A6"}
        return format_html('<b style="color:{}">{}</b>', colors.get(obj.status, "#000"), obj.get_status_display())


@admin.register(ApartmentTour)
class ApartmentTourAdmin(admin.ModelAdmin):
    list_display = ("name", "size", "uploaded_by", "created_at")
    search_fields = ("name",)
    readonly_fields = ("uploaded_by",)


class SaleInline(admin.TabularInline):
    model = Sale
    extra = 0
    fields = ("contract_number", "apartment", "contract_date", "price", "payment_type", "status")
    readonly_fields = fields
    show_change_link = True
    can_delete = False


@admin.register(Client)
class ClientAdmin(admin.ModelAdmin):
    list_display = ("full_name", "phone", "email", "created_at")
    search_fields = ("full_name", "phone", "phone2", "email", "passport")
    list_filter = ("created_at",)
    inlines = [SaleInline]


class InstallmentInline(admin.TabularInline):
    model = Installment
    extra = 0
    fields = ("number", "due_date", "amount", "paid_amount", "paid_date", "state")
    readonly_fields = ("paid_amount", "paid_date", "state")

    @admin.display(description="Статус")
    def state(self, obj):
        if not obj.pk:
            return ""
        st = obj.status
        color = "#E4572E" if st == "overdue" else "#1B2A41"
        return format_html('<span style="color:{}">{}</span>', color, Installment.Status(st).label)


class PaymentInline(admin.TabularInline):
    model = Payment
    extra = 0
    fields = ("paid_at", "kind", "amount", "method", "receipt_number", "created_by", "is_cancelled")
    readonly_fields = ("created_by",)


class DocumentInline(admin.TabularInline):
    model = Document
    extra = 0
    fields = ("doc_type", "title", "file", "uploaded_by")
    readonly_fields = ("uploaded_by",)


@admin.register(Sale)
class SaleAdmin(admin.ModelAdmin):
    list_display = ("contract_number", "client", "apartment", "contract_date", "price", "payment_type", "status", "seller")
    list_filter = ("status", "payment_type", "seller", "apartment__block__project", "apartment__block", "contract_date")
    search_fields = ("contract_number", "client__full_name", "client__phone")
    list_select_related = ("client", "apartment__block__project", "seller")
    autocomplete_fields = ("client", "apartment")
    date_hierarchy = "contract_date"
    inlines = [InstallmentInline, PaymentInline, DocumentInline]

    def save_formset(self, request, form, formset, change):
        instances = formset.save(commit=False)
        for obj in instances:
            if isinstance(obj, Payment) and not obj.created_by_id:
                obj.created_by = request.user
            if isinstance(obj, Document) and not obj.uploaded_by_id:
                obj.uploaded_by = request.user
            obj.save()
        for obj in formset.deleted_objects:
            obj.delete()
        formset.save_m2m()
        reallocate(form.instance)


@admin.register(Payment)
class PaymentAdmin(admin.ModelAdmin):
    list_display = ("paid_at", "sale", "kind", "amount", "method", "created_by", "is_cancelled")
    list_filter = ("kind", "method", "is_cancelled", "paid_at", "created_by")
    search_fields = ("sale__contract_number", "sale__client__full_name", "receipt_number")
    date_hierarchy = "paid_at"
    list_select_related = ("sale__client", "created_by")
    autocomplete_fields = ("sale",)

    def save_model(self, request, obj, form, change):
        if not obj.created_by_id:
            obj.created_by = request.user
        super().save_model(request, obj, form, change)
        reallocate(obj.sale)


@admin.register(Document)
class DocumentAdmin(admin.ModelAdmin):
    list_display = ("title", "doc_type", "sale", "size", "uploaded_by", "created_at")
    list_filter = ("doc_type", "created_at")
    search_fields = ("title", "sale__contract_number", "sale__client__full_name")
    autocomplete_fields = ("sale",)


@admin.register(AuditLog)
class AuditLogAdmin(admin.ModelAdmin):
    list_display = ("created_at", "user", "action", "model", "object_repr")
    list_filter = ("action", "model", "user")
    search_fields = ("object_repr",)
    date_hierarchy = "created_at"

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


admin.site.site_header = f"{settings.BRAND_NAME} CRM"


from .models import Notification, PushSubscription, TelegramLink  # noqa: E402


@admin.register(Notification)
class NotificationAdmin(admin.ModelAdmin):
    list_display = ("created_at", "user", "kind", "title", "pushed", "telegram", "read_at")
    list_filter = ("kind",)
    search_fields = ("title", "body", "user__username", "user__first_name", "user__last_name")
    raw_id_fields = ("user", "installment")


@admin.register(PushSubscription)
class PushSubscriptionAdmin(admin.ModelAdmin):
    list_display = ("user", "user_agent", "created_at", "last_ok_at")
    raw_id_fields = ("user",)


@admin.register(TelegramLink)
class TelegramLinkAdmin(admin.ModelAdmin):
    list_display = ("user", "confirmed", "lang", "created_at", "last_ok_at")
    raw_id_fields = ("user",)
