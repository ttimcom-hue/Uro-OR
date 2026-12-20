@echo off
chcp 65001 >nul
setlocal
set HERE=%~dp0
set PS=%HERE%report-batch.ps1
echo === 建立 report-batch 定時自動批次（UroReportBatch）===
echo.
echo 先決條件：
echo   1^) 已跑過 -SelfTest 看到「全部通過 PASS」
echo   2^) 已在院內跑過 -Describe 把查詢對準（不然只會 TIMEOUT）
echo   3^) report-batch-config.ini 的 [schedule] ScheduledPurpose 已填（用途或 IRB 編號）
echo.
set /p MIN=每隔幾分鐘自動跑一次（直接 Enter 用 360 = 每 6 小時）^>
if "%MIN%"=="" set MIN=360
schtasks /Create /TN "UroReportBatch" /TR "powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"%PS%\" -Scheduled" /SC MINUTE /MO %MIN% /RL LIMITED /F
if errorlevel 1 (echo 建立失敗。) else (echo 已建立定時工作 UroReportBatch，每 %MIN% 分鐘跑一次。)
echo.
echo 注意：這台 Windows 電腦要維持登入、HIS／Horizon 畫面開著，排程跑時才查得到；手機不行。
echo       沒填 ScheduledPurpose 時排程會跳過不跑（稽核記 no_purpose_set）。間隔固定，不做隨機。
pause
endlocal
