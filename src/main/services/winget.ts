import type { Package, PackageDetails, WingetPin } from '../../shared/types';
import { LogFn, runCommand } from '../util';
import { m, mf } from '../i18n-main';

const AGREEMENTS = ['--accept-source-agreements', '--accept-package-agreements'];
const QUIET = ['--disable-interactivity', '--nowarn'];

export class WingetError extends Error {}

/** winget kimliği: en az bir nokta içerir, seçenek/kaçış karakteri taşımaz. */
const IDENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._+-]*\.[A-Za-z0-9][A-Za-z0-9._+-]*$/;

function requireIdent(ident: string, action: string): string {
  const value = ident.trim();
  if (value.length < 3 || value.length > 128 || !IDENT_PATTERN.test(value)) {
    throw new WingetError(mf('{action}: geçersiz paket kimliği.', 'Invalid package ID for {action}.', { action }));
  }
  return value;
}

function requireQuery(query: string): string {
  const value = query.trim();
  if (!value || value.length > 120 || /^[-/]/.test(value) || /[\r\n]/.test(value)) {
    throw new WingetError(m('Arama sorgusu geçersiz.', 'Invalid search query.'));
  }
  return value;
}

function byName(ident: string): boolean {
  const value = ident.trim();
  return !value || value.includes('\\') || !/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(value);
}

export function hasUpdate(pkg: Package): boolean {
  const value = pkg.available.trim().toLowerCase();
  return Boolean(value) && !['unknown', 'n/a', '-'].includes(value);
}

/**
 * winget'in sürümü belirlenemeyen paketler hakkındaki bilgilendirme satırı
 * tablo sütunlarına yayılır; gerçek bir paket gibi görünmesin diye birleşik
 * metinden ayıklanır. `--include-unknown` bilinçli olarak kullanılmıyor.
 */
