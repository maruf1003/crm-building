# Новый чистый сервер: установка с нуля

Ubuntu 22.04 или 24.04, проект в `/opt/crm-building`, сайт `https://crm.kulmatoff.uz` через Cloudflare Tunnel.
Выполняйте шаги по порядку. В `<угловых скобках>` — то, что вы подставляете сами.
Ежедневная работа после установки описана в [DEPLOY.md](DEPLOY.md).

## 0. До того, как провайдер сотрёт старый сервер

Попросите у провайдера старый диск или его снимок. Нужны:

| Что | Где на старом диске | Если не дадут |
|---|---|---|
| База | `/var/lib/docker/volumes/crm-building_pgdata/` | берём последний бэкап из Telegram, всё после его даты вносим заново |
| Фото, 3D, документы | `/var/lib/docker/volumes/crm-building_media/` | загружаем заново: **в бэкапе их нет** |
| Настройки | `/opt/crm-building/backend/.env` и `.env.backup` | создаём новые (шаги 4 и 9) |
| Свежие бэкапы | `/opt/backups/`, `/opt/crm-building/backups/` | бэкап из Telegram |

Приготовьте:

- IP нового сервера и доступ по SSH;
- последний файл `crm-….dump.enc` из Telegram и пароль `BACKUP_PASSWORD` (без пароля файл не открыть);
- вход в Cloudflare и в GitHub;
- `imzo.png` и `muhr.png`.

## 1. Вход и пользователь

На своём компьютере (PowerShell). Первая команда убирает отпечаток старого сервера, если IP прежний:

```bash
ssh-keygen -R <IP>
ssh ubuntu@<IP>
sudo -i
```

Если провайдер дал только `root`, зайдите под ним и создайте `ubuntu`:

```bash
adduser ubuntu
usermod -aG sudo ubuntu
```

Все команды ниже выполняются **на сервере под root**, если не сказано иное.

## 2. Программы

```bash
apt update && apt upgrade -y
apt install -y git curl cron openssl ufw docker.io docker-compose-v2 docker-buildx
systemctl enable --now docker cron
timedatectl set-timezone Asia/Tashkent
docker compose version
```

Если памяти меньше 4 ГБ (`free -h`), добавьте файл подкачки, иначе сборка может оборваться:

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

Файрвол. Если SSH не на порту 22, сначала разрешите свой порт (`ufw allow <порт>/tcp`), иначе потеряете доступ:

```bash
ufw allow 22/tcp
ufw --force enable
```

Порты 80 и 443 открывать не нужно: туннель сам подключается к Cloudflare изнутри.

## 3. Код

```bash
git clone https://github.com/maruf1003/crm-building.git /opt/crm-building
cd /opt/crm-building
```

## 4. Настройки `backend/.env`

Есть старый `.env` — положите его в `/opt/crm-building/backend/.env`, проверьте, что там есть строка
`HTTP_PORT=127.0.0.1:8080`, выполните `chmod 600 backend/.env` и переходите к шагу 5.

Нет — вставьте блок целиком, пароли создадутся сами:

```bash
cd /opt/crm-building
umask 077
cat > backend/.env <<END
POSTGRES_DB=crm
POSTGRES_USER=crm
POSTGRES_PASSWORD=$(openssl rand -hex 24)
POSTGRES_HOST=db
POSTGRES_PORT=5432
HTTP_PORT=127.0.0.1:8080
DJANGO_DEBUG=0
DJANGO_SECRET_KEY=$(openssl rand -hex 48)
DJANGO_ALLOWED_HOSTS=crm.kulmatoff.uz
DJANGO_CSRF_TRUSTED_ORIGINS=https://crm.kulmatoff.uz
CORS_ALLOWED_ORIGINS=https://crm.kulmatoff.uz
DJANGO_SSL_REDIRECT=1
TIME_ZONE=Asia/Tashkent
LOG_LEVEL=INFO
JWT_ACCESS_MINUTES=15
JWT_REFRESH_DAYS=7
JWT_COOKIE_SECURE=1
LOGIN_RATE=10/min
MAX_DOCUMENT_SIZE_MB=25
MAX_MODEL3D_SIZE_MB=150
MAX_TOUR_SIZE_MB=90
MAX_IMAGE_SIZE_MB=10
VAPID_SUBJECT=mailto:<ваша почта>
CRON_SECRET=$(openssl rand -hex 32)
END
umask 022
nano backend/.env        # впишите почту в VAPID_SUBJECT, сохраните: Ctrl+O, Enter, Ctrl+X
```

