@echo off
rem HIS query window probe (de-identified, read-only). Reads the script as UTF-8 so a lost BOM does not break it.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create([IO.File]::ReadAllText((Join-Path (Get-Location) 'his-probe.ps1'), [Text.Encoding]::UTF8)))"
pause