function isNoticeRow(...cells: string[]): boolean {
  const text = cells.join(' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!text) return false;
  return (
    /package\(s\) have version numbers that cannot be determined/i.test(text) ||
    /include-unknown/i.test(text) ||
    /^\d+\s+upgrades? available\.?$/i.test(text) ||
    /^\d+\s+package\(s\)/i.test(text)
  );
}

async function run(args: string[], onLine?: LogFn, timeout = 15 * 60 * 1000) {
  try {
    return await runCommand('winget', args, onLine, timeout);
  } catch (error) {
    throw new WingetError(
      mf(
        'winget.exe bulunamadı. Windows 10/11 ve App Installer gerekli. ({message})',
        'winget.exe not found. Windows 10/11 and App Installer are required. ({message})',
        { message: (error as Error).message },
      ),
    );
  }
}

export async function version(): Promise<{ available: boolean; version: string }> {
  try {
    const result = await run(['--version'], undefined, 30_000);
    return {
      available: result.code === 0,
      version:
        result.lines
          .filter((line) => line.trim())
          .join(' ')
          .trim() || m('bilinmiyor', 'unknown'),
    };
  } catch (error) {
    return { available: false, version: (error as Error).message };
  }
}

function fromJson(text: string): Package[] {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error(m('JSON yok', 'No JSON'));
  const data = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  const rows = (data.Packages || data.InstalledPackages || []) as Record<string, unknown>[];
  return rows
    .map((row) => ({
      name: String(row.PackageName || row.Name || row.PackageIdentifier || ''),
      ident: String(row.PackageIdentifier || ''),
      version: String(row.Version || ''),
      available: String(row.AvailableVersion || ''),
      source: String(row.Source || ''),
    }))
    .filter((pkg) => pkg.name.length > 0)
    .filter((pkg) => !isNoticeRow(pkg.name, pkg.version, pkg.available));
}

function parseTable(text: string): Package[] {
  const lines = text.split(/\r?\n/);
  let headerIndex = -1;
  let header = '';
  for (let index = 0; index < lines.length - 1; index += 1) {
    const line = lines[index];
    if (/\bName\b/i.test(line) && /\bId\b/i.test(line) && /\bVersion\b/i.test(line)) {
      headerIndex = index;
      header = line;
      break;
    }
  }
  if (headerIndex < 0) return [];
  if (!/^[\s-]+$/.test(lines[headerIndex + 1] || '')) return [];

  const labels = ['name', 'id', 'version', 'available', 'source'];
  const positions = new Map<string, number>();
  for (const match of header.matchAll(/\S+/g)) {
    positions.set(match[0].toLowerCase(), match.index ?? 0);
  }
  const starts = labels.filter((label) => positions.has(label)).map((label) => positions.get(label) as number);
  if (!positions.has('name') || !positions.has('id') || !positions.has('version')) return [];

  const spans = starts.map((start, index) => ({
    start,
    end: index + 1 < starts.length ? starts[index + 1] : undefined,
  }));
  const packages: Package[] = [];
  for (const line of lines.slice(headerIndex + 2)) {
    if (!line.trim() || /^[\s-]+$/.test(line)) continue;
    const cells = spans.map(({ start, end }) => line.slice(start, end).trim());
    while (cells.length < 5) cells.push('');
    const [name, ident, versionText, available, source] = cells;
    if (!name || !ident) continue;
    const lowered = name.toLowerCase();
    if (/^(no installed package|no available package|the following)/.test(lowered)) continue;
    if (isNoticeRow(name, ident, versionText, available, source)) continue;
    if (!hasUpdate({ name, ident, version: versionText, available, source })) continue;
    packages.push({ name, ident, version: versionText, available, source });
  }
  return packages;
}

async function list(args: string[], onLine?: LogFn): Promise<Package[]> {
  const jsonResult = await run([...args, '--output', 'json'], undefined, 5 * 60 * 1000);
  if (jsonResult.text.trimStart().startsWith('{')) {
    try {
      return fromJson(jsonResult.text);
    } catch {
      // Bozuk JSON -> tablo ayrıştırıcısına düş.
    }
  }
  const result = await run(args, onLine, 5 * 60 * 1000);
  return parseTable(result.text);
}

export function listPackages(onLine?: LogFn): Promise<Package[]> {
  return list(['list', ...QUIET, '--accept-source-agreements'], onLine);
}

export function listUpdates(onLine?: LogFn): Promise<Package[]> {
  return list(['list', ...QUIET, '--accept-source-agreements', '--upgrade-available'], onLine);
}

export async function search(query: string, onLine?: LogFn): Promise<Package[]> {
  const result = await run(['search', requireQuery(query), ...QUIET, '--accept-source-agreements'], onLine, 3 * 60 * 1000);
  const parsed = parseTable(result.text);
  if (parsed.length) return parsed;
  try {
    return fromJson(result.text);
  } catch {
    return [];
  }
}

function targetArgs(pkg: Package): string[] {
  if (byName(pkg.ident)) {
    const name = pkg.name.trim();
    if (!name || name.length > 512 || /^[-/]/.test(name) || /[\r\n]/.test(name)) {
      throw new WingetError(m('İşlem: geçersiz paket adı.', 'Operation: invalid package name.'));
    }
    return ['--name', name, '--exact'];
  }
  return ['--id', requireIdent(pkg.ident, m('İşlem', 'Operation')), '--exact'];
}

function silentFlag(silent: boolean): string[] {
  return silent ? ['--silent'] : [];
}

export async function install(ident: string, silent: boolean, onLine?: LogFn): Promise<number> {
  // Kaynak açıkça winget: taze kurulumlarda msstore kaynağının bayat sertifikası hatayı tetiklemesin.
  const result = await run(
    [
      'install',
      '--id',
      requireIdent(ident, m('Kurulum', 'Installation')),
      '--exact',
      '--source',
      'winget',
      ...AGREEMENTS,
      ...QUIET,
      ...silentFlag(silent),
    ],
    onLine,
  );
  return result.code;
}

export async function upgrade(pkg: Package, silent: boolean, onLine?: LogFn): Promise<number> {
  const result = await run(['upgrade', ...targetArgs(pkg), '--source', 'winget', ...AGREEMENTS, ...QUIET, ...silentFlag(silent)], onLine);
  return result.code;
}

export async function upgradeAll(silent: boolean, onLine?: LogFn): Promise<number> {
  const result = await run(['upgrade', '--all', ...AGREEMENTS, ...QUIET, ...silentFlag(silent)], onLine);
  return result.code;
}

export async function uninstall(pkg: Package, silent: boolean, onLine?: LogFn): Promise<number> {
  const result = await run(['uninstall', ...targetArgs(pkg), '--accept-source-agreements', ...QUIET, ...silentFlag(silent)], onLine);
  return result.code;
}

export async function updateSources(onLine?: LogFn): Promise<number> {
  const result = await run(['source', 'update', ...QUIET], onLine, 10 * 60 * 1000);
  return result.code;
}

function parseDownloadSize(value: string): number | undefined {
  const match = value.trim().match(/^([\d.,]+)\s*(B|KB|MB|GB|TB)$/i);
  if (!match) return undefined;
  const amount = Number(match[1].replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(amount)) return undefined;
  const unit = match[2].toUpperCase();
  const factor = ['B', 'KB', 'MB', 'GB', 'TB'].indexOf(unit);
  return factor < 0 ? undefined : Math.round(amount * 1024 ** factor);
}

/** winget show'un İngilizce/Türkçe yaygın alanlarını sade bir modele çevirir. */
export function parseWingetShow(text: string): Partial<PackageDetails> {
  const result: Partial<PackageDetails> = {};
  let description = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const match = line.match(/^([^:]{1,100}):\s*(.*)$/);
    if (!match) {
      if (description && raw.startsWith('  ')) description += ` ${line}`;
      continue;
    }
    const key = match[1].trim().toLowerCase();
    const value = match[2].trim();
    if (key === 'publisher' || key === 'yayıncı') result.publisher = value;
    else if (key === 'description' || key === 'açıklama') {
      description = value;
      result.description = value;
    } else if (key === 'homepage' || key === 'ana sayfa' || key === 'package url' || key === 'publisher url') {
      if (!result.homepage) result.homepage = value;
    } else if (key === 'installer url' || key === 'installer download url') result.downloadUrl = value;
    else if (key === 'installer type') result.installerType = value;
    else if (key === 'download size' || key === 'i̇ndirme boyutu') result.size = parseDownloadSize(value);
    else if (key === 'version' || key === 'sürüm') result.available = value;
    else if (key === 'name' || key === 'ad') result.name = value;
  }
  if (description) result.description = description;
  return result;
}

