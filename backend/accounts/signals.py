"""Роль «admin» = наблюдатель: доступ в Django-админку только на просмотр."""

from django.contrib.auth.models import Group, Permission
from django.db.models.signals import post_migrate, post_save
from django.dispatch import receiver

from .models import User

VIEWERS_GROUP = "Наблюдатели (только просмотр)"


def viewers_group() -> Group:
    group, _ = Group.objects.get_or_create(name=VIEWERS_GROUP)
    perms = Permission.objects.filter(
        codename__startswith="view_", content_type__app_label__in=["crm", "accounts"]
    )
    group.permissions.set(perms)
    return group


@receiver(post_migrate)
def ensure_group(sender, **kwargs):
    if sender.name == "accounts":
        viewers_group()


@receiver(post_save, sender=User)
def sync_role(sender, instance: User, created, **kwargs):
    if instance.is_superuser:
        return
    group = Group.objects.filter(name=VIEWERS_GROUP).first() or viewers_group()
    if instance.role == User.Role.ADMIN:
        if not instance.is_staff:
            User.objects.filter(pk=instance.pk).update(is_staff=True)
        instance.groups.add(group)
    else:
        instance.groups.remove(group)
        if instance.role == User.Role.CLIENT and instance.is_staff:
            User.objects.filter(pk=instance.pk).update(is_staff=False)
