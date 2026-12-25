@echo off
rem Full-auto test (1-2 patients): inh8470 patient list switches patient, qrylab follows, reports collected. Output stays on this PC.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create([IO.File]::ReadAllText((Join-Path (Get-Location) 'report-batch.ps1'), [Text.Encoding]::UTF8))) -Drive -Max 2 -Source exam-reports"
pause
