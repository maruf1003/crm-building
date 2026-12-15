"""Выгрузка отчётов в Excel (xlsx): графики оплат и платежи. Заголовки на RU или UZ."""

from io import BytesIO

from django.db.models import Q
from django.http import HttpResponse
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, OpenApiTypes, extend_schema
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from rest_framework.views import APIView

from .filters import InstallmentFilter, PaymentFilter, SaleFilter
from .models import Installment, Payment, Sale
from .selectors import annotate_sales

NAVY = "1B2A41"
CORAL = "E4572E"
LIGHT = "F4F6F8"
HEADER_FILL = PatternFill("solid", fgColor=NAVY)
OVERDUE_FILL = PatternFill("solid", fgColor="FBDDD5")  # светлый оттенок акцентного цвета
PAID_FILL = PatternFill("solid", fgColor=LIGHT)
THIN = Side(style="thin", color="D5DAE1")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
MONEY_FMT = '"$"#,##0.00'
DATE_FMT = "DD.MM.YYYY"

T = {
    "ru": {
        "summary": "Сводка по клиентам", "schedule": "График платежей", "payments": "Платежи",
        "client": "Клиент", "phone": "Телефон", "object": "Объект", "block": "Блок", "apt": "Кв.",
        "entrance": "Подъезд", "floor": "Этаж", "rooms": "Комнат", "area": "Площадь, м²", "contract": "Договор",
        "date": "Дата договора", "seller": "Продавец", "total": "Сумма, $", "down": "Первый взнос, $",
        "months": "Мес.", "paid": "Оплачено, $", "debt": "Остаток, $", "overdue": "Просрочено, $",
        "overdue_days": "Дней просрочки", "next_due": "След. платёж", "month_no": "№ мес.",
        "due": "Срок", "amount": "Сумма, $", "remaining": "Не оплачено, $", "status": "Статус",
        "paid_date": "Погашено", "pay_date": "Дата оплаты", "method": "Способ", "kind": "Вид",
        "receipt": "№ квитанции", "comment": "Комментарий", "accepted": "Принял", "cancelled": "Отменён",
        "generated": "Сформировано", "totals": "ИТОГО",
        "st": {"paid": "Оплачен", "partial": "Частично", "overdue": "Просрочен", "upcoming": "Предстоит"},
        "methods": dict(Payment.Method.choices), "kinds": dict(Payment.Kind.choices),
    },
    "uz": {
        "summary": "Mijozlar bo'yicha", "schedule": "To'lov jadvali", "payments": "To'lovlar",
        "client": "Mijoz", "phone": "Telefon", "object": "Obyekt", "block": "Blok", "apt": "Xonadon",
        "entrance": "Podyezd", "floor": "Qavat", "rooms": "Xonalar", "area": "Maydon, m²", "contract": "Shartnoma",
        "date": "Shartnoma sanasi", "seller": "Sotuvchi", "total": "Summa, $", "down": "Boshlang'ich to'lov, $",
        "months": "Oy", "paid": "To'langan, $", "debt": "Qoldiq, $", "overdue": "Muddati o'tgan, $",
        "overdue_days": "Kechikish kunlari", "next_due": "Keyingi to'lov", "month_no": "Oy №",
        "due": "Muddat", "amount": "Summa, $", "remaining": "To'lanmagan, $", "status": "Holat",
        "paid_date": "Yopilgan", "pay_date": "To'lov sanasi", "method": "Usul", "kind": "Turi",
        "receipt": "Kvitansiya №", "comment": "Izoh", "accepted": "Qabul qildi", "cancelled": "Bekor qilingan",
        "generated": "Yaratildi", "totals": "JAMI",
        "st": {"paid": "To'langan", "partial": "Qisman", "overdue": "Muddati o'tgan", "upcoming": "Kutilmoqda"},
        "methods": {"cash": "Naqd", "card": "Karta", "transfer": "O'tkazma"},
        "kinds": {"down_payment": "Boshlang'ich", "installment": "Jadval bo'yicha", "full": "To'liq"},
    },
}

COMMON_PARAMS = [
    OpenApiParameter("lang", str, enum=["ru", "uz"], description="Язык заголовков"),
    OpenApiParameter("project", int), OpenApiParameter("block", int), OpenApiParameter("seller", int),
    OpenApiParameter("client", int),
    OpenApiParameter("date_from", OpenApiTypes.DATE, description="Начало периода"),
    OpenApiParameter("date_to", OpenApiTypes.DATE, description="Конец периода"),
]


