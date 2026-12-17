# Sultan Saray CRM

CRM для строительной компании: объекты, блоки (дома) с 3D-моделями, квартиры, клиенты, продажи,
беспроцентная рассрочка с автоматическим графиком, учёт платежей, просрочки, дашборд и Excel-отчёты.

**Стек:** Django 6 + Django REST Framework + PostgreSQL 16 · React 19 + Vite + TypeScript ·
Swagger (drf-spectacular) · Django-админка Jazzmin · 3D через `<model-viewer>` (GLB/GLTF, AR на телефоне).

## Возможности

| Раздел | Что умеет |
|---|---|
| Объекты и блоки | Объект → блоки (этажность, подъезды, срок сдачи) → квартиры. Загрузка 3D-модели блока (.glb/.gltf), превью, ссылка на внешний 3D-тур. Режим «Показать клиенту» — полноэкранный 3D с ценами «от». |
| Квартиры | Номер, подъезд, этаж, комнаты, площадь, цена за м², цена (авто = площадь × цена м²), коробка/ремонт, балкон, планировка. Шахматка по подъездам и этажам, бронь с датой, массовое заполнение блока по шаблону этажа. |
| Клиенты | ФИО, телефоны, почта, Telegram, паспорт, адрес, заметки. Итоги: оплачено, долг, просрочка. |
| Продажи | Полная оплата или рассрочка. Первый взнос и срок задаются при каждой продаже. График строится автоматически (поровну, округление до $1, остаток — в последний месяц), его можно отредактировать до и после оформления или пересоздать. Отмена продажи с причиной освобождает квартиру. |
| Платежи | Платёж автоматически гасит самые ранние месяцы графика (FIFO). Статусы строк: оплачен / частично / предстоит / **просрочен** (выделен цветом). Отмена платежа с причиной, квитанция для печати. |
| Документы | Договор PDF и любые другие файлы (Word, Excel, JPG, PNG, ZIP…), проверка расширения, сигнатуры и размера. |
| Дашборд | Сумма договоров, оплачено, остаток, просрочка, ожидаемые поступления, график «получено / по графику», квартиры по блокам, должники, продавцы, комнатность. |
| Отчёты | Excel: графики оплат (сводка по клиентам + все строки, просрочки подсвечены) и платежи за период. Заголовки RU или UZ. |
| Фильтры | Объект, блок, подъезд, этаж, комнаты, отделка, статус, цена/площадь от-до, продавец, период, просрочка, долг, способ оплаты, поиск. Фильтры хранятся в URL. |
| Языки | Интерфейс на русском и узбекском (переключатель). Валюта — USD. |

## Роли

* **Продавец (`seller`)** — ведёт весь учёт: объекты, квартиры, клиенты, продажи, платежи, документы.
* **Администратор (`admin`)** — только просмотр: дашборд, отчёты, все списки; в Django-админке — только чтение.
* **Суперпользователь** — создаёт пользователей в Django-админке (`/admin/`).

## Безопасность

* JWT: короткий access-токен (15 мин) хранится только в памяти, refresh-токен — в `httpOnly` cookie с ротацией и чёрным списком.
* Права проверяются на каждом эндпоинте по роли; ограничение частоты запросов (вход — 10/мин).
* Загруженные файлы не лежат в открытом доступе: API выдаёт подписанные ссылки с ограниченным сроком.
* Проверка файлов по расширению, сигнатуре (magic bytes) и размеру.
* Продажи и платежи не удаляются, а отменяются с указанием причины; журнал действий (`AuditLog`).
* HTTPS-заголовки (HSTS, secure cookies, nosniff, X-Frame-Options), секреты — только в `.env`.

## Быстрый запуск (Docker)

```bash
cp .env.example backend/.env  # задайте DJANGO_SECRET_KEY и POSTGRES_PASSWORD
docker compose --env-file backend/.env up -d --build
docker compose --env-file backend/.env exec backend python manage.py migrate
docker compose --env-file backend/.env exec backend python manage.py createsuperuser
# по желанию демо-данные (пользователи admin / seller / seller2):
docker compose --env-file backend/.env exec backend python manage.py seed_demo --password "СвойПароль123"
```

Миграции при старте контейнера не применяются — их запускают вручную. Сервер и CI/CD: [DEPLOY.md](DEPLOY.md).

Откройте http://localhost:8080. Swagger: `/api/docs/`, ReDoc: `/api/redoc/`, админка: `/admin/`.

## Разработка без Docker

```bash
# backend
cd backend
python -m venv .venv && .venv/bin/pip install -r requirements.txt   # Windows: .venv\Scripts\pip
echo DJANGO_DEBUG=1 > ../.env                                        # + POSTGRES_* при необходимости
python manage.py migrate        # миграции лежат в git
python manage.py seed_demo
python manage.py runserver

# frontend (в другом терминале)
cd frontend
npm install
npm run dev        # http://localhost:5173, /api проксируется на :8000
```

Без PostgreSQL для быстрого демо можно задать `USE_SQLITE=1` (база в `backend/db.sqlite3`).

Изменили модели — создайте миграцию и закоммитьте её вместе с кодом:
`python manage.py makemigrations accounts crm`. CI не пропустит изменения моделей без миграции.

Тесты: `cd backend && python manage.py test`.

## 3D-модели

Загружайте файлы **.glb** (рекомендуется) или .gltf до 150 МБ. Экспорт: Blender (File → Export → glTF 2.0),
SketchUp (расширение glTF Exporter), 3ds Max / Revit (через Babylon.js exporter или Blender).
На телефонах кнопка **AR** показывает дом в дополненной реальности.

## Структура

```
backend/
  config/        настройки, urls (Swagger, админка)
  accounts/      пользователь с ролью, JWT-вход через httpOnly cookie
  crm/
    models.py    Project → Block → Apartment; Client; Sale → Installment, Payment, Document; AuditLog
    services.py  график рассрочки, распределение платежей, отмены
    selectors.py суммы, долг, просрочка в SQL
    views.py, filters.py, serializers.py, dashboard.py, reports.py (xlsx)
frontend/src/
  pages/         дашборд, объекты, блок (3D + шахматка), квартиры, клиенты, продажи, графики, платежи, отчёты
  components/    Layout, Model3D, ChessBoard, ScheduleEditor, ui
  i18n/          словари RU / UZ
```
