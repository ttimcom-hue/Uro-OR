@echo off
chcp 65001 >nul
setlocal
set HERE=%~dp0
set PS=%HERE%or-sync.ps1
set VBS=%HERE%watch-hidden.vbs
set TN=UroORWatch

echo ============================================
echo    刀表自動同步 一鍵設定
echo ============================================
echo.
echo [1/4] 離線自我測試（全假資料，不碰真檔）...
powershell -NoProfile -ExecutionPolicy Bypass -File "%PS%" -SelfTest
echo.

echo [2/4] 建立「登入自動啟動」的背景監看（不需系統管理員）...
schtasks /Create /F /TN "%TN%" /SC ONLOGON /RL LIMITED /TR "wscript.exe \"%VBS%\""
if %ERRORLEVEL%==0 (
  echo    OK：之後每次登入會自動在背景監看刀表。
) else (
  echo    這步失敗沒關係，待會仍會啟動監看，只是下次登入要再跑一次 setup。
)
echo.

echo [3/4] 建立桌面捷徑「複製刀表到調度板」（手動備援）...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
 "$w=New-Object -ComObject WScript.Shell; $d=$w.SpecialFolders('Desktop'); $s=$w.CreateShortcut((Join-Path $d '複製刀表到調度板.lnk')); $s.TargetPath='%HERE%copy-or.bat'; $s.WorkingDirectory='%HERE%'; $s.Save()" 2>nul
echo.

echo [4/4] 現在就啟動背景監看...
wscript.exe "%VBS%"
echo    已啟動：刀表一更新就自動複製到剪貼簿。
echo.
echo ============================================
echo  設定完成。平常只要兩步：
echo    1) 在 HIS 點一次「匯出手術工作表」
echo    2) 到調度板貼上區按 Ctrl+V
echo  （背景會自動把去識別化後的最新刀表放到剪貼簿）
echo.
echo  第一次請先跑校正，把畫面或 out\or-structure.txt 貼回來給 Claude：
echo    powershell -ExecutionPolicy Bypass -File "%PS%" -Describe
echo.
echo  要移除：uninstall-or-sync.bat
echo ============================================
pause
endlocal
