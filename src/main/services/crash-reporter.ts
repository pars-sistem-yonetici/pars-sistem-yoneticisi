import fs from 'fs';
import os from 'os';
import path from 'path';
import { app } from 'electron';

/**
 * Crash raporu: uygulama çöktüğünde sistem bilgisi, hata mesajı ve stack trace'i toplar.
 * Raporlar yerelde %APPDATA%/pars-sistem-yoneticisi-ts/crash-reports/ altında saklanır.
 * Kullanıcı onayıyla dışarıya gönderilebilir.
 */
export interface CrashReport {
  id: string;
  timestamp: string;
  version: string;
  platform: string;
  arch: string;
  release: string;
  username: string;
  homedir: string;
  appData: string;
  errorMessage: string;
  errorStack: string;
  nodeVersion: string;
  chromeVersion: string;
  electronVersion: string;
}

export class CrashReporter {
  private crashDir: string;
  private enabled: boolean;

  constructor(options: { enabled: boolean; crashDir?: string }) {
    this.enabled = options.enabled;
    this.crashDir = options.crashDir || path.join(app.getPath('userData'), 'crash-reports');
  }

  start(): void {
    if (!this.enabled) return;

    process.on('uncaughtException', (error: Error) => {
      this.createReport(error, 'uncaughtException');
      process.exit(1);
    });

    process.on('unhandledRejection', (reason: unknown) => {
      const error = reason instanceof Error ? reason : new Error(String(reason));
      this.createReport(error, 'unhandledRejection');
      process.exit(1);
    });
  }

  private createReport(error: Error, type: string): void {
    if (!this.enabled) return;

    try {
      fs.mkdirSync(this.crashDir, { recursive: true });

      const report: CrashReport = {
        id: `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toISOString(),
        version: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        release: os.release(),
        username: os.userInfo().username || '',
        homedir: os.homedir(),
        appData: app.getPath('userData'),
        errorMessage: error.message || String(error),
        errorStack: error.stack || '',
        nodeVersion: process.version,
        chromeVersion: process.versions.chrome || '',
        electronVersion: process.versions.electron || '',
      };

      const filePath = path.join(this.crashDir, `${report.id}.json`);
      fs.writeFileSync(filePath, JSON.stringify(report, null, 2), 'utf8');

      console.error(`[CrashReporter] Rapör kaydedildi: ${filePath}`);
      console.error(`[CrashReporter] Hata: ${report.errorMessage}`);
      console.error(`[CrashReporter] Stack: ${report.errorStack}`);
    } catch (writeError) {
      console.error('[CrashReporter] Rapör yazılamadı:', writeError);
    }
  }

  listReports(): CrashReport[] {
    try {
      if (!fs.existsSync(this.crashDir)) return [];
      const files = fs.readdirSync(this.crashDir).filter((f) => f.endsWith('.json'));
      return files
        .map((f) => {
          try {
            const content = fs.readFileSync(path.join(this.crashDir, f), 'utf8');
            return JSON.parse(content) as CrashReport;
          } catch {
            return null;
          }
        })
        .filter((r): r is CrashReport => r !== null)
        .sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
    } catch {
      return [];
    }
  }

  deleteReport(id: string): boolean {
    if (!/^[A-Za-z0-9._-]+$/.test(id)) return false;
    try {
      const filePath = path.join(this.crashDir, `${id}.json`);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  deleteAllReports(): number {
    try {
      if (!fs.existsSync(this.crashDir)) return 0;
      const files = fs.readdirSync(this.crashDir).filter((f) => f.endsWith('.json'));
      let deleted = 0;
      for (const f of files) {
        try {
          fs.unlinkSync(path.join(this.crashDir, f));
          deleted++;
        } catch {
          // skip
        }
      }
      return deleted;
    } catch {
      return 0;
    }
  }
}
