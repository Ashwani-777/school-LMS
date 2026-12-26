@echo off
title School attendance
cd /d "%~dp0backend"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org and open START.bat again.
  pause
  exit /b 1
)
node start.js
pause
