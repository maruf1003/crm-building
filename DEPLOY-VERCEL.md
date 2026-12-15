# Деплой на Vercel

Два проекта Vercel из одного репозитория:

| Проект | Root Directory | Что внутри |
|---|---|---|
| `sultan-saray-crm-api` | `backend` | Django (Python Function), Neon Postgres, Vercel Blob (private) |
| `sultan-saray-crm` | `frontend` | React (Vite), проксирует `/api`, `/admin`, `/static` на backend |

## Backend

1. `cd backend && vercel link` → новый проект `sultan-saray-crm-api`.
2. Подключить базу: Marketplace → Neon (Vercel добавит `DATABASE_URL`).
3. Подключить Blob store (access **private**) → Vercel добавит `BLOB_READ_WRITE_TOKEN`/`BLOB_STORE_ID`.
4. Переменные окружения (Production):
   - `DJANGO_SECRET_KEY` — длинная случайная строка
   - `STORAGE_BACKEND=vercel_blob`
   - `DJANGO_CSRF_TRUSTED_ORIGINS=https://<frontend>.vercel.app`
   - `CORS_ALLOWED_ORIGINS=https://<frontend>.vercel.app`
   - `MAX_MODEL3D_SIZE_MB=4`, `MAX_DOCUMENT_SIZE_MB=4`, `MAX_IMAGE_SIZE_MB=4` (лимит тела запроса Vercel 4.5 МБ;
     с `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1` и памятью 4 ГБ — до 20 МБ)
5. `vercel deploy --prod`.
6. Миграции и суперпользователь (с локальной машины):
   `vercel env pull .env.production.local --environment=production`, затем с этими переменными
   `python manage.py makemigrations accounts crm`, `python manage.py migrate` и `python manage.py ensure_superuser --username admin --password ...`.

## Frontend

1. В `frontend/vercel.json` заменить `BACKEND_HOST` на домен backend-проекта.
2. `cd frontend && vercel link` → проект `sultan-saray-crm`, `vercel deploy --prod`.

Большие 3D-модели (>4 МБ) на Vercel лучше давать ссылкой на внешний 3D-тур (поле «Ссылка на внешний 3D-тур»)
или перейти на VPS (docker compose), где лимит 150 МБ.
