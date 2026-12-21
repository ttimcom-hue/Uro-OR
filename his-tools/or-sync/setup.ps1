# or-sync 安裝（刀表自動同步）
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$ps   = Join-Path $root 'or-sync.ps1'
$vbs  = Join-Path $root 'watch-hidden.vbs'
$tn   = 'UroORWatch'

Write-Host '============================================'
Write-Host '   刀表自動同步 安裝'
Write-Host '============================================'
Write-Host ''
Write-Host '[1/4] 離線自我測試（全假資料，不碰 HIS）...'
& powershell -NoProfile -ExecutionPolicy Bypass -File $ps -SelfTest
Write-Host ''

Write-Host '[2/4] 建立「登入自動啟動」的背景監看...'
try {
  $action    = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('"' + $vbs + '"')
  $trigger   = New-ScheduledTaskTrigger -AtLogOn
  $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -RunLevel Limited
  Register-ScheduledTask -TaskName $tn -Action $action -Trigger $trigger -Principal $principal -Force | Out-Null
  Write-Host '   OK：之後每次登入會自動在背景監看刀表。'
} catch {
  Write-Host '   這步沒成功（可能醫院擋工作排程器）。沒關係，仍可用桌面捷徑手動複製。'
}
Write-Host ''

Write-Host '[3/4] 在桌面建立「複製刀表到調度板」捷徑...'
try {
  $w = New-Object -ComObject WScript.Shell
  $d = $w.SpecialFolders('Desktop')
  $s = $w.CreateShortcut((Join-Path $d '複製刀表到調度板.lnk'))
  $s.TargetPath       = (Join-Path $root 'copy-or.bat')
  $s.WorkingDirectory = $root
  $s.Save()
  Write-Host '   OK'
} catch {
  Write-Host '   捷徑沒建成（略過，不影響功能）。'
}
Write-Host ''

Write-Host '[4/4] 現在就啟動背景監看...'
try { & wscript.exe $vbs; Write-Host '   已啟動：刀表一更新就自動複製到剪貼簿。' }
catch { Write-Host '   背景監看沒啟動（略過）。' }
Write-Host ''

Write-Host '============================================'
Write-Host ' 安裝完成。平常只要：'
Write-Host '   1) 在 HIS 按一次「匯出手術工作表」'
Write-Host '   2) 到調度板按 Ctrl+V 貼上'
Write-Host ' （背景會自動把去識別後的刀表放到剪貼簿）'
Write-Host ''
Write-Host ' 第一次請先跑校正，把畫面或 out\or-structure.txt 貼回來給 Claude：'
Write-Host '   powershell -ExecutionPolicy Bypass -File or-sync.ps1 -Describe'
Write-Host ''
Write-Host ' 要移除：uninstall-or-sync.bat'
Write-Host '============================================'
