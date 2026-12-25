#!/usr/bin/env bash
# Бэкап базы CRM с отправкой в Telegram. Запускается из cron (см. DEPLOY.md, «Бэкап в Telegram»).
#
#   bash backup.sh
#
# Настройки — в файле .env.backup рядом со скриптом (в git не попадает):
#   TELEGRAM_BOT_TOKEN=123456:ABC...   токен бота от @BotFather
#   TELEGRAM_CHAT_ID=123456789         куда слать (ваш id или id группы)
#   BACKUP_PASSWORD=...                пароль шифрования (пусто — без шифрования, не рекомендуется)
#   BACKUP_DIR=/opt/backups            где хранить копию на сервере
#
# На сервере остаётся только последняя копия. Прежние удаляются лишь после того, как новая
# ушла в Telegram: если отправка не удалась, не удаляется ничего.
set -euo pipefail
cd "$(dirname "$0")"

set -a; . ./.env.backup; set +a
: "${TELEGRAM_BOT_TOKEN:?Задайте TELEGRAM_BOT_TOKEN в .env.backup}"
: "${TELEGRAM_CHAT_ID:?Задайте TELEGRAM_CHAT_ID в .env.backup}"
BACKUP_DIR=${BACKUP_DIR:-/opt/backups}
TELEGRAM_API=${TELEGRAM_API:-https://api.telegram.org}
LIMIT=$((49 * 1024 * 1024))   # бот может отправить файл до 50 МБ

tg() { curl -sS --fail -o /dev/null --max-time 300 "$TELEGRAM_API/bot$TELEGRAM_BOT_TOKEN/$1" --form-string "chat_id=$TELEGRAM_CHAT_ID" "${@:2}"; }
trap 'tg sendMessage --form-string "text=❌ Бэкап CRM не удался ($(hostname), $(date "+%F %R")). Лог: /var/log/crm-backup.log" || true' ERR

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
umask 077
stamp=$(date +%F_%H-%M)
file="$BACKUP_DIR/crm-$stamp.dump"

echo "$(date '+%F %T') бэкап → $file"
docker compose --env-file backend/.env exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$file"

if [ -n "${BACKUP_PASSWORD:-}" ]; then
  openssl enc -aes-256-cbc -pbkdf2 -salt -in "$file" -out "$file.enc" -pass env:BACKUP_PASSWORD
  rm -f "$file"
  file="$file.enc"
fi

size=$(stat -c %s "$file")
human=$(du -h "$file" | cut -f1)
if [ "$size" -gt "$LIMIT" ]; then
  tg sendMessage --form-string "text=⚠️ Бэкап CRM ($stamp) весит $human — больше лимита Telegram 50 МБ. Он сохранён на сервере: $file"
else
  tg sendDocument -F "document=@$file" --form-string "caption=Бэкап CRM $stamp, $human"
  find "$BACKUP_DIR" -maxdepth 1 -type f -name 'crm-*.dump*' ! -name "$(basename "$file")" -delete
fi

echo "$(date '+%F %T') готово, $human"
