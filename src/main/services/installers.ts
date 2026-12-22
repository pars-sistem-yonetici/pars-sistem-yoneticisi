import { getCapabilities } from '../../shared/platform';
import type {
  InstallItem,
  InstallProgress,
  InstallResult,
  Package,
  PackageManagerStatus,
  PackageSource,
  PendingRestart,
} from '../../shared/types';
import { m, mf } from '../i18n-main';
import { LogFn, runCommand } from '../util';
import * as pip from './pip';
import * as uv from './uv';
import * as bun from './bun';
import * as dotnet from './dotnet';
import * as psgallery from './psgallery';
import { isRebootCode, recordPendingRestart } from './pending-restart';
import { probeManager } from './prereqs';
import * as winget from './winget';

export type InstallProgressFn = (progress: InstallProgress) => void;

/**
 * Kaynak başına kimlik biçimi. Komut satırına yalnızca bu kalıptan geçen
 * değerler gider; seçenek/enjeksiyon karakterleri kabul edilmez.
 */
const IDENT_PATTERNS: Record<PackageSource, RegExp> = {
  winget: /^[A-Za-z0-9][A-Za-z0-9._+-]*\.[A-Za-z0-9][A-Za-z0-9._+-]*$/,
  choco: /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
  npm: /^(?:@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/,
  scoop: /^(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/,
  pip: /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
  uv: /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
  bun: /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
  dotnet: /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
  psgallery: /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
};

const LABELS: Record<PackageSource, string> = {
  winget: 'winget',
  choco: 'Chocolatey',
  npm: 'npm',
  scoop: 'Scoop',
  pip: 'pip',
  uv: 'uv',
  bun: 'Bun',
  dotnet: '.NET Tool',
  psgallery: 'PSGallery',
};

/** Kaynağa göre paket kimliğini doğrular; komut satırına yalnızca geçerli değer gider. */
export function requireIdent(source: PackageSource, ident: string): string {
  if (!(source in IDENT_PATTERNS)) {
    throw new Error(mf('Desteklenmeyen paket kaynağı: {source}', 'Unsupported package source: {source}', { source }));
  }
  const value = String(ident || '').trim();
  const pattern = IDENT_PATTERNS[source];
  if (value.length < 1 || value.length > 128 || !pattern.test(value)) {
    throw new Error(mf('{label}: geçersiz paket kimliği.', '{label}: invalid package identifier.', { label: LABELS[source] }));
  }
  return value;
}

export function requireInstallItem(item: InstallItem): InstallItem {
  const source = item.source || 'winget';
  const ident = requireIdent(source, String(item.ident || ''));
  const name = String(item.name || '').trim();
  if (name.length < 1 || name.length > 256 || /[\r\n]/.test(name)) {
    throw new Error(m('Geçersiz uygulama adı.', 'Invalid application name.'));
  }
  return { name, ident, source };
}

/** winget/choco/npm/scoop çıktısından yüzde ve indirme hızı çıkarır. */
export function parseProgress(line: string): { percent: number; speed: string } {
  const percentMatch = line.match(/(\d{1,3})\s*%/);
  const speedMatch = line.match(/(\d+(?:[.,]\d+)?)\s*(B|KB|MB|GB|TB)\s*\/\s*s\b/i);
  let percent = 0;
  if (percentMatch) {
    const value = Number(percentMatch[1]);
    if (Number.isFinite(value)) percent = Math.max(0, Math.min(100, value));
  }
  const speed = speedMatch ? `${speedMatch[1].replace(',', '.')} ${speedMatch[2].toUpperCase()}/s` : '';
  return { percent, speed };
}

/** Yüzde yoksa aşama metninden makul bir ilerleme tahmini üretir. */
function phasePercent(line: string, current: number): number {
  const text = line.toLowerCase();
  if (/download|indiriliyor|downloading|fetch/.test(text)) return Math.max(current, 15);
  if (/install|kuruluyor|installing|unpack|extract|extracting/.test(text)) return Math.max(current, 55);
  if (/configur|ayarlan|post-install/.test(text)) return Math.max(current, 80);
  if (/complete|successful|tamamland|installed/.test(text)) return 100;
  return current;
}

/** Kurulum çıkış kodunu okunabilir nedene çevirir; bilinmeyen kodlar onaltılıkla gösterilir. */
function installCodeMessage(code: number): string {
  const unsigned = code >>> 0;
  if (unsigned === 0x8a15005e) {
    return m(
      'winget kaynak sertifikası doğrulanamadı. winget/App Installer güncelleyin, sonra "winget source reset --force" ve "winget source update" çalıştırın.',
      'winget source certificate could not be verified. Update App Installer, then run "winget source reset --force" and "winget source update".',
    );
  }
  return mf('Çıkış kodu {code} (0x{hex})', 'Exit code {code} (0x{hex})', {
    code,
    hex: unsigned.toString(16).toUpperCase().padStart(8, '0'),
  });
}

function commandFor(source: PackageSource, ident: string, silent: boolean): { command: string; args: string[] } {
  switch (source) {
    case 'winget':
      return {
        command: 'winget',
        args: [
          'install',
          '--id',
          ident,
          '--exact',
          '--accept-source-agreements',
          '--accept-package-agreements',
          '--disable-interactivity',
          '--nowarn',
          ...(silent ? ['--silent'] : []),
        ],
      };
    case 'choco':
      return {
        command: 'choco',
        args: ['install', ident, '-y', '--no-progress', '--limit-output', ...(silent ? ['--quiet'] : [])],
      };
    case 'npm':
      return {
        command: getCapabilities().kind === 'windows' ? 'npm.cmd' : 'npm',
        args: ['install', '-g', ident, '--no-audit', '--no-fund', '--progress=true', ...(silent ? ['--silent'] : [])],
      };
    case 'scoop':
      return { command: 'scoop.cmd', args: ['install', ident] };
    default:
      throw new Error(
        mf('{label}: yazma işlemleri desteklenmiyor.', '{label}: write actions are not supported.', { label: LABELS[source] }),
      );
  }
}

async function installOne(item: InstallItem, silent: boolean, onLine?: LogFn): Promise<number> {
  const safe = requireInstallItem(item);
  if (safe.source === 'winget') return winget.install(safe.ident, silent, onLine);
  const { command, args } = commandFor(safe.source, safe.ident, silent);
  try {
    const result = await runCommand(command, args, onLine, 20 * 60 * 1000);
    return result.code;
  } catch (error) {
    throw new Error(
      mf('{label} başlatılamadı: {message}', 'Could not start {label}: {message}', {
        label: LABELS[safe.source],
        message: (error as Error).message,
      }),
      { cause: error },
    );
  }
}

/** Paket yöneticilerinin kurulu olup olmadığını ve sürümlerini döner. */
export async function managerStatus(): Promise<PackageManagerStatus[]> {
  const sources = getCapabilities().packageSources;
  const probes: Record<PackageSource, () => Promise<{ available: boolean; version: string }>> = {
    winget: () => winget.version().catch(() => ({ available: false, version: '' })),
    choco: () => probeManager('choco'),
    npm: () => probeManager('npm'),
    scoop: () => probeManager('scoop'),
    pip: () => pip.status(),
    uv: () => uv.status(),
    bun: () => bun.status(),
    dotnet: () => dotnet.status(),
    psgallery: () => psgallery.status(),
  };
  const rows = await Promise.all(
    sources.map(async (source) => ({
      source,
      ...(await probes[source]().catch(() => ({ available: false, version: '' }))),
    })),
  );
  return rows.map((row) => ({
    source: row.source,
    label: LABELS[row.source],
    available: row.available,
    version: (row.version || '').slice(0, 80),
  }));
}

/** Çoklu kaynak araması: winget, pip, uv, Bun, .NET Tool ve PSGallery. */
export async function crossPlatformSearch(sources: readonly PackageSource[], query: string, onLine?: LogFn): Promise<Package[]> {
  const caps = getCapabilities();
  const results: Package[] = [];
  const seen = new Set<string>();

  for (const source of sources) {
    if (!caps.packageSources.includes(source)) continue;
    try {
      let pkgs: Package[] = [];
      switch (source) {
        case 'pip':
          pkgs = await pip.search(query, onLine);
          break;
        case 'uv':
          pkgs = await uv.search(query, onLine);
          break;
        case 'bun':
          pkgs = await bun.search(query, onLine);
          break;
        case 'dotnet':
          pkgs = await dotnet.search(query, onLine);
          break;
        case 'psgallery':
          pkgs = await psgallery.search(query, onLine);
          break;
        default:
          if (source === 'winget') pkgs = await winget.search(query, onLine);
      }
      for (const pkg of pkgs) {
        const key = `${pkg.source}:${pkg.ident}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push(pkg);
        if (results.length >= 200) break;
      }
    } catch {
      // Hatalı kaynak sadece atlanır
    }
  }
  return results.slice(0, 200);
}

interface QueueTask {
  name: string;
  ident: string;
  source: PackageSource;
  run: (onLine: LogFn) => Promise<number>;
  doneText: string;
}

/**
 * Paralel işlem yerine tek sıra: bir öğe bitmeden sonrakine geçilmez.
 * İlerleme olayları ana süreçten renderer'a iletilir; iptal bayrağı her adımda
 * ve her çıktı satırında kontrol edilir.
 */
async function runQueue(
  tasks: QueueTask[],
  requestId: string,
  onProgress: InstallProgressFn,
  cancelled: () => boolean,
  operation: PendingRestart['operation'],
): Promise<InstallResult[]> {
  const results: InstallResult[] = [];
  const total = tasks.length;
  let lastEmit = 0;

  for (let index = 0; index < total; index += 1) {
    if (cancelled()) break;
    const task = tasks[index];
    let percent = 0;
    let speed = '';
    const emit = (phase: InstallProgress['phase'], line = '', ok?: boolean) => {
      onProgress({
        requestId,
        index,
        total,
        name: task.name,
        source: task.source,
        percent: phase === 'done' ? 100 : percent,
        speed: phase === 'done' ? '' : speed,
        line: line.slice(0, 200),
        phase,
        ok,
      });
    };
    emit('start', `${LABELS[task.source]}: ${task.ident}`);

    const onLine: LogFn = (line) => {
      if (cancelled()) return;
      const parsed = parseProgress(line);
      if (parsed.percent > percent) percent = parsed.percent;
      if (parsed.speed) speed = parsed.speed;
      percent = Math.max(percent, phasePercent(line, percent));
      const now = Date.now();
      if (now - lastEmit > 120 || parsed.percent || parsed.speed) {
        lastEmit = now;
        emit('progress', line);
      }
    };

    try {
      const code = await task.run(onLine);
      const ok = code === 0 || isRebootCode(code);
      if (isRebootCode(code)) {
        recordPendingRestart({ name: task.name, ident: task.ident, source: task.source, operation, code });
      }
      percent = 100;
      const message = ok ? task.doneText : installCodeMessage(code);
      emit('done', message, ok);
      results.push({
        name: task.name,
        ident: task.ident,
        source: task.source,
        ok,
        code,
        message,
      });
    } catch (error) {
      const message = (error as Error).message.slice(0, 250);
      emit('done', message, false);
      results.push({ name: task.name, ident: task.ident, source: task.source, ok: false, code: -1, message });
    }
  }
  return results;
}

export async function installQueue(
  items: InstallItem[],
  silent: boolean,
  requestId: string,
  onProgress: InstallProgressFn,
  cancelled: () => boolean,
): Promise<InstallResult[]> {
  // Hiçbir kurulum başlamadan tüm kimlikleri doğrula.
  const safe = items.map(requireInstallItem);
  return runQueue(
    safe.map((item) => ({
      name: item.name,
      ident: item.ident,
      source: item.source,
      run: (onLine) => installOne(item, silent, onLine),
      doneText: m('Kurulum tamamlandı.', 'Installation completed.'),
    })),
    requestId,
    onProgress,
    cancelled,
    'install',
  );
}

function requireUpgradeItem(pkg: Package): Package {
  const source: PackageSource = (pkg?.source || 'winget') as PackageSource;
  if (!(source in IDENT_PATTERNS)) {
    throw new Error(mf('Desteklenmeyen güncelleme kaynağı: {source}', 'Unsupported update source: {source}', { source }));
  }
  const name = String(pkg?.name || '').trim();
  if (name.length < 1 || name.length > 512 || /^[-/]/.test(name) || /[\r\n]/.test(name)) {
    throw new Error(m('Geçersiz güncelleme paketi adı.', 'Invalid update package name.'));
  }
  const ident = requireIdent(source, String(pkg?.ident || ''));
  return {
    name,
    ident,
    version: String(pkg.version || '').slice(0, 80),
    available: String(pkg.available || '').slice(0, 80),
    source,
  };
}

/** Kaynağa göre güncelleme komutu; kimlik yukarıda doğrulanır. */
function upgradeOne(pkg: Package, silent: boolean, onLine?: LogFn): Promise<number> {
  if (pkg.source === 'winget') return winget.upgrade(pkg, silent, onLine);
  if (pkg.source === 'pip') return pip.upgrade(pkg, onLine);
  if (pkg.source === 'dotnet') return dotnet.upgrade(pkg, onLine);
  if (pkg.source === 'psgallery') return psgallery.upgrade(pkg, onLine);
  const ident = requireIdent(pkg.source as PackageSource, pkg.ident);
  let command: string;
  let args: string[];
  switch (pkg.source) {
    case 'choco':
      command = 'choco';
      args = ['upgrade', ident, '-y', '--no-progress', '--limit-output', ...(silent ? ['--quiet'] : [])];
      break;
    case 'npm':
      command = getCapabilities().kind === 'windows' ? 'npm.cmd' : 'npm';
      args = ['update', '-g', ident, '--no-audit', '--no-fund', ...(silent ? ['--silent'] : [])];
      break;
    case 'scoop':
      command = 'scoop.cmd';
      args = ['update', ident];
      break;
    default:
      throw new Error(mf('Desteklenmeyen güncelleme kaynağı: {source}', 'Unsupported update source: {source}', { source: pkg.source }));
  }
  return runCommand(command, args, onLine, 20 * 60 * 1000)
    .then((result) => result.code)
    .catch((error) => {
      throw new Error(
        mf('{label} güncellemesi başlatılamadı: {message}', 'Could not start the {label} update: {message}', {
          label: LABELS[pkg.source as PackageSource],
          message: (error as Error).message,
        }),
      );
    });
}

/** Seçilen güncellemeler kaynaklarına göre sırayla uygulanır; her adım canlı ilerleme bildirir. */
export async function upgradeQueue(
  items: Package[],
  silent: boolean,
  requestId: string,
  onProgress: InstallProgressFn,
  cancelled: () => boolean,
): Promise<InstallResult[]> {
  const safe = items.map(requireUpgradeItem);
  return runQueue(
    safe.map((pkg) => ({
      name: pkg.name,
      ident: pkg.ident,
      source: pkg.source as PackageSource,
      run: (onLine) => upgradeOne(pkg, silent, onLine),
      doneText: m('Güncelleme tamamlandı.', 'Update completed.'),
    })),
    requestId,
    onProgress,
    cancelled,
    'update',
  );
}
