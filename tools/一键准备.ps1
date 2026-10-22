# 微信小店 · 一键准备（葫芦娃→驱动→微信会话→等连接）
$ErrorActionPreference = 'SilentlyContinue'
$log = 'D:\huluwa_clone\logs\oneclick.log'
function L($m) { Add-Content -Path $log -Value ("[" + (Get-Date -Format 'HH:mm:ss') + "] " + $m) -Encoding UTF8 }
$url = 'http://127.0.0.1:9422/drive/status'
function Get-Status { try { return Invoke-RestMethod $url -TimeoutSec 3 } catch { return $null } }
$sh = New-Object -ComObject WScript.Shell

L '=== 一键准备 开始 ==='

# 1) 葫芦娃
$hw = Get-Process | Where-Object { $_.ProcessName -like '*葫芦娃*' }
if (-not $hw) {
  L '葫芦娃未运行 → 最小化启动（不抢前台，避免看起来像打开了葫芦娃）'
  Start-Process 'D:\huluwa\葫芦娃-微店截流.exe' -WindowStyle Minimized
  $dl = (Get-Date).AddSeconds(90)
  while ((Get-Date) -lt $dl -and -not (Get-Status)) { Start-Sleep -Milliseconds 800 }
  if (-not (Get-Process | Where-Object { $_.ProcessName -like '*葫芦娃*' })) { L '葫芦娃启动失败'; exit 2 }
} else { L ('葫芦娃在运行 pid=' + ($hw.Id -join ',')) }

# 2) 驱动就绪
$s = $null; $dl = (Get-Date).AddSeconds(90)
while ((Get-Date) -lt $dl) { $s = Get-Status; if ($s) { break }; Start-Sleep -Milliseconds 800 }
if (-not $s) { L '驱动 9422 未就绪（葫芦娃起来了但驱动没起）'; exit 3 }
L ('驱动就绪 attached=' + $s.inject.attached)

# 3) 小店窗口
$shop = Get-Process WeChatAppEx | Where-Object { $_.MainWindowTitle -eq '小店' } | Select-Object -First 1
if ($shop -and [int]$s.inject.attached -ge 1) {
  [void]$sh.AppActivate($shop.Id)
  L '已连接 + 小店在场 → 已切到小店（无需重复操作）'
  exit 0
}
if ($shop -and [int]$s.inject.attached -lt 1) {
  [void]$sh.AppActivate($shop.Id)
  L '小店在场但未连接 → 已切到小店；若仍不连，关掉小店重新点卡片'
  exit 4
}

# 4) 开微信 → 搜联系人 → 进会话
$wx = Get-Process Weixin | Where-Object { $_.MainWindowTitle } | Select-Object -First 1
if (-not $wx) { L '未找到微信主窗口'; exit 5 }
[void]$sh.AppActivate($wx.Id)
Start-Sleep -Milliseconds 700
$sh.SendKeys('^f'); Start-Sleep -Milliseconds 600
Set-Clipboard -Value '新疆拍单号'; Start-Sleep -Milliseconds 300
$sh.SendKeys('^v'); Start-Sleep -Milliseconds 1000
$sh.SendKeys('{ENTER}'); Start-Sleep -Milliseconds 900
L '已打开「新疆拍单号」会话 → 请点聊天里的商品卡片'

# 5) 后台起连接守护
Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File','D:\huluwa_clone\tools\等连接.ps1' -WindowStyle Hidden
L '连接守护已起（连上会响一声并落盘快照）'
exit 0