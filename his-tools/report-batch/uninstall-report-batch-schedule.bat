@echo off
chcp 65001 >nul
schtasks /Delete /TN "UroReportBatch" /F
echo 已移除定時工作 UroReportBatch（程式和設定都還在，只是不再自動跑）。
pause
