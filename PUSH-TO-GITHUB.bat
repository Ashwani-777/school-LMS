@echo off
title Push to GitHub
cd /d "%~dp0"
set "REPO=https://github.com/Ashwani-777/school-LMS.git"
where git >nul 2>nul
if errorlevel 1 (
  echo Git is not installed. Install it from https://git-scm.com/download/win and open this file again.
  pause
  exit /b 1
)
if not exist .git git init
git config user.name >nul || goto askname
:nameok
git config user.email >nul || goto askmail
:mailok
git add -A
git ls-files --error-unmatch backend/.env >nul 2>nul
if not errorlevel 1 (
  echo STOPPED: backend/.env holds your passwords and must not be uploaded.
  pause
  exit /b 1
)
git diff --cached --quiet || git commit -m "Update school LMS"
git branch -M main
git remote get-url origin >nul 2>nul || git remote add origin "%REPO%"
git remote set-url origin "%REPO%"
git push -u origin main
if errorlevel 1 (
  echo.
  echo The push did not work. Read the message above, or send a screenshot to Claude.
) else (
  echo.
  echo Done. Open https://github.com/Ashwani-777/school-LMS
)
pause
exit /b
:askname
set /p "GNAME=Your name for GitHub commits: "
git config user.name "%GNAME%"
goto nameok
:askmail
set /p "GMAIL=Your GitHub email: "
git config user.email "%GMAIL%"
goto mailok
