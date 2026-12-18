' 隱藏視窗啟動刀表監看（or-sync.ps1 -Watch），不會跳出黑視窗。
Set sh = CreateObject("WScript.Shell")
p = Left(WScript.ScriptFullName, InStrRev(WScript.ScriptFullName, "\"))
sh.Run "powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & p & "or-sync.ps1"" -Watch", 0, False
