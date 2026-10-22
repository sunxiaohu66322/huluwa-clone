param([string]$Path)
$ErrorActionPreference='Stop'
[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.StorageFile,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Path)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) { Write-Output 'NO_OCR_ENGINE'; exit 1 }
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
Write-Output ("LINES=" + $result.Lines.Count)
foreach ($line in $result.Lines) {
  $txt = $line.Text
  $first = $null
  $hit = $null
  foreach ($w in $line.Words) {
    if ($first -eq $null) { $first = $w }
    if ($w.Text -match '登|录|陆') { $hit = $w }
  }
  $x = 0; $y = 0
  if ($first -ne $null) { $x = [int]$first.BoundingRect.X; $y = [int]$first.BoundingRect.Y }
  Write-Output ("{0},{1}`t{2}" -f $x, $y, $txt)
  if ($hit -ne $null) {
    $b = $hit.BoundingRect
    Write-Output ("HIT`t{0},{1},{2},{3}`t{4}" -f [int]$b.X, [int]$b.Y, [int]$b.Width, [int]$b.Height, $hit.Text)
  }
}
