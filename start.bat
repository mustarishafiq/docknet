@echo off
title DockNet
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto nonode
node -e "const v=process.versions.node.split('.');process.exit(v[0]>22||(v[0]==22&&v[1]>=13)?0:1)"
if errorlevel 1 goto nonode
if exist node_modules\nodemailer if exist node_modules\serialport goto run
echo Installing the parts DockNet needs. Internet is needed...
echo Memasang bahagian yang diperlukan. Internet diperlukan...
call npm install --omit=dev
if errorlevel 1 goto failed
:run
echo Open http://localhost:8080 in the browser. Keep this window open.
echo Buka http://localhost:8080 dalam browser. Jangan tutup tetingkap ini.
call npm start
echo The server stopped. Restarting in 5 seconds...
timeout /t 5 >nul
goto run
:nonode
echo Node.js 22.13 or newer is needed. Install it from https://nodejs.org, then open start.bat again.
echo Node.js 22.13 atau lebih baharu diperlukan. Pasang dari https://nodejs.org, kemudian buka start.bat semula.
pause
exit /b 1
:failed
echo Installation failed. Check the internet connection, then open start.bat again.
echo Pemasangan gagal. Semak sambungan internet, kemudian buka start.bat semula.
pause
exit /b 1
