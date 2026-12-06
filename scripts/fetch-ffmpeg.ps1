# Descarga ffmpeg (build LGPL, sin GPL) y lo deja donde Tauri espera el sidecar.
# Se salta si ya está. Lo usa el release y hay que lanzarlo una vez antes de `pnpm tauri dev`.
$ErrorActionPreference = "Stop"
$dest = Join-Path $PSScriptRoot "..\src-tauri\binaries\ffmpeg-x86_64-pc-windows-msvc.exe"
if (Test-Path $dest) { Write-Host "ffmpeg ya está en $dest"; exit 0 }
New-Item -ItemType Directory -Force (Split-Path $dest) | Out-Null
$tmp = Join-Path ([IO.Path]::GetTempPath()) "riff-ffmpeg"
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory $tmp | Out-Null
$zip = Join-Path $tmp "ffmpeg.zip"
$url = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-lgpl.zip"
Write-Host "Descargando $url"
$ProgressPreference = "SilentlyContinue"
Invoke-WebRequest $url -OutFile $zip
# .NET directo: Expand-Archive falla con este zip en PowerShell 5.1 y `tar` puede ser el de Git Bash
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory($zip, (Join-Path $tmp "x"))
$extracted = Join-Path $tmp "x"
$exe = Get-ChildItem $extracted -Recurse -Filter ffmpeg.exe | Select-Object -First 1
Copy-Item $exe.FullName $dest
# La licencia viaja con el binario
Get-ChildItem $extracted -Recurse -Filter LICENSE* | Select-Object -First 1 | Copy-Item -Destination (Join-Path (Split-Path $dest) "FFMPEG-LICENSE.txt")
Remove-Item $tmp -Recurse -Force
Write-Host "Listo: $dest"
