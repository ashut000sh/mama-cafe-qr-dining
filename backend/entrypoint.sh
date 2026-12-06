#!/bin/sh
set -e

# Wait for PostgreSQL when it is configured.
if [ -n "$POSTGRES_HOST" ]; then
  echo "Waiting for PostgreSQL at $POSTGRES_HOST..."
  python - <<'EOF'
import os, time, psycopg
for i in range(60):
    try:
        psycopg.connect(
            host=os.environ["POSTGRES_HOST"], port=os.environ.get("POSTGRES_PORT", "5432"),
            user=os.environ.get("POSTGRES_USER", "postgres"), password=os.environ.get("POSTGRES_PASSWORD", ""),
            dbname=os.environ["POSTGRES_DB"], connect_timeout=2,
        ).close()
        break
    except Exception:
        time.sleep(1)
else:
    raise SystemExit("PostgreSQL did not become ready")
EOF
fi

python manage.py migrate --noinput
python manage.py collectstatic --noinput >/dev/null
if [ "${SEED_DEMO:-1}" = "1" ]; then
  python manage.py seed_demo
fi

exec gunicorn config.wsgi:application --bind 0.0.0.0:8000 --workers ${GUNICORN_WORKERS:-3} --access-logfile -
