$ErrorActionPreference = 'Stop'
$AndroidDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectDir = Split-Path -Parent $AndroidDir
$WwwOut     = Join-Path $AndroidDir 'app\src\main\assets\www'

if (Test-Path $WwwOut) { Remove-Item $WwwOut -Recurse -Force }
New-Item -ItemType Directory -Force -Path (Join-Path $WwwOut 'assets\scenes') | Out-Null

@('index.html', 'styles.css', 'audio-engine.js', 'music-hub.js', 'scene-engine.js', 'kugou-lyrics.js', 'updater.js', 'app.js', 'manifest.json', 'sw.js') | ForEach-Object {
    Copy-Item (Join-Path $ProjectDir $_) (Join-Path $WwwOut $_) -Force
}
Copy-Item (Join-Path $ProjectDir 'assets\scenes\*') (Join-Path $WwwOut 'assets\scenes\') -Force
@('icon-192.svg', 'icon-512.svg') | ForEach-Object {
    $p = Join-Path $ProjectDir ("assets\" + $_)
    if (Test-Path $p) { Copy-Item $p (Join-Path $WwwOut ("assets\" + $_)) -Force }
}
Write-Host "Synced web assets into $WwwOut" -ForegroundColor Green
