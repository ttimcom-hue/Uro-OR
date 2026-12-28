@echo off
rem Keep running: read every few minutes during working hours, upload when changed. Close this window to stop.
title or-live
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0or-live.ps1" -Loop
pause
