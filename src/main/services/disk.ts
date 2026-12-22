import fs from 'fs';
import path from 'path';
import type { CleanResult, CleanTarget } from '../../shared/types';
import {
  LogFn,
  directorySizeAsync,
  humanSize,
  isProtectedPath,
  isRuntimePath,
  isSafeEntry,
  removeTree,
  runCommand,
  runPowerShell,
} from '../util';
import { appendCleanupLog, type CleanupLogEntry } from './cleanupLog';
import { CLEANUP_RULES, cleanupContext } from './cleanup-rules';
import { exclusionReason, isExcludedPath } from './exclusions';
import { m, mf } from '../i18n-main';

function env(name: string, fallback: string): string {
  return process.env[name] || fallback;
}

/**
 * Sistem sürücüsündeki hedeflere ek olarak, verilen diğer sabit sürücülerdeki
 * kök Temp klasörlerini de taramaya ekler. Kullanıcı yalnızca temp verisini
 * temizleyebilir; sürücü köklerinin kendisi hiçbir zaman silinmez.
 */
export function targetsWithDrives(drives: string[] = []): CleanTarget[] {
  const items = targets();
  const systemDrive = (env('SystemDrive', 'C:') || 'C:').replace(/[:\\/]/g, '').toUpperCase();
  for (const drive of drives) {
    const letter = drive.replace(/[:\\/]/g, '').toUpperCase();
    if (!/^[A-Z]$/.test(letter) || letter === systemDrive) continue;
    const tempRoot = `${letter}:\\Temp`;
    if (!fs.existsSync(tempRoot)) continue;
    items.push({
      key: `drive_temp_${letter}`,
      name: `${letter}: Temp`,
      description: mf('{drive} sürücüsündeki kök Temp klasörü.', 'Root Temp folder on drive {drive}.', { drive }),
      dirs: [tempRoot],
      files: [],
      action: '',
      needsAdmin: true,
      size: 0,
      count: 0,
      available: true,
    });
  }
  return items;
}

export function targets(): CleanTarget[] {
  const ctx = cleanupContext();
  const items: CleanTarget[] = CLEANUP_RULES.map((rule) => ({
    key: rule.key,
    name: rule.name,
    description: rule.description,
    dirs: rule.dirs ? rule.dirs(ctx) : [],
    files: rule.files ? rule.files(ctx) : [],
    action: rule.action ?? '',
    needsAdmin: rule.needsAdmin,
    size: 0,
    count: 0,
    available: false,
  }));

  for (const item of items) {
    if (item.action) continue;
    item.available = item.dirs.some((dir) => fs.existsSync(dir)) || item.files.some((pattern) => matchGlob(pattern).length > 0);
  }
  return items;
}

function matchGlob(pattern: string): string[] {
  const dir = path.dirname(pattern);
  const regex = new RegExp(
    `^${path
      .basename(pattern)
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')}$`,
    'i',
  );
  try {
    return fs
      .readdirSync(dir)
      .filter((name) => regex.test(name))
      .map((name) => path.join(dir, name));
  } catch {
    return [];
  }
}

interface Entry {
  filePath: string;
  isDir: boolean;
}

