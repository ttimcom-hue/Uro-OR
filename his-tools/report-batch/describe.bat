@echo off
rem Describe exam-reports (de-identified). Reads the script as UTF-8 so a lost BOM does not break it.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create([IO.File]::ReadAllText((Join-Path (Get-Location) 'report-batch.ps1'), [Text.Encoding]::UTF8))) -Describe -Source exam-reports"
pause
