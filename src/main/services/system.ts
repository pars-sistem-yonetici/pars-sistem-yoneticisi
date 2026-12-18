import fs from 'fs';
import os from 'os';
import type { SystemSnapshot } from '../../shared/types';
import { powershellJson } from '../util';

/** İki os.cpus() örneği arasındaki farktan toplam CPU kullanımını hesaplar (olay döngüsünü bloklamaz). */
async function cpuPercent(): Promise<number> {
  const read = () => {
    let idle = 0;
    let total = 0;
    for (const cpu of os.cpus()) {
      const times = cpu.times;
      idle += times.idle;
      // Windows'ta kernel (sys) süresi boşta kalma süresini de kapsar; tekrar eklenmez.
      total += times.user + times.nice + times.sys + times.irq;
    }
    return { idle, total };
  };
  const before = read();
  await new Promise((resolve) => setTimeout(resolve, 200));
  const after = read();
  const idle = after.idle - before.idle;
  const total = after.total - before.total;
  if (total <= 0) return 0;
  const busy = Math.max(0, total - idle);
  return Math.round(Math.max(0, Math.min(100, (busy / total) * 100)) * 10) / 10;
}

export async function snapshot(requestedDrive?: string): Promise<SystemSnapshot> {
  const systemDrive = (process.env.SystemDrive || 'C:').replace(/\\$/, '').replace(/:$/, '');
  const drive = requestedDrive && /^[A-Za-z]:\\?$/.test(requestedDrive.trim())
    ? requestedDrive.trim()[0].toUpperCase()
    : (systemDrive[0] || 'C').toUpperCase();
  const diskPath = `${drive}:\\`;
  let diskTotal = 0;
  let diskFree = 0;
  try {
    const stats = fs.statfsSync(diskPath);
    diskTotal = stats.bsize * stats.blocks;
    diskFree = stats.bsize * stats.bavail;
  } catch {
    // Sürücü okunamazsa alan bilgisi 0 kalır.
  }
  const memoryTotal = os.totalmem();
  const memoryAvailable = os.freemem();
  const memoryPercent = memoryTotal > 0 ? Math.round(((memoryTotal - memoryAvailable) * 1000) / memoryTotal) / 10 : 0;
  const diskPercent = diskTotal > 0 ? Math.round(((diskTotal - diskFree) * 1000) / diskTotal) / 10 : 0;
  return {
    cpuPercent: await cpuPercent(),
    memoryTotal,
    memoryAvailable,
    memoryPercent,
    diskTotal,
    diskFree,
    diskPercent,
    diskPath,
  };
}

export async function drives(): Promise<string[]> {
  const script = `
$names = @(Get-PSDrive -PSProvider FileSystem | ForEach-Object { $_.Name + ':\\' })
$names | ConvertTo-Json -Compress
`;
  const result = await powershellJson<string | string[]>(script, undefined, 20_000);
  return (Array.isArray(result) ? result : [result]).map((item) => item.trim()).filter(Boolean);
}

/** Sürücü harflerini kullanıcıya anlamlı gelen birim adlarına eşler. */
export async function driveLabels(): Promise<Record<string, string>> {
  const script = `
$ErrorActionPreference = 'Stop'
$items = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
  [pscustomobject]@{
    DeviceID = $_.DeviceID
    VolumeName = $_.VolumeName
    Caption = $_.Caption
  }
})
$items | ConvertTo-Json -Compress
`;
  const result = await powershellJson<
    Array<{ DeviceID?: string; VolumeName?: string; Caption?: string }> | Record<string, { DeviceID?: string; VolumeName?: string; Caption?: string }>
  >(script, undefined, 20_000);
  const rows = Array.isArray(result) ? result : Object.values(result || {});
  const labels: Record<string, string> = {};
  const systemDrive = (process.env.SystemDrive || 'C:').toUpperCase();
  for (const row of rows) {
    const letter = String(row.DeviceID || '').replace('\\', '').toUpperCase();
    if (!/^[A-Z]:$/.test(letter)) continue;
    const name = String(row.VolumeName || '').trim();
    const label = name || (letter === systemDrive ? 'Windows' : 'Yerel Disk');
    labels[letter] = label;
    labels[`${letter}\\`] = label;
  }
  if (!labels[systemDrive]) {
    labels[systemDrive] = 'Windows';
    labels[`${systemDrive}\\`] = 'Windows';
  }
  return labels;
}
