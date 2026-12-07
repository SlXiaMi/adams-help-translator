@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0manage.ps1" -Action Recover
set "AHT_RESULT=%errorlevel%"
pause
exit /b %AHT_RESULT%
