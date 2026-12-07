#!/bin/sh
# Mama Cafe QR Dining - local start (needs Python 3.11+ and Node 18+)
cd "$(dirname "$0")/backend"
[ -d .venv ] || python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
python manage.py migrate
python manage.py seed_demo
python manage.py runserver &
cd ../frontend
[ -d node_modules ] || npm install
npm run dev
