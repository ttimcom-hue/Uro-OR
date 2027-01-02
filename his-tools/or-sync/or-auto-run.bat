@echo off
rem Manual run: asks start day and number of days (Enter = same as last time), then Dr. Huang, then merge and upload
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0or-auto.ps1" -Run -Now -Ask
echo.
pause
