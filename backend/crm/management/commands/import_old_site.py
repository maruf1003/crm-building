"""Перенос данных старого сайта продаж (Supabase) в CRM.

    python manage.py import_old_site --file old-site-data.json --wipe

--wipe сначала удаляет ВСЕ объекты, блоки, квартиры, клиентов, продажи, платежи и документы
(например, демо-данные). Пользователи не трогаются.
Файл JSON: apartments (id b4-11, block, no, entrance, floor, rooms, area), sales (ключ — id квартиры),
payments (apt, date, amount, kind down|monthly, note, cancelled, reason).
"""

import json
from collections import defaultdict
from datetime import date
from decimal import ROUND_DOWN, Decimal

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from accounts.models import User
from crm import services
from crm.models import Apartment, AuditLog, Block, Client, Document, Installment, Payment, Project, Sale

CENT = Decimal("0.01")
PPM = Decimal("410")


def phone(raw: str) -> str:
    digits = "".join(c for c in raw if c.isdigit())
    if len(digits) == 9:
        return f"+998 {digits[:2]} {digits[2:5]} {digits[5:7]} {digits[7:]}"
    return raw.strip()


def schedule(sale: dict, first_due: date) -> list[dict]:
    """Как на старом сайте: остаток делится поровну (до цента), последний месяц добирает разницу,
    либо берутся суммы, введённые вручную (plan)."""
    rest = Decimal(str(sale["price"])) - Decimal(str(sale["down"]))
    months = sale["months"]
    if sale.get("plan"):
        amounts = [Decimal(str(a)) for a in sale["plan"]]
    else:
        base = (rest / months).quantize(CENT, rounding=ROUND_DOWN)
        amounts = [base] * (months - 1) + [rest - base * (months - 1)]
    if sum(amounts) != rest:
        raise CommandError(f"График не сходится с остатком: {sale['buyer']}")
    return [{"due_date": services.add_months(first_due, i), "amount": a} for i, a in enumerate(amounts)]


