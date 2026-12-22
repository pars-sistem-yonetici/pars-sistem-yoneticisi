import fs from 'fs';
import path from 'path';
import { m } from '../i18n-main';

/**
 * Disk temizleme kural kataloğu. Her kural yalnızca veri tanımlar; boyut
 * hesaplama, güvenlik kontrolleri ve silme işlemi disk servisinde yürür.
 * Yeni bir temizlik alanı eklemek için bu listeye bir kayıt eklemek yeterlidir.
 */
export interface CleanupContext {
  home: string;
  local: string;
  windows: string;
  programData: string;
  temp: string;
  explorer: string;
}

export interface CleanupRule {
  key: string;
  name: string;
  description: string;
  /** Temizlenecek klasörler; klasörün kendisi değil içeriği silinir. */
  dirs?: (ctx: CleanupContext) => string[];
  /** Glob ile eşleşen dosyalar (ör. thumbcache_*.db). */
  files?: (ctx: CleanupContext) => string[];
  /** Klasör yerine özel işlem: 'flushdns' veya 'recycle'. */
  action?: 'flushdns' | 'recycle';
  needsAdmin: boolean;
}

function env(name: string, fallback: string): string {
  return process.env[name] || fallback;
}

export function cleanupContext(): CleanupContext {
  const home = env('USERPROFILE', 'C:\\Users\\user');
  const local = env('LOCALAPPDATA', path.join(home, 'AppData', 'Local'));
  return {
    home,
    local,
    windows: env('WINDIR', 'C:\\Windows'),
    programData: env('PROGRAMDATA', 'C:\\ProgramData'),
    temp: env('TEMP', path.join(local, 'Temp')),
    explorer: path.join(local, 'Microsoft', 'Windows', 'Explorer'),
  };
}

/** Yalnızca gerçek alt klasörleri döner; sembolik bağlantıları asla izlemez. */
function childDirs(root: string): string[] {
  try {
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
      .map((entry) => path.join(root, entry.name));
  } catch {
    return [];
  }
}

/**
 * Edge/Chrome profillerinin yalnızca cache alt klasörleri ile Firefox cache2
 * klasörleri. Profil köklerinin kendisi hiçbir zaman hedefe eklenmez.
 */
function browserCacheDirs(local: string): string[] {
  const roots: string[] = [];
  for (const userData of [path.join(local, 'Microsoft', 'Edge', 'User Data'), path.join(local, 'Google', 'Chrome', 'User Data')]) {
    for (const profile of childDirs(userData)) {
      for (const cache of ['Cache', 'Code Cache', 'GPUCache']) {
        const candidate = path.join(profile, cache);
        if (fs.existsSync(candidate)) roots.push(candidate);
      }
    }
  }
  const firefox = path.join(local, 'Mozilla', 'Firefox', 'Profiles');
  for (const profile of childDirs(firefox)) {
    const candidate = path.join(profile, 'cache2');
    if (fs.existsSync(candidate)) roots.push(candidate);
  }
  return roots;
}

/** Yalnızca yeniden indirilebilir paket önbellekleri; proje/node_modules değil. */
function developerCacheDirs(local: string, home: string): string[] {
  return [
    path.join(local, 'npm-cache'),
    path.join(local, 'npm', 'cache'),
    path.join(home, '.nuget', 'packages'),
    path.join(local, 'pip', 'Cache'),
  ];
}

