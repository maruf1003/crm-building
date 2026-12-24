"""Бизнес-логика: график рассрочки, распределение платежей, итоги по продаже."""

import calendar
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_DOWN, Decimal

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from .models import ZERO, Apartment, AuditLog, Installment, Payment, Sale

CENT = Decimal("0.01")
DOLLAR = Decimal("1")


def add_months(d: date, months: int) -> date:
    """Тот же день через N месяцев; если такого дня нет — последний день месяца."""
    month_index = d.month - 1 + months
    year = d.year + month_index // 12
    month = month_index % 12 + 1
    day = min(d.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def on_day(d: date, day: int) -> date:
    """Число day в том же месяце, что и d; если такого дня нет — последний день месяца."""
    return d.replace(day=min(day, calendar.monthrange(d.year, d.month)[1]))


@dataclass
class ScheduleRow:
    number: int
    due_date: date
    amount: Decimal


def build_schedule(amount: Decimal, months: int, first_due_date: date,
                   payment_day: int | None = None) -> list[ScheduleRow]:
    """Делит сумму поровну на N месяцев.

    Ежемесячный платёж округляется вниз до целого доллара, остаток от округления
    добавляется к последнему месяцу — итог всегда равен исходной сумме.

    Первый платёж — ровно first_due_date, следующие — payment_day каждого месяца
    (если день не задан, то число первого платежа).
    """
    amount = Decimal(amount).quantize(CENT)
    if months <= 0 or amount <= 0:
        return []
    base = (amount / months).quantize(DOLLAR, rounding=ROUND_DOWN)
    if base == 0:  # сумма меньше числа месяцев — делим с точностью до цента
        base = (amount / months).quantize(CENT, rounding=ROUND_DOWN)
    rows = [ScheduleRow(i + 1, add_months(first_due_date, i), base) for i in range(months)]
    if payment_day:
        for row in rows[1:]:
            row.due_date = on_day(row.due_date, payment_day)
    rows[-1].amount = amount - base * (months - 1)
    return rows


def reallocate(sale: Sale) -> None:
    """Пересчитывает оплату по строкам графика (FIFO: сначала самые ранние месяцы).

    В график идут действующие платежи вида «по графику».
    """
    paid_qs = sale.payments.filter(is_cancelled=False, kind=Payment.Kind.INSTALLMENT)
    payments = list(paid_qs.order_by("paid_at", "id").values_list("amount", "paid_at"))
    installments = list(sale.installments.order_by("number"))

    queue = [[amt, dt] for amt, dt in payments]
    qi = 0
    for inst in installments:
        need = inst.amount
        got = ZERO
        last_date = None
        while got < need and qi < len(queue):
            take = min(queue[qi][0], need - got)
            got += take
            queue[qi][0] -= take
            last_date = queue[qi][1]
            if queue[qi][0] <= 0:
                qi += 1
        inst.paid_amount = got
        inst.paid_date = last_date if got >= need and need > 0 else None
    Installment.objects.bulk_update(installments, ["paid_amount", "paid_date"])
    refresh_status(sale)


def total_paid(sale: Sale) -> Decimal:
    return sale.payments.filter(is_cancelled=False).aggregate(s=Sum("amount"))["s"] or ZERO


def refresh_status(sale: Sale) -> None:
    if sale.status == Sale.Status.CANCELLED:
        return
    new_status = Sale.Status.COMPLETED if total_paid(sale) >= sale.total else Sale.Status.ACTIVE
    if new_status != sale.status:
        sale.status = new_status
        sale.save(update_fields=["status", "updated_at"])


def sale_summary(sale: Sale, today: date | None = None) -> dict:
    """Итоги по продаже: оплачено, долг, просрочка."""
    today = today or timezone.localdate()
    paid = total_paid(sale)
    down_paid = (
        sale.payments.filter(is_cancelled=False, kind__in=(Payment.Kind.DOWN_PAYMENT, Payment.Kind.FULL)).aggregate(s=Sum("amount"))["s"]
        or ZERO
    )
    overdue_amount = ZERO
    overdue_months = 0
    oldest_overdue = None
    next_due = None
    for inst in sale.installments.all():
        if inst.paid_amount >= inst.amount:
            continue
        if inst.due_date < today:
            overdue_amount += inst.amount - inst.paid_amount
            overdue_months += 1
            if oldest_overdue is None or inst.due_date < oldest_overdue:
                oldest_overdue = inst.due_date
        elif next_due is None or inst.due_date < next_due["due_date"]:
            next_due = {"due_date": inst.due_date, "amount": inst.amount - inst.paid_amount}
    down_debt = max(sale.down_payment - down_paid, ZERO) if sale.status != Sale.Status.CANCELLED else ZERO
    if down_debt > 0 and sale.contract_date < today:
        overdue_amount += down_debt
        oldest_overdue = min(filter(None, [oldest_overdue, sale.contract_date]))
    return {
        "total": sale.total,
        "paid": paid,
        "debt": max(sale.total - paid, ZERO),
        "down_payment_paid": down_paid,
        "overdue_amount": overdue_amount,
        "overdue_months": overdue_months,
        "overdue_days": (today - oldest_overdue).days if oldest_overdue else 0,
        "next_due": next_due,
        "progress": float(paid / sale.total * 100) if sale.total else 100.0,
    }


def log(user, action: str, obj, **details) -> None:
    AuditLog.objects.create(
        user=user if user and user.is_authenticated else None,
        action=action,
        model=obj.__class__.__name__,
        object_id=str(obj.pk),
        object_repr=str(obj)[:300],
        details={k: str(v) for k, v in details.items()},
    )


def _validate_terms(price, discount, payment_type, down_payment, months, first_due_date):
    total = price - discount
    if discount > price:
        raise ValidationError({"discount": "Скидка больше цены."})
    if payment_type == Sale.PaymentType.FULL:
        return total, 0
    if down_payment >= total:
        raise ValidationError({"down_payment": "Первый взнос покрывает всю сумму — выберите полную оплату."})
    if not months or months < 1 or months > 240:
        raise ValidationError({"months": "Срок рассрочки должен быть от 1 до 240 месяцев."})
    if not first_due_date:
        raise ValidationError({"first_due_date": "Укажите дату первого платежа."})
    return down_payment, months


@transaction.atomic
def create_sale(*, user, apartment: Apartment, client, contract_number, contract_date, price, discount,
                payment_type, down_payment, months, first_due_date=None, notes="", record_down_payment=True,
                down_payment_method=Payment.Method.CASH, schedule=None, extra_apartments=(),
                price_per_m2=None, payment_day=None) -> Sale:
    """Оформляет продажу: договор (одна или несколько квартир), график, первый взнос, статусы квартир."""
    ids = [apartment.pk, *(a.pk for a in extra_apartments)]
    if len(set(ids)) != len(ids):
        raise ValidationError({"extra_apartments": "Одна и та же квартира выбрана дважды."})
    locked = {a.pk: a for a in Apartment.objects.select_for_update().filter(pk__in=ids)}
    for pk in ids:
        a = locked[pk]
        busy = (a.sales.exclude(status=Sale.Status.CANCELLED).exists()
                or a.extra_sales.exclude(status=Sale.Status.CANCELLED).exists())
        if a.status == Apartment.Status.SOLD or busy:
            raise ValidationError({"apartment": f"Квартира {a.block.name}-{a.number} уже продана."})
    apartment = locked[apartment.pk]
    extras = [locked[pk] for pk in ids[1:]]
    down_payment, months = _validate_terms(price, discount, payment_type, down_payment, months, first_due_date)

    sale = Sale.objects.create(
        apartment=apartment, client=client, seller=user, contract_number=contract_number,
        contract_date=contract_date, price=price, discount=discount, payment_type=payment_type,
        down_payment=down_payment, months=months, price_per_m2=price_per_m2,
        first_due_date=first_due_date if payment_type == Sale.PaymentType.INSTALLMENT else None, notes=notes,
        payment_day=payment_day if payment_type == Sale.PaymentType.INSTALLMENT else None,
    )
    if payment_type == Sale.PaymentType.INSTALLMENT:
        if schedule:
            _save_custom_schedule(sale, schedule)
        else:
            Installment.objects.bulk_create(
                Installment(sale=sale, number=r.number, due_date=r.due_date, amount=r.amount)
                for r in build_schedule(sale.installment_total, months, first_due_date, payment_day)
            )
    if record_down_payment and down_payment > 0:
        Payment.objects.create(
            sale=sale,
            kind=Payment.Kind.FULL if payment_type == Sale.PaymentType.FULL else Payment.Kind.DOWN_PAYMENT,
            amount=down_payment, paid_at=contract_date, method=down_payment_method, created_by=user,
            comment="Внесено при оформлении",
        )
    if extras:
        sale.extra_apartments.set(extras)
    for a in [apartment, *extras]:
        a.status = Apartment.Status.SOLD
        a.save()
    refresh_status(sale)
    log(user, "create", sale, apartment=apartment, total=sale.total)
    return sale


def _save_custom_schedule(sale: Sale, rows: list[dict]) -> None:
    rows = sorted(rows, key=lambda r: r["due_date"])
    total = sum((Decimal(r["amount"]) for r in rows), ZERO).quantize(CENT)
    if total != sale.installment_total.quantize(CENT):
        raise ValidationError(
            {"schedule": f"Сумма графика ${total} не равна остатку после взноса ${sale.installment_total}."}
        )
    if any(Decimal(r["amount"]) < 0 for r in rows):
        raise ValidationError({"schedule": "Сумма месяца не может быть отрицательной."})
    sale.installments.all().delete()
    Installment.objects.bulk_create(
        Installment(sale=sale, number=i + 1, due_date=r["due_date"], amount=Decimal(r["amount"]))
        for i, r in enumerate(rows)
    )
    sale.months = len(rows)
    sale.first_due_date = rows[0]["due_date"] if rows else None
    sale.save(update_fields=["months", "first_due_date", "updated_at"])


@transaction.atomic
def replace_schedule(sale: Sale, rows: list[dict], user) -> Sale:
    """Ручное редактирование графика (сумма должна совпадать с остатком)."""
    _ensure_editable(sale)
    if not rows:
        raise ValidationError({"schedule": "График не может быть пустым."})
    _save_custom_schedule(sale, rows)
    reallocate(sale)
    log(user, "edit_schedule", sale, months=len(rows))
    return sale


@transaction.atomic
def regenerate_schedule(sale: Sale, user, *, months=None, first_due_date=None, down_payment=None,
                        discount=None, payment_day=None) -> Sale:
    """Пересоздаёт график по новым условиям (взнос, срок, дата, скидка)."""
    _ensure_editable(sale)
    if sale.payment_type != Sale.PaymentType.INSTALLMENT:
        raise ValidationError({"detail": "У продажи с полной оплатой нет графика."})
    if discount is not None:
        sale.discount = discount
    if down_payment is not None:
        sale.down_payment = down_payment
    sale.months = months or sale.months
    sale.first_due_date = first_due_date or sale.first_due_date
    sale.payment_day = payment_day or sale.payment_day
    _validate_terms(sale.price, sale.discount, sale.payment_type, sale.down_payment, sale.months, sale.first_due_date)
    sale.save()
    sale.installments.all().delete()
    Installment.objects.bulk_create(
        Installment(sale=sale, number=r.number, due_date=r.due_date, amount=r.amount)
        for r in build_schedule(sale.installment_total, sale.months, sale.first_due_date, sale.payment_day)
    )
    reallocate(sale)
    log(user, "regenerate_schedule", sale, months=sale.months, down_payment=sale.down_payment)
    return sale


@transaction.atomic
def change_payment_day(sale: Sale, day: int, user) -> Sale:
    """Меняет день оплаты: неоплаченные месяцы переносятся на это число своего же месяца.

    Суммы, платежи и полностью оплаченные месяцы не меняются.
    """
    _ensure_editable(sale)
    if sale.payment_type != Sale.PaymentType.INSTALLMENT:
        raise ValidationError({"detail": "У продажи с полной оплатой нет графика."})
    rows = list(Installment.objects.filter(sale=sale).order_by("number"))
    unpaid = [r for r in rows if r.paid_amount < r.amount]
    for row in unpaid:
        row.due_date = on_day(row.due_date, day)
    Installment.objects.bulk_update(unpaid, ["due_date"])
    sale.payment_day = day
    if rows:
        sale.first_due_date = rows[0].due_date
    sale.save(update_fields=["payment_day", "first_due_date", "updated_at"])
    log(user, "payment_day", sale, day=day)
    return sale


def _ensure_editable(sale: Sale):
    if sale.status == Sale.Status.CANCELLED:
        raise ValidationError({"detail": "Продажа отменена — изменения невозможны."})


@transaction.atomic
def add_payment(sale: Sale, user, **data) -> Payment:
    _ensure_editable(sale)
    payment = Payment.objects.create(sale=sale, created_by=user, **data)
    reallocate(sale)
    log(user, "payment", sale, amount=payment.amount, kind=payment.kind)
    return payment


@transaction.atomic
def cancel_payment(payment: Payment, user, reason: str) -> Payment:
    if payment.is_cancelled:
        raise ValidationError({"detail": "Платёж уже отменён."})
    if not reason.strip():
        raise ValidationError({"reason": "Укажите причину отмены."})
    payment.is_cancelled = True
    payment.cancel_reason = reason
    payment.save(update_fields=["is_cancelled", "cancel_reason", "updated_at"])
    sale = payment.sale
    if sale.status == Sale.Status.COMPLETED:
        sale.status = Sale.Status.ACTIVE
        sale.save(update_fields=["status", "updated_at"])
    reallocate(sale)
    log(user, "cancel_payment", payment, reason=reason)
    return payment


@transaction.atomic
def cancel_sale(sale: Sale, user, reason: str) -> Sale:
    _ensure_editable(sale)
    if not reason.strip():
        raise ValidationError({"reason": "Укажите причину отмены."})
    sale.status = Sale.Status.CANCELLED
    sale.cancel_reason = reason
    sale.cancelled_at = timezone.now()
    sale.save()
    for apartment in sale.all_apartments:
        apartment.status = Apartment.Status.FREE
        apartment.save()
    log(user, "cancel_sale", sale, reason=reason)
    return sale
