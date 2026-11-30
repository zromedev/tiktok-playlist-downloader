@echo off
rem Builds the Windows .exe (installer + portable) in dist\
rem Needs: Python 3.13 (or 3.12) and Node.js on THIS machine. The .exe produced needs neither.
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "BUILDPY=build\.venv-build\Scripts\python.exe"

echo [1/3] Environnement Python de compilation...
if not exist "%BUILDPY%" (
    rem Python 3.13: curl_cffi for 3.14+ is not yet bundlable by PyInstaller
    py -3.13 -m venv build\.venv-build 2>nul || py -3.12 -m venv build\.venv-build 2>nul || python -m venv build\.venv-build
    if errorlevel 1 (echo Python introuvable & pause & exit /b 1)
)
"%BUILDPY%" -m pip install -q --disable-pip-version-check --upgrade -r requirements.txt pyinstaller || (pause & exit /b 1)

echo [2/3] Compilation du moteur (tiktok_dl.exe)...
"%BUILDPY%" -m PyInstaller --noconfirm --clean --onedir --console --name tiktok_dl ^
    --distpath build\engine-dist --workpath build\pyi-work --specpath build ^
    --collect-submodules yt_dlp --collect-all curl_cffi tiktok_dl.py || (pause & exit /b 1)

echo [3/3] Construction de l'application Electron...
cd app
call npm install || (pause & exit /b 1)
if not exist "node_modules\electron\dist\electron.exe" node node_modules\electron\install.js
set CSC_IDENTITY_AUTO_DISCOVERY=false
call npx electron-builder --win --x64 || (pause & exit /b 1)
cd ..

echo.
echo Termine ! Les fichiers sont dans le dossier dist :
dir /b dist\*.exe
pause
