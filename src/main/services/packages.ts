import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import type {
  PackageBackupEntry,
  PackageBackupFile,
  PackageBackupOverview,
  PackageBackupResult,
  PackageImportResult,
} from '../../shared/types';
import { LogFn, runCommand } from '../util';
import { getSettings } from './settings';
import { m, mf } from '../i18n-main';

/** Yedeklerin uygulama veri klasöründe, exe yanında değil, tutulur. */
export function backupFolder(): string {
  return path.join(app.getPath('userData'), 'package_backups');
}

function ensureFolder(): string {
  const folder = backupFolder();
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

function stamp(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

/** Yalnızca dosya seçme dialog'undan gelen JSON listeleri geçici olarak okunabilir. */
const externalLists = new Set<string>();

function canonicalList(filePath: string): string {
  try {
    return fs.realpathSync(filePath);
  } catch {
    return path.resolve(filePath);
  }
}

export function registerExternalList(filePath: string): void {
  const target = canonicalList(filePath);
  if (target.toLowerCase().endsWith('.json') && fs.existsSync(target)) externalLists.add(target);
}

function allowedList(filePath: string): boolean {
  const target = canonicalList(filePath);
  if (externalLists.has(target)) return true;
  const folder = canonicalList(backupFolder());
  return target.startsWith(`${folder}${path.sep}`) && target.toLowerCase().endsWith('.json');
}

interface WingetExport {
  Sources?: Array<{
    SourceDetails?: { Identifier?: string; Name?: string };
    Packages?: Array<{ PackageIdentifier?: string; Version?: string }>;
  }>;
}

function readExport(file: string): PackageBackupEntry[] {
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as WingetExport;
  const entries: PackageBackupEntry[] = [];
  for (const source of data.Sources || []) {
    const sourceName = String(source.SourceDetails?.Identifier || source.SourceDetails?.Name || 'winget');
    for (const pkg of source.Packages || []) {
      const id = String(pkg.PackageIdentifier || '').trim();
      if (!id) continue;
      entries.push({
        id,
        name: id.split('.').pop() || id,
        version: String(pkg.Version || '').trim(),
        source: sourceName,
        selected: true,
      });
    }
  }
  return entries;
}

export function listBackups(): PackageBackupOverview {
  const folder = backupFolder();
  const files: PackageBackupFile[] = [];
  try {
    for (const name of fs.readdirSync(folder)) {
      if (!name.toLowerCase().endsWith('.json')) continue;
      const full = path.join(folder, name);
      try {
        const stat = fs.statSync(full);
        if (!stat.isFile()) continue;
        const entries = readExport(full);
        files.push({
          path: full,
          name,
          createdAt: stat.mtime.toISOString(),
          count: entries.length,
          size: stat.size,
        });
      } catch {
        // Bozuk/yarıda kalmış yedek dosyaları listelenmez.
      }
    }
  } catch {
    // Klasör henüz oluşmamış olabilir.
  }
  files.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { folder, files };
}

export function readBackup(filePath: string): PackageBackupEntry[] {
  if (!allowedList(filePath))
    throw new Error(
      m(
        'Paket listesi yalnızca uygulama yedek klasöründen veya dosya seçme penceresinden okunabilir.',
        'Package lists can only be read from the application backup folder or the file picker.',
      ),
    );
  return readExport(canonicalList(filePath));
}

/** Yalnızca uygulamanın yedek klasöründeki eski JSON dosyalarını azaltır; en yeni `limit` dosya kalır. */
export function pruneBackups(limit: number): number {
  const folder = backupFolder();
  let removed = 0;
  try {
    const files = fs
      .readdirSync(folder)
      .filter((name) => name.toLowerCase().endsWith('.json'))
      .map((name) => path.join(folder, name))
      .filter((full) => {
        try {
          return fs.statSync(full).isFile();
        } catch {
          return false;
        }
      })
      .sort((a, b) => {
        try {
          return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs;
        } catch {
          return 0;
        }
      });
    for (const full of files.slice(Math.max(1, limit))) {
      try {
        fs.unlinkSync(full);
        removed += 1;
      } catch {
        /* kilitli dosya korunur */
      }
    }
  } catch {
    // Klasör yoksa yapılacak bir şey yok.
  }
  return removed;
}

export async function exportPackages(onLine?: LogFn): Promise<PackageBackupResult> {
  const folder = ensureFolder();
  const target = path.join(folder, `paket-yedek-${stamp()}.json`);
  try {
    const result = await runCommand('winget', ['export', '-o', target, '--accept-source-agreements'], onLine, 5 * 60 * 1000);
    const text = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
    if (result.code !== 0 || !text.trim()) {
      try {
        if (fs.existsSync(target)) fs.unlinkSync(target);
      } catch {
        /* ignore */
      }
      return {
        ok: false,
        path: '',
        count: 0,
        message: mf('winget dışa aktarma başarısız (kod {code}). {detail}', 'winget export failed (code {code}). {detail}', {
          code: result.code,
          detail: (result.stderr || result.text).slice(-300),
        }).trim(),
      };
    }
    const entries = readExport(target);
    if (!entries.length) {
      try {
        fs.unlinkSync(target);
      } catch {
        /* ignore */
      }
      return {
        ok: false,
        path: '',
        count: 0,
        message: m('winget boş bir liste döndürdü; yedek oluşturulmadı.', 'winget returned an empty list; no backup was created.'),
      };
    }
    pruneBackups(getSettings().backupRetention);
    return {
      ok: true,
      path: target,
      count: entries.length,
      message: mf('{count} paket yedeklendi.', '{count} package(s) backed up.', { count: entries.length }),
    };
  } catch (error) {
    try {
      if (fs.existsSync(target)) fs.unlinkSync(target);
    } catch {
      /* ignore */
    }
    return { ok: false, path: '', count: 0, message: (error as Error).message };
  }
}

export async function importPackages(filePath: string, idents: string[], onLine?: LogFn): Promise<PackageImportResult> {
  if (!allowedList(filePath))
    throw new Error(
      m(
        'Paket listesi yalnızca uygulama yedek klasöründen veya dosya seçme penceresinden okunabilir.',
        'Package lists can only be read from the application backup folder or the file picker.',
      ),
    );
  const source = canonicalList(filePath);
  const entries = readExport(source).filter((item) => idents.includes(item.id));
  if (!entries.length) throw new Error(m('Geri yüklenecek paket seçilmedi.', 'No packages were selected for reinstallation.'));

  // seçili paketlerden geçici, winget şemasına uygun bir dosya üretilir.
  const data = JSON.parse(fs.readFileSync(source, 'utf8')) as WingetExport;
  const filtered: WingetExport = {
    ...data,
    Sources: (data.Sources || [])
      .map((group) => ({
        ...group,
        Packages: (group.Packages || []).filter((pkg) => idents.includes(String(pkg.PackageIdentifier || ''))),
      }))
      .filter((group) => (group.Packages || []).length > 0),
  };
  const staging = path.join(ensureFolder(), `import-${stamp()}.json`);
  fs.writeFileSync(staging, JSON.stringify(filtered, null, 2), 'utf8');
  try {
    const result = await runCommand(
      'winget',
      [
        'import',
        '-i',
        staging,
        '--accept-source-agreements',
        '--accept-package-agreements',
        '--ignore-unavailable',
        '--disable-interactivity',
      ],
      onLine,
      30 * 60 * 1000,
    );
    return {
      total: entries.length,
      ok: result.code === 0,
      message:
        result.code === 0
          ? mf('{count} paket için içe aktarma tamamlandı.', 'Import completed for {count} package(s).', { count: entries.length })
          : mf('winget içe aktarma kod {code}.', 'winget import exited with code {code}.', { code: result.code }),
      lines: [...result.lines, ...result.stderr.split(/\r?\n/).filter(Boolean)].slice(-200),
    };
  } finally {
    try {
      fs.unlinkSync(staging);
    } catch {
      /* ignore */
    }
  }
}
