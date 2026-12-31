import type { DriverScanResult, MalwareFinding, PendingRestart, RegIssue, RegScanResult, SystemSnapshot } from '../../shared/types';

export interface HealthSnapshot {
  at: string;
  score: number;
  scoreParts: {
    updates: number;
    malware: number;
    disk: number;
    registry: number;
    startup: number;
  };
  values: {
    cpuPercent: number;
    memoryPercent: number;
    diskPercent: number;
    diskFree: number;
    pendingUpdates: number;
    criticalMalware: number;
    lowDiskDrives: number;
    brokenRegistry: number;
    startupItems: number;
    pendingRestarts: number;
    installedDrivers: number;
    driverUpdates: number;
    quarantinedMalware: number;
  };
  issues: string[];
}

const STORAGE_KEY = 'pars-health-history';
const LIMIT = 120;

export function readHealthHistory(): HealthSnapshot[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveHealthSnapshot(snapshot: HealthSnapshot): HealthSnapshot[] {
  const history = readHealthHistory();
  const next = [...history, snapshot].slice(-LIMIT);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Depolama doluysa geçmişi sessizce koru.
  }
  return next;
}

export function clearHealthHistory(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Temizleme başarısızsa sessizce geç.
  }
}

export function buildHealthSnapshot(input: {
  updates: { length: number };
  ignoredUpdates: unknown[];
  malwareFindings: MalwareFinding[];
  driveSnapshots: SystemSnapshot[];
  regIssues: RegIssue[];
  regStats: RegScanResult['stats'] | null;
  snapshot: SystemSnapshot | null;
  startupItems: unknown[];
  pendingRestarts: PendingRestart[];
  driverScan: DriverScanResult | null;
  quarantinedMalware: number;
}): HealthSnapshot {
  const pendingUpdates = input.updates.length - input.ignoredUpdates.length;
  const criticalMalware = input.malwareFindings.filter((item) => item.severity === 'critical').length;
  const lowDiskDrives = input.driveSnapshots.filter((item) => item.diskPercent > 85).length;
  const brokenRegistry = input.regIssues.filter((item) => item.risk === 'critical').length;
  const scoreParts = {
    updates: pendingUpdates === 0 ? 30 : Math.max(0, 30 - pendingUpdates * 5),
    malware: criticalMalware === 0 ? 25 : Math.max(0, 25 - criticalMalware * 8),
    disk: lowDiskDrives === 0 ? 20 : Math.max(0, 20 - lowDiskDrives * 6),
    registry: brokenRegistry === 0 ? 15 : Math.max(0, 15 - brokenRegistry * 3),
    startup: input.startupItems.length === 0 ? 10 : 5,
  };
  const score = Object.values(scoreParts).reduce((sum, value) => sum + value, 0);
  const issues: string[] = [];
  if (pendingUpdates > 0) issues.push(`${pendingUpdates} bekleyen güncelleme`);
  if (criticalMalware > 0) issues.push(`${criticalMalware} kritik kötü amaçlı yazılım bulgusu`);
  if (lowDiskDrives > 0) issues.push(`${lowDiskDrives} dolu disk`);
  if (brokenRegistry > 0) issues.push(`${brokenRegistry} kritik kayıt sorunu`);
  if (input.pendingRestarts.length > 0) issues.push(`${input.pendingRestarts.length} yeniden başlatma bekliyor`);
  if ((input.driverScan?.updates.length ?? 0) > 0) issues.push(`${input.driverScan!.updates.length} sürücü güncellemesi`);
  if (input.quarantinedMalware > 0) issues.push(`${input.quarantinedMalware} karantinadaki tehdit`);
  return {
    at: new Date().toISOString(),
    score,
    scoreParts,
    values: {
      cpuPercent: input.snapshot?.cpuPercent ?? 0,
      memoryPercent: input.snapshot?.memoryPercent ?? 0,
      diskPercent: input.snapshot?.diskPercent ?? 0,
      diskFree: input.snapshot?.diskFree ?? 0,
      pendingUpdates,
      criticalMalware,
      lowDiskDrives,
      brokenRegistry,
      startupItems: input.startupItems.length,
      pendingRestarts: input.pendingRestarts.length,
      installedDrivers: input.driverScan?.installed.length ?? 0,
      driverUpdates: input.driverScan?.updates.length ?? 0,
      quarantinedMalware: input.quarantinedMalware,
    },
    issues,
  };
}
