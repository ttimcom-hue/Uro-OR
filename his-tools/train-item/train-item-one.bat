@echo off
rem Try one row: select Step1/Step2 for the first matching row only. Does NOT press save.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0train-item.ps1" -Mode Fill -Max 1
pause
