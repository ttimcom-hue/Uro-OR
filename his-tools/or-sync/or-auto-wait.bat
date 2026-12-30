@echo off
rem Horizon / dedicated PC: keep this window open; waits until AutoTimes (16:30) and ope1100 is open, then runs once (only one PC per day)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0or-auto.ps1" -Run -Wait
echo.
pause
