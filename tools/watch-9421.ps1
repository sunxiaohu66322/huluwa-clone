$last = ''
while ($true) {
  $conns = Get-NetTCPConnection -LocalPort 9421 -ErrorAction SilentlyContinue |
           Where-Object { $_.State -eq 'Established' } |
           ForEach-Object { $p = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue; "est:{0}:{1}" -f $_.OwningProcess,($p.ProcessName) }
  $cnt = @($conns).Count
  $a = '?'
  try { $s = Invoke-RestMethod 'http://127.0.0.1:9422/drive/status' -TimeoutSec 2; $a = "{0}/{1}/{2}" -f $s.inject.attached, $s.connected, @($s.execContexts).Count } catch { $a = 'no9422' }
  $line = "conn=$cnt [$($conns -join ',')] attach=$a"
  if ($line -ne $last) {
    $ts = (Get-Date).ToString('HH:mm:ss')
    Add-Content -Path 'D:\huluwa_clone\logs\watch-9421.log' -Value "$ts $line" -Encoding UTF8
    $last = $line
  }
  Start-Sleep -Milliseconds 700
}
