import { app } from 'electron';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { PendingRestart } from '../../shared/types';

const FILE_VERSION = 1;
const BOOT_TOLERANCE_MS = 3 * 60 * 1000;
let cache: PendingRestart[] | null = null;
let cacheBootTime = 0;

function file(): string {
  return path.join(app.getPath('userData'), 'pending-restarts.json');
}

function bootTime(): number {
  return Date.now() - os.uptime() * 1000;
}

function save(rules: PendingRestart[]): void {
  cache = rules;
  cacheBootTime = bootTime();
  const target = file();
  const temp = `${target}.tmp`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(temp, JSON.stringify({ version: FILE_VERSION, bootTime: cacheBootTime, rules }, null, 2), 'utf8');
  fs.renameSync(temp, target);
}

function load(): PendingRestart[] {
  const currentBoot = bootTime();
  if (cache && Math.abs(currentBoot - cacheBootTime) <= BOOT_TOLERANCE_MS) return cache;
  let storedBoot = 0;
  let rules: PendingRestart[] = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file(), 'utf8')) as { bootTime?: number; rules?: PendingRestart[] };
    storedBoot = Number(parsed.bootTime) || 0;
    rules = (Array.isArray(parsed.rules) ? parsed.rules : []).filter(
      (rule) =>
        rule &&
        typeof rule.name === 'string' &&
        typeof rule.ident === 'string' &&
        typeof rule.source === 'string' &&
        ['install', 'update', 'uninstall'].includes(rule.operation) &&
        Number.isFinite(rule.code) &&
        typeof rule.recordedAt === 'string',
    );
  } catch {
    storedBoot = 0;
    rules = [];
  }
  // Uygulamanın yeniden açılması kayıtları silmez; yalnızca gerçek OS boot değişimi siler.
  if (!storedBoot || Math.abs(currentBoot - storedBoot) > BOOT_TOLERANCE_MS) {
    if (rules.length || storedBoot) save([]);
    cache = [];
    cacheBootTime = currentBoot;
    return cache;
  }
  cache = rules;
  cacheBootTime = storedBoot;
  return cache;
}

export function isRebootCode(code: number): boolean {
  const unsigned = code >>> 0;
  return code === 3010 || code === 1641 || unsigned === 0x8a150109 || unsigned === 0x8a15010b;
}

export function listPendingRestarts(): PendingRestart[] {
  return load().map((rule) => ({ ...rule }));
}

export function recordPendingRestart(input: Omit<PendingRestart, 'recordedAt'>): void {
  if (!isRebootCode(input.code)) return;
  const name = String(input.name || '')
    .trim()
    .slice(0, 512);
  const ident = String(input.ident || '')
    .trim()
    .slice(0, 256);
  const source =
    String(input.source || '')
      .trim()
      .slice(0, 64) || 'unknown';
  if (!name) return;
  const entry: PendingRestart = {
    name,
    ident,
    source,
    operation: input.operation,
    code: input.code,
    recordedAt: new Date().toISOString(),
  };
  const rules = load().filter(
    (rule) => !(rule.ident === entry.ident && rule.source === entry.source && rule.operation === entry.operation),
  );
  rules.push(entry);
  save(rules);
}
