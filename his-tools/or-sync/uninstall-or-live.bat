@echo off
rem Remove the or-live background schedule
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-or-live.ps1" -Remove
echo.
pause
