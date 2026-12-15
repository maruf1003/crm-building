from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    """Пользователь CRM. Роль определяет права в API."""

    class Role(models.TextChoices):
        ADMIN = "admin", "Администратор (только просмотр)"
        SELLER = "seller", "Продавец"
        CLIENT = "client", "Клиент (личный кабинет)"

    role = models.CharField("Роль", max_length=16, choices=Role.choices, default=Role.SELLER)
    phone = models.CharField("Телефон", max_length=32, blank=True)
    client = models.OneToOneField(
        "crm.Client", verbose_name="Клиент", on_delete=models.CASCADE, null=True, blank=True,
        related_name="portal_user", help_text="Только для роли «Клиент»: чей личный кабинет",
    )

    class Meta:
        verbose_name = "Пользователь"
        verbose_name_plural = "Пользователи"

    @property
    def is_seller(self) -> bool:
        return self.role == self.Role.SELLER

    @property
    def is_client(self) -> bool:
        return self.role == self.Role.CLIENT

    @property
    def is_staff_member(self) -> bool:
        """Сотрудник компании (продавец, администратор или суперпользователь), а не клиент."""
        return self.is_superuser or not self.is_client

    @property
    def can_write(self) -> bool:
        """Писать данные через API может только продавец (суперпользователь — тоже)."""
        return self.is_active and (self.is_seller or self.is_superuser) and not self.is_client

    def __str__(self) -> str:
        return self.get_full_name() or self.username