export async function show(pkg: Package, onLine?: LogFn): Promise<PackageDetails> {
  const result = await run(['show', ...targetArgs(pkg), '--accept-source-agreements', ...QUIET], onLine, 3 * 60 * 1000);
  const parsed = parseWingetShow(result.text);
  if (result.code !== 0 && !parsed.publisher && !parsed.description) {
    throw new WingetError(
      mf('{name} için paket ayrıntıları alınamadı (kod {code}).', 'Could not get package details for {name} (code {code}).', {
        name: pkg.name,
        code: result.code,
      }),
    );
  }
  return {
    name: parsed.name || pkg.name,
    ident: pkg.ident,
    source: pkg.source,
    version: pkg.version,
    available: pkg.available || parsed.available || '',
    publisher: parsed.publisher || '',
    description: parsed.description || '',
    homepage: parsed.homepage || '',
    downloadUrl: parsed.downloadUrl || '',
    installerType: parsed.installerType || '',
    size: parsed.size,
  };
}

function pinsFromJson(text: string): WingetPin[] {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error(m('JSON yok', 'No JSON'));
  const data = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  const rows = (data.Pins || []) as Record<string, unknown>[];
  return rows
    .map((row) => ({
      name: String(row.Name || row.PackageName || row.PackageIdentifier || ''),
      ident: String(row.PackageIdentifier || row.Id || ''),
      version: String(row.Version || ''),
      pinnedVersion: String(row.PinnedVersion || row.Version || ''),
      blocking: /block/i.test(String(row.PinType || '')),
    }))
    .filter((pin) => pin.ident.length > 0);
}

