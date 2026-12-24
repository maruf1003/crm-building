"""Демо-данные: объект, блоки, квартиры, клиенты, продажи с графиками и платежами.

    python manage.py seed_demo --password Demo12345!
Создаёт пользователей admin (только просмотр) и seller (продавец).
"""

import random
from datetime import timedelta
from decimal import Decimal

from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone

from accounts.models import User
from crm import services
from crm.models import Apartment, Block, Client, Payment, Project, Sale

FIRST = ["Азиз", "Дилноза", "Бекзод", "Нилуфар", "Шахзод", "Малика", "Жасур", "Гулнора", "Отабек", "Сабина",
         "Фаррух", "Камола", "Улугбек", "Зарина", "Санжар", "Мохира"]
LAST = ["Каримов", "Юсупова", "Рахимов", "Абдуллаева", "Турсунов", "Исмоилова", "Холматов", "Назарова",
        "Эргашев", "Султонова", "Мирзаев", "Хасанова"]
LAYOUT = [(1, Decimal("33.54")), (2, Decimal("47.00")), (2, Decimal("51.00")), (3, Decimal("68.40"))]


class Command(BaseCommand):
    help = "Заполняет базу демонстрационными данными"

    def add_arguments(self, parser):
        parser.add_argument("--password", default="Demo12345!", help="Пароль для admin и seller")
        parser.add_argument("--clients", type=int, default=24)

    @transaction.atomic
    def handle(self, *args, password, clients, **opts):
        random.seed(7)
        admin, _ = User.objects.get_or_create(
            username="admin", defaults={"role": User.Role.ADMIN, "first_name": "Админ", "is_staff": True}
        )
        admin.set_password(password)
        admin.save()
        seller, _ = User.objects.get_or_create(
            username="seller", defaults={"role": User.Role.SELLER, "first_name": "Продавец", "last_name": "Один"}
        )
        seller.set_password(password)
        seller.save()
        seller2, _ = User.objects.get_or_create(
            username="seller2", defaults={"role": User.Role.SELLER, "first_name": "Продавец", "last_name": "Два"}
        )
        seller2.set_password(password)
        seller2.save()

        if Project.objects.filter(name="Sultan Saray").exists():
            self.stdout.write("Демо-данные уже есть.")
            return

        project = Project.objects.create(
            name="Sultan Saray", address="г. Ташкент (демо-адрес)", status=Project.Status.CONSTRUCTION,
            description="Жилой комплекс. Демо-данные для показа возможностей CRM.",
        )
        today = timezone.localdate()
        apartments = []
        for name, floors, entrances in (("4", 9, 2), ("5", 9, 2), ("6", 7, 1)):
            block = Block.objects.create(
                project=project, name=name, floors=floors, entrances=entrances,
                completion_date=today.replace(year=today.year + 1, month=12, day=1),
                default_price_per_m2=Decimal("410"),
            )
            number = 1
            for entrance in range(1, entrances + 1):
                for floor in range(1, floors + 1):
                    for rooms, area in LAYOUT:
                        apartments.append(Apartment.objects.create(
                            block=block, number=number, entrance=entrance, floor=floor, rooms=rooms, area=area,
                            price_per_m2=Decimal("410"),
                            finish=Apartment.Finish.RENOVATED if floor > 6 else Apartment.Finish.SHELL,
                        ))
                        number += 1

        random.shuffle(apartments)
        for i in range(clients):
            apt = apartments[i]
            client = Client.objects.create(
                full_name=f"{random.choice(LAST)} {random.choice(FIRST)}",
                phone=f"+998 9{random.randint(0, 9)} {random.randint(100, 999)} {random.randint(10, 99)} {random.randint(10, 99)}",
                telegram=f"@client{i + 1}", email=f"client{i + 1}@example.com", created_by=seller,
            )
            contract_date = today - timedelta(days=random.randint(20, 420))
            full = i % 6 == 0
            price = apt.price
            discount = Decimal(random.choice([0, 0, 500, 1000]))
            down = (price * Decimal(random.choice(["0.2", "0.3", "0.4", "0.5"]))).quantize(Decimal("1"))
            months = random.choice([12, 18, 24, 36])
            sale = services.create_sale(
                user=random.choice([seller, seller2]), apartment=apt, client=client,
                contract_number=f"SS-{contract_date.year}-{i + 1:04d}", contract_date=contract_date, price=price,
                discount=discount, payment_type=Sale.PaymentType.FULL if full else Sale.PaymentType.INSTALLMENT,
                down_payment=price - discount if full else down, months=0 if full else months,
                first_due_date=None if full else services.add_months(contract_date, 1),
                payment_day=None if full else contract_date.day,
            )
            if full:
                continue
            # Платежи: большинство платят вовремя, часть отстаёт
            discipline = random.choice([1.0, 1.0, 1.0, 0.7, 0.4])
            for inst in sale.installments.filter(due_date__lte=today):
                if random.random() <= discipline:
                    services.add_payment(
                        sale, sale.seller, amount=inst.amount, kind=Payment.Kind.INSTALLMENT,
                        paid_at=inst.due_date + timedelta(days=random.randint(-3, 4)),
                        method=random.choice(list(Payment.Method.values)),
                    )
        for apt in apartments[clients:clients + 5]:
            apt.status = Apartment.Status.RESERVED
            apt.reserved_until = today + timedelta(days=3)
            apt.reserved_for = "Демо-бронь"
            apt.save()
        self.stdout.write(self.style.SUCCESS(
            f"Готово: {len(apartments)} квартир, {clients} продаж. Логины: admin / seller / seller2, пароль: {password}"
        ))
