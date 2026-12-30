@echo off
rem Full run: days -2..+3, then Dr. Huang, then merge and upload
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0or-auto.ps1" -Run -Now
echo.
pause
