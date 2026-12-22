import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AppLeftovers, DeleteResult, Leftover, LeftoverScanTarget } from '../../shared/types';
import { directorySize, expandVars, isProtectedPath, isRuntimePath, powershellJson, psLiteral, removeTree, runCommand } from '../util';
import { m, mf } from '../i18n-main';
import { exclusionReason, hasExcludedDescendant, isExcludedPath } from './exclusions';

export interface LeftoverProgress {
  requestId: string;
  rootIndex: number;
  rootsTotal: number;
  scanned: number;
  matches: number;
  percent: number;
}

export interface LeftoverScanOptions {
  requestId?: string;
  onProgress?: (progress: LeftoverProgress) => void;
  cancelled?: () => boolean;
}

const yieldEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

function emitProgress(
  requestId: string,
  rootIndex: number,
  rootsTotal: number,
  scanned: number,
  matches: number,
  options: LeftoverScanOptions,
): void {
  if (!requestId || !options.onProgress) return;
  options.onProgress({
    requestId,
    rootIndex,
    rootsTotal,
    scanned,
    matches,
    percent: Math.min(100, Math.round(((rootIndex + 1) / Math.max(1, rootsTotal)) * 100)),
  });
}

function localizedExclusionReason(target: string): string {
  const reason = exclusionReason(target);
  if (reason.startsWith('Hariç tutulan uzantı')) {
    return reason.replace('Hariç tutulan uzantı', m('Hariç tutulan uzantı', 'Excluded extension'));
  }
  return m('Hariç tutulan klasör', 'Excluded folder');
}

/** Kayıttaki kurulum klasörü, kaldırılan programla birebir ilişkiliyse kalıntı olarak değerlendirilir. */
function installLocationLeftover(target: LeftoverScanTarget): Leftover | null {
  const raw = (target.installLocation || '').trim();
  if (!raw) return null;
  let resolved = '';
  try {
    const expanded = expandVars(raw);
    if (!path.isAbsolute(expanded)) return null;
    resolved = path.resolve(expanded);
  } catch {
    return null;
  }
  const segments = resolved
    .slice(path.parse(resolved).root.length)
    .split(/[\\/]+/)
    .filter(Boolean);
  // C:\, C:\Program Files gibi geniş hedefler kabul edilmez.
  if (segments.length < 2) return null;
  if (isProtectedPath(resolved) || isRuntimePath(resolved) || isExcludedPath(resolved)) return null;
  try {
    if (!fs.statSync(resolved).isDirectory()) return null;
  } catch {
    return null;
  }
  return {
    path: resolved,
    kind: 'folder',
    size: directorySize(resolved, 20_000, isExcludedPath),
    reason: target.name,
  };
}

/**
 * Yalnızca kaldırılan programın installLocation ve Uninstall kayıt defteri anahtarını tarar.
 * Geniş sistem dizinlerinde anahtar kelime eşleştirmesi YAPILMAZ.
 */
export async function scanLeftoversBatch(targets: LeftoverScanTarget[], options: LeftoverScanOptions = {}): Promise<AppLeftovers[]> {
  if (!targets.length) return [];

  const results: AppLeftovers[] = [];

  for (let index = 0; index < targets.length; index += 1) {
    if (options.cancelled?.()) break;

    const target = targets[index];
    const items: Leftover[] = [];

    // 1) installLocation klasörü (kayıt defterinden gelen, kaldırma sonrası hâlâ varsa)
    const installLeftover = installLocationLeftover(target);
    if (installLeftover) {
      items.push(installLeftover);
    }

    // 2) Kayıt defterindeki Uninstall anahtarı (birebir eşleşen)
    const registry = await registryLeftoversSingle(target);
    items.push(...registry);

    emitProgress(options.requestId ?? '', index, targets.length, 1, items.length, options);
    await yieldEventLoop();

    results.push({ ...target, items });
  }

  return results;
}

/** Tek uygulama için kolaylık sarmalayıcısı (mevcut çağrılar bozulmasın). */
export async function scanLeftovers(name: string, ident: string, options?: LeftoverScanOptions): Promise<Leftover[]> {
  return (await scanLeftoversBatch([{ name, ident }], options))[0]?.items ?? [];
}

