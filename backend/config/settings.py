"""Настройки проекта Sultan Saray CRM.

Все секреты и параметры окружения читаются из переменных окружения (.env).
"""

import os
from datetime import timedelta
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
# Настройки бэкенда — в backend/.env; корневой .env (docker compose) — запасной.
# Переменные окружения сервера важнее обоих файлов.
load_dotenv(BASE_DIR / ".env")
load_dotenv(BASE_DIR.parent / ".env")


def env_bool(name: str, default: bool = False) -> bool:
    return os.getenv(name, str(default)).strip().lower() in {"1", "true", "yes", "on"}


def env_list(name: str, default: str = "") -> list[str]:
    return [item.strip() for item in os.getenv(name, default).split(",") if item.strip()]


DEBUG = env_bool("DJANGO_DEBUG", False)
SECRET_KEY = os.getenv("DJANGO_SECRET_KEY", "")
if not SECRET_KEY:
    if DEBUG:
        SECRET_KEY = "dev-only-insecure-key-change-me"
    else:
        raise RuntimeError("DJANGO_SECRET_KEY не задан")

# Название в админке, Swagger и Telegram-боте. Меняется только переменной окружения (стенд на Vercel)
BRAND_NAME = os.getenv("BRAND_NAME", "").strip() or "Sultan Saray"

ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1")
if os.getenv("VERCEL"):
    ALLOWED_HOSTS += [".vercel.app"]
    for _var in ("VERCEL_URL", "VERCEL_PROJECT_PRODUCTION_URL", "VERCEL_BRANCH_URL"):
        if os.getenv(_var):
            ALLOWED_HOSTS.append(os.environ[_var])
CSRF_TRUSTED_ORIGINS = env_list("DJANGO_CSRF_TRUSTED_ORIGINS")

INSTALLED_APPS = [
    "jazzmin",
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "corsheaders",
    "rest_framework",
    "rest_framework_simplejwt.token_blacklist",
    "django_filters",
    "drf_spectacular",
    "drf_spectacular_sidecar",
    "accounts",
    "crm",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.locale.LocaleMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": os.getenv("POSTGRES_DB", "crm"),
        "USER": os.getenv("POSTGRES_USER", "postgres"),
        "PASSWORD": os.getenv("POSTGRES_PASSWORD", ""),
        "HOST": os.getenv("POSTGRES_HOST", "127.0.0.1"),
        "PORT": os.getenv("POSTGRES_PORT", "5432"),
        "CONN_MAX_AGE": 60,
    }
}
# Vercel / Neon: строка подключения DATABASE_URL имеет приоритет над POSTGRES_*
if os.getenv("DATABASE_URL"):
    from urllib.parse import parse_qs, urlparse

    _db = urlparse(os.environ["DATABASE_URL"])
    _opts = {k: v[0] for k, v in parse_qs(_db.query).items() if k in {"sslmode", "options"}}
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": _db.path.lstrip("/"),
            "USER": _db.username,
            "PASSWORD": _db.password,
            "HOST": _db.hostname,
            "PORT": _db.port or 5432,
            "CONN_MAX_AGE": 0,
            "OPTIONS": {"sslmode": "require", **_opts},
        }
    }

# Быстрый локальный запуск без PostgreSQL (только для демо/разработки): USE_SQLITE=1
if env_bool("USE_SQLITE", False):
    DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": BASE_DIR / "db.sqlite3"}}

AUTH_USER_MODEL = "accounts.User"

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 8}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "ru"
LANGUAGES = [("ru", "Русский"), ("uz", "O'zbekcha")]
TIME_ZONE = os.getenv("TIME_ZONE", "Asia/Tashkent")
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STORAGES = {
    "default": {
        "BACKEND": "crm.storage.VercelBlobStorage"
        if os.getenv("STORAGE_BACKEND") == "vercel_blob"
        else "django.core.files.storage.FileSystemStorage"
    },
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"},
}

