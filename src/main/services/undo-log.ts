import { app } from 'electron';
import fs from 'fs';
import path from 'path';

export type UndoableKind =
  | 'registry-delete'
  | 'tweak-apply'
  | 'tweak-revert'
  | 'autorun-set'
  | 'dns-switch'
  | 'firewall-set'
  | 'firewall-delete'
  | 'leftover-delete'
  | 'driver-install';

export interface UndoEntry {
  id: string;
  at: string;
  kind: UndoableKind;
  title: string;
  detail: string;
  backupPath?: string;
  backupPaths?: string[];
  undoable: boolean;
  done?: boolean;
  error?: string;
}

const FILE = 'undo-log.json';
const LIMIT = 500;

function file(): string {
  return path.join(app.getPath('userData'), FILE);
}

function load(): UndoEntry[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(file(), 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function save(entries: UndoEntry[]): void {
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(entries.slice(-LIMIT), null, 2), 'utf8');
  } catch {
    // Günlük yazılamazsa bellekte tutulur.
  }
}

export function appendUndoEntry(entry: Omit<UndoEntry, 'id' | 'at'>): UndoEntry {
  const full: UndoEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    at: new Date().toISOString(),
    ...entry,
  };
  const entries = load();
  entries.push(full);
  save(entries);
  return full;
}

export function listUndoEntries(): UndoEntry[] {
  return load().reverse();
}

export function markUndoDone(id: string, ok: boolean, error?: string): void {
  const entries = load();
  const index = entries.findIndex((entry) => entry.id === id);
  if (index < 0) return;
  entries[index] = { ...entries[index], done: ok, error: ok ? undefined : error };
  save(entries);
}

export async function undoEntry(id: string): Promise<{ ok: boolean; message: string }> {
  const entry = load().find((item) => item.id === id);
  if (!entry) return { ok: false, message: 'Kayıt bulunamadı.' };
  if (!entry.undoable) return { ok: false, message: 'Bu işlem geri alınamaz.' };
  if (entry.done === true) return { ok: false, message: 'Bu işlem zaten geri alındı.' };
  const paths = entry.backupPaths?.length ? entry.backupPaths : entry.backupPath ? [entry.backupPath] : [];
  if (!paths.length) return { ok: false, message: 'Yedek dosyası yok.' };
  // .reg yedeği varsa reg.exe import; .json yedeği varsa servise özgü geri alma gerekir.
  for (const backupPath of paths) {
    if (backupPath.toLowerCase().endsWith('.reg')) {
      const { runCommand } = await import('../util');
      const result = await runCommand('reg.exe', ['import', backupPath], undefined, 60_000);
      if (result.code !== 0) {
        markUndoDone(id, false, result.stderr || result.text);
        return { ok: false, message: result.stderr || result.text || 'Geri alma başarısız.' };
      }
    }
  }
  markUndoDone(id, true);
  return { ok: true, message: 'Geri alındı.' };
}
