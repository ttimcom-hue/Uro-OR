# PowerShell AST 檢查：找出語言關鍵字被當成「命令」用的地方（例如把 (try{}catch{}) 當運算式，
# 語法檢查會過、執行到那行才丟「無法辨識 'try'…」）。2027-01-02 院內就是踩到這個。
# 在 Windows CI 跑；發現就讓 CI 失敗，印出檔名、行號、關鍵字。
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$files = @(
  (Join-Path $root 'his-tools\report-batch\report-batch.ps1'),
  (Join-Path $root 'his-tools\report-batch\run-report-batch.ps1')
)
# 這些關鍵字永遠不該是命令名稱；當成命令＝幾乎一定是少了 $ 的 $(...) 或該先存變數
$kw = @('try', 'if', 'elseif', 'else', 'foreach', 'for', 'while', 'do', 'switch', 'trap', 'catch', 'finally', 'begin', 'process', 'end')
$bad = @()
foreach ($f in $files) {
  if (-not (Test-Path -LiteralPath $f)) { $bad += ("找不到檔案：" + $f); continue }
  $errs = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseFile($f, [ref]$null, [ref]$errs)
  if ($errs -and $errs.Count) { foreach ($e in $errs) { $bad += ('{0}:{1} 解析錯誤 {2}' -f (Split-Path -Leaf $f), $e.Extent.StartLineNumber, $e.Message) } }
  $cmds = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] }, $true)
  foreach ($cmd in $cmds) {
    $name = $cmd.GetCommandName()
    if ($name -and ($kw -contains $name.ToLower())) {
      $bad += ('{0}:{1} 關鍵字 ''{2}'' 被當成命令（大概要改成 $(...) 或先存成變數）' -f (Split-Path -Leaf $f), $cmd.Extent.StartLineNumber, $name)
    }
  }
}
if ($bad.Count) { $bad | ForEach-Object { Write-Host $_ -ForegroundColor Red }; Write-Host 'AST-FAIL'; exit 1 }
Write-Host 'AST-OK'
