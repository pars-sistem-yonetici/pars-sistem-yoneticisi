import type { PackageSource } from './types';

// Uygulamanın kendi güncellemelerini aldığı varsayılan HTTPS kaynağı.
// Yeni kurulumlarda Ayarlar → Güncelleme kaynağı bu değerle başlar.
export const DEFAULT_UPDATE_SOURCE = 'https://pars-sistem-yonetici.github.io/pars-sistem-yoneticisi/downloads';

/**
 * Güncellemeler sekmesinde listelenen ve uygulama içinden güncellenebilen kaynaklar.
 * Diğer paket yöneticileri (uv, bun, dotnet, psgallery) yalnızca arama/listeleme
 * içindir; güncelleme kuyruğu bu kaynakları kabul etmez.
 */
export const UPDATABLE_SOURCES: readonly PackageSource[] = ['winget', 'choco', 'npm', 'scoop', 'pip', 'dotnet', 'psgallery'];

/** Ayarlar ve alt menüde kullanılan resmi bağlantılar. */
export const APP_LINKS = {
  github: 'https://github.com/pars-sistem-yonetici/pars-sistem-yoneticisi',
  website: 'https://pars-sistem-yonetici.github.io/pars-sistem-yoneticisi/',
  coffee: 'https://buymeacoffee.com/parssistemyonetici',
  license: 'https://github.com/pars-sistem-yonetici/pars-sistem-yoneticisi/blob/main/LICENSE',
} as const;
