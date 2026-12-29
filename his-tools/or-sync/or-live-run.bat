@echo off
rem Start or-live: hand over to the hidden background schedule if installed (closing this window does not stop it).
title or-live
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0or-live.ps1" -Start
pause
