# 抢注入：重启微信 -> 监控新进程 -> 立即 attach
# 用法: powershell -ExecutionPolicy Bypass -File 抢注入.ps1
$ErrorActionPreference = 'SilentlyContinue'
$RT = "$env:APPDATA\huluwa\driver-runtime"
$node = "$RT\node.exe"
$log  = "D:\huluwa_clone\logs\race-inject-$(Get-Date -Format yyyyMMdd-HHmmss).log"
function L($m) { $s = "[$(Get-Date -Format HH:mm:ss)] $m"; Write-Host $s; Add-Content -Path $log -Value $s }

L "=== 第 1 步：关闭微信 ==="
$wx = Get-Process Weixin -ErrorAction SilentlyContinue
if ($wx) { L "发现 $($wx.Count) 个 Weixin 进程，发送关闭"; $wx | ForEach-Object { $_.CloseMainWindow() | Out-Null }; Start-Sleep -Seconds 3 }
Get-Process Weixin,WeChatAppEx -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 4
L "剩余微信进程: $((Get-Process Weixin,WeChatAppEx -ErrorAction SilentlyContinue | Measure-Object).Count)"

L "=== 第 2 步：启动微信 ==="
$exe = @(
  'D:\Program Files\Tencent\Weixin\Weixin.exe',
  'C:\Program Files\Tencent\Weixin\Weixin.exe',
  "$env:ProgramFiles\Tencent\Weixin\Weixin.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $exe) { $exe = (Get-ChildItem 'C:\','D:\','F:\' -Filter 'Weixin.exe' -Recurse -Depth 4 -ErrorAction SilentlyContinue | Select-Object -First 1).FullName }
if (-not $exe) { L "找不到 Weixin.exe，请手动启动微信后重跑"; exit 1 }
L "启动: $exe"
Start-Process $exe

L "=== 第 3 步：轮询新进程并立即注入（最多 180 秒）==="
$seen = @{}
$deadline = (Get-Date).AddSeconds(180)
$ok = $false
while ((Get-Date) -lt $deadline -and -not $ok) {
  $procs = Get-Process WeChatAppEx -ErrorAction SilentlyContinue
  foreach ($p in $procs) {
    if ($seen.ContainsKey([string]$p.Id)) { continue }
    $seen[[string]$p.Id] = $true
    L "新进程 pid=$($p.Id) 内存=$([int]($p.WorkingSet64/1MB))MB -> 立即尝试 attach"
    $r = & $node -e "const f=require(process.env.APPDATA+'/huluwa/driver-runtime/node_modules/frida');(async()=>{try{const d=await f.getLocalDevice();const s=await d.attach($($p.Id));console.log('OK');await s.detach()}catch(e){console.log('FAIL')}})()" 2>$null
    if ($r -match 'OK') { L "  ★★★ 注入成功 pid=$($p.Id)"; $ok = $true; break }
    else { L "  拒绝" }
  }
  Start-Sleep -Milliseconds 400
}
if ($ok) { L "=== 成功：现在去微信里点开「微信小店」卡片 ===" } else { L "=== 未抢到：微信仍然拒绝，需换方案 ===" }
L "日志: $log"
Read-Host "按回车关闭"
