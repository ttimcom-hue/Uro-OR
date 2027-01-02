# or-auto 模擬：把 or-auto.ps1 的 Windows/UI 自動化換成 test/or-auto-sim.cs 的假視窗，整段流程跑一遍。
# 用法（由 test/or-auto-sim-test.js 呼叫）：pwsh -File test/or-auto-sim.ps1 -Dir <暫存資料夾> -Scenario ok -Mode Once [-Day 1151228]
param([string]$Dir, [string]$Scenario = 'ok', [string]$Mode = 'Once', [string]$Day = '', [string]$Pwsh = 'pwsh', [string]$Kv = '')
$ErrorActionPreference = 'Stop'
Microsoft.PowerShell.Utility\Add-Type -Path (Join-Path $PSScriptRoot 'or-auto-sim.cs')
[Sim]::Setup((Join-Path $Dir '手術工作表.txt'), $Scenario)
# 這些在模擬裡不能真的做：等待改成不等、背景工作改成直接跑、Add-Type 已經換成假的
function global:Start-Sleep { }
function global:Add-Type { }
function global:Start-Job { $al = $args[([array]::IndexOf($args, "-ArgumentList")) + 1]; $sb = $args[([array]::IndexOf($args, "-ScriptBlock")) + 1]; [pscustomobject]@{ R = (& $sb @al) } }
function global:Wait-Job { $args[0] }
function global:Receive-Job { $args[0].R }
function global:Remove-Job { }
$global:SimPwsh = $Pwsh
function global:powershell { $a = @($args | Where-Object { $_ -ne '-ExecutionPolicy' -and $_ -ne 'Bypass' }); & $global:SimPwsh @a }
$code = Get-Content -LiteralPath (Join-Path $Dir 'or-auto.ps1') -Raw -Encoding UTF8
$i = $code.IndexOf('Add-Type -AssemblyName UIAutomationClient'); $j = $code.IndexOf('"@', $i)
if ($i -lt 0 -or $j -lt 0) { throw '找不到 or-auto.ps1 的 Add-Type 區塊' }
$code = $code.Substring(0, $i) + $code.Substring($j + 2)
$sim = Join-Path $Dir 'or-auto-sim-run.ps1'
[IO.File]::WriteAllText($sim, $code, (New-Object Text.UTF8Encoding($true)))
$argsx = @{}; foreach ($m0 in ($Mode -split ',')) { $argsx[$m0] = $true }; if ($Day) { $argsx['Date'] = $Day }
foreach ($kv0 in ($Kv -split ';')) { $p0 = $kv0 -split '=', 2; if ($p0.Count -eq 2) { $argsx[$p0[0]] = $(if ($p0[0] -eq 'NumDays') { [int]$p0[1] } else { $p0[1] }) } }
$code = 0
try { & $sim @argsx; $code = $LASTEXITCODE } catch { $code = 99; Write-Host ('例外：' + $_.Exception.Message + ' @ ' + $_.InvocationInfo.PositionMessage) }
Write-Host ('SIMRESULT ' + (@{ exit = $code; queries = @([Sim]::Queries); events = @([Sim]::Events); tops = @([Sim]::Tops | ForEach-Object { $_.Cls + ':' + $_.Text }); date = [Sim]::Date.Value; doc = [Sim]::Doc.Value } | ConvertTo-Json -Compress))
