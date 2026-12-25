@echo off
rem Run once: tomorrow, department query, one export (watch the screen)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0or-auto.ps1" -Once
echo.
pause