def _sheet(wb, title, headers, first=False):
    ws = wb.active if first else wb.create_sheet()
    ws.title = title[:31]
    ws.append(headers)
    for cell in ws[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = HEADER_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = BORDER
    ws.row_dimensions[1].height = 32
    ws.freeze_panes = "A2"
    return ws


def _finish(ws, money_cols=(), date_cols=(), widths=None, fills=None, total_cols=(), totals_label="ИТОГО"):
    last = ws.max_row
    if total_cols and last > 1:
        row = [None] * ws.max_column
        ws.append(row)
        total_row = ws.max_row
        ws.cell(total_row, 1, totals_label).font = Font(bold=True)
        for col in total_cols:
            letter = get_column_letter(col)
            c = ws.cell(total_row, col, f"=SUM({letter}2:{letter}{last})")
            c.font = Font(bold=True)
    for row in ws.iter_rows(min_row=2):
        for cell in row:
            cell.border = BORDER
            if cell.column in money_cols:
                cell.number_format = MONEY_FMT
            if cell.column in date_cols:
                cell.number_format = DATE_FMT
    for idx, fill in (fills or {}).items():
        for cell in ws[idx]:
            cell.fill = fill
    for i, w in enumerate(widths or [], start=1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.auto_filter.ref = f"A1:{get_column_letter(ws.max_column)}{max(last, 1)}"



def _response(wb, name):
    buf = BytesIO()
    wb.save(buf)
    stamp = timezone.localtime().strftime("%Y-%m-%d_%H%M")
    resp = HttpResponse(
        buf.getvalue(), content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    resp["Content-Disposition"] = f'attachment; filename="{name}_{stamp}.xlsx"'
    return resp


def _seller(user):
    return str(user) if user else ""


class ScheduleReportView(APIView):
    @extend_schema(
        tags=["reports"],
        parameters=COMMON_PARAMS + [
            OpenApiParameter("status", str, description="Статус строк графика: paid,partial,overdue,upcoming,unpaid"),
            OpenApiParameter("has_overdue", bool, description="Только клиенты с просрочкой"),
            OpenApiParameter("search", str, description="ФИО, телефон или номер договора"),
        ],
        responses={(200, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"): OpenApiTypes.BINARY},
        summary="Excel: графики оплат клиентов (сводка + все строки графиков)",
    )
    def get(self, request):
        lang = request.query_params.get("lang", "ru")
        t = T.get(lang, T["ru"])
        today = timezone.localdate()

        sale_params = request.query_params.copy()
        for key in ("date_from", "date_to", "status", "search"):
            sale_params.pop(key, None)
        sales_qs = annotate_sales(
            Sale.objects.exclude(status=Sale.Status.CANCELLED).select_related("client", "seller", "apartment__block__project")
            .prefetch_related("extra_apartments")
        )
        sales = SaleFilter(sale_params, queryset=sales_qs, request=request).qs
        if request.query_params.get("search"):
            s = request.query_params["search"]
            sales = sales.filter(Q(client__full_name__icontains=s) | Q(client__phone__icontains=s) | Q(contract_number__icontains=s))

        inst_params = request.query_params.copy()
        for key in ("project", "block", "seller", "client", "search", "has_overdue"):
            inst_params.pop(key, None)
        installments = InstallmentFilter(
            inst_params, queryset=Installment.objects.filter(sale__in=sales).select_related(
                "sale__client", "sale__apartment__block__project"
            ).prefetch_related("sale__extra_apartments"), request=request,
        ).qs.order_by("due_date", "sale__client__full_name")

        wb = Workbook()
        ws = _sheet(wb, t["summary"], [
            t["client"], t["phone"], t["object"], t["block"], t["apt"], t["rooms"], t["area"], t["contract"],
            t["date"], t["seller"], t["total"], t["down"], t["months"], t["paid"], t["debt"], t["overdue"],
            t["overdue_days"], t["next_due"],
        ], first=True)
        fills = {}
        for sale in sales.order_by("client__full_name"):
            a = sale.apartment
            apts = sale.all_apartments
            ws.append([
                sale.client.full_name, sale.client.phone, a.block.project.name, a.block.name, _numbers(sale),
                sum(x.rooms for x in apts), float(sale.total_area), sale.contract_number, sale.contract_date, _seller(sale.seller), sale.total_amount,
                sale.down_payment, sale.months, sale.paid_total, sale.debt_total, sale.overdue_total,
                (today - sale.oldest_overdue).days if sale.oldest_overdue else 0, sale.next_due_date,
            ])
            if sale.overdue_total > 0:
                fills[ws.max_row] = OVERDUE_FILL
        _finish(ws, money_cols={11, 12, 14, 15, 16}, date_cols={9, 18}, fills=fills,
                widths=[28, 16, 18, 8, 7, 8, 10, 14, 13, 18, 13, 14, 6, 13, 13, 13, 10, 13],
                total_cols=(11, 12, 14, 15, 16), totals_label=t["totals"])
        for r, fill in fills.items():
            for c in ws[r]:
                c.font = Font(color=CORAL if c.column in (16, 17) else "000000", bold=c.column in (16, 17))

        ws2 = _sheet(wb, t["schedule"], [
            t["client"], t["phone"], t["contract"], t["object"], t["block"], t["apt"], t["month_no"], t["due"],
            t["amount"], t["paid"], t["remaining"], t["status"], t["paid_date"],
        ])
        fills2 = {}
        for inst in installments:
            st = inst.status_on(today)
            a = inst.sale.apartment
            ws2.append([
                inst.sale.client.full_name, inst.sale.client.phone, inst.sale.contract_number, a.block.project.name,
                a.block.name, _numbers(inst.sale), inst.number, inst.due_date, inst.amount, inst.paid_amount, inst.remaining,
                t["st"][st], inst.paid_date,
            ])
            if st == "overdue":
                fills2[ws2.max_row] = OVERDUE_FILL
            elif st == "paid":
                fills2[ws2.max_row] = PAID_FILL
        _finish(ws2, money_cols={9, 10, 11}, date_cols={8, 13}, fills=fills2,
                widths=[28, 16, 14, 18, 8, 7, 7, 12, 12, 12, 13, 14, 12], total_cols=(9, 10, 11), totals_label=t["totals"])
        return _response(wb, "grafik" if lang == "uz" else "grafik-oplat")


def _numbers(sale) -> str | int:
    """Номер квартиры, или номера через запятую, если в договоре их несколько."""
    apts = sale.all_apartments
    return apts[0].number if len(apts) == 1 else ", ".join(str(a.number) for a in apts)


class PaymentsReportView(APIView):
    @extend_schema(
        tags=["reports"],
        parameters=COMMON_PARAMS + [
            OpenApiParameter("method", str, description="cash,card,transfer"),
            OpenApiParameter("kind", str, description="down_payment,installment,full"),
            OpenApiParameter("is_cancelled", bool),
        ],
        responses={(200, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"): OpenApiTypes.BINARY},
        summary="Excel: платежи за период",
    )
    def get(self, request):
        lang = request.query_params.get("lang", "ru")
        t = T.get(lang, T["ru"])
        qs = Payment.objects.select_related("sale__client", "sale__apartment__block__project", "created_by").prefetch_related(
            "sale__extra_apartments")
        payments = PaymentFilter(request.query_params, queryset=qs, request=request).qs.order_by("paid_at", "id")
        wb = Workbook()
        ws = _sheet(wb, t["payments"], [
            t["pay_date"], t["client"], t["phone"], t["contract"], t["object"], t["block"], t["apt"], t["kind"],
            t["method"], t["amount"], t["receipt"], t["comment"], t["accepted"], t["cancelled"],
        ], first=True)
        fills = {}
        for p in payments:
            a = p.sale.apartment
            ws.append([
                p.paid_at, p.sale.client.full_name, p.sale.client.phone, p.sale.contract_number, a.block.project.name,
                a.block.name, _numbers(p.sale), t["kinds"].get(p.kind, p.kind), t["methods"].get(p.method, p.method),
                0 if p.is_cancelled else p.amount, p.receipt_number, p.comment or p.cancel_reason,
                _seller(p.created_by), "✓" if p.is_cancelled else "",
            ])
            if p.is_cancelled:
                fills[ws.max_row] = OVERDUE_FILL
        _finish(ws, money_cols={10}, date_cols={1}, fills=fills,
                widths=[12, 28, 16, 14, 18, 8, 7, 16, 14, 13, 12, 30, 18, 9], total_cols=(10,), totals_label=t["totals"])
        return _response(wb, "tolovlar" if lang == "uz" else "platezhi")
