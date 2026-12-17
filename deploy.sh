#!/usr/bin/env bash
# Обновление CRM на сервере (запускает GitHub Actions после git pull, можно и вручную).
#
#   bash deploy.sh           — собрать образы и перезапустить; если есть новые миграции,
#                              остановиться и ничего не перезапускать
#   bash deploy.sh migrate   — бэкап базы, применить миграции, перезапустить
#
# Миграции автоматически не применяются никогда: только командой «migrate» (см. DEPLOY.md).
set -euo pipefail
cd "$(dirname "$0")"

dc() { docker compose --env-file backend/.env "$@"; }

echo "==> Сборка образов"
dc build

if [ "${1:-}" = "migrate" ]; then
  mkdir -p backups
  file="backups/crm-$(date +%Y-%m-%d_%H-%M).sql.gz"
  echo "==> Бэкап базы в $file"
  dc up -d db
  dc exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' | gzip > "$file"
  echo "==> Применение миграций"
  dc run --rm -T backend python manage.py migrate --noinput
fi

echo "==> Проверка миграций"
plan=$(dc run --rm -T backend python manage.py showmigrations --plan)
pending=$(printf '%s\n' "$plan" | grep -F '[ ]' || true)
if [ -n "$pending" ]; then
  echo
  echo "!!! Есть неприменённые миграции:"
  echo "$pending"
  echo
  echo "Сайт продолжает работать на прежней версии. Чтобы обновить его,"
  echo "на сервере выполните:  cd $(pwd) && bash deploy.sh migrate"
  exit 2
fi

echo "==> Перезапуск"
dc up -d --remove-orphans
docker image prune -f >/dev/null
dc ps
echo "==> Готово"
