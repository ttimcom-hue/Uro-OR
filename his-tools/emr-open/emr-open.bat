@echo off
rem Open the old EMR summary for one patient in the logged-in inh8470
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0emr-open.ps1" %*
if errorlevel 1 pause
