@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
set HERE=%~dp0
set PS=%HERE%report-batch.ps1

echo ============================================
echo   報告批次擷取（HIS-only，輸出只留本機）
echo ============================================
echo   1^) 自動清單（讀設定裡的清單檔）
echo   2^) 手動貼上清單（需填用途）
echo   3^) 離線自我測試
echo   4^) 院內校正 -Describe
echo.
set /p c=請選 1-4 ^>

if "%c%"=="1" powershell -NoProfile -ExecutionPolicy Bypass -File "%PS%" -Auto & goto end
if "%c%"=="3" powershell -NoProfile -ExecutionPolicy Bypass -File "%PS%" -SelfTest & goto end
if "%c%"=="4" powershell -NoProfile -ExecutionPolicy Bypass -File "%PS%" -Describe & goto end
if "%c%"=="2" (
  set /p p=用途（照護說明或 IRB 編號）^>
  powershell -NoProfile -ExecutionPolicy Bypass -File "%PS%" -Manual -Purpose "!p!"
  goto end
)
echo 沒有這個選項。

:end
echo.
pause
endlocal
