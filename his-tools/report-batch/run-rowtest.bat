@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0report-batch.ps1" -RowTest
pause
