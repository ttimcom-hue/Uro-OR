@echo off
REM 把最新一次去識別化的刀表複製到剪貼簿，接著去調度板貼上區按 Ctrl+V。
setlocal
set HERE=%~dp0
set F=%HERE%out\or-paste.txt
if not exist "%F%" (
  echo 還沒有 out\or-paste.txt。先跑一次：
  echo   powershell -ExecutionPolicy Bypass -File "%HERE%or-sync.ps1" -Force
  pause
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Content -LiteralPath '%F%' -Raw -Encoding UTF8 | Set-Clipboard"
echo 已複製最新刀表到剪貼簿。開調度板 → 貼上區 → Ctrl+V。
timeout /t 2 >nul
endlocal
