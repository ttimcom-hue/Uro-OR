@echo off
rem Dry run: only look at the ope1100 screen, fill nothing, press nothing
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0or-auto.ps1" -DryRun
echo.
pause
