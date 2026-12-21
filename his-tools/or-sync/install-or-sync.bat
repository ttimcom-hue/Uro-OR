@echo off
setlocal
set HERE=%~dp0
set PS=%HERE%or-sync.ps1
schtasks /Create /F /TN "UroORSync" /SC MINUTE /MO 20 /RL LIMITED /TR "powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"%PS%\""
if %ERRORLEVEL%==0 (echo OK: UroORSync created, runs every 20 min.) else (echo FAILED. Try setup.bat instead, or run as the logged-in user.)
pause
endlocal
