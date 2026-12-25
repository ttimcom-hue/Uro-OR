@echo off
rem Fill MRN and press Query only; asks which click method works (never presses the summary button)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0emr-open.ps1" -Test
echo.
pause
