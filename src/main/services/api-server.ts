import http from 'http';
import { LogFn } from '../util';
import * as updatesService from './updates';
import * as appsService from './apps';
import * as ignoredUpdatesService from './ignored-updates';
import { detectPlatform, getCapabilities } from '../../shared/platform';

const platform = detectPlatform(process.platform);
const capabilities = getCapabilities(platform);

interface ApiServerOptions {
  port: number;
  enabled: boolean;
  logger: LogFn;
}

interface PowerPlan {
  guid: string;
  name: string;
  active: boolean;
}

/**
 * Yerel API Sunucusu: yalnızca 127.0.0.1 üzerinden erişilebilir.
 * Dışarıdan erişim yoktur. Güvenlik için port seçilebilir.
 */
export class ApiServer {
  private server: http.Server | null = null;
  private port: number;
  private enabled: boolean;
  private logger: LogFn;

  constructor(options: ApiServerOptions) {
    this.port = options.port;
    this.enabled = options.enabled;
    this.logger = options.logger;
  }

  private send(res: http.ServerResponse, statusCode: number, body: string): void {
    res.statusCode = statusCode;
    res.setHeader('Content-Type', 'text/plain');
    res.end(body);
  }

  private sendJson(res: http.ServerResponse, statusCode: number, body: object): void {
    res.statusCode = statusCode;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1');
    res.end(JSON.stringify(body));
  }

  start(): void {
    if (!this.enabled) {
      this.logger('API sunucusu devre dışı.');
      return;
    }

    this.server = http.createServer((req, res) => {
      // Yalnızca localhost erişimine izin ver
      const remote = req.socket?.remoteAddress || '';
      if (!remote.startsWith('127.0.0.1') && remote !== '::1' && remote !== '::ffff:127.0.0.1') {
        this.send(res, 403, 'Forbidden');
        return;
      }

      const url = req.url || '/';
      const method = req.method || 'GET';

      if (method !== 'GET' && method !== 'POST') {
        this.send(res, 405, 'Method Not Allowed');
        return;
      }

      // Basit routing
      if (url === '/api/health') {
        this.handleHealth(res);
      } else if (url === '/api/updates') {
        this.handleUpdates(res);
      } else if (url === '/api/apps') {
        this.handleApps(res);
      } else if (url === '/api/power-plans') {
        this.handlePowerPlans(res);
      } else if (url === '/api/power-set' && method === 'POST') {
        this.handlePowerSet(req, res);
      } else {
        this.send(res, 404, 'Not Found');
      }
    });

    this.server.listen(this.port, '127.0.0.1', () => {
      this.logger(`API sunucusu http://127.0.0.1:${this.port} üzerinde çalışıyor.`);
    });

    this.server.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        this.logger(`Port ${this.port} zaten kullanımda. API sunucusu devre dışı bırakıldı.`);
      } else {
        this.logger(`API sunucu hatası: ${err.message}`);
      }
    });
  }

  stop(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
      this.logger('API sunucusu durduruldu.');
    }
  }

  private async handleHealth(res: http.ServerResponse): Promise<void> {
    try {
      const updates = await updatesService.listUpdates('winget', this.logger).catch(() => []);
      const ignored = ignoredUpdatesService.listIgnoredUpdates() || [];
      const pending = updates.filter((u: any) => !ignored.some((r: any) => r.ident === u.ident)).length;

      const health = {
        ok: true,
        platform,
        version: '2.0.5',
        pendingUpdates: pending,
        timestamp: new Date().toISOString(),
      };
      this.sendJson(res, 200, health);
    } catch (error) {
      this.sendJson(res, 500, { ok: false, error: (error as Error).message });
    }
  }

  private async handleUpdates(res: http.ServerResponse): Promise<void> {
    try {
      const updates = await updatesService.listUpdates('winget', this.logger);
      this.sendJson(res, 200, { count: updates.length, updates });
    } catch (error) {
      this.sendJson(res, 500, { error: (error as Error).message });
    }
  }

  private async handleApps(res: http.ServerResponse): Promise<void> {
    try {
      const apps = await appsService.installedApps().catch(() => []);
      this.sendJson(res, 200, { count: apps.length, apps });
    } catch (error) {
      this.sendJson(res, 500, { error: (error as Error).message });
    }
  }

  private async handlePowerPlans(res: http.ServerResponse): Promise<void> {
    if (capabilities.kind !== 'windows') {
      this.sendJson(res, 400, { error: 'Yalnızca Windows desteklenir.' });
      return;
    }
    try {
      const { execSync } = require('child_process');
      const output = execSync('powercfg /list', { encoding: 'utf8', maxBuffer: 1024 * 1024, timeout: 15000 });
      const lines = output.trim().split('\n').filter((line: string) => line.includes('GUID'));
      const plans: PowerPlan[] = lines.map((line: string) => {
        const match = line.match(/\(([^)]+)\)/);
        const name = line.replace(/^[^*]*\*?\s*/, '').replace(/\s*\([^)]+\)\s*$/, '').trim();
        return { guid: match ? match[1] : '', name, active: line.startsWith('*') };
      });
      this.sendJson(res, 200, { plans });
    } catch (error) {
      this.sendJson(res, 500, { error: (error as Error).message });
    }
  }

  private async handlePowerSet(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (capabilities.kind !== 'windows') {
      this.sendJson(res, 400, { error: 'Yalnızca Windows desteklenir.' });
      return;
    }

    let body = '';
    for await (const chunk of req) {
      body += chunk;
    }

    try {
      const { guid } = JSON.parse(body);
      if (!guid) {
        this.sendJson(res, 400, { error: 'guid gerekli.' });
        return;
      }

      const { execSync } = require('child_process');
      execSync(`powercfg /setactive ${guid}`, { encoding: 'utf8', maxBuffer: 1024 * 1024, timeout: 15000 });
      this.sendJson(res, 200, { ok: true, message: 'Güç planı değiştirildi.' });
    } catch (error) {
      this.sendJson(res, 500, { ok: false, error: (error as Error).message });
    }
  }
}
