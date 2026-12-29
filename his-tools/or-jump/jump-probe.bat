@echo off
rem Dry run: list buttons and fields on the CMedLine window, press nothing
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0jump-probe.ps1"
echo.
pause
