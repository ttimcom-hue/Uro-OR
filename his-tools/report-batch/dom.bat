@echo off
rem IE page field probe (read-only, de-identified). Reads the script as UTF-8 so a lost BOM does not break it.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create([IO.File]::ReadAllText((Join-Path (Get-Location) 'his-probe.ps1'), [Text.Encoding]::UTF8))) -Dom"
pause
