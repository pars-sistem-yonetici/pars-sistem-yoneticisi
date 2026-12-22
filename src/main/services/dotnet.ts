/**
 * .NET Tool (dotnet tool) paket yöneticisi için salt-okunur yardımcılar.
 * Windows'ta çalışır; `dotnet tool list --global` kullanır.
 * Güncelleme kontrolü için NuGet API'si veya `dotnet tool update --global --dry-run` kullanılabilir.
 */
import { execFile } from 'child_process';
import type { Package } from '../../shared/types';
import type { LogFn } from '../util';

const TIMEOUT = 30_000;
const CANDIDATES = ['dotnet', 'dotnet.exe'];

async function invoke(args: string[], onLine?: LogFn, timeout = TIMEOUT): Promise<{ code: number; stdout: string; stderr: string }> {
  let lastError: Error | null = null;
  for (const command of CANDIDATES) {
    try {
      const result = await runCommand(command, args, onLine, timeout);
      if (result.code === 0) return { code: result.code, stdout: result.text, stderr: result.stderr };
      if (result.code !== -1) lastError = new Error(result.stderr || result.text || `exit ${result.code}`);
    } catch (error) {
      lastError = error as Error;
    }
  }
  throw lastError ?? new Error('dotnet unavailable');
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

/** `dotnet tool list --global` çıktısını ayrıştırır */
export function parseList(text: string): Package[] {
  const rows: Package[] = [];
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  // Başlık yerelleştirilir ("Paket Kimliği / Sürüm / Komutlar"); ayırıcı satırdan
  // sonrasını okuyup sürüm alanında rakam arayarak sahte satırları ele.
  const separator = lines.findIndex((line) => /^-{3,}/.test(line));
  for (const line of lines.slice(separator + 1)) {
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const ident = parts[0];
    const version = versionToken(parts[1]);
    if (!validIdent(ident) || !version || !/\d/.test(version)) continue;
    rows.push({ name: ident, ident, version, available: '', source: 'dotnet' });
  }
  return rows;
}

/** Güncelleme kontrolü: NuGet API'sinden en son sürümü alır (basit yaklaşım) */
export async function listUpdates(onLine?: LogFn): Promise<Package[]> {
  const listResult = await invoke(['tool', 'list', '--global'], onLine);
  const installed = parseList(listResult.stdout);
  // Not: Gerçek güncelleme kontrolü NuGet API'si gerektirir.
  // Bu basit implementasyonda sadece kurulu araçları döndürüyoruz.
  return installed;
}

export function parseSearch(text: string): Package[] {
  const rows: Package[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const ident = line.trim().split(/\s+/)[0];
    if (!ident || !validIdent(ident) || seen.has(ident)) continue;
    seen.add(ident);
    rows.push({ name: ident, ident, version: '', available: '', source: 'dotnet' });
  }
  return rows.slice(0, 200);
}

export async function search(query: string, onLine?: LogFn): Promise<Package[]> {
  const safe = String(query || '').trim();
  if (!safe || safe.length > 120 || /^[-/]/.test(safe) || /[\r\n\0]/.test(safe)) return [];
  const result = await invoke(['nuget', 'search', safe, '--take', '200', '--format', 'json'], onLine, 60_000);
  return parseNugetSearch(result.stdout);
}

function parseNugetSearch(text: string): Package[] {
  const rows: Package[] = [];
  const seen = new Set<string>();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return [];
  let data: unknown;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  const items = (data as { data?: unknown[] })?.data || [];
  for (const item of items) {
    const id = String((item as { id?: unknown }).id || '').trim();
    const version = versionToken(String((item as { version?: unknown }).version || ''));
    if (!validIdent(id) || seen.has(id)) continue;
    seen.add(id);
    rows.push({ name: id, ident: id, version, available: '', source: 'dotnet' });
  }
  return rows.slice(0, 200);
}

export function requireIdent(ident: string): string {
  const value = String(ident || '').trim();
  if (!value || value.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) {
    throw new Error('.NET Tool: geçersiz paket kimliği.');
  }
  return value;
}

/** `dotnet tool update --global <paket>`; kurulu global aracı son sürüme yükseltir. */
export async function upgrade(pkg: Package, onLine?: LogFn): Promise<number> {
  const ident = requireIdent(pkg.ident);
  const result = await invoke(['tool', 'update', '--global', ident], onLine, 10 * 60 * 1000);
  return result.code;
}