function pinsFromTable(text: string): WingetPin[] {
  const lines = text.split(/\r?\n/);
  const headerIndex = lines.findIndex((line) => /\bName\b/i.test(line) && /\bId\b/i.test(line));
  if (headerIndex < 0) return [];
  const header = lines[headerIndex];
  const labels = ['name', 'id', 'version', 'pinned', 'type'];
  const positions = new Map<string, number>();
  for (const match of header.matchAll(/\S+/g)) positions.set(match[0].toLowerCase(), match.index ?? 0);
  if (!positions.has('name') || !positions.has('id')) return [];
  const starts = labels.map((label) => positions.get(label)).filter((value): value is number => value !== undefined);
  const spans = starts.map((start, index) => ({ start, end: index + 1 < starts.length ? starts[index + 1] : undefined }));
  const result: WingetPin[] = [];
  for (const line of lines.slice(headerIndex + 1)) {
    if (!line.trim() || /^[\s-]+$/.test(line)) continue;
    const cells = spans.map(({ start, end }) => line.slice(start, end).trim());
    while (cells.length < 5) cells.push('');
    const [name, ident, version, pinned, type] = cells;
    if (!ident || !ident.includes('.')) continue;
    if (/^(no pin|the following)/i.test(ident)) continue;
    result.push({
      name: name || ident,
      ident,
      version,
      pinnedVersion: pinned || version,
      blocking: /block/i.test(type),
    });
  }
  return result;
}

export async function listPins(onLine?: LogFn): Promise<WingetPin[]> {
  const json = await run(['pin', 'list', '--output', 'json', ...QUIET], undefined, 5 * 60 * 1000);
  if (json.text.trimStart().startsWith('{')) {
    try {
      return pinsFromJson(json.text);
    } catch {
      // Bozuk JSON -> tablo ayrıştırıcısına düş.
    }
  }
  const result = await run(['pin', 'list', ...QUIET], onLine, 5 * 60 * 1000);
  return pinsFromTable(result.text);
}

export async function addPin(ident: string, onLine?: LogFn): Promise<number> {
  const result = await run(
    ['pin', 'add', '--id', requireIdent(ident, m('Sabitleme', 'Pinning')), '--exact', '--block', '--accept-source-agreements', ...QUIET],
    onLine,
  );
  return result.code;
}

export async function removePin(ident: string, onLine?: LogFn): Promise<number> {
  const result = await run(
    ['pin', 'remove', '--id', requireIdent(ident, m('Sabitleme kaldırma', 'Unpinning')), '--exact', ...QUIET],
    onLine,
  );
  return result.code;
}

export async function download(ident: string, onLine?: LogFn) {
  const downloads = process.env.USERPROFILE ? `${process.env.USERPROFILE}\\Downloads` : process.cwd();
  const result = await run(
    [
      'download',
      '--id',
      requireIdent(ident, m('İndirme', 'Download')),
      '--exact',
      ...AGREEMENTS,
      ...QUIET,
      '--download-directory',
      downloads,
    ],
    onLine,
    10 * 60 * 1000,
  );
  if (result.code === 0) {
    return {
      ok: true,
      message: mf('İndirme tamamlandı: {path}', 'Download complete: {path}', { path: downloads }),
      path: downloads,
    };
  }
  return {
    ok: false,
    message:
      result.text
        .split(/\r?\n/)
        .filter((line) => /error|failed|hata|not support/i.test(line))
        .slice(-1)[0] ||
      m(
        'winget download bu sürümde desteklenmiyor. Kurulum sekmesinden yükleyebilirsiniz.',
        'winget download is not supported in this version. You can install from the Install tab.',
      ),
  };
}
