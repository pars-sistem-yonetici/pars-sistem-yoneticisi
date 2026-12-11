import fs from 'fs';
import os from 'os';
import path from 'path';
import { app } from 'electron';
import { DEFAULT_UPDATE_SOURCE } from '../../shared/constants';
import { getCapabilities } from '../../shared/platform';
import { ACCENT_IDS, type Settings } from '../../shared/types';

const capabilities = getCapabilities();

const DEFAULTS: Settings = {
  language: 'tr',
  theme: 'windows11',
  wingetVersion: '',
  wingetAvailable: false,
  autoUpdateScan: true,
  autoLeftoverScan: true,
  silentInstall: true,
  enterpriseSilentPrereqs: false,
  drive: capabilities.kind === 'windows' ? 'C:\\' : os.homedir(),
  startWithWindows: capabilities.kind === 'windows',
  startMinimizedToTray: capabilities.kind === 'windows',
  closeBehavior: 'ask',
  updateSource: DEFAULT_UPDATE_SOURCE,
  updateCheckOnStartup: true,
  backupRetention: 10,
  restorePointBeforeChanges: true,
  fontSize: 'base',
  accent: 'amber',
  autoScan: false,
  autoScanInterval: 24,
  apiServerEnabled: false,
  apiServerPort: 8765,
  excludedFolders: [],
  excludedExtensions: [],
};

let cache: Settings | null = null;

function normalizeRetention(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(50, Math.max(1, Math.floor(parsed))) : 10;
}

function file(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

export function getSettings(): Settings {
  if (cache) return cache;
  try {
    const parsed = JSON.parse(fs.readFileSync(file(), 'utf8')) as Partial<Settings>;
    cache = { ...DEFAULTS, ...parsed };
    cache.updateSource = typeof parsed.updateSource === 'string' && parsed.updateSource.trim()
      ? parsed.updateSource.trim()
      : DEFAULT_UPDATE_SOURCE;
    cache.closeBehavior = ['ask', 'tray', 'quit'].includes(String(parsed.closeBehavior))
      ? parsed.closeBehavior as Settings['closeBehavior']
      : 'ask';
    cache.theme = ['windows11', 'fluent', 'system'].includes(String(parsed.theme))
      ? parsed.theme as Settings['theme']
      : 'windows11';
    cache.updateCheckOnStartup = parsed.updateCheckOnStartup !== false;
    cache.backupRetention = normalizeRetention(parsed.backupRetention);
    cache.restorePointBeforeChanges = parsed.restorePointBeforeChanges !== false;
    cache.fontSize = ['small', 'base', 'large'].includes(String(parsed.fontSize))
      ? parsed.fontSize as Settings['fontSize']
      : 'base';
    cache.accent = ACCENT_IDS.includes(parsed.accent as never) ? parsed.accent as Settings['accent'] : 'amber';
    cache.autoScan = parsed.autoScan === true;
    cache.autoScanInterval = [1, 6, 12, 24].includes(Number(parsed.autoScanInterval))
      ? Number(parsed.autoScanInterval)
      : 24;
    cache.apiServerEnabled = parsed.apiServerEnabled === true;
    cache.apiServerPort = Number.isFinite(Number(parsed.apiServerPort)) && Number(parsed.apiServerPort) > 0
      ? Number(parsed.apiServerPort)
      : 8765;
    cache.enterpriseSilentPrereqs = parsed.enterpriseSilentPrereqs === true;
    cache.excludedFolders = Array.isArray(parsed.excludedFolders) ? parsed.excludedFolders.filter((item) => typeof item === 'string') : [];
    cache.excludedExtensions = Array.isArray(parsed.excludedExtensions) ? parsed.excludedExtensions.filter((item) => typeof item === 'string') : [];
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache;
}

export function setSettings(patch: Partial<Settings>): Settings {
  cache = { ...getSettings(), ...patch };
  if (patch.updateSource !== undefined) {
    cache.updateSource = typeof patch.updateSource === 'string' && patch.updateSource.trim()
      ? patch.updateSource.trim()
      : DEFAULT_UPDATE_SOURCE;
  }
  if (patch.closeBehavior !== undefined) {
    cache.closeBehavior = ['ask', 'tray', 'quit'].includes(String(patch.closeBehavior))
      ? patch.closeBehavior as Settings['closeBehavior']
      : 'ask';
  }
  if (patch.theme !== undefined) {
    cache.theme = ['windows11', 'fluent', 'system'].includes(String(patch.theme))
      ? patch.theme as Settings['theme']
      : 'windows11';
  }
  if (patch.accent !== undefined) {
    cache.accent = ACCENT_IDS.includes(patch.accent) ? patch.accent : 'amber';
  }
  if (patch.updateCheckOnStartup !== undefined) cache.updateCheckOnStartup = patch.updateCheckOnStartup !== false;
  if (patch.backupRetention !== undefined) cache.backupRetention = normalizeRetention(patch.backupRetention);
  if (patch.restorePointBeforeChanges !== undefined) cache.restorePointBeforeChanges = patch.restorePointBeforeChanges !== false;
  if (patch.enterpriseSilentPrereqs !== undefined) cache.enterpriseSilentPrereqs = patch.enterpriseSilentPrereqs === true;
  if (patch.apiServerEnabled !== undefined) cache.apiServerEnabled = patch.apiServerEnabled === true;
  if (patch.apiServerPort !== undefined) {
    const p = Number(patch.apiServerPort);
    cache.apiServerPort = Number.isFinite(p) && p > 0 ? p : 8765;
  }
  if (patch.excludedFolders !== undefined) cache.excludedFolders = Array.isArray(patch.excludedFolders) ? patch.excludedFolders.filter((item) => typeof item === 'string') : [];
  if (patch.excludedExtensions !== undefined) cache.excludedExtensions = Array.isArray(patch.excludedExtensions) ? patch.excludedExtensions.filter((item) => typeof item === 'string') : [];
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(cache, null, 2), 'utf8');
  } catch {
    // Ayarlar bellekte tutulmaya devam eder.
  }
  return cache;
}
