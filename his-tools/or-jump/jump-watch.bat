@echo off
rem Disconnect test: read the CMedLine page every 20 s for 15 min, press nothing
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0jump-probe.ps1" -WatchMin 15
echo.
pause
