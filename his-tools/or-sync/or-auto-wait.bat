@echo off
rem Daily schedule is off since 2027-01-02 (manual only): use or-auto-run.bat. Works again only with AutoSched = true
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0or-auto.ps1" -Run -Wait
echo.
pause
