# Genera el paquete MSIX para Microsoft Store. No publica ni sube nada.
# La tienda firma el paquete, así que aquí no se firma.
# Para el envío real, pasa los tres valores que da Partner Center en «Identidad del producto»:
#   ./scripts/empaquetar-msix.ps1 -Nombre "..." -Editor "CN=..." -NombreEditor "..."
param(
  [string]$Nombre = "RiffStudio.Prueba",
  [string]$Editor = "CN=RiffStudioPrueba",
  [string]$NombreEditor = "Riff Studio"
)
$ErrorActionPreference = "Stop"
$raiz = Split-Path $PSScriptRoot
$tauri = Join-Path $raiz "src-tauri"
# La carpeta de compilación puede estar fuera del proyecto: se la preguntamos a cargo
Push-Location $tauri
$destino = (cargo metadata --no-deps --format-version 1 | ConvertFrom-Json).target_directory
Pop-Location
$salida = Join-Path $tauri "target\msix"
$carpeta = Join-Path $salida "contenido"

$makeappx = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\makeappx.exe" |
  Sort-Object FullName | Select-Object -Last 1
if (-not $makeappx) { throw "Falta makeappx.exe (instala el SDK de Windows)." }

& "$PSScriptRoot\fetch-ffmpeg.ps1"

# La tienda no admite versiones que empiecen por 0: 0.1.4 pasa a ser 1.1.4.0
$v = [version](Get-Content "$tauri\tauri.conf.json" -Raw | ConvertFrom-Json).version
$version = "$($v.Major + 1).$($v.Minor).$($v.Build).0"

Push-Location $raiz
try {
  $env:VITE_STORE = "1"
  pnpm tauri build --no-bundle
  if ($LASTEXITCODE) { throw "Falló la compilación." }
} finally {
  Remove-Item Env:VITE_STORE -ErrorAction SilentlyContinue
  Pop-Location
}

if (Test-Path $carpeta) { Remove-Item $carpeta -Recurse -Force }
New-Item -ItemType Directory -Force "$carpeta\Assets" | Out-Null
Copy-Item "$destino\release\riff.exe" $carpeta
Copy-Item "$tauri\binaries\ffmpeg-x86_64-pc-windows-msvc.exe" "$carpeta\ffmpeg.exe"
Copy-Item "$tauri\binaries\FFMPEG-LICENSE.txt" $carpeta
foreach ($icono in "StoreLogo", "Square44x44Logo", "Square150x150Logo") {
  Copy-Item "$tauri\icons\$icono.png" "$carpeta\Assets"
}

$x = { param($t) [Security.SecurityElement]::Escape($t) }
@"
<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
         xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
         xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
         IgnorableNamespaces="uap rescap">
  <Identity Name="$(& $x $Nombre)" Publisher="$(& $x $Editor)" Version="$version" ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>Riff Studio</DisplayName>
    <PublisherDisplayName>$(& $x $NombreEditor)</PublisherDisplayName>
    <Logo>Assets\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.17763.0" MaxVersionTested="10.0.26100.0" />
  </Dependencies>
  <Resources>
    <Resource Language="es-ES" />
  </Resources>
  <Applications>
    <Application Id="RiffStudio" Executable="riff.exe" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="Riff Studio" Description="Graba, edita y mezcla tu música en casa."
        BackgroundColor="transparent" Square150x150Logo="Assets\Square150x150Logo.png" Square44x44Logo="Assets\Square44x44Logo.png" />
    </Application>
  </Applications>
  <Capabilities>
    <rescap:Capability Name="runFullTrust" />
    <DeviceCapability Name="microphone" />
    <DeviceCapability Name="webcam" />
  </Capabilities>
</Package>
"@ | Set-Content "$carpeta\AppxManifest.xml" -Encoding utf8

$paquete = Join-Path $salida "RiffStudio_${version}_x64.msix"
& $makeappx.FullName pack /o /d $carpeta /p $paquete
if ($LASTEXITCODE) { throw "makeappx falló." }
Write-Host "Paquete listo: $paquete"
