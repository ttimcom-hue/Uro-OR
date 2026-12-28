@echo off
rem Test: read the smart OR system only (no upload), show field names and what would be uploaded
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0or-live.ps1" -Probe
echo.
pause
