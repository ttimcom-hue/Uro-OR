@echo off
rem Select Step1/Step2 for every matching row. Does NOT press save: check and press it yourself.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0train-item.ps1" -Mode Fill
pause