class Command(BaseCommand):
    help = "Переносит квартиры, продажи и платежи старого сайта в CRM"

    def add_arguments(self, parser):
        parser.add_argument("--file", required=True)
        parser.add_argument("--wipe", action="store_true", help="Сначала удалить все текущие данные CRM")
        parser.add_argument("--user", help="Логин, от имени которого записать продажи (по умолчанию — первый суперпользователь)")

    @transaction.atomic
    def handle(self, *args, file, wipe, user, **opts):
        data = json.load(open(file, encoding="utf-8"))
        if isinstance(data["apartments"], str):  # компактно: "b4-1,подъезд,этаж,комнат,площадь;..."
            data["apartments"] = [
                dict(id=i, block=int(i[1:].split("-")[0]), no=int(i.split("-")[1]), entrance=int(e), floor=int(f),
                     rooms=int(r), area=float(a))
                for i, e, f, r, a in (x.split(",")[:5] for x in data["apartments"].split(";") if x.strip())
            ]
        actor = (User.objects.filter(username=user).first() if user
                 else User.objects.filter(is_superuser=True).order_by("id").first() or User.objects.order_by("id").first())
        if not actor:
            raise CommandError("Нет ни одного пользователя: сначала создайте суперпользователя.")

        # 3D-модели, фото и ссылки на туры блоков сохраняем: в старом сайте их нет, а загружали их вручную
        BLOCK_MEDIA = ("cover", "model_3d", "model_3d_poster", "tour_url", "description", "completion_date")
        kept_media = {b.name: {f: getattr(b, f) for f in BLOCK_MEDIA} for b in Block.objects.all()} if wipe else {}
        project_cover = Project.objects.filter(name="Sultan Saray").values_list("cover", flat=True).first() if wipe else None

        if wipe:
            for model in (Payment, Installment, Document, Sale, Client, Apartment, Block, Project, AuditLog):
                model.objects.all().delete()
            self.stdout.write("Старые данные CRM удалены.")
        elif Project.objects.filter(name="Sultan Saray").exists():
            raise CommandError("Объект Sultan Saray уже есть. Запустите с --wipe, чтобы заменить данные.")

        project = Project.objects.create(name="Sultan Saray", status=Project.Status.CONSTRUCTION, cover=project_cover or "")
        by_block = defaultdict(list)
        for a in data["apartments"]:
            by_block[a["block"]].append(a)
        apts = {}
        for b in sorted(by_block):
            rows = by_block[b]
            block = Block.objects.create(
                project=project, name=str(b), floors=max(r["floor"] for r in rows),
                entrances=max(r["entrance"] for r in rows), default_price_per_m2=PPM,
                **{f: v for f, v in kept_media.get(str(b), {}).items() if v},
            )
            for r in sorted(rows, key=lambda r: r["no"]):
                apts[r["id"]] = Apartment.objects.create(
                    block=block, number=r["no"], entrance=r["entrance"], floor=r["floor"], rooms=r["rooms"],
                    area=Decimal(str(r["area"])), price_per_m2=PPM,
                )

        clients = {}
        shared = defaultdict(list)
        for key, s in data["sales"].items():
            if s.get("contract"):
                shared[s["contract"]].append(key)
        payments = defaultdict(list)
        for p in data["payments"]:
            payments[p["apt"]].append(p)

        # Квартиры с одним номером договора — один договор: общая сумма, один график, общие платежи
        groups, seen = [], set()
        for key, s in sorted(data["sales"].items(), key=lambda kv: (kv[1]["date"], kv[0])):
            if key in seen:
                continue
            keys = sorted(shared[s["contract"]], key=lambda k: apts[k].number) if s.get("contract") else [key]
            seen.update(keys)
            groups.append(keys)

        for keys in groups:
            parts = [data["sales"][k] for k in keys]
            s = parts[0]
            apt = apts[keys[0]]
            client = clients.get(s["buyer"])
            tel = phone(s["phone"])
            if client is None:
                client = clients[s["buyer"]] = Client.objects.create(full_name=s["buyer"], phone=tel, created_by=actor)
            elif tel != client.phone and not client.phone2:
                client.phone2 = tel
                client.save(update_fields=["phone2"])
            number = s.get("contract") or f"{apt.block.name}-{apt.number}"
            contract_date = date.fromisoformat(s["date"])
            first_due = services.add_months(contract_date, 1)
            rows = None
            if len(parts) > 1 and not any(p.get("plan") for p in parts):  # общий договор: общий остаток поровну
                rows = schedule({"buyer": s["buyer"], "months": s["months"],
                                 "price": sum(Decimal(str(p["price"])) for p in parts),
                                 "down": sum(Decimal(str(p["down"])) for p in parts)}, first_due)
                parts_for_rows = []
            else:
                parts_for_rows = parts
            for part in parts_for_rows:  # графики квартир договора складываются помесячно
                part_rows = schedule(part, first_due)
                rows = part_rows if rows is None else [
                    {"due_date": a["due_date"], "amount": a["amount"] + b["amount"]} for a, b in zip(rows, part_rows)
                ]
            price = sum(Decimal(str(p["price"])) for p in parts)
            down = sum(Decimal(str(p["down"])) for p in parts)
            area = sum(apts[k].area for k in keys)
            sale = services.create_sale(
                user=actor, apartment=apt, client=client, contract_number=number, contract_date=contract_date,
                price=price, discount=Decimal("0"), payment_type=Sale.PaymentType.INSTALLMENT,
                down_payment=down, months=s["months"], first_due_date=first_due,
                notes="\n".join(p["note"] for p in parts if p.get("note")), record_down_payment=False, schedule=rows,
                extra_apartments=[apts[k] for k in keys[1:]],
                price_per_m2=(price / area).quantize(CENT) if len(keys) > 1 else None,
            )
            down_left = down
            for p in sorted((p for k in keys for p in payments.get(k, [])), key=lambda p: p["date"]):
                amount = Decimal(str(p["amount"]))
                chunks = []
                if p["kind"] == "down" and not p.get("cancelled") and down_left > 0:
                    d = min(amount, down_left)
                    down_left -= d
                    chunks.append((Payment.Kind.DOWN_PAYMENT, d, p.get("note", "") or "Первый взнос"))
                    amount -= d
                if amount > 0:
                    note = p.get("note", "") if p["kind"] == "monthly" else "Сверх первого взноса (перенос со старого сайта)"
                    chunks.append((Payment.Kind.INSTALLMENT, amount, note))
                for kind, amt, note in chunks:
                    Payment.objects.create(
                        sale=sale, kind=kind, amount=amt, paid_at=date.fromisoformat(p["date"]),
                        method=Payment.Method.CASH, comment=(note or "")[:300], created_by=actor,
                        is_cancelled=p.get("cancelled", False), cancel_reason=p.get("reason", ""),
                    )
            services.reallocate(sale)
            services.refresh_status(sale)

        self.stdout.write(self.style.SUCCESS(
            f"Перенесено: блоков {len(by_block)}, квартир {len(apts)}, клиентов {len(clients)}, "
            f"договоров {len(groups)} (квартир продано {len(data['sales'])}), платежей {len(data['payments'])}."
        ))
