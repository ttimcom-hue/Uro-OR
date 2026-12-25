@echo off
rem Full-auto: paste MRN list (or pass -List file); inh8470 switches patient, qrylab follows, reports collected. Output stays on this PC.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create([IO.File]::ReadAllText((Join-Path (Get-Location) 'report-batch.ps1'), [Text.Encoding]::UTF8))) -Drive -Source exam-reports %*"
pause
