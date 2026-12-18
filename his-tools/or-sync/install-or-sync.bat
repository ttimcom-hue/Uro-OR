@echo off
REM 一鍵建立「每 20 分鐘檢查刀表」的工作排程（目前使用者，不需系統管理員）
REM 直接雙擊這個檔即可。要移除就跑 uninstall-or-sync.bat。
setlocal
set HERE=%~dp0
set PS=%HERE%or-sync.ps1
set TN=UroORSync

schtasks /Create /F /TN "%TN%" /SC MINUTE /MO 20 /RL LIMITED ^
 /TR "powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"%PS%\""

if %ERRORLEVEL%==0 (
  echo.
  echo 已建立排程「%TN%」：每 20 分鐘檢查一次刀表，有變就產生 out\or-paste.txt。
  echo 先手動跑一次測試：
  echo   powershell -ExecutionPolicy Bypass -File "%PS%" -Force
  echo.
) else (
  echo.
  echo 建立排程失敗。可改用「工作排程器」手動新增，或把上面的指令貼到命令提示字元跑。
  echo.
)
pause
endlocal
