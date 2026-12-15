from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin

from .models import User


@admin.register(User)
class UserAdmin(BaseUserAdmin):
    list_display = ("username", "get_full_name", "role", "phone", "is_active", "last_login")
    list_filter = ("role", "is_active", "is_superuser")
    raw_id_fields = ("client",)
    search_fields = ("username", "first_name", "last_name", "phone", "email")
    fieldsets = BaseUserAdmin.fieldsets + (("CRM", {"fields": ("role", "phone", "client")}),)
    add_fieldsets = BaseUserAdmin.add_fieldsets + (
        ("CRM", {"fields": ("first_name", "last_name", "role", "phone", "client")}),
    )