/** Geri dönüşüm kutusuna taşınacak öğeleri tek PowerShell oturumunda işler. */
async function recycleBatch(pending: Array<{ index: number; item: Leftover }>, results: DeleteResult[]): Promise<void> {
  if (!pending.length) return;
  const rows = pending.map(
    ({ index, item }) =>
      `  [pscustomobject]@{ i = ${index}; p = ${psLiteral(item.path)}; t = '${item.kind === 'folder' ? 'Directory' : 'File'}' },`,
  );
  rows[rows.length - 1] = rows[rows.length - 1].replace(/,$/, '');
  const script = `
Add-Type -AssemblyName Microsoft.VisualBasic
$targets = @(
${rows.join('\n')}
)
$out = @()
foreach ($target in $targets) {
  $ok = $false
  $err = ''
  try {
    if (-not (Test-Path -LiteralPath $target.p)) {
      $ok = $true
    } else {
      if ($target.t -eq 'Directory') {
        [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($target.p, 'OnlyErrorDialogs', 'SendToRecycleBin')
      } else {
        [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($target.p, 'OnlyErrorDialogs', 'SendToRecycleBin')
      }
      $ok = $true
    }
  } catch { $err = $_.Exception.Message }
  $out += [pscustomobject]@{ i = [int]$target.i; ok = $ok; err = $err }
}
@{ items = @($out) } | ConvertTo-Json -Compress -Depth 4
`;
  const timeout = Math.min(600_000, Math.max(60_000, pending.length * 3_000));
  try {
    const parsed = await powershellJson<{
      items?: Array<{ i: number; ok: boolean; err?: string }> | { i: number; ok: boolean; err?: string };
    }>(script, undefined, timeout);
    const raw = parsed?.items;
    const returned = !raw ? [] : Array.isArray(raw) ? raw : [raw];
    const byIndex = new Map(returned.map((row) => [Number(row.i), row]));
    for (const { index, item } of pending) {
      const row = byIndex.get(index);
      results[index] = row?.ok
        ? { path: item.path, ok: true, message: m("Geri Dönüşüm Kutusu'na taşındı.", 'Moved to the Recycle Bin.') }
        : {
            path: item.path,
            ok: false,
            message: String(row?.err || m('PowerShell sonucu alınamadı.', 'No PowerShell result received.')).slice(0, 160),
          };
    }
  } catch (error) {
    for (const { index, item } of pending) {
      results[index] = { path: item.path, ok: false, message: (error as Error).message.slice(0, 160) };
    }
  }
}

export async function deleteLeftovers(items: Leftover[], mode: 'recycle' | 'permanent'): Promise<DeleteResult[]> {
  const results: DeleteResult[] = new Array(items.length);
  const pending: Array<{ index: number; item: Leftover }> = [];
  const registryPending: Array<{ index: number; item: Leftover }> = [];

  // Önce tüm güvenlik kontrolleri yapılır; yalnızca geçenler silme kuyruğuna girer.
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (item.kind === 'registry') {
      registryPending.push({ index, item });
      continue;
    }
    if (isExcludedPath(item.path)) {
      results[index] = {
        path: item.path,
        ok: false,
        message: mf('{reason}; atlandı.', 'Skipped: {reason}.', { reason: localizedExclusionReason(item.path) }),
      };
      continue;
    }
    if (isProtectedPath(item.path) || isRuntimePath(item.path)) {
      results[index] = { path: item.path, ok: false, message: m('Korumalı yol; atlandı.', 'Protected path; skipped.') };
      continue;
    }
    if (item.kind === 'folder' && (await hasExcludedDescendant(item.path))) {
      results[index] = {
        path: item.path,
        ok: false,
        message: m('İçinde hariç tutulan öğe var; klasör atlandı.', 'Contains an excluded item; folder skipped.'),
      };
      continue;
    }
    // Gerçek dosya/adres kontrolü: junction/symlink korumalı bir dizine işaret edemez.
    try {
      const stats = fs.lstatSync(item.path);
      if (stats.isSymbolicLink()) {
        results[index] = { path: item.path, ok: false, message: m('Sembolik bağlantı; atlandı.', 'Symbolic link; skipped.') };
        continue;
      }
      const real = fs.realpathSync(item.path);
      if (isProtectedPath(real) || isRuntimePath(real) || isExcludedPath(real)) {
        results[index] = { path: item.path, ok: false, message: m('Korumalı yol; atlandı.', 'Protected path; skipped.') };
        continue;
      }
    } catch {
      results[index] = { path: item.path, ok: false, message: m('Dosya bulunamadı; atlandı.', 'File not found; skipped.') };
      continue;
    }
    pending.push({ index, item });
  }

  // Kayıt girdileri mod farkı etmeksizin yedek alınarak silinir.
  await deleteRegistryBatch(registryPending, results);

  if (mode === 'permanent') {
    for (const { index, item } of pending) {
      try {
        if (item.kind === 'folder') {
          removeTree(item.path, (target) => isExcludedPath(target) || isProtectedPath(target) || isRuntimePath(target));
        } else {
          fs.rmSync(item.path, { force: true });
        }
        results[index] = { path: item.path, ok: true, message: m('Kalıcı olarak silindi.', 'Permanently deleted.') };
      } catch (error) {
        results[index] = { path: item.path, ok: false, message: (error as Error).message.slice(0, 160) };
      }
    }
  } else {
    await recycleBatch(pending, results);
  }
  return results;
}

