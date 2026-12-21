@echo off
rem Read-only check of the qrylab window and options (scrotal-us). Reads the script as UTF-8 so a lost BOM does not break it.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create([IO.File]::ReadAllText((Join-Path (Get-Location) 'report-batch.ps1'), [Text.Encoding]::UTF8))) -HisCheck -Source scrotal-us"
pause
