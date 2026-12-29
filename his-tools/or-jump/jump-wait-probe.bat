@echo off
rem Dry run: at 08:00 open the OR jump page from the menu, then list buttons for 60 s. Never submits.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0jump-probe.ps1" -Wait
echo.
pause