/** Yalnızca hedef uygulamanın Uninstall kayıt defteri anahtarını tarar (anahtar kelime eşleştirmesi YOK). */
async function registryLeftoversSingle(target: LeftoverScanTarget): Promise<Leftover[]> {
  const script = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$name = ${psLiteral(target.name)}
$ident = ${psLiteral(target.ident || '')}
$roots = @(
  'HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKCU\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'
)
$out = @()
foreach ($root in $roots) {
  $hive = if ($root.StartsWith('HKLM\')) { [Microsoft.Win32.RegistryHive]::LocalMachine } else { [Microsoft.Win32.RegistryHive]::CurrentUser }
  $hivePath = $root.Substring(5)
  $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, [Microsoft.Win32.RegistryView]::Registry64)
  $key = $base.OpenSubKey($hivePath)
  if (-not $key) { continue }
  foreach ($subName in $key.GetSubKeyNames()) {
    $sub = $key.OpenSubKey($subName)
    if (-not $sub) { continue }
    $display = [string]$sub.GetValue('DisplayName')
    $hay = ($display + ' ' + $subName).ToLowerInvariant()
    $hit = ''
    # YALNIZCA birebir DisplayName veya ident eşleşmesi
    if ($name.Length -ge 1 -and [string]::Equals($display?.Trim(), $name.Trim(), [System.StringComparison]::OrdinalIgnoreCase)) { $hit = $name }
    elseif ($ident.Length -ge 1 -and $hay.Contains($ident.ToLowerInvariant())) { $hit = $ident }
    if (-not $hit) { continue }
    $out += [pscustomobject]@{
      path = $root + '\' + $subName
      kind = 'registry'
      size = 0
      reason = $(if ($display) { $display } else { $subName }) + ' [' + $hit + ']'
    }
  }
  $sub.Close()
  $key.Close(); $base.Close()
}
@{ items = @($out) } | ConvertTo-Json -Compress -Depth 4
`;
  try {
    const parsed = await powershellJson<{ items?: Array<Leftover> | Leftover }>(script, undefined, 60_000);
    const raw = parsed?.items;
    const returned = !raw ? [] : Array.isArray(raw) ? raw : [raw];
    return returned.map((row) => ({ path: row.path, kind: 'registry' as const, size: 0, reason: row.reason }));
  } catch {
    return [];
  }
}

/** Yalnızca bilinen Uninstall anahtarları silinir; her silmeden önce .reg yedeği alınır. */
const REGISTRY_ALLOWED = /^(HKLM|HKCU)\\SOFTWARE\\(WOW6432Node\\)?Microsoft\\Windows\\CurrentVersion\\Uninstall\\[^\\]+$/i;

function isRegistryPathSafe(target: string): boolean {
  return REGISTRY_ALLOWED.test(target) && !/[<>:"|?*]|\.\./.test(target);
}

async function deleteRegistryBatch(pending: Array<{ index: number; item: Leftover }>, results: DeleteResult[]): Promise<void> {
  if (!pending.length) return;
  const folder = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'ParsSistemYoneticisi', 'registry_backups');
  try {
    fs.mkdirSync(folder, { recursive: true });
  } catch {
    /* ignore */
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const { index, item } of pending) {
    if (!isRegistryPathSafe(item.path)) {
      results[index] = {
        path: item.path,
        ok: false,
        message: m('Korumalı veya bilinmeyen kayıt yolu; silinmedi.', 'Protected or unknown registry path; not deleted.'),
      };
      continue;
    }
    const leaf = (item.path.split('\\').pop() || 'key').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80);
    const backup = path.join(folder, `leftover_${leaf}_${stamp}.reg`);
    const exported = await runCommand('reg.exe', ['export', item.path, backup, '/y'], undefined, 30_000);
    if (exported.code !== 0 || !fs.existsSync(backup)) {
      results[index] = {
        path: item.path,
        ok: false,
        message: m('Kayıt yedeği alınamadı; silinmedi.', 'Could not create a registry backup; not deleted.'),
      };
      continue;
    }
    const removed = await runCommand('reg.exe', ['delete', item.path, '/f'], undefined, 30_000);
    results[index] =
      removed.code === 0
        ? {
            path: item.path,
            ok: true,
            message: mf('Kayıt girdisi silindi. Yedek: {backup}', 'Registry entry deleted. Backup: {backup}', {
              backup: path.basename(backup),
            }),
          }
        : { path: item.path, ok: false, message: String(removed.stderr || m('Silinemedi.', 'Could not be deleted.')).slice(0, 160) };
  }
}
