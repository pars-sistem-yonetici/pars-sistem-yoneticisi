/**
 * MacPorts paket yöneticisi için salt-okunur yardımcılar.
 * macOS'te Homebrew ile birlikte çalışır; kurulum/güncelleme komutları yoktur.
 */
import { execFile } from 'child_process';
import type { Package } from '../../shared/types';
import type { LogFn } from '../util';

const TIMEOUT = 30_000;
const CANDIDATES = ['port', '/opt/local/bin/port'];

async function invoke(args: string[], onLine?: LogFn, timeout = TIMEOUT): Promise<{ code: number; stdout: string; stderr: string }> {
  let lastError: Error | null = null;
  for (const command of CANDIDATES) {
    try {
      const result = await runCommand(command, args, onLine, timeout);
      if (result.code === 0) return { code: result.code, stdout: result.text, stderr: result.stderr };
      lastError = new Error(result.stderr || result.text || `exit ${result.code}`);
    } catch (error) {
      lastError = error as Error;
    }
  }
  throw lastError ?? new Error('MacPorts unavailable');
}

function runCommand(command: string, args: string[], onLine?: LogFn, timeout = TIMEOUT): Promise<{ code: number; text: string; stderr: string; lines: string[] }> {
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
        lines: out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
      });
    });
  });
}

function validIdent(value: string): boolean {
  return value.length > 0 && value.length <= 128 && /^[A-Za-z0-9][A-Za-z0-9@+._/-]*$/.test(value);
}

function versionToken(value: string): string {
  const text = value.trim();
  if (!text || text.length > 80 || /[\r\n]/.test(text)) return '';
  return /^[A-Za-z0-9]/.test(text) ? text : '';
}

export async function status(): Promise<{ available: boolean; version: string }> {
  try {
    const result = await invoke(['version'], undefined, 10_000);
    const version = result.stdout.split(/\r?\n/).find((line) => /\d/.test(line))?.trim() || '';
    return { available: true, version: version.slice(0, 80) };
  } catch {
    return { available: false, version: '' };
  }
}

/** `port outdated` çıktısını ayrıştırır: `package @version installed @latest active` */
export function parseOutdated(text: string): Package[] {
  const rows: Package[] = [];
  const regex = /^(\S+)\s+@([\d.]+)_?\d*\s+\(installed\)\s+@([\d.]+)_?\d*\s+\(active\)/;
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(regex);
    if (!match) continue;
    const ident = match[1];
    const version = versionToken(match[2]);
    const available = versionToken(match[3]);
    if (!validIdent(ident) || !version || !available || version === available) continue;
    rows.push({ name: ident, ident, version, available, source: 'macports' });
  }
  return rows;
}

export async function listUpdates(onLine?: LogFn): Promise<Package[]> {
  const result = await invoke(['outdated'], onLine);
  return parseOutdated(result.stdout);
}

export function parseSearch(text: string): Package[] {
  const rows: Package[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const ident = line.trim().split(/\s+/)[0];
    if (!ident || ident.startsWith('==>') || !/^[A-Za-z0-9][A-Za-z0-9@+._/-]*$/.test(ident)) continue;
    if (seen.has(ident)) continue;
    seen.add(ident);
    rows.push({ name: ident, ident, version: '', available: '', source: 'macports' });
  }
  return rows.slice(0, 200);
}

export async function search(query: string, onLine?: LogFn): Promise<Package[]> {
  const safe = String(query || '').trim();
  if (!safe || safe.length > 120 || /^[-/]/.test(safe) || /[\r\n\0]/.test(safe)) return [];
  const result = await invoke(['search', '--name', safe], onLine, 60_000);
  return parseSearch(result.stdout);
}

export function requireIdent(ident: string): string {
  const value = String(ident || '').trim();
  if (!value || value.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9@+._/-]*$/.test(value)) {
    throw new Error('MacPorts: geçersiz paket kimliği.');
  }
  return value;
}