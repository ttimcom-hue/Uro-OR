@echo off
rem Run once: next weekday (or a date: or-auto-once.bat 1151228), department query, one export
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0or-auto.ps1" -Once -Date "%~1"
echo.
pause
