import { app } from 'electron';
import fs from 'fs';
import path from 'path';
import type { IgnoredUpdateRule, Package } from '../../shared/types';

const FILE_VERSION = 1;
let cache: IgnoredUpdateRule[] | null = null;

function file(): string {
  return path.join(app.getPath('userData'), 'ignored-updates.json');
}

function text(value: unknown, max: number): string {
  return (
    String(value ?? '')
      // eslint-disable-next-line no-control-regex -- bilinçli: kontrol karakterlerini temizler
      .replace(/[\u0000-\u001F]/g, ' ')
      .trim()
      .slice(0, max)
  );
}

function normalizeRule(value: Partial<IgnoredUpdateRule>): IgnoredUpdateRule | null {
  const ident = text(value.ident, 256);
  const source = text(value.source, 64).toLowerCase();
  if (!ident || !source) return null;
  return {
    name: text(value.name, 512) || ident,
    ident,
    source,
    available: text(value.available, 80),
    ignoredAt: text(value.ignoredAt, 40) || new Date().toISOString(),
  };
}

function save(rules: IgnoredUpdateRule[]): void {
  cache = rules;
  const target = file();
  const temp = `${target}.tmp`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(temp, JSON.stringify({ version: FILE_VERSION, rules }, null, 2), 'utf8');
  fs.renameSync(temp, target);
}

function load(): IgnoredUpdateRule[] {
  if (cache) return cache;
  try {
    const parsed = JSON.parse(fs.readFileSync(file(), 'utf8')) as { rules?: Partial<IgnoredUpdateRule>[] };
    cache = (Array.isArray(parsed.rules) ? parsed.rules : []).map(normalizeRule).filter((rule): rule is IgnoredUpdateRule => Boolean(rule));
  } catch {
    cache = [];
  }
  return cache;
}

function samePackage(rule: IgnoredUpdateRule, pkg: Pick<Package, 'ident' | 'source'>): boolean {
  return rule.ident.toLowerCase() === pkg.ident.toLowerCase() && rule.source.toLowerCase() === pkg.source.toLowerCase();
}

export function listIgnoredUpdates(): IgnoredUpdateRule[] {
  return load().map((rule) => ({ ...rule }));
}

export function isIgnoredUpdate(pkg: Package): boolean {
  return load().some((rule) => samePackage(rule, pkg) && (!rule.available || rule.available === pkg.available));
}

export function filterIgnoredUpdates(items: Package[]): Package[] {
  const rules = load();
  return items.filter((pkg) => !rules.some((rule) => samePackage(rule, pkg) && (!rule.available || rule.available === pkg.available)));
}

export function ignoreUpdate(input: { name: string; ident: string; source: string; available?: string }): IgnoredUpdateRule[] {
  const rule = normalizeRule({ ...input, ignoredAt: new Date().toISOString() });
  if (!rule) throw new Error('Geçersiz güncelleme yok sayma kuralı.');
  const rules = load().filter((item) => !(samePackage(item, rule) && item.available === rule.available));
  rules.push(rule);
  save(rules);
  return listIgnoredUpdates();
}

export function unignoreUpdate(input: { ident: string; source: string; available?: string }): IgnoredUpdateRule[] {
  const rule = normalizeRule({ ...input, name: input.ident });
  if (!rule) throw new Error('Geçersiz güncelleme yok sayma kuralı.');
  save(load().filter((item) => !(samePackage(item, rule) && item.available === rule.available)));
  return listIgnoredUpdates();
}
