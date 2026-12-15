from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    """Пользователь CRM. Роль определяет права в API."""

    class Role(models.TextChoices):
        ADMIN = "admin", "Администратор (только просмотр)"
        SELLER = "seller", "Продавец"

    role = models.CharField("Роль", max_length=16, choices=Role.choices, default=Role.SELLER)
    phone = models.CharField("Телефон", max_length=32, blank=True)

    class Meta:
        verbose_name = "Пользователь"
        verbose_name_plural = "Пользователи"

    @property
    def is_seller(self) -> bool:
        return self.role == self.Role.SELLER

    @property
    def can_write(self) -> bool:
        """Писать данные через API может только продавец (суперпользователь — тоже)."""
        return self.is_active and (self.is_seller or self.is_superuser)

    def __str__(self) -> str:
        return self.get_full_name() or self.username
