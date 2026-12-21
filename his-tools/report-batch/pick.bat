@echo off
rem Point out two controls (MRN box, lab/exam button) in the OR schedule program. Read-only, de-identified.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create([IO.File]::ReadAllText((Join-Path (Get-Location) 'his-probe.ps1'), [Text.Encoding]::UTF8))) -Pick"
pause
