import { spawn } from 'child_process';
import crypto from 'crypto';
import { once } from 'events';
import { app, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import type { AppUpdateInfo, UpdateDownloadResult, UpdateInstallResult } from '../../shared/types';
import { DEFAULT_UPDATE_SOURCE } from '../../shared/constants';
import type { LogFn } from '../util';
import { m, mf } from '../i18n-main';
import { getSettings } from './settings';

interface Manifest {
  version?: unknown;
  notes?: unknown;
  fileName?: unknown;
  sha512?: unknown;
  size?: unknown;
  url?: unknown;
}

interface ResolvedManifest {
  version: string;
  notes: string;
  fileName: string;
  expectedHash: string;
  size: number;
  target: string;
  source: string;
}

type ProgressFn = (percent: number, downloaded: number, total: number) => void;

const MAX_UPDATE_SIZE = 2 * 1024 * 1024 * 1024;
const MANIFEST_TIMEOUT_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 15 * 60 * 1000;

// Varsayılan kaynak ve GitHub Releases indirme alanları. Özel kaynak kullanıcı
// tarafından açıkça seçildiği için kendi HTTPS sunucusuna güvenilerek kullanılır.
const OFFICIAL_HOSTS = new Set([
  'pars-sistem-yonetici.github.io',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);

interface VerifiedUpdate {
  path: string;
  realPath: string;
  sha512: string;
}

// Yalnızca bu oturumda, downloadUpdate() tarafından doğrulanmış dosya kurulabilir.
let verifiedUpdate: VerifiedUpdate | null = null;

function isHttps(value: string): boolean {
  return /^https:\/\//i.test(value);
}

function isPortable(): boolean {
  return Boolean(process.env.PORTABLE_EXECUTABLE_FILE);
}

function isOfficialSource(source: string): boolean {
  const value = source.replace(/\/+$/, '');
  const official = DEFAULT_UPDATE_SOURCE.replace(/\/+$/, '');
  return value === official || value === `${official}/latest.json`;
}

export function updateFolder(): string {
  const folder = path.join(app.getPath('userData'), 'updates');
  try {
    fs.mkdirSync(folder, { recursive: true });
  } catch {
    /* sonraki indirmede tekrar denenir */
  }
  return folder;
}

function freeSpaceBytes(folder: string): number {
  try {
    const stats = fs.statfsSync(folder);
    return stats.bavail * stats.bsize;
  } catch {
    return 0;
  }
}

function downloadErrorMessage(error: unknown): string {
  const raw = (error as Error)?.message || 'bilinmeyen hata';
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === 'ENOSPC')
    return m(
      'Diskte yeterli alan kalmadı; güncelleme indirilemedi. Lütfen alan açıp yeniden deneyin.',
      'Not enough free disk space; the update could not be downloaded. Please free space and try again.',
    );
  if (/terminated|aborted|socket hang up|network|timeout/i.test(raw)) {
    return mf(
      'Bağlantı kesildi; güncelleme indirilemedi. Lütfen yeniden deneyin. ({raw})',
      'Connection lost; the update could not be downloaded. Please try again. ({raw})',
      { raw },
    );
  }
  return mf('Güncelleme indirilemedi: {raw}', 'Update could not be downloaded: {raw}', { raw });
}

function normalizeHash(value: unknown): string {
  if (typeof value !== 'string') return '';
  const text = value
    .trim()
    .replace(/^sha512[-:]?/i, '')
    .replace(/\s/g, '');
  if (/^[0-9a-f]{128}$/i.test(text)) return text.toLowerCase();
  try {
    const hex = Buffer.from(text, 'base64').toString('hex');
    return /^[0-9a-f]{128}$/i.test(hex) ? hex : '';
  } catch {
    return '';
  }
}

function cleanVersion(value: unknown): string {
  if (typeof value !== 'string') return '';
  const match = value.trim().match(/^v?(\d+\.\d+(?:\.\d+)?)/i);
  return match ? match[1] : '';
}

function compareVersions(left: string, right: string): number {
  const parts = (value: string): number[] => {
    const result = cleanVersion(value)
      .split('.')
      .map((item) => Number.parseInt(item, 10) || 0);
    while (result.length < 3) result.push(0);
    return result.slice(0, 3);
  };
  const a = parts(left);
  const b = parts(right);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

function parseUrl(raw: string, base?: string): URL {
  try {
    return new URL(raw, base);
  } catch {
    throw new Error(m('Güncelleme adresi geçersiz.', 'The update URL is invalid.'));
  }
}

function assertHttps(url: URL): void {
  if (url.protocol !== 'https:') {
    throw new Error(m('Güncelleme adresi HTTPS olmalı.', 'The update URL must use HTTPS.'));
  }
  if (url.username || url.password) {
    throw new Error(m('Güncelleme adresinde kullanıcı bilgisi olamaz.', 'The update URL must not contain credentials.'));
  }
}

function hostAllowed(host: string, origin: string, allowCustomHost: boolean): boolean {
  if (allowCustomHost) return true;
  const value = host.toLowerCase();
  return value === origin.toLowerCase() || OFFICIAL_HOSTS.has(value);
}

/**
 * HTTPS zorunlu, yönlendirmeler sınırlı ve zaman aşımı olan istek.
 * Resmi kaynakta yalnızca bilinen host'lar; özel kaynakta kullanıcının
 * seçtiği host (veya GitHub indirme alanları) kabul edilir.
 */
async function fetchChecked(url: URL, timeoutMs: number, allowCustomHost: boolean): Promise<Response> {
  let current = url;
  for (let hop = 0; hop < 5; hop += 1) {
    assertHttps(current);
    if (!hostAllowed(current.hostname, url.hostname, allowCustomHost)) {
      throw new Error(mf('Güncelleme adresi izinli değil: {host}', 'Update URL host is not allowed: {host}', { host: current.hostname }));
    }
    const response = await fetch(current.href, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new Error(m('Yönlendirme adresi eksik.', 'The redirect location is missing.'));
      const next = parseUrl(location, current.href);
      assertHttps(next);
      if (!hostAllowed(next.hostname, url.hostname, allowCustomHost)) {
        throw new Error(m('Yönlendirme izinli bir adrese değil.', 'The redirect does not point to an allowed address.'));
      }
      current = next;
      continue;
    }
    if (!response.ok) {
      throw new Error(
        mf('Güncelleme isteği başarısız (HTTP {status}).', 'Update request failed (HTTP {status}).', { status: response.status }),
      );
    }
    return response;
  }
  throw new Error(m('Çok fazla yönlendirme.', 'Too many redirects.'));
}

async function readManifest(sourceOverride?: string): Promise<ResolvedManifest> {
  const configured = (sourceOverride ?? (getSettings().updateSource || '')).trim();
  const allowCustomHost = Boolean(configured) && !isOfficialSource(configured);
  let manifestUrl: URL | undefined;
  let manifestFile: string | undefined;
  let source: string;

  if (!configured) {
    const candidates = [
      path.join(process.resourcesPath, 'updates', 'latest.json'),
      path.join(path.dirname(app.getPath('exe')), 'updates', 'latest.json'),
      path.join(app.getAppPath(), 'build', 'updates', 'latest.json'),
    ];
    const found = candidates.find((item) => fs.existsSync(item));
    if (!found) {
      throw new Error(
        m(
          'Güncelleme kaynağı tanımlı değil ve varsayılan latest.json bulunamadı.',
          'No update source is configured and the default latest.json was not found.',
        ),
      );
    }
    manifestFile = found;
    source = found;
  } else if (isHttps(configured)) {
    manifestUrl = parseUrl(configured.toLowerCase().endsWith('.json') ? configured : `${configured.replace(/\/+$/, '')}/latest.json`);
    assertHttps(manifestUrl);
    source = manifestUrl.href;
  } else if (/^http:\/\//i.test(configured)) {
    throw new Error(m('Güncelleme kaynağı HTTPS olmalı.', 'The update source must use HTTPS.'));
  } else {
    const resolved = path.resolve(configured);
    manifestFile = resolved.toLowerCase().endsWith('.json') ? resolved : path.join(resolved, 'latest.json');
    if (!fs.existsSync(manifestFile)) {
      throw new Error(mf('Güncelleme bildirimi bulunamadı: {file}', 'Update manifest not found: {file}', { file: manifestFile }));
    }
    source = manifestFile;
  }

  let raw: string;
  if (manifestUrl) {
    const response = await fetchChecked(manifestUrl, MANIFEST_TIMEOUT_MS, allowCustomHost);
    raw = await response.text();
  } else {
    raw = fs.readFileSync(manifestFile!, 'utf8');
  }

  let manifest: Manifest;
  try {
    manifest = JSON.parse(raw) as Manifest;
  } catch {
    throw new Error(m('Güncelleme bildirimi geçerli JSON değil.', 'The update manifest is not valid JSON.'));
  }

  const version = cleanVersion(manifest.version);
  const fileName = typeof manifest.fileName === 'string' ? path.basename(manifest.fileName.trim()) : '';
  const expectedHash = normalizeHash(manifest.sha512);
  const size = typeof manifest.size === 'number' && Number.isFinite(manifest.size) && manifest.size > 0 ? Math.floor(manifest.size) : 0;

  if (!version) throw new Error(m('Güncelleme bildiriminde geçerli bir sürüm yok.', 'The update manifest has no valid version.'));
  if (!fileName || !/\.exe$/i.test(fileName) || /[\\/]/.test(manifest.fileName as string)) {
    throw new Error(m('Güncelleme bildiriminde geçerli bir exe dosya adı yok.', 'The update manifest has no valid exe file name.'));
  }
  if (!expectedHash)
    throw new Error(
      m(
        'Güncelleme bildiriminde geçerli bir SHA-512 özeti yok; indirme engellendi.',
        'The update manifest has no valid SHA-512 hash; download blocked.',
      ),
    );
  if (!size)
    throw new Error(
      m(
        'Güncelleme bildiriminde geçerli bir dosya boyutu yok; indirme engellendi.',
        'The update manifest has no valid file size; download blocked.',
      ),
    );
  if (size > MAX_UPDATE_SIZE)
    throw new Error(m('Güncelleme dosyası izin verilen boyutu aşıyor.', 'The update file exceeds the allowed size.'));

  const rawTarget = typeof manifest.url === 'string' && manifest.url.trim() ? manifest.url.trim() : fileName;
  let target: string;
  if (manifestUrl) {
    const targetUrl = parseUrl(rawTarget, manifestUrl.href);
    assertHttps(targetUrl);
    target = targetUrl.href;
  } else if (isHttps(rawTarget) || /^http:\/\//i.test(rawTarget)) {
    const targetUrl = parseUrl(rawTarget);
    assertHttps(targetUrl);
    target = targetUrl.href;
  } else {
    const resolvedTarget = path.resolve(path.dirname(manifestFile!), rawTarget);
    if (!fs.existsSync(resolvedTarget) || !fs.statSync(resolvedTarget).isFile()) {
      throw new Error(m('Güncelleme dosyası bulunamadı.', 'The update file was not found.'));
    }
    target = resolvedTarget;
  }

  // Bozuk/yarım kalmış manifestlerde sürüm ile indirme etiketi uyuşmazlığını yakala.
  const tag = target.match(/\/releases\/download\/([^/]+)\//);
  if (tag) {
    const tagVersion = cleanVersion(tag[1]);
    if (tagVersion && tagVersion !== version) {
      throw new Error(
        mf(
          'Güncelleme bildirimi tutarsız: sürüm {version}, indirme etiketi {tag}.',
          'The update manifest is inconsistent: version {version}, download tag {tag}.',
          { version, tag: tag[1] },
        ),
      );
    }
  }

  return {
    version,
    notes: typeof manifest.notes === 'string' ? manifest.notes.trim() : '',
    fileName,
    expectedHash,
    size,
    target,
    source,
  };
}

function emptyInfo(message: string, error = false): AppUpdateInfo {
  return {
    available: false,
    currentVersion: app.getVersion(),
    latestVersion: '',
    notes: '',
    fileName: '',
    sha512: '',
    size: 0,
    source: '',
    portable: isPortable(),
    message,
    error,
  };
}

function infoFromResolved(resolved: ResolvedManifest, current: string, viaFallback: boolean): AppUpdateInfo {
  if (compareVersions(resolved.version, current) <= 0) {
    return {
      ...emptyInfo(mf('Güncel sürüm: {version}', 'Current version: {version}', { version: current })),
      latestVersion: current,
      source: resolved.source,
    };
  }
  return {
    available: true,
    currentVersion: current,
    latestVersion: resolved.version,
    notes: resolved.notes,
    fileName: resolved.fileName,
    sha512: resolved.expectedHash,
    size: resolved.size,
    source: resolved.source,
    portable: isPortable(),
    error: false,
    message: viaFallback
      ? mf('{current} → {latest} (varsayılan kaynak)', '{current} → {latest} (default source)', { current, latest: resolved.version })
      : `${current} → ${resolved.version}`,
  };
}

export async function checkForUpdate(_logger?: LogFn): Promise<AppUpdateInfo> {
  const current = app.getVersion();
  const configured = (getSettings().updateSource || '').trim();

  let primary: AppUpdateInfo | null = null;
  let primaryError = '';
  try {
    primary = infoFromResolved(await readManifest(), current, false);
  } catch (error) {
    primaryError = (error as Error).message;
  }

  // Varsayılan kaynak zaten kullanılıyorsa tek seferlik deneme yeterli.
  if (isOfficialSource(configured)) {
    return (
      primary ?? {
        ...emptyInfo(primaryError || m('Güncelleme kontrolü başarısız.', 'Update check failed.')),
        error: true,
      }
    );
  }

  // Eski/bozuk özel kaynak (veya gömülü manifest) yüzünden güncelleme kaçırılmasın:
  // resmi kaynağı bir kez dene, daha yeni sürüm varsa onu öner.
  let fallback: AppUpdateInfo | null = null;
  try {
    fallback = infoFromResolved(await readManifest(DEFAULT_UPDATE_SOURCE), current, true);
  } catch {
    // Resmi kaynağa da ulaşılamadı; birincil sonucu koru.
  }
  if (fallback?.available && (!primary?.available || compareVersions(fallback.latestVersion, primary.latestVersion) > 0)) {
    return fallback;
  }
  if (primary) return primary;
  return {
    ...emptyInfo(primaryError || m('Varsayılan güncelleme kaynağına erişilemedi.', 'The default update source could not be reached.')),
    error: true,
  };
}

async function* responseChunks(response: Response): AsyncGenerator<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error(m('Güncelleme yanıtı okunamadı.', 'The update response could not be read.'));
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) yield Buffer.from(value);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function downloadUpdate(info: AppUpdateInfo, onProgress: ProgressFn, logger?: LogFn): Promise<UpdateDownloadResult> {
  verifiedUpdate = null;
  let resolved: ResolvedManifest;
  try {
    resolved = await readManifest(info.source || undefined);
  } catch (error) {
    return { ok: false, message: (error as Error).message };
  }
  if (resolved.version !== info.latestVersion || resolved.fileName !== info.fileName) {
    return {
      ok: false,
      message: m('Güncelleme bildirimi değişti. Lütfen yeniden kontrol edin.', 'The update manifest changed. Please check again.'),
    };
  }
  if (resolved.expectedHash !== info.sha512) {
    return { ok: false, message: m('Güncelleme özeti değişti; indirme iptal edildi.', 'The update hash changed; download cancelled.') };
  }

  const destination = path.join(updateFolder(), resolved.fileName);
  const hash = crypto.createHash('sha512');
  const total = resolved.size;
  let downloaded = 0;
  let source: AsyncIterable<Buffer>;
  let lastProgressAt = 0;
  // Arayüzü her parçada değil, en çok 100 ms'de bir güncelle; son durum her zaman iletilir.
  const reportProgress = (percent: number, bytes: number, size: number): void => {
    const now = Date.now();
    if (now - lastProgressAt >= 100 || percent === 100) {
      lastProgressAt = now;
      onProgress(percent, bytes, size);
    }
  };

  const free = freeSpaceBytes(path.dirname(destination));
  const needed = total + 64 * 1024 * 1024;
  if (free && free < needed) {
    return {
      ok: false,
      message: mf(
        'Güncelleme için yeterli disk alanı yok ({free} MB boş, yaklaşık {needed} MB gerekli). Lütfen {folder} sürücüsünde alan açın.',
        'Not enough disk space for the update ({free} MB free, about {needed} MB required). Please free space on {folder}.',
        {
          free: Math.round(free / 1024 / 1024),
          needed: Math.round(needed / 1024 / 1024),
          folder: path.dirname(destination),
        },
      ),
    };
  }

  reportProgress(0, 0, total);
  try {
    if (isHttps(resolved.target)) {
      logger?.(mf('Güncelleme indiriliyor: {url}', 'Downloading update: {url}', { url: resolved.target }));
      const response = await fetchChecked(parseUrl(resolved.target), DOWNLOAD_TIMEOUT_MS, !isOfficialSource(resolved.source));
      source = responseChunks(response);
    } else {
      logger?.(mf('Güncelleme kopyalanıyor: {url}', 'Writing update: {url}', { url: resolved.target }));
      source = fs.createReadStream(resolved.target);
    }

    const out = fs.createWriteStream(destination);
    for await (const chunk of source) {
      hash.update(chunk);
      downloaded += chunk.length;
      if (downloaded > MAX_UPDATE_SIZE)
        throw new Error(m('Güncelleme dosyası izin verilen boyutu aşıyor.', 'The update file exceeds the allowed size.'));
      if (!out.write(chunk)) await once(out, 'drain');
      reportProgress(Math.min(99, Math.round((downloaded / total) * 100)), downloaded, total);
    }
    out.end();
    await once(out, 'finish');

    const actual = hash.digest('hex');
    if (actual !== resolved.expectedHash) {
      fs.rmSync(destination, { force: true });
      return {
        ok: false,
        message: m('SHA-512 doğrulaması başarısız; dosya silindi.', 'SHA-512 verification failed; the file was deleted.'),
      };
    }
    if (downloaded !== total) {
      fs.rmSync(destination, { force: true });
      return {
        ok: false,
        message: m('İndirilen dosya boyutu bildirimle uyuşmuyor.', 'The downloaded file size does not match the manifest.'),
      };
    }
    const stats = fs.lstatSync(destination);
    if (!stats.isFile() || stats.isSymbolicLink()) {
      fs.rmSync(destination, { force: true });
      return { ok: false, message: m('Güncelleme dosyası geçersiz.', 'The update file is invalid.') };
    }
    const realPath = fs.realpathSync(destination);
    verifiedUpdate = { path: destination, realPath, sha512: actual };
    reportProgress(100, downloaded, total);
    logger?.(mf('Güncelleme doğrulandı: {file}', 'Update verified: {file}', { file: resolved.fileName }));
    return {
      ok: true,
      message: mf('{file} indirildi ve doğrulandı.', '{file} downloaded and verified.', { file: resolved.fileName }),
      path: destination,
    };
  } catch (error) {
    fs.rmSync(destination, { force: true });
    return { ok: false, message: downloadErrorMessage(error) };
  }
}

export async function installUpdate(filePath: string, logger?: LogFn): Promise<UpdateInstallResult> {
  const target = path.resolve(filePath);
  const folder = path.resolve(updateFolder());
  if (path.dirname(target).toLowerCase() !== folder.toLowerCase() || !/\.exe$/i.test(target) || !fs.existsSync(target)) {
    return {
      ok: false,
      message: m('Kurulum için doğrulanmış güncelleme dosyası bulunamadı.', 'No verified update file was found for installation.'),
      restarting: false,
    };
  }
  if (!verifiedUpdate || verifiedUpdate.path !== target) {
    return {
      ok: false,
      message: m(
        'Doğrulanmış güncelleme bu oturumda bulunamadı. Lütfen güncellemeyi yeniden indirin.',
        'The verified update was not found in this session. Please download the update again.',
      ),
      restarting: false,
    };
  }

  try {
    const stats = fs.lstatSync(target);
    const realPath = fs.realpathSync(target);
    if (!stats.isFile() || stats.isSymbolicLink() || realPath !== verifiedUpdate.realPath) {
      throw new Error(m('İndirilen dosya değiştirilmiş.', 'The downloaded file was modified.'));
    }
    const actual = crypto.createHash('sha512').update(fs.readFileSync(realPath)).digest('hex');
    if (actual !== verifiedUpdate.sha512) {
      throw new Error(m('İndirilen dosyanın özeti değişti.', 'The downloaded file hash changed.'));
    }
  } catch (error) {
    verifiedUpdate = null;
    return {
      ok: false,
      message: mf('Kurulum engellendi: {message}', 'Installation blocked: {message}', { message: (error as Error).message }),
      restarting: false,
    };
  }

  if (isPortable()) {
    shell.showItemInFolder(target);
    return {
      ok: true,
      message: m(
        'Portable sürümde dosya değiştirilemez. İndirilen exe’nin üzerine kopyalayıp uygulamayı yeniden başlatın.',
        'In portable mode the file cannot be replaced. Copy the downloaded exe over the old one and restart the app.',
      ),
      restarting: false,
    };
  }

  try {
    logger?.(mf('Güncelleme kurulumu başlatılıyor: {file}', 'Starting update installer: {file}', { file: target }));
    // --force-run: NSIS, sessiz kurulum bitince uygulamayı kendisi yeniden başlatır.
    // Uygulama 1,5 sn içinde kapanır; böylece kurucu dosyaları değiştirebilir.
    const child = spawn(target, ['/S', '--updated', '--force-run'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    child.unref();
    verifiedUpdate = null;
    const timer = setTimeout(() => app.exit(0), 1500);
    timer.unref();
    return {
      ok: true,
      message: m(
        'Kurulum başlatıldı. Uygulama güncellendikten sonra yeniden başlayacak...',
        'Installation started. The app will restart after the update...',
      ),
      restarting: true,
    };
  } catch (error) {
    return {
      ok: false,
      message: mf('Kurulum başlatılamadı: {message}', 'Installation could not be started: {message}', {
        message: (error as Error).message,
      }),
      restarting: false,
    };
  }
}
