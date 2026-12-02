@echo off
setlocal EnableExtensions
title Inara - put the app online
cd /d "%~dp0"
echo.
echo   Inara: put the app online for Kristel's iPhone
echo   ==============================================
echo   This puts the app's folder in a GitHub repository you own and turns on GitHub Pages,
echo   so Kristel can open Inara in Safari and add it to her Home Screen. Each new version
echo   the autopilot makes reaches her phone by itself.
echo   (No stories go there: her stories stay on her iPhone and in her Google Drive backups.)
echo.
where git >nul 2>nul
if errorlevel 1 (
  echo   Git isn't installed on this PC. Opening its download page: install it with the
  echo   default options, then double-click this file again.
  start "" "https://git-scm.com/download/win"
  pause
  exit /b 1
)
set "REPO="
if exist ".git\" for /f "usebackq delims=" %%u in (`git config --get remote.origin.url`) do set "REPO=%%u"
if defined REPO goto have_repo
echo   Step 1. On GitHub, make a new repository:
echo             name: inara      visibility: Public
echo           Leave everything else as it is (no README), then click "Create repository".
echo           Opening that page now...
start "" "https://github.com/new?name=inara&visibility=public"
echo.
echo   Step 2. Copy the new repository's address from the browser's address bar
echo           (it looks like https://github.com/braedenruff2/inara) and paste it here.
echo.
set /p "REPO=  Address: "
if not defined REPO ( echo   No address given. & pause & exit /b 1 )
set "REPO=%REPO:"=%"
set "REPO=%REPO: =%"
if /i "%REPO:~-4%"==".git" set "REPO=%REPO:~0,-4%"
if /i "%REPO:~-1%"=="/" set "REPO=%REPO:~0,-1%"
if not exist ".git\" (
  git init -q
  git checkout -q -B main
)
git config user.name >nul 2>nul || git config user.name "Inara"
git config user.email >nul 2>nul || git config user.email "inara@users.noreply.github.com"
git remote remove origin >nul 2>nul
git remote add origin "%REPO%.git"
:have_repo
set "PAGE=%REPO%"
if /i "%PAGE:~-4%"==".git" set "PAGE=%PAGE:~0,-4%"
echo.
echo   Uploading to %PAGE%
echo   (if a GitHub sign-in window opens, sign in and allow it)
git add -A
git commit -q -m "Inara" >nul 2>nul
git push -u origin main
if errorlevel 1 (
  echo.
  echo   The upload didn't go through. Check the address and that you're signed in to
  echo   GitHub, then run this again.
  pause
  exit /b 1
)
schtasks /create /f /tn "Inara publish" /sc minute /mo 15 /tr "wscript.exe //B \"%~dp0tools\publish.vbs\"" >nul
if errorlevel 1 (
  echo   Couldn't set up the automatic upload. Changes will only go up when you run this file.
) else (
  echo   Automatic upload is on: new versions go to GitHub within 15 minutes.
)
echo.
echo   Step 3 (once). Turn on GitHub Pages. Opening the page now: under "Build and deployment",
echo           Source: "Deploy from a branch", Branch: "main" and "/ (root)", then Save.
start "" "%PAGE%/settings/pages"
echo.
echo   A minute or two later Inara is online at (if your GitHub name is braedenruff2):
echo     https://braedenruff2.github.io/inara/
echo   On Kristel's iPhone: open that address in Safari, tap Share, then "Add to Home Screen".
echo.
pause
