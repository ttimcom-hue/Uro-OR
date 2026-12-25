@echo off
rem Remove the daily schedule
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-or-auto.ps1" -Remove
echo.
pause
