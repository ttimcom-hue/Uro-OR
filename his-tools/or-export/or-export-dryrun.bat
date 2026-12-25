@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0or-export.ps1" -DryRun
echo.
pause
