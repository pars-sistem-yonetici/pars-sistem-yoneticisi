
$ErrorActionPreference = 'SilentlyContinue'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$installed = @()
try {
  $drivers = Get-CimInstance Win32_PnPSignedDriver | Where-Object { $_.DeviceName } | Sort-Object DeviceName
  foreach ($driver in $drivers) {
    $date = ''
    try {
      if ($driver.DriverDate) { $date = $driver.ConvertToDateTime($driver.DriverDate).ToString('yyyy-MM-dd') }
    } catch { }
    $installed += [pscustomobject]@{
      device = [string]$driver.DeviceName
      manufacturer = [string]$driver.Manufacturer
      provider = [string]$driver.DriverProviderName
      version = [string]$driver.DriverVersion
      date = $date
      deviceClass = [string]$driver.DeviceClass
      inf = [string]$driver.InfName
      signed = [bool]$driver.IsSigned
      status = [string]$driver.Status
    }
  }
} catch { }

$updates = @()
try {
  $session = New-Object -ComObject Microsoft.Update.Session
  $searcher = $session.CreateUpdateSearcher()
  $searcher.Online = $true
  $result = $searcher.Search("IsInstalled=0 and Type='Driver'")
  foreach ($update in $result.Updates) {
    $manufacturer = ''
    $model = ''
    $version = ''
    try {
      foreach ($driverVersion in $update.DriverVersions) {
        if (-not $manufacturer) { $manufacturer = [string]$driverVersion.Manufacturer }
        if (-not $model) { $model = [string]$driverVersion.Model }
        if (-not $version) { $version = [string]$driverVersion.Version }
      }
    } catch { }
    $reboot = 'Bilinmiyor'
    try {
      $reboot = switch ([int]$update.InstallationBehavior.RebootBehavior) {
        0 { 'Yok' }
        1 { 'Olabilir' }
        2 { 'Gerekli' }
        3 { 'Gerekli' }
        default { 'Bilinmiyor' }
      }
    } catch { $reboot = 'Bilinmiyor' }
    $updates += [pscustomobject]@{
      id = [string]$update.Identity.UpdateID
      title = [string]$update.Title
      description = [string]$update.Description
      version = $version
      manufacturer = $manufacturer
      model = $model
      size = [int64]$update.MaxDownloadSize
      downloaded = [bool]$update.IsDownloaded
      mandatory = [bool]$update.IsMandatory
      reboot = [string]$reboot
    }
  }
} catch { }

[pscustomobject]@{
  installed = @($installed)
  updates = @($updates)
  isAdmin = [bool]$isAdmin
} | ConvertTo-Json -Depth 5 -Compress
