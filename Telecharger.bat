@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
    echo Premiere utilisation : installation...
    python -m venv .venv || (echo Python est introuvable. Installez-le depuis https://www.python.org & pause & exit /b 1)
    ".venv\Scripts\python.exe" -m pip install -q --upgrade pip
)
rem keep yt-dlp up to date: TikTok changes often
".venv\Scripts\python.exe" -m pip install -q --upgrade -r requirements.txt

".venv\Scripts\python.exe" tiktok_dl.py %*
echo.
pause
