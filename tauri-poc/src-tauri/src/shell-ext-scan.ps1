
$ErrorActionPreference = 'Stop'
$roots = @('*', 'Directory', 'Directory\Background', 'Folder', 'Drive')
$hives = @(
  @{ p = 'HKCU'; b = 'HKCU:\Software\Classes' },
  @{ p = 'HKLM'; b = 'HKLM:\SOFTWARE\Classes' }
)
$blockedKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Shell Extensions\Blocked'
$blockedNames = @()
if (Test-Path -LiteralPath $blockedKey) {
  $blockedNames = @((Get-Item -LiteralPath $blockedKey).GetValueNames())
}
$systemNames = @('Windows', 'Microsoft', 'Defender', 'EPP', 'Cloud', 'FileSyncEx', 'OneDrive', 'WorkFolders', 'Sharing', 'Open With', 'HwShareMenu', 'Copilot', 'Photos', 'PowerShell', 'Terminal', 'pintohome', 'removeproperties', 'UpdateEncryptionSettingsWork')
function Get-Clsid($text) {
  if ($text -and $text.Length -eq 38 -and $text.StartsWith('{') -and $text.EndsWith('}')) { return $text }
  return ''
}
$seen = @{}
$items = @()
foreach ($hive in $hives) {
  foreach ($root in $roots) {
    $folders = @(
      @{ kind = 'shellex'; folder = 'shellex\ContextMenuHandlers' },
      @{ kind = 'verb'; folder = 'shell' }
    )
    foreach ($entry in $folders) {
      $full = Join-Path $hive.b ($root + '\' + $entry.folder)
      if (-not (Test-Path -LiteralPath $full)) { continue }
      foreach ($key in (Get-ChildItem -LiteralPath $full -ErrorAction SilentlyContinue)) {
        $name = $key.PSChildName
        $itemId = $root + '|' + $entry.kind + '|' + $name
        if ($seen.ContainsKey($itemId)) { continue }
        $seen[$itemId] = $true
        $default = [string]$key.GetValue('')
        $clsid = ''
        $strategy = 'unsupported'
        $enabled = $true
        if ($entry.kind -eq 'shellex') {
          $candidate = $default.TrimStart('-')
          if ($candidate.Length -eq 38 -and $candidate.StartsWith('{') -and $candidate.EndsWith('}')) {
            $clsid = $candidate
          } elseif ($candidate) {
            $progIdKey = 'Registry::HKEY_CLASSES_ROOT\' + $candidate + '\CLSID'
            if (Test-Path -LiteralPath $progIdKey) {
              $resolved = [string](Get-Item -LiteralPath $progIdKey).GetValue('')
              if ($resolved.Length -eq 38 -and $resolved.StartsWith('{') -and $resolved.EndsWith('}')) { $clsid = $resolved }
            }
          }
          if ($clsid) {
            $strategy = 'blocked'
            $enabled = -not ($blockedNames -contains $clsid)
          }
        } else {
          $strategy = 'access-only'
          $enabled = ($null -eq $key.GetValue('ProgrammaticAccessOnly'))
          $commandPath = $key.PSPath + '\command'
          if (Test-Path -LiteralPath $commandPath) {
            $default = [string](Get-Item -LiteralPath $commandPath).GetValue('')
          } else {
            $fallbackPath = 'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Classes\' + $root + '\' + $entry.folder + '\' + $name + '\command'
            if (Test-Path -LiteralPath $fallbackPath) {
              $default = [string](Get-Item -LiteralPath $fallbackPath).GetValue('')
            }
          }
        }
        $label = if ($entry.kind -eq 'verb' -and $default) { $default } else { $name }
        if ($clsid) {
          foreach ($prefix in @('Registry::HKEY_CLASSES_ROOT\CLSID\', 'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Classes\CLSID\')) {
            $classKey = $prefix + $clsid
            if (Test-Path -LiteralPath $classKey) {
              $friendly = [string](Get-Item -LiteralPath $classKey).GetValue('')
              if ($friendly) { $label = $friendly }
              break
            }
          }
        }
        $isSystem = $false
        foreach ($pattern in $systemNames) {
          if ($name -like '*' + $pattern + '*' -or $label -like '*' + $pattern + '*' -or $default -like '*' + $pattern + '*') {
            $isSystem = $true
            break
          }
        }
        $items += [pscustomobject]@{
          id = $itemId
          label = $label
          name = $name
          root = $root
          kind = $entry.kind
          location = $hive.p
          value = $default
          clsid = $clsid
          strategy = $strategy
          enabled = $enabled
          isSystem = $isSystem
        }
      }
    }
  }
}
$items | Sort-Object -Property label | ConvertTo-Json -Depth 4 -Compress