# Загруженные файлы НЕ раздаются напрямую: только через подписанные ссылки (crm.views.media).
MEDIA_ROOT = Path(os.getenv("MEDIA_ROOT", BASE_DIR / "media"))
MEDIA_URL = "/media/"
SIGNED_MEDIA_MAX_AGE = int(os.getenv("SIGNED_MEDIA_MAX_AGE", 60 * 60 * 12))

DATA_UPLOAD_MAX_MEMORY_SIZE = 10 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 10 * 1024 * 1024
MAX_DOCUMENT_SIZE_MB = int(os.getenv("MAX_DOCUMENT_SIZE_MB", 25))
MAX_MODEL3D_SIZE_MB = int(os.getenv("MAX_MODEL3D_SIZE_MB", 150))
# HTML-туры квартир; Cloudflare на обычных тарифах не пропускает запросы больше 100 МБ
MAX_TOUR_SIZE_MB = int(os.getenv("MAX_TOUR_SIZE_MB", 90))
MAX_IMAGE_SIZE_MB = int(os.getenv("MAX_IMAGE_SIZE_MB", 10))

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# --- REST API ---------------------------------------------------------------
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework_simplejwt.authentication.JWTAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": ["accounts.permissions.IsSellerOrReadOnly"],
    "DEFAULT_FILTER_BACKENDS": [
        "django_filters.rest_framework.DjangoFilterBackend",
        "rest_framework.filters.SearchFilter",
        "rest_framework.filters.OrderingFilter",
    ],
    "DEFAULT_PAGINATION_CLASS": "crm.pagination.StandardPagination",
    "PAGE_SIZE": 25,
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "DEFAULT_THROTTLE_CLASSES": [
        "rest_framework.throttling.UserRateThrottle",
        "rest_framework.throttling.AnonRateThrottle",
    ],
    "DEFAULT_THROTTLE_RATES": {
        "user": "2000/hour",
        "anon": "100/hour",
        "login": os.getenv("LOGIN_RATE", "10/min"),
        "refresh": os.getenv("REFRESH_RATE", "60/min"),
    },
    "COERCE_DECIMAL_TO_STRING": False,
}

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=int(os.getenv("JWT_ACCESS_MINUTES", 15))),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=int(os.getenv("JWT_REFRESH_DAYS", 7))),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "UPDATE_LAST_LOGIN": True,
    "AUTH_HEADER_TYPES": ("Bearer",),
}
# refresh-токен хранится только в httpOnly cookie
JWT_REFRESH_COOKIE = "crm_refresh"
JWT_REFRESH_COOKIE_PATH = "/api/auth/"
JWT_COOKIE_SECURE = env_bool("JWT_COOKIE_SECURE", not DEBUG)
JWT_COOKIE_SAMESITE = os.getenv("JWT_COOKIE_SAMESITE", "Lax")

SPECTACULAR_SETTINGS = {
    "TITLE": f"{BRAND_NAME} CRM API",
    "DESCRIPTION": (
        "API учёта продаж квартир: объекты, блоки, квартиры, клиенты, продажи, "
        "графики рассрочки, платежи, документы, дашборд и отчёты.\n\n"
        "Авторизация: `POST /api/auth/login/` → `access` токен, далее заголовок "
        "`Authorization: Bearer <access>`. Роль `admin` только читает, роль `seller` ведёт учёт."
    ),
    "VERSION": "1.0.0",
    "SERVE_INCLUDE_SCHEMA": False,
    "SWAGGER_UI_DIST": "SIDECAR",
    "SWAGGER_UI_FAVICON_HREF": "SIDECAR",
    "REDOC_DIST": "SIDECAR",
    "COMPONENT_SPLIT_REQUEST": True,
    "ENUM_NAME_OVERRIDES": {
        "ApartmentStatusEnum": "crm.models.Apartment.Status",
        "SaleStatusEnum": "crm.models.Sale.Status",
        "InstallmentStatusEnum": "crm.models.Installment.Status",
        "PaymentMethodEnum": "crm.models.Payment.Method",
        "ProjectStatusEnum": "crm.models.Project.Status",
    },
    "SWAGGER_UI_SETTINGS": {"persistAuthorization": True, "displayRequestDuration": True},
}

