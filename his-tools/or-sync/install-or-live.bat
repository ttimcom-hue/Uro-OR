@echo off
rem Install background schedule for or-live (runs hidden at logon). Run probe and once first.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-or-live.ps1"
echo.
pause
