@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo May chua co Node.js. Mo cua so lenh va chay: winget install OpenJS.NodeJS.LTS & pause & exit /b 1)
where aria2c >nul 2>nul || (echo May chua co aria2. Mo cua so lenh va chay: winget install aria2.aria2 & pause & exit /b 1)
node server.mjs --open
if errorlevel 1 pause
