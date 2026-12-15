import django_filters as df
from django.db.models import Exists, OuterRef, Q
from django.utils import timezone

from .models import Apartment, AuditLog, Block, Client, Document, Installment, Payment, Sale
from .selectors import overdue_installments


class BlockFilter(df.FilterSet):
    class Meta:
        model = Block
        fields = {"project": ["exact"]}


class ApartmentFilter(df.FilterSet):
    project = df.NumberFilter(field_name="block__project")
    rooms = df.BaseInFilter(field_name="rooms")
    status = df.BaseInFilter(field_name="status")
    price_min = df.NumberFilter(field_name="price", lookup_expr="gte")
    price_max = df.NumberFilter(field_name="price", lookup_expr="lte")
    area_min = df.NumberFilter(field_name="area", lookup_expr="gte")
    area_max = df.NumberFilter(field_name="area", lookup_expr="lte")
    floor_min = df.NumberFilter(field_name="floor", lookup_expr="gte")
    floor_max = df.NumberFilter(field_name="floor", lookup_expr="lte")

    class Meta:
        model = Apartment
        fields = ["block", "entrance", "floor", "finish", "has_balcony"]


def _overdue_q(prefix=""):
    """Q для «есть просроченные платежи» по продаже (prefix — путь к продаже)."""
    sale_ref = OuterRef(f"{prefix}pk") if prefix else OuterRef("pk")
    return Exists(overdue_installments().filter(sale=sale_ref, sale__status=Sale.Status.ACTIVE))


class ClientFilter(df.FilterSet):
    has_overdue = df.BooleanFilter(method="filter_overdue", label="Есть просрочка")
    has_debt = df.BooleanFilter(method="filter_debt", label="Есть долг")
    project = df.NumberFilter(field_name="sales__apartment__block__project", distinct=True)
    block = df.NumberFilter(field_name="sales__apartment__block", distinct=True)
    seller = df.NumberFilter(field_name="sales__seller", distinct=True)
    created_from = df.DateFilter(field_name="created_at", lookup_expr="date__gte")
    created_to = df.DateFilter(field_name="created_at", lookup_expr="date__lte")

    class Meta:
        model = Client
        fields = []

    def filter_overdue(self, qs, name, value):
        sub = Exists(
            overdue_installments().filter(sale__client=OuterRef("pk"), sale__status=Sale.Status.ACTIVE)
        )
        return qs.filter(sub) if value else qs.exclude(sub)

    def filter_debt(self, qs, name, value):
        return qs.filter(debt_total__gt=0) if value else qs.filter(debt_total__lte=0)


class SaleFilter(df.FilterSet):
    project = df.NumberFilter(field_name="apartment__block__project")
    block = df.NumberFilter(method="filter_block")
    entrance = df.NumberFilter(field_name="apartment__entrance")
    floor = df.NumberFilter(field_name="apartment__floor")
    rooms = df.BaseInFilter(field_name="apartment__rooms")
    finish = df.CharFilter(field_name="apartment__finish")
    status = df.BaseInFilter(field_name="status")
    date_from = df.DateFilter(field_name="contract_date", lookup_expr="gte")
    date_to = df.DateFilter(field_name="contract_date", lookup_expr="lte")
    has_overdue = df.BooleanFilter(method="filter_overdue", label="Есть просрочка")
    has_debt = df.BooleanFilter(method="filter_debt", label="Есть долг")
    overdue_days_min = df.NumberFilter(method="filter_overdue_days", label="Просрочка от N дней")

    class Meta:
        model = Sale
        fields = ["client", "seller", "payment_type", "apartment"]

    def filter_overdue(self, qs, name, value):
        return qs.filter(_overdue_q()) if value else qs.exclude(_overdue_q())

    def filter_debt(self, qs, name, value):
        return qs.filter(debt_total__gt=0) if value else qs.filter(debt_total__lte=0)

    def filter_block(self, qs, name, value):
        return qs.filter(Q(apartment__block=value) | Q(extra_apartments__block=value)).distinct()

    def filter_overdue_days(self, qs, name, value):
        limit = timezone.localdate() - timezone.timedelta(days=int(value))
        return qs.filter(oldest_overdue__lte=limit)


class InstallmentFilter(df.FilterSet):
    sale = df.NumberFilter(field_name="sale")
    client = df.NumberFilter(field_name="sale__client")
    seller = df.NumberFilter(field_name="sale__seller")
    project = df.NumberFilter(field_name="sale__apartment__block__project")
    block = df.NumberFilter(field_name="sale__apartment__block")
    date_from = df.DateFilter(field_name="due_date", lookup_expr="gte")
    date_to = df.DateFilter(field_name="due_date", lookup_expr="lte")
    status = df.CharFilter(method="filter_status", label="paid|partial|overdue|upcoming|unpaid")
    search = df.CharFilter(method="filter_search")

    class Meta:
        model = Installment
        fields = []

    def filter_status(self, qs, name, value):
        from django.db.models import F

        today = timezone.localdate()
        unpaid = Q(paid_amount__lt=F("amount"))
        mapping = {
            "paid": Q(paid_amount__gte=F("amount")),
            "overdue": unpaid & Q(due_date__lt=today),
            "partial": unpaid & Q(paid_amount__gt=0, due_date__gte=today),
            "upcoming": unpaid & Q(paid_amount=0, due_date__gte=today),
            "unpaid": unpaid,
        }
        q = Q()
        for part in value.split(","):
            if part in mapping:
                q |= mapping[part]
        return qs.filter(q) if q else qs

    def filter_search(self, qs, name, value):
        return qs.filter(
            Q(sale__client__full_name__icontains=value)
            | Q(sale__client__phone__icontains=value)
            | Q(sale__contract_number__icontains=value)
        )


class PaymentFilter(df.FilterSet):
    date_from = df.DateFilter(field_name="paid_at", lookup_expr="gte")
    date_to = df.DateFilter(field_name="paid_at", lookup_expr="lte")
    client = df.NumberFilter(field_name="sale__client")
    seller = df.NumberFilter(field_name="sale__seller")
    created_by = df.NumberFilter(field_name="created_by")
    project = df.NumberFilter(field_name="sale__apartment__block__project")
    block = df.NumberFilter(field_name="sale__apartment__block")
    amount_min = df.NumberFilter(field_name="amount", lookup_expr="gte")
    amount_max = df.NumberFilter(field_name="amount", lookup_expr="lte")
    method = df.BaseInFilter(field_name="method")
    kind = df.BaseInFilter(field_name="kind")

    class Meta:
        model = Payment
        fields = ["sale", "is_cancelled"]


class DocumentFilter(df.FilterSet):
    client = df.NumberFilter(field_name="sale__client")
    date_from = df.DateFilter(field_name="created_at", lookup_expr="date__gte")
    date_to = df.DateFilter(field_name="created_at", lookup_expr="date__lte")

    class Meta:
        model = Document
        fields = ["sale", "doc_type"]


class AuditLogFilter(df.FilterSet):
    date_from = df.DateFilter(field_name="created_at", lookup_expr="date__gte")
    date_to = df.DateFilter(field_name="created_at", lookup_expr="date__lte")

    class Meta:
        model = AuditLog
        fields = ["user", "action", "model"]