Ключи для push-уведомлений (только если `.env` новый):

```bash
dc() { docker compose --env-file backend/.env "$@"; }
dc build
dc run --rm -T --no-deps backend python manage.py vapid_keys >> backend/.env
grep -c '^VAPID_' backend/.env      # должно быть 3
```

С новыми ключами клиентам нужно будет один раз заново включить уведомления в кабинете.

**Сохраните копию `backend/.env` в менеджере паролей.** После первого запуска базы не меняйте
`POSTGRES_PASSWORD`: база запоминает его один раз.

## 5. База

`dc` — сокращение, после каждого нового входа на сервер задавайте его заново:

```bash
cd /opt/crm-building
dc() { docker compose --env-file backend/.env "$@"; }
```

### Вариант А. Из бэкапа Telegram (обычный случай)

На своём компьютере:

```bash
scp "<путь>\crm-….dump.enc" ubuntu@<IP>:/tmp/crm.dump.enc
```

На сервере (спросит `BACKUP_PASSWORD`):

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -in /tmp/crm.dump.enc -out /root/crm.dump
dc up -d --wait db
dc exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' < /root/crm.dump
```

`bad decrypt` означает неверный пароль. Восстанавливать нужно **до** шага 6, пока база пустая.

### Вариант Б. Без бэкапа, пустая база

Ничего не делайте, переходите к шагу 6.

### Если провайдер отдал старый диск

Не копируйте папку базы поверх новой наугад: сначала сделайте с неё копию. Нужны папка
`crm-building_pgdata` и старый `.env` вместе.

## 6. Запуск сайта

```bash
bash deploy.sh migrate
```

В конце должно быть `==> Готово`. Проверка, обе команды должны показать `200`:

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8080/
curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: crm.kulmatoff.uz' -H 'X-Forwarded-Proto: https' http://localhost:8080/admin/login/
```

Если базу восстановили, логины и пароли прежние. Если база пустая, создайте администратора:

```bash
dc exec backend python manage.py createsuperuser
```

Проверили данные после восстановления — удалите незашифрованную копию: `rm /root/crm.dump /tmp/crm.dump.enc`

## 7. Cloudflare Tunnel

Установка:

```bash
mkdir -p --mode=0755 /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-public-v2.gpg -o /usr/share/keyrings/cloudflare-public-v2.gpg
echo 'deb [signed-by=/usr/share/keyrings/cloudflare-public-v2.gpg] https://pkg.cloudflare.com/cloudflared any main' > /etc/apt/sources.list.d/cloudflared.list
apt update && apt install -y cloudflared
```

В Cloudflare Zero Trust откройте раздел туннелей (Networks → Tunnels, название меню может отличаться):

- **Старый туннель сайта есть в списке и настраивается в панели:** откройте его и скопируйте токен из команды установки.
- **Нет:** создайте новый туннель типа Cloudflared и добавьте адрес `crm.kulmatoff.uz`, сервис `HTTP`, `localhost:8080`.
  Если Cloudflare ответит, что DNS-запись уже есть, удалите старую запись `crm` в DNS домена и повторите.
  Другие записи не трогайте.

```bash
cloudflared service install <ТОКЕН>
systemctl enable --now cloudflared
systemctl status cloudflared --no-pager
```

Откройте https://crm.kulmatoff.uz и войдите.

## 8. Подпись, печать, фото и 3D

На своём компьютере, в папке с картинками:

```bash
scp imzo.png muhr.png ubuntu@<IP>:/tmp/
```

На сервере:

```bash
dc exec -T backend python manage.py contract_assets sign  < /tmp/imzo.png
dc exec -T backend python manage.py contract_assets stamp < /tmp/muhr.png
dc exec -T backend python manage.py contract_assets
rm /tmp/imzo.png /tmp/muhr.png
```

