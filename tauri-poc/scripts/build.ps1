# Tauri POC derleme hattı: ASCII yola kopyala, gerçek arayüzü hazırla, derle.
# Kullanım:
#   powershell -File tauri-poc\scripts\build.ps1          # geliştirme derlemesi
#   powershell -File tauri-poc\scripts\build.ps1 -Test    # birim testleri
#   powershell -File tauri-poc\scripts\build.ps1 -Package # NSIS kurulumu (imzalı)
param(
  [switch]$Test,
  [switch]$Package
)
$ErrorActionPreference = 'Stop'

$poc = Split-Path -Parent $PSScriptRoot       # ...\tauri-poc
$project = Split-Path -Parent $poc            # depo kökü
$work = 'D:\tauri-poc'                        # windres Türkçe yolda çalışmaz

# 1) Kaynağı ASCII çalışma kopyasına eşitle
robocopy $poc $work /MIR /NFL /NDL /NJH /NJS /NP | Out-Null

# 2) Gerçek React arayüzünü hazırla (robocopy /MIR üretilmiş ui\real'i siler)
node (Join-Path $poc 'scripts\prepare-real-ui.js') `
  (Join-Path $project 'dist') `
  (Join-Path $work 'ui\real') `
  (Join-Path $poc 'adapter\api-adapter.js')
if ($LASTEXITCODE -ne 0) { throw 'Gerçek arayüz hazırlanamadı.' }

# 3) Araç zinciri
$env:RUSTUP_HOME = 'D:\rust\rustup'
$env:CARGO_HOME = 'D:\rust\cargo'
$env:PATH = "D:\mingw\mingw64\bin;D:\rust\cargo\bin;$env:PATH"
$env:CARGO_TARGET_DIR = 'D:\rust\target'

Set-Location $work
$manifest = Join-Path $work 'src-tauri\Cargo.toml'
if ($Test) {
  cargo test --manifest-path $manifest
} elseif ($Package) {
  $env:TAURI_SIGNING_PRIVATE_KEY = 'D:\rust\updater.key'
  $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = 'pars-poc'
  npx --yes @tauri-apps/cli@2 build
} else {
  cargo build --manifest-path $manifest
}
