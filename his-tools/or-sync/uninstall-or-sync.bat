@echo off
REM 移除刀表自動同步：登入監看排程、舊的 20 分鐘排程、以及正在背景跑的監看
schtasks /Delete /F /TN "UroORWatch" 2>nul
schtasks /Delete /F /TN "UroORSync" 2>nul
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
 "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'or-sync\.ps1' -and $_.CommandLine -match '-Watch' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force } catch {} }" 2>nul
echo.
echo 已移除自動同步（排程＋背景監看）。桌面捷徑可自行刪除。
pause
