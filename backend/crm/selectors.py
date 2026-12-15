"""Аннотации queryset'ов: суммы оплат, долг и просрочка считаются в SQL, без N+1."""

from django.db.models import (
    Case, DecimalField, When, Exists, ExpressionWrapper, F, OuterRef, Subquery, Sum, Value,
)
from django.db.models.functions import Coalesce, Greatest
from django.utils import timezone

from .models import ZERO, Installment, Payment, Sale

UPFRONT_KINDS = (Payment.Kind.DOWN_PAYMENT, Payment.Kind.FULL)
MONEY = DecimalField(max_digits=14, decimal_places=2)


def _sum_subquery(qs, expr):
    return Coalesce(
        Subquery(qs.values("sale").annotate(s=Sum(expr)).values("s")[:1], output_field=MONEY),
        Value(ZERO, output_field=MONEY),
    )


def overdue_installments(today=None):
    today = today or timezone.localdate()
    return Installment.objects.filter(due_date__lt=today, paid_amount__lt=F("amount"))


def annotate_sales(qs, today=None):
    today = today or timezone.localdate()
    active_payments = Payment.objects.filter(sale=OuterRef("pk"), is_cancelled=False)
    overdue = overdue_installments(today).filter(sale=OuterRef("pk"))
    qs = qs.annotate(
        total_amount=ExpressionWrapper(F("price") - F("discount"), output_field=MONEY),
        paid_total=_sum_subquery(active_payments, "amount"),
        down_paid=_sum_subquery(active_payments.filter(kind__in=UPFRONT_KINDS), "amount"),
        installments_overdue=_sum_subquery(overdue, F("amount") - F("paid_amount")),
        oldest_overdue=Subquery(overdue.order_by("due_date").values("due_date")[:1]),
        next_due_date=Subquery(
            Installment.objects.filter(sale=OuterRef("pk"), due_date__gte=today, paid_amount__lt=F("amount"))
            .order_by("due_date").values("due_date")[:1]
        ),
    )
    down_overdue = Greatest(
        F("down_payment") - F("down_paid"), Value(ZERO, output_field=MONEY), output_field=MONEY
    )
    return qs.annotate(
        debt_total=Greatest(
            F("total_amount") - F("paid_total"), Value(ZERO, output_field=MONEY), output_field=MONEY
        ),
        overdue_total=ExpressionWrapper(
            F("installments_overdue")
            + Case(When(contract_date__lt=today, then=down_overdue), default=Value(ZERO), output_field=MONEY),
            output_field=MONEY,
        ),
    )


def sales_with_overdue(qs, today=None):
    today = today or timezone.localdate()
    return qs.filter(Exists(overdue_installments(today).filter(sale=OuterRef("pk")))).exclude(
        status=Sale.Status.CANCELLED
    )
