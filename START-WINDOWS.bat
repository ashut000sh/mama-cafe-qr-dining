@echo off
REM Mama Cafe QR Dining - one-click local start (needs Python 3.11+ and Node 18+)
cd /d %~dp0backend
if not exist .venv python -m venv .venv
call .venv\Scripts\activate
pip install -r requirements.txt
python manage.py migrate
python manage.py seed_demo
start "Mama Cafe backend" cmd /k ".venv\Scripts\activate && python manage.py runserver"
cd ..\frontend
if not exist node_modules call npm install
start "Mama Cafe frontend" cmd /k "npm run dev"
timeout /t 6 >nul
start http://localhost:5173
