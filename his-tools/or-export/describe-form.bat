@echo off
rem List the main form controls (no clicking)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0btn-test.ps1" -Describe
echo.
pause
