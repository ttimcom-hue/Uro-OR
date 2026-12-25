@echo off
rem List inh8470 controls only (no typing, no clicking)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0emr-open.ps1" -Describe
echo.
pause
