import fs from 'fs';
import os from 'os';
import path from 'path';
import { app } from 'electron';
import { getSettings } from './settings';
import { m } from '../i18n-main';

export interface DiagnosticBundle {
  ok: boolean;
  path: string;
  message: string;
  included: string[];
  skipped: Array<{ name: string; reason: string }>;
}

const MAX_LOG_LINES = 200;
const MAX_REPORT_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;

function addFile(zip: string[], source: string, target: string, skipped: Array<{ name: string; reason: string }>): void {
  try {
    const stat = fs.statSync(source);
    if (!stat.isFile()) {
      skipped.push({ name: target, reason: 'dosya değil' });
      return;
    }
    if (stat.size > MAX_REPORT_BYTES) {
      skipped.push({ name: target, reason: 'çok büyük' });
      return;
    }
    zip.push(`${target}|${source}|${stat.size}`);
  } catch {
    skipped.push({ name: target, reason: 'okunamadı' });
  }
}

export async function createDiagnosticBundle(onLine?: (line: string) => void): Promise<DiagnosticBundle> {
  const included: string[] = [];
  const skipped: Array<{ name: string; reason: string }> = [];
  const entries: string[] = [];
  const destination = path.join(os.tmpdir(), `pars-diagnostics-${Date.now()}.zip`);

  try {
    onLine?.(m('Tanı paketi hazırlanıyor…', 'Preparing diagnostic bundle…'));
    const settings = getSettings();
    const summary = {
      generatedAt: new Date().toISOString(),
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron,
      chromeVersion: process.versions.chrome,
      nodeVersion: process.versions.node,
      platform: process.platform,
      arch: process.arch,
      windowsVersion: process.env.OS || '',
      systemDrive: process.env.SystemDrive || '',
      settings: {
        language: settings.language,
        theme: settings.theme,
        accent: settings.accent,
        fontSize: settings.fontSize,
        autoUpdateScan: settings.autoUpdateScan,
        autoLeftoverScan: settings.autoLeftoverScan,
        silentInstall: settings.silentInstall,
        restorePointBeforeChanges: settings.restorePointBeforeChanges,
        apiServerEnabled: settings.apiServerEnabled,
        apiServerPort: settings.apiServerPort,
      },
    };
    const summaryPath = path.join(os.tmpdir(), `pars-diagnostics-summary-${Date.now()}.json`);
    fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2), 'utf8');
    entries.push(`summary.json|${summaryPath}|${fs.statSync(summaryPath).size}`);
    included.push('summary.json');

    const userData = app.getPath('userData');
    const files = [
      ['crash-reports', path.join(userData, 'crash-reports')],
      ['pending-restarts', path.join(userData, 'pending-restarts.json')],
      ['schedules', path.join(userData, 'schedules.json')],
      ['settings', path.join(userData, 'settings.json')],
      ['undo-log', path.join(userData, 'undo-log.json')],
      ['analysis-history', path.join(userData, 'analysis-history.json')],
    ];
    for (const [name, source] of files) {
      if (fs.existsSync(source) && fs.statSync(source).isFile()) {
        addFile(entries, source, `${name}.json`, skipped);
        if (!skipped.some((item) => item.name === `${name}.json`)) included.push(`${name}.json`);
      } else if (fs.existsSync(source) && fs.statSync(source).isDirectory()) {
        const dir = source;
        const children = fs
          .readdirSync(dir)
          .filter((file) => file.endsWith('.json'))
          .slice(0, 20);
        for (const child of children) {
          const full = path.join(dir, child);
          const target = `${name}/${child}`;
          addFile(entries, full, target, skipped);
          if (!skipped.some((item) => item.name === target)) included.push(target);
        }
      }
    }

    // İşlem günlüğü son N satır
    const undoLog = path.join(userData, 'undo-log.json');
    if (fs.existsSync(undoLog)) {
      const lines = fs.readFileSync(undoLog, 'utf8').split(/\r?\n/).slice(-MAX_LOG_LINES);
      const trimmed = path.join(os.tmpdir(), `pars-diagnostics-undo-${Date.now()}.txt`);
      fs.writeFileSync(trimmed, lines.join('\n'), 'utf8');
      addFile(entries, trimmed, 'undo-log-tail.txt', skipped);
      if (!skipped.some((item) => item.name === 'undo-log-tail.txt')) included.push('undo-log-tail.txt');
    }

    // Zip oluştur: PowerShell Compress-Archive kullan (harici bağımlılık yok)
    const listPath = path.join(os.tmpdir(), `pars-diagnostics-list-${Date.now()}.txt`);
    fs.writeFileSync(listPath, entries.map((entry) => entry.split('|')[1]).join('\n'), 'utf8');
    // Her dosyayı hedef adıyla tek bir staging klasöre kopyala
    const stage = path.join(os.tmpdir(), `pars-diagnostics-stage-${Date.now()}`);
    fs.mkdirSync(stage, { recursive: true });
    for (const entry of entries) {
      const [target, source] = entry.split('|');
      const dest = path.join(stage, target.replace(/\//g, path.sep));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(source, dest);
    }
    const script = `Compress-Archive -Path '${stage}\\*' -DestinationPath '${destination}' -Force`;
    const { runCommand } = await import('../util');
    const result = await runCommand(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      undefined,
      60_000,
    );
    if (result.code !== 0 || !fs.existsSync(destination)) {
      throw new Error(result.stderr || result.text || 'zip oluşturulamadı');
    }

    // Toplam boyut kontrolü
    const total = entries.reduce((sum, entry) => sum + Number(entry.split('|')[2] || 0), 0);
    if (total > MAX_TOTAL_BYTES) {
      // Çok büyükse zip'i sil ve özetle döndür
      try {
        fs.unlinkSync(destination);
      } catch {
        /* ignore */
      }
      return {
        ok: false,
        path: '',
        message: m('Tanı paketi çok büyük; yalnızca özet döndürüldü.', 'Diagnostic bundle too large; returning summary only.'),
        included: ['summary.json'],
        skipped,
      };
    }

    onLine?.(m('Tanı paketi hazır.', 'Diagnostic bundle ready.'));
    return { ok: true, path: destination, message: m('Tanı paketi oluşturuldu.', 'Diagnostic bundle created.'), included, skipped };
  } catch (error) {
    return {
      ok: false,
      path: '',
      message: (error as Error).message,
      included,
      skipped,
    };
  }
}
