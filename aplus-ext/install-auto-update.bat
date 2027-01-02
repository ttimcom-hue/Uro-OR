@echo off
rem A+ handoff helper: register a Windows scheduled task that updates this extension folder.
rem Runs update.ps1 every hour while the computer is on (it only downloads when there is a new version). No admin rights needed.
rem Double-click this file once. To remove: schtasks /delete /tn "AplusExtUpdate" /f
setlocal
set "PS1=%~dp0update.ps1"
set "CMD=powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"%PS1%\""
schtasks /create /f /tn "AplusExtUpdate" /sc hourly /tr "%CMD%" >nul
if errorlevel 1 goto fail
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%PS1%"
echo.
echo OK: auto update is on (checks every hour). Log: %~dp0update.log
echo Chrome will reload the extension by itself after an update.
pause
exit /b 0
:fail
echo.
echo FAILED to create the scheduled task. The hospital may block Task Scheduler.
echo You can still update by running update.ps1 manually (right click - Run with PowerShell).
pause
exit /b 1