async function entries(target: CleanTarget): Promise<Entry[]> {
  const seen = new Set<string>();
  const result: Entry[] = [];
  for (const root of target.dirs) {
    const stat = await fs.promises.stat(root).catch(() => null);
    if (!stat?.isDirectory()) continue;
    let children: fs.Dirent[];
    try {
      children = await fs.promises.readdir(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const child of children) {
      const full = path.join(root, child.name);
      if (seen.has(full.toLowerCase()) || !isSafeEntry(full, root) || isExcludedPath(full)) continue;
      seen.add(full.toLowerCase());
      result.push({ filePath: full, isDir: child.isDirectory() && !child.isSymbolicLink() });
    }
  }
  for (const pattern of target.files) {
    for (const full of matchGlob(pattern)) {
      if (seen.has(full.toLowerCase()) || !isSafeEntry(full, path.dirname(pattern)) || isExcludedPath(full)) continue;
      seen.add(full.toLowerCase());
      result.push({ filePath: full, isDir: false });
    }
  }
  return result;
}

export async function scan(items: CleanTarget[], onLine?: LogFn): Promise<CleanTarget[]> {
  for (const target of items) {
    if (target.action) {
      target.size = 0;
      target.count = 0;
      target.available = true;
      continue;
    }
    let total = 0;
    let count = 0;
    for (const entry of await entries(target)) {
      total += entry.isDir ? await directorySizeAsync(entry.filePath, 100_000, isExcludedPath) : await safeFileSize(entry.filePath);
      count += 1;
    }
    target.size = total;
    target.count = count;
    target.available = count > 0;
    onLine?.(
      mf('Taranıyor: {name} — {count} öğe, {size}', 'Scanning: {name} — {count} items, {size}', {
        name: target.name,
        count,
        size: humanSize(total),
      }),
    );
  }
  return items;
}

async function safeFileSize(filePath: string): Promise<number> {
  try {
    return (await fs.promises.stat(filePath)).size;
  } catch {
    return 0;
  }
}

export async function clean(items: CleanTarget[], onLine?: LogFn, recycleDrives: string[] = []): Promise<CleanResult[]> {
  const results: CleanResult[] = [];
  const logEntries: CleanupLogEntry[] = [];
  const letters = [
    ...new Set(recycleDrives.map((drive) => drive.replace(/[:\\/]/g, '').toUpperCase()).filter((letter) => /^[A-Z]$/.test(letter))),
  ];
  for (const target of items) {
    let freed = 0;
    let failures = 0;
    let ok = true;
    let message = '';

    if (target.action === 'flushdns') {
      const result = await runCommand('ipconfig', ['/flushdns'], onLine, 60_000);
      ok = result.code === 0;
      message = ok
        ? m('DNS önbelleği temizlendi', 'DNS cache flushed')
        : result.text.trim().slice(0, 200) || m('ipconfig hatası', 'ipconfig error');
    } else if (target.action === 'recycle') {
      const list = letters.length ? letters : [(env('SystemDrive', 'C:').replace(/[:\\/]/g, '') || 'C').toUpperCase()];
      const driveList = list.map((letter) => `'${letter}'`).join(', ');
      const script = `
$hepsiBasarili = $true
foreach ($harf in @(${driveList})) {
  try { Clear-RecycleBin -DriveLetter $harf -Force -ErrorAction Stop }
  catch { $hepsiBasarili = $false }
}
if ($hepsiBasarili) { 'OK' } else { 'HATA' }
`;
      const result = await runPowerShell(script, onLine, 120_000);
      ok = /OK/.test(result.text);
      message = ok
        ? mf('{drives}: Geri Dönüşüm Kutusu boşaltıldı', '{drives}: Recycle Bin emptied', { drives: list.join(', ') })
        : m('Geri Dönüşüm Kutusu boşaltılamadı', 'Could not empty the Recycle Bin');
    } else {
      for (const entry of await entries(target)) {
        try {
          if (isExcludedPath(entry.filePath)) {
            onLine?.(
              mf('ATLANDI: {path} — {reason}', 'SKIPPED: {path} — {reason}', {
                path: entry.filePath,
                reason: exclusionReason(entry.filePath),
              }),
            );
            continue;
          }
          if (isProtectedPath(entry.filePath) || isRuntimePath(entry.filePath)) continue;
          if (entry.isDir) {
            freed += removeTree(entry.filePath, isExcludedPath, onLine);
          } else {
            const size = await safeFileSize(entry.filePath);
            fs.rmSync(entry.filePath, { force: true });
            freed += size;
          }
        } catch (error) {
          failures += 1;
          if (failures <= 5)
            onLine?.(
              mf('ATLANDI: {path} — {reason}', 'SKIPPED: {path} — {reason}', {
                path: entry.filePath,
                reason: (error as Error).message.slice(0, 120),
              }),
            );
        }
      }
      ok = failures === 0;
      message = mf('{size} alan açıldı', '{size} of disk space freed', { size: humanSize(freed) });
      if (failures) message += mf(', {count} öğe atlandı', ', {count} items skipped', { count: failures });
    }

    results.push({ key: target.key, name: target.name, ok, freed, message });
    logEntries.push({
      time: new Date().toISOString(),
      key: target.key,
      name: target.name,
      action: target.action || 'delete',
      ok,
      freed,
      message,
      count: target.count,
      dirs: target.dirs,
      files: target.files,
      ...(target.action === 'recycle' ? { recycleDrives: letters } : {}),
    });
    onLine?.(
      mf('{status}: {name} — {message}', '{status}: {name} — {message}', {
        status: ok ? m('TAMAM', 'OK') : m('UYARI', 'WARNING'),
        name: target.name,
        message,
      }),
    );
  }
  appendCleanupLog(logEntries);
  return results;
}