export const CLEANUP_RULES: CleanupRule[] = [
  {
    key: 'user_temp',
    name: m('Kullanıcı Geçici Dosyaları', 'User Temporary Files'),
    description: m('Uygulamaların oluşturduğu geçici dosyalar (%TEMP%).', 'Temporary files created by applications (%TEMP%).'),
    dirs: (ctx) => [ctx.temp],
    needsAdmin: false,
  },
  {
    key: 'windows_temp',
    name: m('Windows Geçici Dosyaları', 'Windows Temporary Files'),
    description: m(
      'Sistem genelindeki geçici dosyalar; bazıları açık uygulamalarca kullanılabilir.',
      'System-wide temporary files; some may be in use by open applications.',
    ),
    dirs: (ctx) => [path.join(ctx.windows, 'Temp')],
    needsAdmin: true,
  },
  {
    key: 'thumbnails',
    name: m('Küçük Resim Önbelleği', 'Thumbnail Cache'),
    description: m(
      'Gezginin küçük resim/simge veritabanları; gerektiğinde yeniden oluşturulur.',
      'Explorer thumbnail/icon databases; recreated as needed.',
    ),
    files: (ctx) => [path.join(ctx.explorer, 'thumbcache_*.db'), path.join(ctx.explorer, 'iconcache_*.db')],
    needsAdmin: false,
  },
  {
    key: 'windows_update',
    name: m('Windows Update İndirmeleri', 'Windows Update Downloads'),
    description: m(
      'İndirilen güncelleme kurulum dosyaları; gerekirse yeniden indirilir.',
      'Downloaded update installation files; can be downloaded again if needed.',
    ),
    dirs: (ctx) => [path.join(ctx.windows, 'SoftwareDistribution', 'Download')],
    needsAdmin: true,
  },
  {
    key: 'error_reports',
    name: m('Hata Raporları', 'Error Reports'),
    description: m('Windows Error Reporting kuyruğu ve arşivi.', 'Windows Error Reporting queue and archive.'),
    dirs: (ctx) => [
      path.join(ctx.local, 'Microsoft', 'Windows', 'WER', 'ReportQueue'),
      path.join(ctx.local, 'Microsoft', 'Windows', 'WER', 'ReportArchive'),
      path.join(ctx.programData, 'Microsoft', 'Windows', 'WER', 'ReportQueue'),
      path.join(ctx.programData, 'Microsoft', 'Windows', 'WER', 'ReportArchive'),
    ],
    needsAdmin: false,
  },
  {
    key: 'internet_cache',
    name: m('İnternet Önbelleği', 'Internet Cache'),
    description: m('WinINet geçici internet dosyaları.', 'WinINet temporary internet files.'),
    dirs: (ctx) => [path.join(ctx.local, 'Microsoft', 'Windows', 'INetCache')],
    needsAdmin: false,
  },
  {
    key: 'delivery_optimization',
    name: m('Delivery Optimization Önbelleği', 'Delivery Optimization Cache'),
    description: m(
      'Windows Update eşler arası indirme önbelleği; gerektiğinde yeniden indirilir.',
      'Windows Update peer-to-peer download cache; can be downloaded again if needed.',
    ),
    dirs: (ctx) => [
      path.join(ctx.local, 'Microsoft', 'Windows', 'DeliveryOptimization'),
      path.join(ctx.windows, 'SoftwareDistribution', 'DeliveryOptimization'),
    ],
    needsAdmin: true,
  },
  {
    key: 'browser_cache',
    name: m('Tarayıcı Önbellekleri', 'Browser Caches'),
    description: m(
      'Yalnızca Edge/Chrome Cache, Code Cache, GPUCache ve Firefox cache2 klasörleri. Çerez, geçmiş ve parolalara dokunulmaz.',
      'Only Edge/Chrome Cache, Code Cache, GPUCache and Firefox cache2 folders. Cookies, history and passwords are untouched.',
    ),
    dirs: (ctx) => browserCacheDirs(ctx.local),
    needsAdmin: false,
  },
  {
    key: 'developer_cache',
    name: m('Geliştirici Paket Önbellekleri', 'Developer Package Caches'),
    description: m(
      'npm, NuGet ve pip önbellekleri. Paketler gerektiğinde yeniden indirilir; proje klasörleri dahil edilmez.',
      'npm, NuGet and pip caches. Packages can be downloaded again if needed; project folders are not included.',
    ),
    dirs: (ctx) => developerCacheDirs(ctx.local, ctx.home),
    needsAdmin: false,
  },
  {
    key: 'winget_cache',
    name: m('winget Kurulum Önbelleği', 'winget Installer Cache'),
    description: m(
      'winget’in yeniden indirilebilir geçici kurulum dosyaları. Kullanımda olan dosyalar atlanır; Links ve Packages klasörlerine dokunulmaz.',
      'Re-downloadable temporary winget installer files. Files in use are skipped; Links and Packages folders are untouched.',
    ),
    dirs: (ctx) => [path.join(ctx.temp, 'WinGet', 'cache'), path.join(ctx.local, 'Microsoft', 'WinGet', 'Cache')],
    needsAdmin: false,
  },
  {
    key: 'dns',
    name: m('DNS Önbelleği', 'DNS Cache'),
    description: m(
      'Çözülmüş alan adı kayıtlarını temizler (ipconfig /flushdns).',
      'Clears resolved domain name records (ipconfig /flushdns).',
    ),
    action: 'flushdns',
    needsAdmin: false,
  },
  {
    key: 'recycle',
    name: m('Geri Dönüşüm Kutusu', 'Recycle Bin'),
    description: m('Silinmiş dosyaları kalıcı olarak kaldırır. GERİ ALINAMAZ!', 'Permanently removes deleted files. CANNOT BE UNDONE!'),
    action: 'recycle',
    needsAdmin: false,
  },
];
