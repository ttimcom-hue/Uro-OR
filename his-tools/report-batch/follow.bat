@echo off
rem Follow mode: you pick patients in the order system, qrylab reports are collected (scrotal-us). Reads the script as UTF-8 so a lost BOM does not break it.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create([IO.File]::ReadAllText((Join-Path (Get-Location) 'report-batch.ps1'), [Text.Encoding]::UTF8))) -Follow -Source scrotal-us"
pause
