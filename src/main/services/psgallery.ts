/**
 * PowerShell Gallery (PSGallery) için salt-okunur yardımcılar.
 * Windows'ta PowerShell 5.1+ ile çalışır.
 * `Get-InstalledModule`, `Find-Module` komutları kullanılır.
 */
import { execFile } from 'child_process';
import type { Package } from '../../shared/types';
import type { LogFn } from '../util';

const TIMEOUT = 60_000;
const CANDIDATES = process.platform === 'win32' ? ['powershell.exe', 'pwsh.exe'] : ['pwsh', 'pwsh.exe'];

async function invoke(args: string[], onLine?: LogFn, timeout = TIMEOUT): Promise<{ code: number; stdout: string; stderr: string }> {
  let lastError: Error | null = null;
  for (const command of CANDIDATES) {
    try {
      const result = await runCommand(command, args, onLine, timeout);
      if (result.code === 0) return { code: result.code, stdout: result.text, stderr: result.stderr };
      // Kabuk hiç başlatılamadıysa (code -1) sonraki adayı dene ama anlamlı hatayı ezme.
      if (result.code !== -1) lastError = new Error(result.stderr || result.text || `exit ${result.code}`);
    } catch (error) {
      lastError = error as Error;
    }
  }
  throw lastError ?? new Error('PowerShell unavailable');
}

function runCommand(
  command: string,
  args: string[],
  onLine?: LogFn,
  timeout = TIMEOUT,
): Promise<{ code: number; text: string; stderr: string; lines: string[] }> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      const out = typeof stdout === 'string' ? stdout : String(stdout ?? '');
      const err = typeof stderr === 'string' ? stderr : String(stderr ?? '');
      if (out && onLine) {
        for (const line of out.split(/\r?\n/)) if (line.trim()) onLine(line.trim());
      }
      resolve({
        code: error ? Number((error as { code?: unknown }).code) || -1 : 0,
        text: out,
        stderr: err,
        lines: out
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean),
      });
    });
  });
}

function validIdent(value: string): boolean {
  return value.length > 0 && value.length <= 128 && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value);
}

function versionToken(value: string): string {
  const text = value.trim();
  if (!text || text.length > 80 || /[\r\n]/.test(text)) return '';
  return /^[A-Za-z0-9]/.test(text) ? text : '';
}

export async function status(): Promise<{ available: boolean; version: string }> {
  try {
    const result = await invoke(['-NoProfile', '-Command', '$PSVersionTable.PSVersion.ToString()'], undefined, 10_000);
    const version = result.stdout.trim();
    return { available: true, version: version.slice(0, 80) };
  } catch {
    return { available: false, version: '' };
  }
}

/** `Get-InstalledModule` çıktısını ayrıştırır */
export function parseInstalled(text: string): Package[] {
  const rows: Package[] = [];
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    if (/^(Version|----|Name)/i.test(line)) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const ident = parts[0];
    const version = versionToken(parts[1]);
    if (!validIdent(ident) || !version) continue;
    rows.push({ name: ident, ident, version, available: '', source: 'psgallery' });
  }
  return rows;
}

/** `Find-Module` çıktısını ayrıştırır */
export function parseSearch(text: string): Package[] {
  const rows: Package[] = [];
  const seen = new Set<string>();
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    if (/^(Version|----|Name)/i.test(line)) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const ident = parts[0];
    const version = versionToken(parts[1]);
    if (!validIdent(ident) || seen.has(ident)) continue;
    seen.add(ident);
    rows.push({ name: ident, ident, version, available: '', source: 'psgallery' });
  }
  return rows.slice(0, 200);
}

export async function listInstalled(onLine?: LogFn): Promise<Package[]> {
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
Get-InstalledModule -AllVersions | Select-Object Name, Version | Format-Table -AutoSize
`;
  const result = await invoke(['-NoProfile', '-NonInteractive', '-Command', script], onLine);
  return parseInstalled(result.stdout);
}

export async function listUpdates(onLine?: LogFn): Promise<Package[]> {
  // PowerShellGet yoksa veya sorgu başarısız olursa güncelleme listesi boş kalsın.
  try {
    return await listInstalled(onLine);
  } catch {
    return [];
  }
}

export async function search(query: string, onLine?: LogFn): Promise<Package[]> {
  const safe = String(query || '').trim();
  if (!safe || safe.length > 120 || /^[-/]/.test(safe) || /[\r\n\0]/.test(safe)) return [];
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
Find-Module -Name "*${safe}*" -MaxResults 200 | Select-Object Name, Version | Format-Table -AutoSize
`;
  const result = await invoke(['-NoProfile', '-Command', script], onLine);
  return parseSearch(result.stdout);
}

export function requireIdent(ident: string): string {
  const value = String(ident || '').trim();
  if (!value || value.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) {
    throw new Error('PowerShell Gallery: geçersiz paket kimliği.');
  }
  return value;
}

/** `Update-Module -Name <modül> -Force`; kurulu PowerShell modülünü günceller. */
export async function upgrade(pkg: Package, onLine?: LogFn): Promise<number> {
  const ident = requireIdent(pkg.ident);
  const script = `Update-Module -Name '${ident}' -Force -ErrorAction Stop; Write-Output 'GUNCELLENDI'`;
  const result = await invoke(['-NoProfile', '-NonInteractive', '-Command', script], onLine, 10 * 60 * 1000);
  return result.code;
}
