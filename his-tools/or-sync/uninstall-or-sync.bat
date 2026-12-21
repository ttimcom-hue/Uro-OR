@echo off
schtasks /Delete /F /TN "UroORWatch" 2>nul
schtasks /Delete /F /TN "UroORSync" 2>nul
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'or-sync\.ps1' -and $_.CommandLine -match '-Watch' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force } catch {} }" 2>nul
echo Uninstalled or-sync auto-watch. You can delete this folder now.
pause