# --- CORS / безопасность ------------------------------------------------------
CORS_ALLOWED_ORIGINS = env_list("CORS_ALLOWED_ORIGINS", "http://localhost:5173")
CORS_ALLOW_CREDENTIALS = True

SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
X_FRAME_OPTIONS = "SAMEORIGIN"
SESSION_COOKIE_HTTPONLY = True
CSRF_COOKIE_HTTPONLY = False
# За HTTPS-прокси (Cloudflare Tunnel, nginx): запрос считается https, ссылки на файлы строятся с https://
if not DEBUG or env_bool("DJANGO_BEHIND_PROXY", False):
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
if not DEBUG:
    SECURE_SSL_REDIRECT = env_bool("DJANGO_SSL_REDIRECT", not os.getenv("VERCEL"))
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = int(os.getenv("SECURE_HSTS_SECONDS", 60 * 60 * 24 * 30))
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": os.getenv("LOG_LEVEL", "INFO")},
}

# --- Jazzmin -------------------------------------------------------------------
JAZZMIN_SETTINGS = {
    "site_title": f"{BRAND_NAME} CRM",
    "site_header": BRAND_NAME,
    "site_brand": f"{BRAND_NAME} CRM",
    "welcome_sign": "Панель администратора",
    "copyright": BRAND_NAME,
    "search_model": ["crm.Client", "crm.Sale"],
    "user_avatar": None,
    "topmenu_links": [
        {"name": "Главная", "url": "admin:index"},
        {"name": "Swagger", "url": "/api/docs/", "new_window": True},
    ],
    "show_sidebar": True,
    "navigation_expanded": True,
    "order_with_respect_to": [
        "crm",
        "crm.Project",
        "crm.Block",
        "crm.Apartment",
        "crm.Client",
        "crm.Sale",
        "crm.Payment",
        "crm.Document",
        "accounts",
    ],
    "icons": {
        "accounts.User": "fas fa-user-tie",
        "auth.Group": "fas fa-users",
        "crm.Project": "fas fa-city",
        "crm.Block": "fas fa-building",
        "crm.Apartment": "fas fa-door-open",
        "crm.Client": "fas fa-address-card",
        "crm.Sale": "fas fa-file-signature",
        "crm.Installment": "fas fa-calendar-alt",
        "crm.Payment": "fas fa-money-bill-wave",
        "crm.Document": "fas fa-paperclip",
        "crm.AuditLog": "fas fa-history",
    },
    "changeform_format": "horizontal_tabs",
    "related_modal_active": True,
    "language_chooser": False,
}
JAZZMIN_UI_TWEAKS = {"theme": "default", "dark_mode_theme": None}


# --- Push-уведомления клиентам (Web Push / VAPID) и ежедневная рассылка ---------
# Ключи: python manage.py vapid_keys. Без ключей уведомления видны только в кабинете.
VAPID_PUBLIC_KEY = os.getenv("VAPID_PUBLIC_KEY", "")
VAPID_PRIVATE_KEY = os.getenv("VAPID_PRIVATE_KEY", "")
VAPID_SUBJECT = os.getenv("VAPID_SUBJECT", "mailto:admin@example.com")
# Секрет для /api/cron/reminders/ (Vercel Cron передаёт его в заголовке Authorization: Bearer ...)
CRON_SECRET = os.getenv("CRON_SECRET", "")

# --- Telegram-бот для клиентов (crm/telegram.py) --------------------------------
CLIENT_BOT_TOKEN = os.getenv("CLIENT_BOT_TOKEN", "").strip()
# Адрес сайта для ссылок и приёма сообщений бота; по умолчанию первый из CORS_ALLOWED_ORIGINS
SITE_URL = (os.getenv("SITE_URL", "") or next(iter(CORS_ALLOWED_ORIGINS), "")).rstrip("/")