Фото, 3D-модели и документы загрузите заново через сайт. До этого на их месте будут пустые картинки.

## 9. Бэкап и напоминания о платежах

```bash
nano /opt/crm-building/.env.backup
```

```
TELEGRAM_BOT_TOKEN=<токен>
TELEGRAM_CHAT_ID=<chat id>
BACKUP_PASSWORD=<пароль, лучше прежний>
```

```bash
chmod 600 /opt/crm-building/.env.backup
bash /opt/crm-building/backup.sh        # файл должен прийти в Telegram
crontab -e
```

Вставьте три строки: бэкап в воскресенье в 00:00 и в среду в 23:59, напоминания клиентам каждый день в 09:00:

```
0 0 * * 0 /usr/bin/bash /opt/crm-building/backup.sh >> /var/log/crm-backup.log 2>&1
59 23 * * 3 /usr/bin/bash /opt/crm-building/backup.sh >> /var/log/crm-backup.log 2>&1
0 9 * * * cd /opt/crm-building && /usr/bin/docker compose --env-file backend/.env exec -T backend python manage.py send_payment_reminders >> /var/log/crm-reminders.log 2>&1
```

Фото и документы в этот бэкап не входят. Раз в месяц и после крупных загрузок делайте их копию
и скачивайте на компьютер:

```bash
docker run --rm -v crm-building_media:/m:ro -v /home/ubuntu:/out postgres:16-alpine tar czf /out/crm-media.tar.gz -C /m .
chown ubuntu: /home/ubuntu/crm-media.tar.gz && chmod 600 /home/ubuntu/crm-media.tar.gz
```

```bash
scp ubuntu@<IP>:crm-media.tar.gz .      # на своём компьютере
```

Telegram-бот для клиентов подключается по [DEPLOY.md](DEPLOY.md), раздел «Telegram-бот для клиентов».

## 10. Автодеплой из GitHub

1. На своём компьютере, **вне папки проекта**, создайте ключ (на вопрос о пароле дважды Enter):
   ```bash
   ssh-keygen -t ed25519 -f crm_deploy -C "github-deploy"
   ```
2. На сервере под `ubuntu` (не root) добавьте содержимое `crm_deploy.pub` одной строкой:
   ```bash
   mkdir -p ~/.ssh && chmod 700 ~/.ssh
   nano ~/.ssh/authorized_keys
   chmod 600 ~/.ssh/authorized_keys
   ```
3. Под root разрешите только две команды деплоя:
   ```bash
   echo 'ubuntu ALL=(root) NOPASSWD: /usr/bin/git -C /opt/crm-building pull --ff-only, /usr/bin/bash /opt/crm-building/deploy.sh' > /etc/sudoers.d/crm-deploy
   chmod 440 /etc/sudoers.d/crm-deploy
   visudo -c
   ```
4. GitHub → Settings → Secrets and variables → Actions, обновите: `SSH_HOST` (IP), `SSH_USER` (`ubuntu`),
   `SSH_KEY` (весь файл `crm_deploy`), `SSH_PORT` (только если не 22).
5. Actions → Deploy → Run workflow. После зелёной галочки удалите `crm_deploy` с компьютера.

## 11. Последняя проверка

```bash
reboot
```

Через пару минут сайт должен открыться сам. Затем проверьте:

- [ ] вход работает, продажи и платежи на месте;
- [ ] договор печатается с подписью и печатью;
- [ ] фото загружается и открывается;
- [ ] бэкап пришёл в Telegram;
- [ ] Deploy в GitHub зелёный.

## Если что-то не работает

| Что видно | Где причина | Что смотреть |
|---|---|---|
| Error 1033 | туннель не запущен | `journalctl -u cloudflared -n 50 --no-pager` |
| 502 | туннель есть, сайт не отвечает | `dc ps`, `dc logs --tail 50 backend` |
| Bad Request (400) | домена нет в `DJANGO_ALLOWED_HOSTS` | `backend/.env`, затем `dc up -d` |
| `password authentication failed` | пароль в `.env` не тот, с которым создана база | верните прежний `POSTGRES_PASSWORD` |

Не выполняйте `docker compose down -v`: `-v` удаляет базу и загруженные файлы.
