' Launch the OR-schedule watcher (or-sync.ps1 -Watch) hidden, no console window.
Set sh = CreateObject("WScript.Shell")
p = Left(WScript.ScriptFullName, InStrRev(WScript.ScriptFullName, "\"))
sh.Run "powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & p & "or-sync.ps1"" -Watch", 0, False
