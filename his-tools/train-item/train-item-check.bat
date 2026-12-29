@echo off
rem Check only: read the ipo221 table and show suggested training items. Selects nothing, presses nothing.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0train-item.ps1" -Mode Check
pause
