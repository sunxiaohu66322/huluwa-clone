# 打开微信小店小程序（桌面快捷方式调用）
# v3 2026-10-22
#   v1 缺陷：文件存成 UTF-8 无 BOM，powershell.exe 按 GBK 读 → 中文乱码 → 整份脚本解析失败
#   v2 缺陷：依赖 Add-Type 编译 C#，本机受限环境下报 "A required privilege is not held by the client"
#   v3 改为只用 COM（WScript.Shell），不编译任何代码
#
# 快路径：已存在可见的 WeChatAppEx 小程序窗口 → 直接切到最前（最稳）
# 慢路径：把微信切到前台并确认切换成功 → Ctrl+F 搜「微信小店」→ 回车 → 检测新窗口

param([switch]$Quiet, [switch]$FastOnly)

$ErrorActionPreference = 'Continue'
$LogDir = 'D:\huluwa_clone\logs'
if (-not (Test-Path $LogDir)) { New-Item -ItemType Directory -Path $LogDir -Force | Out-Null }
$Log = Join-Path $LogDir 'open-shop.log'
$ws = New-Object -ComObject WScript.Shell

function Say([string]$m) {
  $line = "{0:HH:mm:ss}  {1}" -f (Get-Date), $m
  Add-Content -Path $Log -Value $line -Encoding UTF8
  if (-not $Quiet) { Write-Host $m }
}

function Notice([string]$m, [string]$t) {
  try {
    Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
    [System.Windows.Forms.MessageBox]::Show($m, $t) | Out-Null
  } catch {
    Say "（提示框不可用，原因：$($_.Exception.Message)）"
  }
}

# ================= 快路径 =================
$appex = Get-Process -Name 'WeChatAppEx' -ErrorAction SilentlyContinue |
         Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' } |
         Sort-Object StartTime -Descending

$target = $appex | Where-Object { $_.MainWindowTitle -match '小店|商品|详情|直播' } | Select-Object -First 1
if (-not $target -and $appex) { $target = $appex | Select-Object -First 1 }

if ($target) {
  $ok = $ws.AppActivate([int]$target.Id)
  Say "快路径：目标「$($target.MainWindowTitle)」(PID $($target.Id))  切换结果=$ok"
  if (-not $ok) {
    $ok2 = $ws.AppActivate($target.MainWindowTitle)
    Say "快路径：改用标题切换，结果=$ok2"
  }
  exit 0
}

if ($FastOnly) {
  Say '快路径：没有可见的小程序窗口（-FastOnly，不触发慢路径）'
  exit 2
}

# ================= 慢路径 =================
$wx = Get-Process -Name 'Weixin' -ErrorAction SilentlyContinue |
      Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $wx) {
  $exe = @(
    'C:\Program Files\Tencent\Weixin\Weixin.exe',
    'C:\Program Files (x86)\Tencent\Weixin\Weixin.exe',
    'E:\Program Files (x86)\Weixin\Weixin.exe'
  ) | Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($exe) { Start-Process $exe; Say "慢路径：启动微信 $exe"; Start-Sleep -Seconds 8 }
  $wx = Get-Process -Name 'Weixin' -ErrorAction SilentlyContinue |
        Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
}
if (-not $wx) {
  Say '中止：微信没有可用窗口'
  Notice '微信没有起来，请先手动打开微信。' '打开微信小店'
  exit 1
}

$activated = $ws.AppActivate([int]$wx.Id)
Say "慢路径：切换到微信 (PID $($wx.Id))  结果=$activated"
if (-not $activated) { $activated = $ws.AppActivate('微信'); Say "慢路径：改用标题切换 结果=$activated" }

if (-not $activated) {
  Say '中止：没能把微信切到最前，未发送任何按键'
  Notice "没能把微信切到最前，所以没有替你按键（避免打到别的程序里）。`n`n请手动点一下微信窗口，再双击这个快捷方式。" '打开微信小店'
  exit 3
}

Start-Sleep -Milliseconds 900
Say '慢路径：开始搜索'
$ws.SendKeys('^f')
Start-Sleep -Milliseconds 700
$ws.SendKeys('微信小店')
Start-Sleep -Seconds 2
$ws.SendKeys('{DOWN}')
Start-Sleep -Milliseconds 400
$ws.SendKeys('{ENTER}')
Start-Sleep -Seconds 5

$new = Get-Process -Name 'WeChatAppEx' -ErrorAction SilentlyContinue |
       Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' } |
       Sort-Object StartTime -Descending | Select-Object -First 1
if ($new) {
  [void]$ws.AppActivate([int]$new.Id)
  Say "慢路径：已打开并置前「$($new.MainWindowTitle)」(PID $($new.Id))"
  exit 0
}

Say '慢路径：搜索已执行，但没检测到新窗口'
Notice "已在微信里搜索「微信小店」，但没自动打开。`n`n请点一下搜索结果里的那张卡片（只需点这一次）。" '打开微信小店'
exit 4
