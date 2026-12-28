@echo off
rem Read the smart OR system once and upload urology room progress to the OR board
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0or-live.ps1" -Once
echo.
pause
