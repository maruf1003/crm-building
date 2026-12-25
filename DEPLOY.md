# Деплой на сервер и CI/CD

Сервер: Ubuntu, проект в `/opt/crm-building`, запуск через Docker Compose, наружу через Cloudflare Tunnel.

## Как это работает

1. Вы пушите в `main`, или PR открыт в `main`.
2. **CI** (`.github/workflows/ci.yml`) проверяет:
   - бэкенд: `manage.py check`, отсутствие несозданных миграций (`makemigrations --check`), тесты;
   - фронтенд: `npm run lint` и `npm run build`.
3. Если CI на `main` прошёл, **Deploy** (`.github/workflows/deploy.yml`) по SSH заходит на сервер,
   выполняет `git pull` и `bash deploy.sh`:
   - собирает новые образы;
   - если **миграций нет**, перезапускает контейнеры: сайт обновлён;
   - если **есть новые миграции**, останавливается с ошибкой. Сайт продолжает работать на прежней
     версии, а миграции вы применяете вручную (см. ниже).

Миграции хранятся в git. Создаются они только локально (`makemigrations`), на сервере только применяются.

## Разовая настройка

### 1. Ключ для GitHub (на своём компьютере)

```bash
ssh-keygen -t ed25519 -f crm_deploy -N "" -C "github-deploy"
```

Появятся два файла: `crm_deploy` (секретный ключ) и `crm_deploy.pub` (публичный).

### 2. Разрешить этот ключ на сервере

Зайдите на сервер под обычным пользователем (например, `ubuntu`, **не** root):

```bash
nano ~/.ssh/authorized_keys      # вставьте в конец одной строкой содержимое crm_deploy.pub
```

Разрешите пользователю без пароля **только две команды деплоя**:

```bash
sudo visudo -f /etc/sudoers.d/crm-deploy
```

Вставьте одну строку, сохраните (`Ctrl+O`, `Enter`, `Ctrl+X`):

```
ubuntu ALL=(root) NOPASSWD: /usr/bin/git -C /opt/crm-building pull --ff-only, /usr/bin/bash /opt/crm-building/deploy.sh
```

Проверка (должна пройти без запроса пароля):

```bash
sudo -k; sudo -n /usr/bin/git -C /opt/crm-building pull --ff-only
```

Всё остальное через sudo по-прежнему спрашивает пароль. Файлы в `/opt/crm-building` должны принадлежать
root, а не `ubuntu`: иначе `ubuntu` мог бы изменить `deploy.sh` и выполнить что угодно от root.

Проверка с компьютера: `ssh -i crm_deploy ubuntu@<IP-сервера>` должен пустить без пароля.

### 3. Секреты в GitHub

Откройте репозиторий → **Settings → Secrets and variables → Actions → New repository secret**:

| Имя        | Значение                                                         |
|------------|------------------------------------------------------------------|
| `SSH_HOST` | IP-адрес сервера                                                 |
| `SSH_USER` | `ubuntu` (пользователь из шага 2)                                |
| `SSH_KEY`  | всё содержимое файла `crm_deploy`, включая строки `-----BEGIN…` и `-----END…` |
| `SSH_PORT` | только если SSH не на 22                                         |

После этого удалите `crm_deploy` с компьютера: он хранится только в GitHub.

### 4. Первый запуск

GitHub → **Actions → Deploy → Run workflow**. Зелёная галочка означает, что сервер обновлён.

## Обычная работа

Изменили код → `git push` в `main` → через несколько минут сайт обновлён сам.
Ход выполнения виден во вкладке **Actions**.

## Если меняли модели (миграции)

### Локально

```bash
cd backend
python manage.py makemigrations accounts crm
python manage.py migrate
git add */migrations/*.py
git commit -m "..."  &&  git push
```

Если забыть закоммитить миграцию, CI упадёт на шаге «Миграции созданы для всех изменений моделей».

### На сервере, когда Deploy остановился из-за миграций

В логе Deploy будет `!!! Есть неприменённые миграции` и их список. Тогда:

1. Зайдите на сервер и станьте root:
   ```bash
   ssh ubuntu@<IP-сервера>
   sudo -i
   ```
2. Примените миграции одной командой:
   ```bash
   cd /opt/crm-building && bash deploy.sh migrate
   ```
   Команда сама:
   - делает бэкап базы в `/opt/crm-building/backups/crm-<дата>.sql.gz`;
   - применяет миграции;
   - проверяет, что неприменённых не осталось;
   - перезапускает сайт на новой версии.
3. В конце должно быть `==> Готово`. Откройте сайт и проверьте.

Миграции лучше применять, когда в CRM никто не работает: на время миграции старая версия сайта
может выдавать ошибки, если миграция удаляет или переименовывает поля.

### Если миграция сломала базу — откат из бэкапа

```bash
cd /opt/crm-building
ls backups/                                   # выберите нужный файл
dc() { docker compose --env-file backend/.env "$@"; }
dc stop backend
dc exec -T db sh -c 'dropdb -U "$POSTGRES_USER" "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
gunzip -c backups/crm-<дата>.sql.gz | dc exec -T db sh -c 'psql -U "$POSTGRES_USER" "$POSTGRES_DB"'
git log --oneline -5                          # найдите коммит до миграции
git checkout <коммит>  &&  bash deploy.sh     # старый код на восстановленной базе
```

