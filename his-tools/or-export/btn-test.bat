@echo off
rem Test which way of pressing the export button works (run after the list is showing)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0btn-test.ps1"
echo.
pause
