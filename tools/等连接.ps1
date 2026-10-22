# 等小店连接：attached 由 0→1 时响铃 + 落盘快照
$ErrorActionPreference = 'SilentlyContinue'
$log = 'D:\huluwa_clone\logs\connect-watch.log'
function L($m) { Add-Content -Path $log -Value ("[" + (Get-Date -Format 'HH:mm:ss') + "] " + $m) -Encoding UTF8 }
$url = 'http://127.0.0.1:9422/drive/status'
L '守护启动'
$prev = -1
$dl = (Get-Date).AddMinutes(30)
while ((Get-Date) -lt $dl) {
  $s = $null
  try { $s = Invoke-RestMethod $url -TimeoutSec 3 } catch { }
  if ($s) {
    $a = [int]$s.inject.attached
    if ($a -ne $prev) { L ('attached ' + $prev + ' -> ' + $a + '  ctx=' + @($s.execContexts).Count); $prev = $a }
    if ($a -ge 1) {
      $ts = Get-Date -Format 'yyyyMMdd-HHmmss'
      L ('★★★ 小店已连接（注入成功）' + $ts)
      try {
        $shops = Invoke-RestMethod 'http://127.0.0.1:9422/shops/list' -TimeoutSec 8
        ($shops | ConvertTo-Json -Depth 6) | Set-Content ("D:\huluwa_clone\logs\connected-" + $ts + ".json") -Encoding UTF8
        L ('店铺快照已存 connected-' + $ts + '.json')
      } catch { L ('shops/list 失败: ' + $_.Exception.Message) }
      [console]::Beep(1200,220); Start-Sleep -Milliseconds 120; [console]::Beep(1600,220)
      exit 0
    }
  }
  Start-Sleep -Seconds 2
}
L '超时未连接'
exit 1