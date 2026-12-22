/**
 * Python pip paket yöneticisi için salt-okunur yardımcılar.
 * Windows'ta çalışır; `pip list --outdated --format=json` kullanır.
 */
import { execFile } from 'child_process';
import type { Package } from '../../shared/types';
import type { LogFn } from '../util';

const TIMEOUT = 30_000;
const CANDIDATES = ['pip', 'pip3', 'pip.exe', 'pip3.exe', 'python -m pip', 'python3 -m pip'];

async function invoke(args: string[], onLine?: LogFn, timeout = TIMEOUT): Promise<{ code: number; stdout: string; stderr: string }> {
  let lastError: Error | null = null;
  for (const cmd of CANDIDATES) {
    const parts = cmd.split(' ');
    const command = parts[0];
    const cmdArgs = [...parts.slice(1), ...args];
    try {
      const result = await runCommand(command, cmdArgs, onLine, timeout);
      if (result.code === 0) return { code: result.code, stdout: result.text, stderr: result.stderr };
      if (result.code !== -1) lastError = new Error(result.stderr || result.text || `exit ${result.code}`);
    } catch (error) {
      lastError = error as Error;
    }
  }
  throw lastError ?? new Error('pip unavailable');
}

function runCommand(
  command: string,
  args: string[],
  onLine?: LogFn,
  timeout = TIMEOUT,
): Promise<{ code: number; text: string; stderr: string; lines: string[] }> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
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
    const result = await invoke(['--version'], undefined, 10_000);
    const version =
      result.stdout
        .split(/\r?\n/)
        .find((line) => /\d/.test(line))
        ?.trim() || '';
    return { available: true, version: version.slice(0, 80) };
  } catch {
    return { available: false, version: '' };
  }
}

/** `pip list --outdated --format=json` çıktısını ayrıştırır */
export function parseOutdated(text: string): Package[] {
  const rows: Package[] = [];
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end < start) return [];
  let data: unknown;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  for (const item of data) {
    const ident = String(item.name || '').trim();
    const version = versionToken(String(item.version || ''));
    const available = versionToken(String(item.latest_version || ''));
    if (!validIdent(ident) || !version || !available || version === available) continue;
    rows.push({ name: ident, ident, version, available, source: 'pip' });
  }
  return rows;
}

export async function listUpdates(onLine?: LogFn): Promise<Package[]> {
  const result = await invoke(['list', '--outdated', '--format=json'], onLine);
  return parseOutdated(result.stdout);
}

export function parseSearch(text: string): Package[] {
  const rows: Package[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 2) continue;
    const ident = parts[0];
    if (!validIdent(ident) || seen.has(ident)) continue;
    seen.add(ident);
    rows.push({ name: ident, ident, version: '', available: '', source: 'pip' });
  }
  return rows.slice(0, 200);
}

export async function search(query: string, onLine?: LogFn): Promise<Package[]> {
  const safe = String(query || '').trim();
  if (!safe || safe.length > 120 || /^[-/]/.test(safe) || /[\r\n\0]/.test(safe)) return [];
  const result = await invoke(['search', safe], onLine, 60_000);
  return parseSearch(result.stdout);
}

/** `pip install --upgrade <paket>`; listelemeyi yapan yorumlayıcı adayları sırayla denenir. */
export async function upgrade(pkg: Package, onLine?: LogFn): Promise<number> {
  const ident = requireIdent(pkg.ident);
  const result = await invoke(['install', '--upgrade', ident], onLine, 10 * 60 * 1000);
  return result.code;
}

export function requireIdent(ident: string): string {
  const value = String(ident || '').trim();
  if (!value || value.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) {
    throw new Error('pip: geçersiz paket kimliği.');
  }
  return value;
}