Когда исправление будет в `main`, вернитесь на ветку: `git checkout main && git pull`, затем запустите Deploy.

## Бэкап в Telegram (два раза в неделю)

`backup.sh` делает дамп базы, шифрует его паролем и присылает файлом в Telegram.
На сервере в `/opt/backups` остаётся только последняя копия, прежние удаляются после успешной отправки. Вся история
хранится в чате Telegram, не очищайте его. Если бэкап не удался, бот пришлёт сообщение об ошибке, старая копия останется.

### Настройка (один раз)

1. В Telegram откройте **@BotFather** → `/newbot` → придумайте имя. Он выдаст **токен** вида `123456:ABC…`.
2. Откройте своего нового бота и нажмите **Start**, иначе бот не сможет вам писать.
3. Узнайте свой chat id: откройте в браузере `https://api.telegram.org/bot<ТОКЕН>/getUpdates` и найдите
   `"chat":{"id":123456789` — это число и есть chat id.
4. На сервере под root:
   ```bash
   cd /opt/crm-building
   nano .env.backup
   ```
   ```
   TELEGRAM_BOT_TOKEN=<токен>
   TELEGRAM_CHAT_ID=<chat id>
   BACKUP_PASSWORD=<длинный пароль — запишите его в надёжное место>
   ```
   ```bash
   chmod 600 .env.backup
   bash backup.sh            # проверка: файл должен прийти в Telegram
   ```
5. Расписание: `crontab -e` и две строки (воскресенье 00:00 и среда 23:59 по времени сервера, узнать — `date`):
   ```
   0 0 * * 0 /usr/bin/bash /opt/crm-building/backup.sh >> /var/log/crm-backup.log 2>&1
   59 23 * * 3 /usr/bin/bash /opt/crm-building/backup.sh >> /var/log/crm-backup.log 2>&1
   ```

Без `BACKUP_PASSWORD` бэкап уйдёт незашифрованным: в нём данные клиентов, лучше так не делать.
Пароль потеряете — расшифровать бэкапы будет нельзя.

### Восстановление из файла из Telegram

```bash
# 1. расшифровать (на сервере или любом Linux/Git Bash с openssl)
openssl enc -d -aes-256-cbc -pbkdf2 -in crm-2026-12-20_03-00.dump.enc -out crm.dump
# 2. залить в базу (сайт на это время остановлен)
cd /opt/crm-building
dc() { docker compose --env-file backend/.env "$@"; }
dc stop backend
dc exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' < crm.dump
dc start backend
```

Загруженные файлы (фото, 3D, документы) в бэкап базы не входят — они в Docker-томе `media`.

## Telegram-бот для клиентов

Напоминания о платежах приходят клиенту в Telegram. Бот отдельный, не тот, что присылает бэкапы.

1. В Telegram: **@BotFather** → `/newbot` → имя и адрес бота. Он выдаст токен.
2. На сервере под root. В `backend/.env` добавьте в конец строку `CLIENT_BOT_TOKEN=<токен>`:
   ```bash
   cd /opt/crm-building
   nano backend/.env
   docker compose --env-file backend/.env up -d
   docker compose --env-file backend/.env exec -T backend python manage.py telegram_bot
   ```
   В ответе должно быть «Бот подключён».
3. Клиент в личном кабинете нажимает «Подключить Telegram», затем Start и «Поделиться номером» в боте (без номера напоминания не приходят).

Проверить состояние: та же команда с `--status`. Сменили токен — повторите шаг 2, клиентам переподключаться не нужно,
если бот тот же.

## Подпись и печать для договора

Договор (кнопка «Договор» в карточке продажи; открывается сам после оформления новой продажи)
печатается с подписью директора и печатью «SARAY BUILD». Эти картинки **не хранятся в git**
(репозиторий публичный) — их один раз кладут на сервер, в хранилище медиафайлов. Наружу по ссылке
они не раздаются: только сотрудникам внутри договора.

С компьютера, где лежат `imzo.png` (подпись) и `muhr.png` (печать) — PNG с прозрачным фоном:

```bash
scp imzo.png muhr.png ubuntu@<сервер>:/tmp/
```

На сервере:

```bash
cd /opt/crm-building
DC="docker compose --env-file backend/.env"
$DC exec -T backend python manage.py contract_assets sign  < /tmp/imzo.png
$DC exec -T backend python manage.py contract_assets stamp < /tmp/muhr.png
$DC exec -T backend python manage.py contract_assets      # проверка: sign/stamp — загружено
rm /tmp/imzo.png /tmp/muhr.png
```

Заменить — та же команда с новым файлом, убрать — `contract_assets sign --delete`.
Файлы лежат в томе `media` и переживают пересборку контейнеров; бэкап `backup.sh` их не включает —
храните исходные PNG у себя.

При печати в Chrome снимите галочку «Верхние и нижние колонтитулы», чтобы на листах не было даты и адреса.

## Полезные команды на сервере

```bash
cd /opt/crm-building
docker compose --env-file backend/.env ps                    # что запущено
docker compose --env-file backend/.env logs -f backend       # логи бэкенда
docker compose --env-file backend/.env exec backend python manage.py showmigrations   # [X] применена, [ ] нет
bash deploy.sh                                               # обновить вручную (после git pull)
```
