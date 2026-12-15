"""Дашборд: ключевые показатели, помесячные поступления, должники."""

from datetime import date, timedelta

from django.db.models import Count, F, Q, Sum
from django.db.models.functions import TruncMonth
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import ZERO, Apartment, Installment, Payment, Sale
from .selectors import annotate_sales
from .services import add_months

PARAMS = [
    OpenApiParameter("project", int, description="ID объекта"),
    OpenApiParameter("block", int, description="ID блока"),
    OpenApiParameter("seller", int, description="ID продавца"),
    OpenApiParameter("date_from", date, description="Начало периода (по умолчанию — 11 месяцев назад)"),
    OpenApiParameter("date_to", date, description="Конец периода (по умолчанию — сегодня)"),
]


def _parse_date(value, default):
    try:
        return date.fromisoformat(value) if value else default
    except ValueError:
        return default


def _months(start: date, end: date):
    cur = start.replace(day=1)
    while cur <= end:
        yield cur
        cur = add_months(cur, 1)


class DashboardView(APIView):
    @extend_schema(tags=["dashboard"], parameters=PARAMS, responses={200: dict}, summary="Показатели дашборда")
    def get(self, request):
        today = timezone.localdate()
        p = request.query_params
        date_to = _parse_date(p.get("date_to"), today)
        date_from = _parse_date(p.get("date_from"), add_months(today.replace(day=1), -11))

        apt_q, sale_q = Q(), Q()
        if p.get("project"):
            apt_q &= Q(block__project=p["project"])
            sale_q &= Q(apartment__block__project=p["project"])
        if p.get("block"):
            apt_q &= Q(block=p["block"])
            sale_q &= Q(apartment__block=p["block"])
        if p.get("seller"):
            sale_q &= Q(seller=p["seller"])

        Apartment.release_expired_reservations()
        apartments = Apartment.objects.filter(apt_q)
        apt_stats = apartments.aggregate(
            total=Count("id"),
            free=Count("id", filter=Q(status=Apartment.Status.FREE)),
            reserved=Count("id", filter=Q(status=Apartment.Status.RESERVED)),
            sold=Count("id", filter=Q(status=Apartment.Status.SOLD)),
            free_value=Sum("price", filter=Q(status=Apartment.Status.FREE)),
        )
        by_block = list(
            apartments.values("block", "block__name", "block__project__name")
            .annotate(
                total=Count("id"),
                free=Count("id", filter=Q(status=Apartment.Status.FREE)),
                reserved=Count("id", filter=Q(status=Apartment.Status.RESERVED)),
                sold=Count("id", filter=Q(status=Apartment.Status.SOLD)),
            )
            .order_by("block__project__name", "block__name")
        )

        live_sales = Sale.objects.filter(sale_q).exclude(status=Sale.Status.CANCELLED)
        portfolio = annotate_sales(live_sales).aggregate(
            contracts=Count("id"),
            total=Sum("total_amount"),
            paid=Sum("paid_total"),
            debt=Sum("debt_total"),
            overdue=Sum("overdue_total"),
        )
        overdue_sales = annotate_sales(live_sales).filter(overdue_total__gt=0)
        portfolio["overdue_clients"] = overdue_sales.values("client").distinct().count()

        period_sales = live_sales.filter(contract_date__range=(date_from, date_to))
        period = period_sales.aggregate(
            count=Count("id"),
            amount=Sum(F("price") - F("discount")),
            installment=Count("id", filter=Q(payment_type=Sale.PaymentType.INSTALLMENT)),
            full=Count("id", filter=Q(payment_type=Sale.PaymentType.FULL)),
        )
        payments = Payment.objects.filter(is_cancelled=False, sale__in=Sale.objects.filter(sale_q))
        period["received"] = payments.filter(paid_at__range=(date_from, date_to)).aggregate(s=Sum("amount"))["s"] or ZERO

        received_by_month = {
            row["m"].date() if hasattr(row["m"], "date") else row["m"]: row["s"]
            for row in payments.filter(paid_at__range=(date_from, date_to))
            .annotate(m=TruncMonth("paid_at")).values("m").annotate(s=Sum("amount"))
        }
        installments = Installment.objects.filter(sale__in=live_sales)
        planned_by_month = {
            row["m"].date() if hasattr(row["m"], "date") else row["m"]: row["s"]
            for row in installments.filter(due_date__range=(date_from.replace(day=1), date_to))
            .annotate(m=TruncMonth("due_date")).values("m").annotate(s=Sum("amount"))
        }
        sales_by_month = {
            row["m"].date() if hasattr(row["m"], "date") else row["m"]: row["c"]
            for row in period_sales.annotate(m=TruncMonth("contract_date")).values("m").annotate(c=Count("id"))
        }
        monthly = [
            {
                "month": m.isoformat()[:7],
                "received": received_by_month.get(m, ZERO),
                "planned": planned_by_month.get(m, ZERO),
                "sales": sales_by_month.get(m, 0),
            }
            for m in _months(date_from, date_to)
        ]

        horizon = today + timedelta(days=30)
        upcoming = installments.filter(due_date__range=(today, horizon), paid_amount__lt=F("amount")).aggregate(
            amount=Sum(F("amount") - F("paid_amount")), count=Count("id")
        )

        debtors = [
            {
                "sale_id": s.id,
                "contract_number": s.contract_number,
                "client_id": s.client_id,
                "client": s.client.full_name,
                "phone": s.client.phone,
                "apartment": f"{s.apartment.block.name}-{s.apartment.number}",
                "overdue": s.overdue_total,
                "overdue_days": (today - s.oldest_overdue).days if s.oldest_overdue else 0,
                "debt": s.debt_total,
            }
            for s in overdue_sales.select_related("client", "apartment__block").order_by("-overdue_total")[:10]
        ]

        by_seller = list(
            period_sales.values("seller", "seller__first_name", "seller__last_name", "seller__username")
            .annotate(count=Count("id"), amount=Sum(F("price") - F("discount")))
            .order_by("-amount")
        )
        by_rooms = list(
            live_sales.values("apartment__rooms").annotate(count=Count("id")).order_by("apartment__rooms")
        )

        return Response({
            "period": {"date_from": date_from, "date_to": date_to, **{k: v or 0 for k, v in period.items()}},
            "apartments": {k: v or 0 for k, v in apt_stats.items()},
            "portfolio": {k: v or 0 for k, v in portfolio.items()},
            "upcoming_30d": {k: v or 0 for k, v in upcoming.items()},
            "monthly": monthly,
            "by_block": by_block,
            "by_seller": [
                {
                    "seller": r["seller"],
                    "name": f"{r['seller__first_name']} {r['seller__last_name']}".strip() or r["seller__username"],
                    "count": r["count"],
                    "amount": r["amount"] or 0,
                }
                for r in by_seller
            ],
            "by_rooms": [{"rooms": r["apartment__rooms"], "count": r["count"]} for r in by_rooms],
            "top_debtors": debtors,
        })
