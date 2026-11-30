@echo off
chcp 65001 >nul
cd /d "%~dp0app"

where npm >nul 2>nul || (echo Node.js est introuvable. Installez-le depuis https://nodejs.org & pause & exit /b 1)

if not exist "node_modules\electron\dist\electron.exe" (
    echo Premiere utilisation : installation de l'interface...
    call npm install || (pause & exit /b 1)
)
rem recent npm versions skip install scripts: unpack Electron's binary ourselves if needed
if not exist "node_modules\electron\dist\electron.exe" (
    node node_modules\electron\install.js || (pause & exit /b 1)
)

rem the window installs/updates the Python part (yt-dlp) by itself
start "" "node_modules\electron\dist\electron.exe" .
