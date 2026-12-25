@echo off
rem Install the daily schedule (only after dry run and run once look right)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-or-auto.ps1"
echo.
pause
