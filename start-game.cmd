@echo off
chcp 65001 >nul
title العمدة - لعبة فرق أونلاين
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [!] Node.js مش متسطّب على الجهاز.
  echo     نزّله من https://nodejs.org وبعدين شغل الملف ده تاني.
  echo.
  pause
  exit /b 1
)

set OPEN=1
node server.js
pause
