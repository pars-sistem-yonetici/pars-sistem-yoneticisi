import { getCapabilities } from '../../shared/platform';
import type { ProcessInfo } from '../../shared/types';
import { powershellJson } from '../util';

/**
 * İşlem listesi: CPU yüzdesi performans sayaçlarından, bellek çalışma kümesinden,
 * komut satırı Win32_Process'ten, kullanıcı ise Get-Process -IncludeUserName'den
 * (yalnızca yönetici yetkisinde dolu) okunur.
 */
const PROCESS_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$cores = [Environment]::ProcessorCount
$commands = @{}
foreach ($p in Get-CimInstance Win32_Process) { $commands[[int]$p.ProcessId] = [string]$p.CommandLine }
$perf = @{}
foreach ($p in Get-CimInstance Win32_PerfFormattedData_PerfProc_Process) { $perf[[int]$p.IDProcess] = [double]$p.PercentProcessorTime }
$users = @{}
foreach ($p in Get-Process -IncludeUserName) { $users[[int]$p.Id] = [string]$p.UserName }
Get-Process | ForEach-Object {
  $cpu = 0.0
  if ($cores -gt 0) { $cpu = [math]::Round($perf[[int]$_.Id] / $cores, 1) }
  [pscustomobject]@{
    pid = [int]$_.Id
    name = [string]$_.ProcessName
    cpu = $cpu
    memory = [int64]$_.WorkingSet64
    commandLine = [string]$commands[[int]$_.Id]
    userName = [string]$users[[int]$_.Id]
  }
} | ConvertTo-Json -Compress
`;

interface RawProcess {
  pid?: number;
  name?: string;
  cpu?: number;
  memory?: number;
  commandLine?: string;
  userName?: string;
}

export async function listProcesses(): Promise<ProcessInfo[]> {
  if (getCapabilities().kind !== 'windows') return [];
  try {
    const parsed = await powershellJson<RawProcess | RawProcess[]>(PROCESS_SCRIPT, undefined, 30_000);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list
      .filter((item) => Number.isFinite(Number(item?.pid)))
      .map((item) => ({
        pid: Number(item.pid),
        name: String(item.name ?? ''),
        cpu: Number(item.cpu) || 0,
        memory: Number(item.memory) || 0,
        commandLine: String(item.commandLine ?? ''),
        userName: String(item.userName ?? ''),
      }));
  } catch {
    return [];
  }
}
