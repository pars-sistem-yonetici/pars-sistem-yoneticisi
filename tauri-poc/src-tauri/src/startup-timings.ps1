
$ErrorActionPreference = 'SilentlyContinue'
$boot = (Get-CimInstance Win32_OperatingSystem).LastBootUpTime
$rows = New-Object System.Collections.ArrayList
foreach ($p in (Get-CimInstance Win32_Process)) {
  try {
    if ([datetime]$p.CreationDate -lt [datetime]$boot) { continue }
    $sec = [math]::Round((([datetime]$p.CreationDate) - ([datetime]$boot)).TotalSeconds, 1)
    if ($sec -lt 0 -or $sec -gt 7200) { continue }
    [void]$rows.Add([pscustomobject]@{
      name = [string]$p.Name
      seconds = $sec
      command = [string]$p.CommandLine
    })
  } catch { }
}
@{ rows = @($rows) } | ConvertTo-Json -Depth 4 -Compress
