import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { categoryIcon, Glyph, UiIcon } from './uiIcons';
import { Avatar } from './components/Avatar';
import { ConfirmDialog, type ConfirmState } from './components/ConfirmDialog';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Meter } from './components/Meter';
import { Toggle } from './components/Toggle';
import { sizeText } from './lib/format';
import { buildHealthSnapshot, readHealthHistory, saveHealthSnapshot, type HealthSnapshot } from './lib/health';
import { PowerTab } from './tabs/PowerTab';
import { ProcessesTab } from './tabs/ProcessesTab';
import { DebuggingTab } from './tabs/DebuggingTab';
import { CATALOG, CATEGORIES, KITS, favicon, kitItems, recKey, type RecommendedSoftware } from '../shared/catalog';
import { catalogText } from '../shared/catalogI18n';
import { APP_LINKS, DEFAULT_UPDATE_SOURCE, UPDATABLE_SOURCES } from '../shared/constants';
import { translate, translateFormat, translateMalwareDetail, translateMalwareTitle } from '../shared/i18n';
import { REG_SCAN_SCOPES } from '../shared/types';
import type {
  AccentColor,
  AppApi,
  AppUpdateInfo,
  AutorunItem,
  AutorunScanResult,
  BloatwareItem,
  CleanTarget,
  ContextMenuStatus,
  ContextMenuStyle,
  DnsBenchmarkResult,
  DnsCurrentResult,
  DnsProvider,
  DnsProviderId,
  DiskAnalysisResult,
  DiskTreeNode,
  DriverScanResult,
  DuplicateGroup,
  FirewallRule,
  FileScanResult,
  PackageBackupEntry,
  PackageBackupOverview,
  PrivacyTweak,
  RepairKind,
  RepairResult,
  ShellExtensionActionResult,
  ShellExtensionItem,
  InstalledApp,
  InstallProgress,
  IgnoredUpdateRule,
  Language,
  Leftover,
  LeftoverProgress,
  LogEntry,
  MalwareActionResult,
  MalwareEngine,
  MalwareQuarantineItem,
  MalwareScanProgress,
  MalwareScanResult,
  MalwareSeverity,
  MalwareTarget,
  ManagedPolicyFile,
  ManagedPolicyFixId,
  OptimizationProfile,
  Package,
  PackageDetails,
  PackageManagerStatus,
  PackageSource,
  PendingRestart,
  Prerequisite,
  ProfileApplyResult,
  ProfileId,
  RegIssue,
  RegRisk,
  RegScanScope,
  RegStats,
  ScheduleKind,
  ScheduleTask,
  Settings,
  StartupItem,
  StartupTiming,
  SystemSnapshot,
  SystemTweak,
  TabId,
  Theme,
  TweakActionResult,
  TweakCategory,
  UpdateDownloadResult,
  UpdateProgress,
  WingetPin,
  ProcessInfo,
  PowerPlan,
  CrashReport,
} from '../shared/types';

const api: AppApi = window.api;
/** Platform yetenekleri preload Ã¼zerinden gelir. */
const CAPABILITIES = api.capabilities();
const ALLOWED_SOURCES: Array<'all' | PackageSource> = ['all', ...CAPABILITIES.packageSources];
/** GÃ¼ncellemeler sekmesi yalnÄ±zca uygulama iÃ§inden gÃ¼ncellenebilen kaynaklarÄ± gÃ¶sterir. */
const UPDATE_DOCK_SOURCES: Array<'all' | PackageSource> = [
  'all',
  ...CAPABILITIES.packageSources.filter((source) => UPDATABLE_SOURCES.includes(source)),
];

type Tab = TabId;

const REG_SCOPE_LABELS: Record<RegScanScope, string> = {
  uninstall: 'Uninstall girdileri',
  'app-paths': 'App Paths',
  'com-shell': 'COM / Shell',
  'com-hijack': 'COM geÃ§ersiz kÄ±lma',
  'file-assoc': 'Dosya iliÅŸkilendirme',
  service: 'Hizmet yollarÄ±',
  'shared-dll': 'SharedDLLs',
  font: 'YazÄ± tipleri',
  odbc: 'ODBC',
};

const REG_RISK_LABELS: Record<RegRisk, string> = {
  info: 'Bilgi',
  warning: 'UyarÄ±',
  critical: 'Kritik',
};

const SCHEDULE_INFO: Record<ScheduleKind, { description: string; icon: string }> = {
  'weekly-full': {
    description: 'Her hafta belirlenen gÃ¼nde kapsamlÄ± temizlik (Windows Update indirmeleri hariÃ§).',
    icon: 'CalendarClock',
  },
  'daily-light': { description: 'Her gÃ¼n geÃ§ici dosyalar, Ã¶nbellekler ve DNS temizliÄŸi.', icon: 'CalendarClock' },
  'monthly-deep': { description: 'Ayda bir kez Windows Update indirmeleri dahil derin temizlik.', icon: 'CalendarClock' },
  custom: { description: 'BelirlediÄŸiniz aralÄ±kla tekrarlanan Ã¶zel temizlik.', icon: 'CalendarClock' },
  'update-check': {
    description: 'Belirtilen saatte tÃ¼m kaynaklarda gÃ¼ncelleme taramasÄ± yapar; kurulum iÃ§in ayrÄ±ca onay gerekir.',
    icon: 'RefreshCw',
  },
  'package-backup': {
    description: 'Belirtilen gÃ¼nde winget paket listesini yedekler; eski yedekler saklama sÄ±nÄ±rÄ±na gÃ¶re azaltÄ±lÄ±r.',
    icon: 'CalendarClock',
  },
};

const ALL_MALWARE_ENGINES: Array<{ id: MalwareEngine; label: string }> = [
  { id: 'signatures', label: 'Ä°mzalar' },
  { id: 'heuristics', label: 'Sezgisel analiz' },
  { id: 'scripts', label: 'Betik analizi' },
  { id: 'integrity', label: 'Sistem bÃ¼tÃ¼nlÃ¼ÄŸÃ¼' },
  { id: 'persistence', label: 'KalÄ±cÄ±lÄ±k taramasÄ±' },
  { id: 'defender', label: 'Defender korumasÄ±' },
  { id: 'hosts', label: 'HOSTS ve DNS' },
  { id: 'browser', label: 'TarayÄ±cÄ± eklentileri' },
];
/** Defender yalnÄ±zca Windows'ta vardÄ±r; motor listesi buna gÃ¶re filtrelenir. */
const MALWARE_ENGINES = ALL_MALWARE_ENGINES.filter((engine) => CAPABILITIES.malwareEngines.includes(engine.id));

/** Aksan renkleri: aÃ§Ä±k ve koyu tema iÃ§in ayrÄ± paletler. */
const ACCENTS: Record<
  AccentColor,
  {
    light: { accent: string; rgb: string; active: string; text: string; from: string; to: string };
    dark: { accent: string; rgb: string; active: string; text: string; from: string; to: string };
  }
> = {
  amber: {
    light: { accent: '#9a6700', rgb: '154, 103, 0', active: '#7a5200', text: '#ffffff', from: '#c8952f', to: '#9a6700' },
    dark: { accent: '#e6b450', rgb: '230, 180, 80', active: '#f7d183', text: '#1a1205', from: '#e6b450', to: '#b9882f' },
  },
  blue: {
    light: { accent: '#1d4ed8', rgb: '29, 78, 216', active: '#1e40af', text: '#ffffff', from: '#3b82f6', to: '#1d4ed8' },
    dark: { accent: '#60a5fa', rgb: '96, 165, 250', active: '#bfdbfe', text: '#0b1220', from: '#60a5fa', to: '#2563eb' },
  },
  green: {
    light: { accent: '#15803d', rgb: '21, 128, 61', active: '#166534', text: '#ffffff', from: '#22c55e', to: '#15803d' },
    dark: { accent: '#4ade80', rgb: '74, 222, 128', active: '#bbf7d0', text: '#052e16', from: '#4ade80', to: '#16a34a' },
  },
  violet: {
    light: { accent: '#6d28d9', rgb: '109, 40, 217', active: '#5b21b6', text: '#ffffff', from: '#8b5cf6', to: '#6d28d9' },
    dark: { accent: '#a78bfa', rgb: '167, 139, 250', active: '#ddd6fe', text: '#120a2a', from: '#a78bfa', to: '#7c3aed' },
  },
  rose: {
    light: { accent: '#be123c', rgb: '190, 18, 60', active: '#9f1239', text: '#ffffff', from: '#f43f5e', to: '#be123c' },
    dark: { accent: '#fb7185', rgb: '251, 113, 133', active: '#fecdd3', text: '#2a0710', from: '#fb7185', to: '#e11d48' },
  },
};
const ACCENT_LABELS: Record<AccentColor, string> = { amber: 'Amber', blue: 'Mavi', green: 'YeÅŸil', violet: 'Mor', rose: 'GÃ¼l' };

const MALWARE_SEVERITY_FILTERS: Array<{ id: 'all' | MalwareSeverity; label: string }> = [
  { id: 'all', label: 'TÃ¼mÃ¼' },
  { id: 'critical', label: 'KRÄ°TÄ°K' },
  { id: 'medium', label: 'ORTA' },
  { id: 'low', label: 'DÃ¼ÅŸÃ¼k' },
  { id: 'info', label: 'Bilgi' },
];

const TWEAK_CATEGORY_META: Record<TweakCategory, { label: string; icon: string; description: string }> = {
  network: { label: 'AÄŸ & Gecikme', icon: 'Globe', description: 'TCP, NIC, DNS Ã¶nbelleÄŸi ve eski protokol ayarlarÄ±.' },
  performance: {
    label: 'Sistem & Performans',
    icon: 'Zap',
    description: 'GÃ¼Ã§ planÄ±, dosya sistemi, gÃ¶rsel efektler ve arka plan yÃ¼kÃ¼.',
  },
  interface: { label: 'ArayÃ¼z & Deneyim', icon: 'Palette', description: 'GÃ¶rev Ã§ubuÄŸu, Gezgin, tema ve gÃ¶rÃ¼nÃ¼rlÃ¼k ayarlarÄ±.' },
  privacy: { label: 'Gizlilik & Telemetri', icon: 'Lock', description: 'TanÄ±lama, reklam kimliÄŸi, konum ve yapay zekÃ¢ Ã¶zellikleri.' },
  services: {
    label: 'Servis YÃ¶netimi',
    icon: 'Settings',
    description: 'Gereksiz Windows hizmetleri; Ã¶zgÃ¼n baÅŸlangÄ±Ã§ tÃ¼rÃ¼ saklanÄ±r.',
  },
};

interface RepairAction {
  id: RepairKind;
  icon: string;
  title: string;
  detail: string;
  readOnly?: boolean;
  backup?: boolean;
  rebootRequired?: boolean;
  danger?: boolean;
  confirm?: string;
  warning?: string;
}

const REPAIR_GROUPS: Array<{ title: string; description: string; actions: RepairAction[] }> = [
  {
    title: 'Temel onarÄ±mlar',
    description:
      'Windows yerleÅŸik onarÄ±m komutlarÄ± ve tek tÄ±kla sÄ±ralÄ± akÄ±ÅŸ. Uzun sÃ¼rebilir; iÅŸlem sÄ±rasÄ±nda bilgisayarÄ± kapatmayÄ±n.',
    actions: [
      {
        id: 'sfc',
        icon: 'ScanSearch',
        title: 'Sistem dosyasÄ± denetimi',
        detail: 'sfc /scannow â€” bozuk Windows sistem dosyalarÄ±nÄ± tarar ve onarÄ±r.',
      },
      {
        id: 'dism',
        icon: 'Hammer',
        title: 'Windows gÃ¶rÃ¼ntÃ¼sÃ¼ onarÄ±mÄ±',
        detail: 'DISM /RestoreHealth â€” bileÅŸen deposunu Windows Update ile onarÄ±r.',
      },
      {
        id: 'restore-point',
        icon: 'RotateCcwClock',
        title: 'Geri yÃ¼kleme noktasÄ±',
        detail: 'Checkpoint-Computer â€” deÄŸiÅŸiklik Ã¶ncesinde geri dÃ¶nÃ¼ÅŸ noktasÄ± oluÅŸturur.',
      },
      {
        id: 'full-sequence',
        icon: 'Zap',
        title: 'Tek tÄ±kla sÄ±ralÄ± onarÄ±m',
        backup: true,
        detail:
          'Geri yÃ¼kleme noktasÄ± â†’ DISM /RestoreHealth â†’ sfc /scannow â†’ sfc /verifyonly. Bir adÄ±m baÅŸarÄ±sÄ±z olursa devam edilmez.',
        confirm:
          'Ã–nce geri yÃ¼kleme noktasÄ± oluÅŸturulacak; oluÅŸturulamazsa hiÃ§bir deÄŸiÅŸiklik yapÄ±lmayacak. ArdÄ±ndan DISM, SFC ve doÄŸrulama sÄ±rayla Ã§alÄ±ÅŸacak. Devam edilsin mi?',
      },
    ],
  },
  {
    title: 'Salt okunur tanÄ±lama',
    description: 'YalnÄ±zca rapor Ã¼retir; sistem dosyasÄ±, kayÄ±t defteri veya hizmet deÄŸiÅŸtirmez. Onay dÄ±ÅŸÄ±nda ek iÅŸlem gerekmez.',
    actions: [
      {
        id: 'dism-check',
        icon: 'Search',
        title: 'DISM hÄ±zlÄ± durum kontrolÃ¼',
        detail: 'DISM /CheckHealth â€” gÃ¶rÃ¼ntÃ¼nÃ¼n bozuk bayraklÄ± olup olmadÄ±ÄŸÄ±nÄ± saniyeler iÃ§inde bildirir.',
        readOnly: true,
      },
      {
        id: 'dism-scan',
        icon: 'Microscope',
        title: 'DISM bileÅŸen deposu taramasÄ±',
        detail: 'DISM /ScanHealth â€” bileÅŸen deposunu tarar, onarmaz; birkaÃ§ dakika sÃ¼rebilir.',
        readOnly: true,
      },
      {
        id: 'dism-analyze',
        icon: 'PieChart',
        title: 'BileÅŸen deposu analizi',
        detail: 'DISM /AnalyzeComponentStore â€” WinSxS boyutunu ve temizlenebilecek paketleri gÃ¶sterir.',
        readOnly: true,
      },
      {
        id: 'sfc-verify',
        icon: 'Stethoscope',
        title: 'Sistem dosyasÄ± doÄŸrulamasÄ±',
        detail: 'sfc /verifyonly â€” dosyalarÄ± tarar, dÃ¼zeltmeden rapor verir.',
        readOnly: true,
      },
      {
        id: 'chkdsk-scan',
        icon: 'HardDrive',
        title: 'Disk Ã§evrimiÃ§i taramasÄ±',
        detail: 'chkdsk <sistem sÃ¼rÃ¼cÃ¼sÃ¼> /scan â€” sistem aÃ§Ä±kken gÃ¼venli tarama; /f ve /r kullanÄ±lmaz.',
        readOnly: true,
      },
    ],
  },
  {
    title: 'Windows Update ve aÄŸ',
    description: 'Servisler durdurulup klasÃ¶rler ".old" adÄ±yla korunur; kayÄ±t defteri yedeÄŸi alÄ±namazsa deÄŸiÅŸiklik yapÄ±lmaz.',
    actions: [
      {
        id: 'update-reset',
        icon: 'ArrowUp',
        title: 'Windows Update bileÅŸenlerini sÄ±fÄ±rla',
        detail:
          'wuauserv, cryptsvc, bits, msiserver durdurulur; SoftwareDistribution ve catroot2 silinmez, ".old" olarak yeniden adlandÄ±rÄ±lÄ±r.',
        backup: true,
        rebootRequired: true,
      },
      {
        id: 'network-reset',
        icon: 'Globe',
        title: 'AÄŸ yÄ±ÄŸÄ±nÄ±nÄ± sÄ±fÄ±rla',
        detail: 'netsh winsock reset, netsh int ip reset, ipconfig /flushdns ve /registerdns. BaÄŸlantÄ± geÃ§ici olarak kesilebilir.',
        backup: true,
        rebootRequired: true,
      },
    ],
  },
  {
    title: 'BakÄ±m onarÄ±mlarÄ±',
    description: 'Ã–nbellek ve kuyruk temizliÄŸi. Yedek zorunlu olan iÅŸlemlerde yedek baÅŸarÄ±sÄ±zsa temizlik yapÄ±lmaz.',
    actions: [
      {
        id: 'component-cleanup',
        icon: 'Boxes',
        title: 'BileÅŸen deposu temizliÄŸi',
        detail:
          'DISM /StartComponentCleanup â€” eski bileÅŸenleri kaldÄ±rÄ±r. /ResetBase kullanÄ±lmaz; gÃ¼ncellemeler kaldÄ±rÄ±labilir kalÄ±r.',
        backup: true,
      },
      {
        id: 'store-cache',
        icon: 'ShoppingBag',
        title: 'Store Ã¶nbelleÄŸini sÄ±fÄ±rla',
        detail: 'wsreset.exe â€” Microsoft Store Ã¶nbelleÄŸini temizler; yeniden oturum aÃ§ma isteyebilir.',
      },
      {
        id: 'search-index',
        icon: 'Search',
        title: 'Windows Search dizinini yeniden oluÅŸtur',
        detail: 'WSearch durdurulur, dizin sÄ±fÄ±rlanÄ±r ve servis yeniden baÅŸlatÄ±lÄ±r. Yeniden indeksleme birkaÃ§ dakika sÃ¼rer.',
        backup: true,
      },
      {
        id: 'print-spooler',
        icon: 'Printer',
        title: 'YazÄ±cÄ± kuyruÄŸunu temizle',
        detail: 'Spooler durdurulur, bekleyen yazdÄ±rma dosyalarÄ± Ã¶nce yedeklenip sonra silinir; servis yeniden baÅŸlatÄ±lÄ±r.',
        backup: true,
      },
    ],
  },
  {
    title: 'GeliÅŸmiÅŸ onarÄ±mlar',
    description:
      'SÃ¼rÃ¼cÃ¼, sayaÃ§, zaman ve Ã¶nyÃ¼kleme ayarlarÄ±. DeÄŸiÅŸtirilen her deÄŸer iÃ§in .reg, JSON, ACL veya BCD yedeÄŸi zorunludur.',
    actions: [
      {
        id: 'nic-latency',
        icon: 'Wifi',
        title: 'NIC dÃ¼ÅŸÃ¼k gecikme ayarlarÄ±',
        detail:
          'Etkin aÄŸ baÄŸdaÅŸtÄ±rÄ±cÄ±larÄ±nda kesme moderasasyonu, akÄ±ÅŸ kontrolÃ¼ ve gÃ¼Ã§ tasarrufu Ã¶zelliklerini kapatÄ±r; Ã¶zgÃ¼n deÄŸerler JSONâ€™a kaydedilir.',
        backup: true,
        rebootRequired: true,
      },
      {
        id: 'nic-latency-revert',
        icon: 'Undo2',
        title: 'NIC ayarlarÄ±nÄ± geri yÃ¼kle',
        detail: 'Son NIC dÃ¼ÅŸÃ¼k gecikme Ã§alÄ±ÅŸtÄ±rmasÄ±nda kaydedilen Ã¶zgÃ¼n sÃ¼rÃ¼cÃ¼ deÄŸerlerini geri yazar.',
        backup: true,
        rebootRequired: true,
      },
      {
        id: 'prefetch-cleanup',
        icon: 'Mop',
        title: 'Prefetch Ã¶nbelleÄŸi temizliÄŸi',
        detail: 'C:\\Windows\\Prefetch iÃ§indeki .pf dosyalarÄ± Ã¶nce yedeklenir, doÄŸrulanÄ±r ve sonra silinir.',
        backup: true,
      },
      {
        id: 'counters-wmi',
        icon: 'TrendingUp',
        title: 'Performans sayaÃ§larÄ± / WMI',
        detail: 'WMI deposunu yedekler, lodctr /R ve winmgmt /resyncperf ile performans sayaÃ§larÄ±nÄ± yeniden kaydeder.',
        backup: true,
      },
      {
        id: 'installer-perms',
        icon: 'KeyRound',
        title: 'Installer 2502/2503 yetki onarÄ±mÄ±',
        detail: 'C:\\Windows\\Temp ve Installer klasÃ¶rlerine yÃ¶netici tam yetkisi verir; Ã¶zgÃ¼n ACLâ€™ler icacls /save ile yedeklenir.',
        backup: true,
      },
      {
        id: 'time-sync',
        icon: 'Clock',
        title: 'NTP zaman senkronizasyonu',
        detail: 'W32Time ayarlarÄ±nÄ± yedekler ve w32tm /resync /force ile saati NTP sunucusuna senkronize eder.',
        backup: true,
      },
      {
        id: 'safe-mode-status',
        icon: 'Search',
        title: 'GÃ¼venli Mod durumunu sorgula',
        detail:
          'bcdedit /enum {current} komutuyla sonraki aÃ§Ä±lÄ±ÅŸÄ±n GÃ¼venli Modâ€™a ayarlÄ± olup olmadÄ±ÄŸÄ±nÄ± salt okunur bildirir.',
        readOnly: true,
      },
      {
        id: 'safe-mode-on',
        icon: 'LifeBuoy',
        title: 'GÃ¼venli Modâ€™u etkinleÅŸtir',
        detail: 'BCD yedeÄŸi alÄ±ndÄ±ktan sonra bcdedit /set {current} safeboot minimal uygulanÄ±r; sonraki aÃ§Ä±lÄ±ÅŸ GÃ¼venli Modâ€™dur.',
        backup: true,
        rebootRequired: true,
      },
      {
        id: 'safe-mode-off',
        icon: 'Check',
        title: 'GÃ¼venli Modâ€™u kaldÄ±r',
        detail: 'BCD yedeÄŸi alÄ±ndÄ±ktan sonra bcdedit /deletevalue {current} safeboot ile normal aÃ§Ä±lÄ±ÅŸ geri yÃ¼klenir.',
        backup: true,
        rebootRequired: true,
      },
    ],
  },
];

const WINRE_COMMANDS = [
  'chkdsk C: /f /r',
  'bootrec /scanos',
  'bootrec /fixmbr',
  'bootrec /rebuildbcd',
  'bcdboot C:\\Windows /l tr-TR',
].join('\n');

const BCD_ACTION: RepairAction = {
  id: 'bcd-backup',
  icon: 'Save',
  title: 'BCD yedeÄŸi al',
  backup: true,
  detail: 'bcdedit /export ile Ã¶nyÃ¼kleme yapÄ±landÄ±rmasÄ±nÄ± yedekler. GeliÅŸmiÅŸ baÅŸlatmada komut uygulamadan Ã¶nce bunu kullanÄ±n.',
};

const RESTART_ACTION: RepairAction = {
  id: 'advanced-restart',
  icon: 'RotateCw',
  title: 'GeliÅŸmiÅŸ baÅŸlatmaya yeniden baÅŸlat',
  backup: true,
  danger: true,
  rebootRequired: true,
  detail: 'shutdown /r /o ile Windows Kurtarma OrtamÄ±â€™na yeniden baÅŸlatÄ±r. Ã–nce BCD yedeÄŸi alÄ±nÄ±r.',
  confirm:
    'Bilgisayar 10 saniye iÃ§inde GeliÅŸmiÅŸ baÅŸlatma seÃ§enekleriyle yeniden baÅŸlayacak. KaydedilmemiÅŸ iÅŸler kapanacak; Ã¶nce BCD yedeÄŸi alÄ±nacak. Devam edilsin mi?',
  warning: 'Bu iÅŸlem oturumu kapatÄ±r. TÃ¼m dosyalarÄ±nÄ±zÄ± kaydettiÄŸinizden emin olun.',
};

interface Toast {
  id: string;
  kind: 'ok' | 'error' | 'info';
  text: string;
  timestamp: number;
  dismissible?: boolean;
  action?: { label: string; onClick: () => void };
}

interface UndoEntry {
  id: string;
  timestamp: number;
  title: string;
  description: string;
  onUndo: () => void | Promise<void>;
  expiresAt: number;
}

interface NotificationEntry {
  id: string;
  kind: 'ok' | 'error' | 'info';
  text: string;
  timestamp: number;
  read: boolean;
}

interface LeftoverTarget {
  label: string;
  apps: InstalledApp[];
}

const TABS_ALL: Array<{ id: Tab; label: string; icon: string }> = [
  { id: 'home', label: 'Anasayfa', icon: 'House' },
  { id: 'updates', label: 'GÃ¼ncellemeler', icon: 'ArrowUp' },
  { id: 'apps', label: 'Kurulu Uygulamalar', icon: 'LayoutGrid' },
  { id: 'packages', label: 'YazÄ±lÄ±m YedeÄŸi', icon: 'Save' },
  { id: 'bloatware', label: 'Gereksiz YazÄ±lÄ±m Temizleyici', icon: 'Trash2' },
  { id: 'startup', label: 'BaÅŸlangÄ±Ã§', icon: 'Power' },
  { id: 'firewall', label: 'GÃ¼venlik DuvarÄ±', icon: 'Shield' },
  { id: 'malware', label: 'KÃ¶tÃ¼ AmaÃ§lÄ± YazÄ±lÄ±m', icon: 'Virus' },
  { id: 'disk', label: 'Disk Temizleme', icon: 'HardDrive' },
  { id: 'duplicates', label: 'Dosya TarayÄ±cÄ±', icon: 'Copy' },
  { id: 'analysis', label: 'Disk Analizi', icon: 'PieChart' },
  { id: 'repair', label: 'Sistem OnarÄ±mÄ±', icon: 'Wrench' },
  { id: 'drivers', label: 'SÃ¼rÃ¼cÃ¼ler', icon: 'Hammer' },
  { id: 'recommended', label: 'Uygulama KÃ¼tÃ¼phanesi', icon: 'Sparkles' },
  { id: 'registry', label: 'KayÄ±t Defteri', icon: 'Settings' },
  { id: 'schedule', label: 'Zamanlama', icon: 'CalendarClock' },
  { id: 'search', label: 'Uygulama Ara', icon: 'Search' },
  { id: 'autoruns', label: 'GeliÅŸmiÅŸ BaÅŸlangÄ±Ã§', icon: 'Rocket' },
  { id: 'privacy', label: 'Gizlilik AyarlarÄ±', icon: 'ScanSearch' },
  { id: 'tweaks', label: 'Sistem AyarlarÄ±', icon: 'Target' },
  { id: 'profiles', label: 'Optimizasyon Profilleri', icon: 'Zap' },
  { id: 'dns', label: 'DNS KarÅŸÄ±laÅŸtÄ±rma', icon: 'Globe' },
  { id: 'contextmenu', label: 'SaÄŸ tÄ±k menÃ¼sÃ¼', icon: 'Menu' },
  { id: 'processes', label: 'Ä°ÅŸlem YÃ¶neticisi', icon: 'Activity' },
  { id: 'power', label: 'GÃ¼Ã§ PlanÄ±', icon: 'Battery' },
  { id: 'debugging', label: 'Hata AyÄ±klama', icon: 'Bug' },
  { id: 'settings', label: 'Ayarlar', icon: 'Settings' },
];
const TABS = TABS_ALL.filter((item) => CAPABILITIES.tabs.includes(item.id));

const TAB_GROUPS_ALL: Array<{ id: string; label: string; icon: string; tabs: Tab[] }> = [
  { id: 'general', label: 'Genel', icon: 'Compass', tabs: ['search', 'recommended'] },
  { id: 'software', label: 'YazÄ±lÄ±m YÃ¶netimi', icon: 'Package', tabs: ['updates', 'apps', 'packages', 'drivers'] },
  {
    id: 'maintenance',
    label: 'Sistem BakÄ±mÄ±',
    icon: 'Wrench',
    tabs: ['disk', 'duplicates', 'analysis', 'repair', 'registry', 'bloatware', 'startup', 'schedule'],
  },
  { id: 'optimization', label: 'Optimizasyon & AÄŸ', icon: 'Zap', tabs: ['tweaks', 'profiles', 'dns'] },
  { id: 'security', label: 'GÃ¼venlik', icon: 'Shield', tabs: ['firewall', 'malware', 'autoruns', 'privacy', 'processes', 'power'] },
  // SaÄŸ tÄ±k menÃ¼sÃ¼ ve hata ayÄ±klama tek grupta: kiÅŸiselleÅŸtirme + tanÄ±lama.
  { id: 'config', label: 'YapÄ±landÄ±rma', icon: 'Settings', tabs: ['debugging', 'contextmenu'] },
];
const TAB_GROUPS = TAB_GROUPS_ALL.map((group) => ({ ...group, tabs: group.tabs.filter((id) => CAPABILITIES.tabs.includes(id)) })).filter(
  (group) => group.tabs.length > 0,
);

/** Anasayfa baÄŸÄ±msÄ±z sekmedir; hiÃ§bir gruba ait deÄŸildir. */
function groupForTab(id: Tab): string {
  if (id === 'home') return '';
  return TAB_GROUPS.find((group) => group.tabs.includes(id))?.id ?? '';
}

interface TreemapCell {
  node: DiskTreeNode;
  x: number;
  y: number;
  w: number;
  h: number;
  depth: number;
}

/** Basit, deterministik treemap: alan oranÄ±na gÃ¶re sÄ±ralÄ± ÅŸerit yerleÅŸimi. */
function treemap(nodes: DiskTreeNode[], width = 100, height = 100): TreemapCell[] {
  const visible = [...nodes].filter((node) => node.size > 0).sort((a, b) => b.size - a.size);
  const total = visible.reduce((sum, node) => sum + node.size, 0);
  if (!total) return [];
  const cells: TreemapCell[] = [];
  let cursor = 0;
  visible.forEach((node, index) => {
    const ratio = node.size / total;
    const last = index === visible.length - 1;
    const w = last ? width - cursor : width * ratio;
    if (w <= 0) return;
    cells.push({ node, x: cursor, y: 0, w, h: height, depth: 0 });
    cursor += w;
  });
  return cells;
}

interface SunburstArc {
  key: string;
  d: string;
  color: string;
  title: string;
  path: string;
}

function polarPoint(cx: number, cy: number, radius: number, angle: number): { x: number; y: number } {
  const rad = ((angle - 90) * Math.PI) / 180;
  return { x: cx + radius * Math.cos(rad), y: cy + radius * Math.sin(rad) };
}

/** Ä°ki yarÄ±Ã§ap ve aÃ§Ä± aralÄ±ÄŸÄ± iÃ§in halka dilimi (SVG path) Ã¼retir. */
function arcPath(cx: number, cy: number, inner: number, outer: number, start: number, end: number): string {
  const sweep = Math.min(359.99, Math.max(0.01, end - start));
  const p1 = polarPoint(cx, cy, outer, start);
  const p2 = polarPoint(cx, cy, outer, start + sweep);
  const p3 = polarPoint(cx, cy, inner, start + sweep);
  const p4 = polarPoint(cx, cy, inner, start);
  const large = sweep > 180 ? 1 : 0;
  return `M ${p1.x} ${p1.y} A ${outer} ${outer} 0 ${large} 1 ${p2.x} ${p2.y} L ${p3.x} ${p3.y} A ${inner} ${inner} 0 ${large} 0 ${p4.x} ${p4.y} Z`;
}

/** Disk aÄŸacÄ±ndan halkalÄ± (sunburst) dilimler Ã¼retir; her halka Ã¼st dilimin aÃ§Ä±sÄ±nÄ± bÃ¶ler. */
function sunburstArcs(nodes: DiskTreeNode[], depth: number): SunburstArc[] {
  const arcs: SunburstArc[] = [];
  const addRing = (items: DiskTreeNode[], level: number, inner: number, outer: number, start: number, span: number, hue: number) => {
    const ringTotal = items.reduce((sum, node) => sum + Math.max(0, node.size), 0) || 1;
    let cursor = start;
    items.forEach((node, index) => {
      const slice = (Math.max(0, node.size) / ringTotal) * span;
      if (slice <= 0.05) {
        cursor += slice;
        return;
      }
      const color = `hsl(${(hue + index * 17) % 360} 52% ${level === 1 ? 53 : 42}%)`;
      arcs.push({
        key: `${level}-${node.path}`,
        d: arcPath(100, 100, inner, outer, cursor, cursor + slice),
        color,
        title: `${node.name} - ${sizeText(node.size)}`,
        path: node.path,
      });
      if (level < depth && node.children.length) addRing(node.children, level + 1, outer + 2, outer + 20, cursor, slice, hue + index * 17);
      cursor += slice;
    });
  };
  addRing(nodes, 1, 34, 56, 0, 360, 28);
  return arcs;
}

function Sunburst({
  nodes,
  total,
  depth,
  onOpen,
  t,
}: {
  nodes: DiskTreeNode[];
  total: number;
  depth: number;
  onOpen: (path: string) => void;
  t: (text: string) => string;
}) {
  const arcs = useMemo(() => sunburstArcs(nodes, depth), [nodes, depth]);
  if (!arcs.length) return <p className="empty">{t('GÃ¶sterilecek klasÃ¶r yok.')}</p>;
  return (
    <svg className="sunburst" viewBox="0 0 200 200" role="img" aria-label={t('Disk kullanÄ±mÄ± gÃ¼neÅŸ patlamasÄ± grafiÄŸi')}>
      {arcs.map((arc) => (
        <path key={arc.key} d={arc.d} fill={arc.color} className="sunburst-arc" onClick={() => onOpen(arc.path)}>
          <title>{arc.title}</title>
        </path>
      ))}
      <circle cx="100" cy="100" r="32" className="sunburst-hole" />
      <text x="100" y="98" textAnchor="middle" className="sunburst-total">
        {sizeText(total)}
      </text>
      <text x="100" y="108" textAnchor="middle" className="sunburst-caption">
        {t('Toplam')}
      </text>
    </svg>
  );
}

function appKey(app: InstalledApp): string {
  return app.ident || `${app.name}|${app.publisher}`;
}

/** Kurulu kimlikleri hem dÃ¼z hem kaynaklÄ± biÃ§imde tutar; katalog recKey() ile eÅŸleÅŸir. */
function installedIdSet(list: InstalledApp[]): Set<string> {
  return new Set(list.flatMap((app) => (app.ident ? [app.ident, `winget:${app.ident}`] : [])));
}

/** Katalog adÄ±yla kurulu uygulama adÄ±nÄ± karÅŸÄ±laÅŸtÄ±rmak iÃ§in sadeleÅŸtirir ("7-Zip (x64)" â†’ "7 zip x64"). */
function catalogMatchKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function pkgKey(pkg: Package): string {
  return `${pkg.source || 'winget'}:${pkg.ident || pkg.name}`;
}

/** KÄ±sa kaynak kimliklerini arayÃ¼zde okunabilir adla gÃ¶sterir. */
function sourceLabel(source?: string): string {
  switch (source) {
    case 'choco':
      return 'Chocolatey';
    case 'npm':
      return 'npm';
    case 'scoop':
      return 'Scoop';
    case 'winget':
      return 'winget';
    default:
      return 'winget';
  }
}

function cleanExtension(value: string): string {
  const cleaned = value
    .trim()
    .replace(/^\*?\.?/, '')
    .toLowerCase();
  return /^[a-z0-9]{1,12}$/.test(cleaned) ? `.${cleaned}` : '';
}

function parseExtensions(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/[,;\s]+/)
        .map(cleanExtension)
        .filter(Boolean),
    ),
  ];
}

function localeName(code: string, lang: string): string {
  try {
    return new Intl.DisplayNames([lang === 'tr' ? 'tr' : 'en'], { type: 'language' }).of(code) || code;
  } catch {
    return code;
  }
}

/** Paket yÃ¶neticisi ve kategori filtreleri iÃ§in yatay dock seÃ§ici. */
function SourceDock({
  value,
  onChange,
  statuses,
  t,
  title,
  titleIcon,
  sources = ALLOWED_SOURCES,
  compact = false,
}: {
  value: 'all' | PackageSource;
  onChange: (source: 'all' | PackageSource) => void;
  statuses: PackageManagerStatus[];
  t: (text: string) => string;
  title: string;
  titleIcon: string;
  sources?: Array<'all' | PackageSource>;
  compact?: boolean;
}) {
  const icons: Record<'all' | PackageSource, string> = {
    all: 'SquareCheck',
    winget: 'AppWindow',
    choco: 'Package',
    npm: 'Package',
    scoop: 'Boxes',
    pip: 'Package',
    uv: 'Package',
    bun: 'Package',
    dotnet: 'AppWindow',
    psgallery: 'Boxes',
  };
  const labels: Record<'all' | PackageSource, string> = {
    all: t('TÃ¼mÃ¼'),
    winget: 'winget',
    choco: 'Chocolatey',
    npm: 'npm',
    scoop: 'Scoop',
    pip: 'pip',
    uv: 'uv',
    bun: 'Bun',
    dotnet: '.NET Tool',
    psgallery: 'PSGallery',
  };
  return (
    <div className={`dock-bar${compact ? ' dock-compact' : ''}`} role="group" aria-label={title}>
      <span className="dock-title">
        <UiIcon icon={titleIcon} />
        {title}
      </span>
      <div className="dock-items">
        {sources.map((source) => {
          const status = statuses.find((manager) => manager.source === source);
          const meta = source === 'all' ? '' : status ? (status.available ? t('kullanÄ±labilir') : t('kurulu deÄŸil')) : t('kurulu deÄŸil');
          return (
            <button
              key={source}
              type="button"
              className={`dock-btn ${value === source ? 'active' : ''}`}
              aria-pressed={value === source}
              disabled={source !== 'all' && !status?.available}
              onClick={() => onChange(source)}
              title={source === 'all' ? t('TÃ¼m kaynaklar') : `${labels[source]} Â· ${status?.version || meta}`}
            >
              <UiIcon icon={icons[source]} />
              <span className="dock-btn-label">{labels[source]}</span>
              {!compact && meta && <span className={`dock-meta ${status?.available ? 'ok' : 'warn'}`}>{meta}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function CategoryDock({
  value,
  onChange,
  categories,
  t,
  compact = false,
}: {
  value: string;
  onChange: (category: string) => void;
  categories: string[];
  t: (text: string) => string;
  compact?: boolean;
}) {
  return (
    <div className={`dock-bar${compact ? ' dock-compact' : ''}`} role="group" aria-label={t('Kategori')}>
      <span className="dock-title">
        <UiIcon icon="LayoutGrid" />
        {t('Kategori')}
      </span>
      <div className="dock-items">
        {categories.map((category) => (
          <button
            key={category}
            type="button"
            className={`dock-btn ${value === category ? 'active' : ''}`}
            aria-pressed={value === category}
            onClick={() => onChange(category)}
          >
            <UiIcon icon={categoryIcon(category)} />
            <span className="dock-btn-label">{t(category)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** GÃ¼ncelleme satÄ±rÄ± iÃ§in Ã¶nce kurulu uygulama ikonunu, sonra katalog favicon'unu kullanÄ±r. */
function updateIcon(pkg: Package, installed: InstalledApp[]): string | undefined {
  const fromInstalled = installed.find((app) => app.ident === pkg.ident)?.icon;
  if (fromInstalled) return fromInstalled;
  const source = pkg.source || 'winget';
  const catalogItem = CATALOG.find((item) => item.ident === pkg.ident && (item.source || 'winget') === source);
  return catalogItem ? favicon(catalogItem) : undefined;
}

/** Ad Ã¼zerinden kurulu uygulamanÄ±n kayÄ±t defterinden alÄ±nmÄ±ÅŸ gerÃ§ek ikonunu bulur. */
function appIconForName(name: string, installed: InstalledApp[]): string | undefined {
  const key = name.toLocaleLowerCase('tr-TR').trim();
  if (!key) return undefined;
  return installed.find((app) => app.name.toLocaleLowerCase('tr-TR').trim() === key)?.icon;
}

export default function App() {
  const [tab, setTab] = useState<Tab>('home');
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [contextMenu, setContextMenu] = useState<ContextMenuStatus | null>(null);
  const [shellExtensions, setShellExtensions] = useState<ShellExtensionItem[]>([]);
  const [shellExtensionBusy, setShellExtensionBusy] = useState<string | null>(null);
  const [managedFixes, setManagedFixes] = useState<ManagedPolicyFile[]>([]);
  const [closePrompt, setClosePrompt] = useState(false);
  const [rememberClose, setRememberClose] = useState(false);
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfo | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null);
  const [updateDownloading, setUpdateDownloading] = useState(false);
  const [downloadedUpdate, setDownloadedUpdate] = useState<UpdateDownloadResult | null>(null);
  const [updateSourceInput, setUpdateSourceInput] = useState('');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [notificationHistory, setNotificationHistory] = useState<NotificationEntry[]>([]);
  const [showNotificationHistory, setShowNotificationHistory] = useState(false);
  const undoRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const [maximized, setMaximized] = useState(false);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [backupPath, setBackupPath] = useState('');
  const [locales, setLocales] = useState<string[]>(['tr', 'en']);
  const [dictionary, setDictionary] = useState<Record<string, string>>({});
  const [prerequisites, setPrerequisites] = useState<Prerequisite[]>([]);
  const [prereqBusy, setPrereqBusy] = useState<string | null>(null);
  const [folderInput, setFolderInput] = useState('');
  const [extensionInput, setExtensionInput] = useState('');
  const lang: Language = settings?.language ?? 'tr';
  const t = useCallback((text: string) => translate(text, lang, dictionary), [lang, dictionary]);
  const tf = useCallback(
    (text: string, vars: Record<string, string | number>) => translateFormat(text, lang, vars, dictionary),
    [lang, dictionary],
  );
  const paletteItems = useMemo(() => {
    const query = paletteQuery.toLocaleLowerCase('tr-TR').trim();
    return TABS.filter((item) => !query || `${t(item.label)} ${item.id}`.toLocaleLowerCase('tr-TR').includes(query)).slice(0, 12);
  }, [paletteQuery, t]);
  const openTabFromPalette = useCallback((id: Tab) => {
    setTab(id);
    setPaletteOpen(false);
  }, []);
  useEffect(() => {
    const onPaletteKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (!paletteOpen) return;
      if (event.key === 'Escape') {
        setPaletteOpen(false);
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setPaletteIndex((index) => Math.min(index + 1, Math.max(0, paletteItems.length - 1)));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setPaletteIndex((index) => Math.max(index - 1, 0));
      } else if (event.key === 'Enter' && paletteItems[paletteIndex]) {
        event.preventDefault();
        openTabFromPalette(paletteItems[paletteIndex].id);
      }
    };
    document.addEventListener('keydown', onPaletteKey);
    return () => document.removeEventListener('keydown', onPaletteKey);
  }, [paletteOpen, paletteItems, paletteIndex, openTabFromPalette]);
  const paletteReturnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (paletteOpen) {
      paletteReturnFocus.current = document.activeElement as HTMLElement | null;
      setPaletteQuery('');
      setPaletteIndex(0);
    } else {
      // Palet kapanÄ±nca odaÄŸÄ± aÃ§an Ã¶ÄŸeye geri ver (klavye kullanÄ±mÄ± iÃ§in).
      paletteReturnFocus.current?.focus?.();
      paletteReturnFocus.current = null;
    }
  }, [paletteOpen]);
  const initialized = useRef(false);
  const prereqPrompted = useRef(false);
  const updatePrompted = useRef(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const [drives, setDrives] = useState<string[]>(['C:\\']);
  const [recycleDrives, setRecycleDrives] = useState<Set<string>>(new Set(['C:\\']));
  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [driveSnapshots, setDriveSnapshots] = useState<SystemSnapshot[]>([]);
  const [driveLabels, setDriveLabels] = useState<Record<string, string>>({});
  const [drivesLoading, setDrivesLoading] = useState(true);

  const [updates, setUpdates] = useState<Package[]>([]);
  const [ignoredUpdates, setIgnoredUpdates] = useState<IgnoredUpdateRule[]>([]);
  const [showIgnoredUpdates, setShowIgnoredUpdates] = useState(false);
  const [pendingRestarts, setPendingRestarts] = useState<PendingRestart[]>([]);
  const [packageDetail, setPackageDetail] = useState<PackageDetails | null>(null);
  const [packageDetailLoading, setPackageDetailLoading] = useState(false);
  const [failedUpdateItems, setFailedUpdateItems] = useState<Package[]>([]);
  const [failedInstallItems, setFailedInstallItems] = useState<RecommendedSoftware[]>([]);
  const [pins, setPins] = useState<WingetPin[]>([]);
  const [pinIdent, setPinIdent] = useState('');
  const [updateSource, setUpdateSource] = useState<'all' | PackageSource>('all');
  const [selectedUpdates, setSelectedUpdates] = useState<Set<string>>(new Set());
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [appQuery, setAppQuery] = useState('');
  const [selectedApps, setSelectedApps] = useState<Set<string>>(new Set());
  const [leftoverTarget, setLeftoverTarget] = useState<LeftoverTarget | null>(null);
  const [leftoverProgress, setLeftoverProgress] = useState<LeftoverProgress | null>(null);
  const [leftoverScanning, setLeftoverScanning] = useState(false);
  const leftoverRequestId = useRef('');
  const leftoverCancelled = useRef(false);
  const [startupItems, setStartupItems] = useState<StartupItem[]>([]);
  const [startupTimings, setStartupTimings] = useState<StartupTiming[]>([]);
  const [firewallRules, setFirewallRules] = useState<FirewallRule[]>([]);
  const [firewallFilter, setFirewallFilter] = useState<'all' | 'critical' | 'medium'>('all');
  const [firewallBackupPath, setFirewallBackupPath] = useState('');
  const [malwareEngines, setMalwareEngines] = useState<MalwareEngine[]>(MALWARE_ENGINES.map((engine) => engine.id));
  const [malwareResult, setMalwareResult] = useState<MalwareScanResult | null>(null);
  const [malwareProgress, setMalwareProgress] = useState<MalwareScanProgress | null>(null);
  const [malwareFilter, setMalwareFilter] = useState<'all' | MalwareSeverity>('all');
  const [malwareQuery, setMalwareQuery] = useState('');
  const [selectedMalware, setSelectedMalware] = useState<Set<string>>(new Set());
  const [quarantineItems, setQuarantineItems] = useState<MalwareQuarantineItem[]>([]);
  const [selectedQuarantine, setSelectedQuarantine] = useState<Set<string>>(new Set());
  const malwareRequestId = useRef('');
  const [schedules, setSchedules] = useState<ScheduleTask[]>([]);
  const [leftovers, setLeftovers] = useState<Leftover[]>([]);
  const [selectedLeftovers, setSelectedLeftovers] = useState<Set<string>>(new Set());
  const [bloatware, setBloatware] = useState<BloatwareItem[]>([]);
  const [selectedBloatware, setSelectedBloatware] = useState<Set<string>>(new Set());

  const [diskTargets, setDiskTargets] = useState<CleanTarget[]>([]);
  const [selectedDisk, setSelectedDisk] = useState<Set<string>>(new Set());
  const [diskScanned, setDiskScanned] = useState(false);
  const [driverScan, setDriverScan] = useState<DriverScanResult | null>(null);
  const [selectedDrivers, setSelectedDrivers] = useState<Set<string>>(new Set());
  const [driverQuery, setDriverQuery] = useState('');
  const [driverBackupBefore, setDriverBackupBefore] = useState(true);
  const [regIssues, setRegIssues] = useState<RegIssue[]>([]);
  const [regStats, setRegStats] = useState<RegStats | null>(null);
  const [selectedReg, setSelectedReg] = useState<Set<string>>(new Set());
  const [regScopes, setRegScopes] = useState<RegScanScope[]>([...REG_SCAN_SCOPES]);
  const [regFilter, setRegFilter] = useState<'all' | 'broken' | 'warning' | 'critical'>('all');

  // Paket yedeÄŸi
  const [packageBackups, setPackageBackups] = useState<PackageBackupOverview | null>(null);
  const [packageEntries, setPackageEntries] = useState<PackageBackupEntry[]>([]);
  const [selectedPackages, setSelectedPackages] = useState<Set<string>>(new Set());
  const [packageFile, setPackageFile] = useState('');
  // Dosya tarayÄ±cÄ±
  const [fileRoots, setFileRoots] = useState<string[]>([]);
  const [referenceRoots, setReferenceRoots] = useState<string[]>([]);
  const [fileMinSize, setFileMinSize] = useState('128');
  const [fileResult, setFileResult] = useState<FileScanResult | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());
  // Disk analizi
  const [analysisRoot, setAnalysisRoot] = useState('');
  const [analysisResult, setAnalysisResult] = useState<DiskAnalysisResult | null>(null);
  const [analysisView, setAnalysisView] = useState<'treemap' | 'sunburst'>('treemap');
  const [sunburstDepth, setSunburstDepth] = useState(2);
  // Sistem onarÄ±mÄ±
  const [repairResult, setRepairResult] = useState<RepairResult | null>(null);
  const [repairBackupPath, setRepairBackupPath] = useState('');
  // Ayarlar dÄ±ÅŸa aktar/Ä°Ã§eri aktar
  const [settingsImportBusy, setSettingsImportBusy] = useState(false);
  const [apiServerStatus, setApiServerStatus] = useState<{ ok: boolean; enabled: boolean; port: number; running: boolean } | null>(null);
  const [crashReports, setCrashReports] = useState<CrashReport[]>([]);
  // Ä°ÅŸlem YÃ¶neticisi
  const [processes, setProcesses] = useState<ProcessInfo[]>([]);
  const [processesLoading, setProcessesLoading] = useState(false);
  const [processQuery, setProcessQuery] = useState('');
  const [processSort, setProcessSort] = useState<{ key: 'pid' | 'name' | 'cpu' | 'memory'; dir: 'asc' | 'desc' }>({
    key: 'cpu',
    dir: 'desc',
  });
  const visibleProcesses = useMemo(() => {
    const query = processQuery.toLocaleLowerCase('tr-TR').trim();
    const filtered = query
      ? processes.filter((proc) =>
          `${proc.pid} ${proc.name} ${proc.commandLine} ${proc.userName}`.toLocaleLowerCase('tr-TR').includes(query),
        )
      : processes;
    const direction = processSort.dir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (processSort.key === 'name') return a.name.localeCompare(b.name, 'tr-TR') * direction;
      if (processSort.key === 'pid') return (a.pid - b.pid) * direction;
      if (processSort.key === 'memory') return (a.memory - b.memory) * direction;
      return (a.cpu - b.cpu) * direction;
    });
  }, [processes, processQuery, processSort]);
  const toggleProcessSort = (key: 'pid' | 'name' | 'cpu' | 'memory') => {
    setProcessSort((prev) =>
      prev.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'pid' || key === 'name' ? 'asc' : 'desc' },
    );
  };
  // GÃ¼Ã§ PlanÄ±
  const [powerPlans, setPowerPlans] = useState<PowerPlan[]>([]);
  const [powerLoading, setPowerLoading] = useState(false);
  // GeliÅŸmiÅŸ baÅŸlangÄ±Ã§
  const [autoruns, setAutoruns] = useState<AutorunScanResult | null>(null);
  const [autorunFilter, setAutorunFilter] = useState<'all' | AutorunItem['category'] | 'elevated'>('all');
  // Gizlilik
  const [privacyTweaks, setPrivacyTweaks] = useState<PrivacyTweak[]>([]);
  // Sistem ayarlarÄ± & optimizasyon profilleri
  const [systemTweaks, setSystemTweaks] = useState<SystemTweak[]>([]);
  const [tweakCategory, setTweakCategory] = useState<TweakCategory | 'all'>('all');
  const [tweakQuery, setTweakQuery] = useState('');
  const [tweakBackupPath, setTweakBackupPath] = useState('');
  const [tweakActionResult, setTweakActionResult] = useState<TweakActionResult | null>(null);
  const [profiles, setProfiles] = useState<OptimizationProfile[]>([]);
  const [profileResult, setProfileResult] = useState<ProfileApplyResult | null>(null);
  // DNS karÅŸÄ±laÅŸtÄ±rma ve deÄŸiÅŸtirme
  const [dnsProviders, setDnsProviders] = useState<DnsProvider[]>([]);
  const [dnsCurrentState, setDnsCurrentState] = useState<DnsCurrentResult | null>(null);
  const [dnsBenchmark, setDnsBenchmark] = useState<DnsBenchmarkResult | null>(null);
  const [dnsSwitchResult, setDnsSwitchResult] = useState<string>('');

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Package[]>([]);
  const [installedIds, setInstalledIds] = useState<Set<string>>(new Set());
  // Katalog kartÄ± kurulu mu: winget kimliÄŸi ya da ad eÅŸleÅŸmesi ("7-Zip 26.06 (x64)" ~ "7-Zip").
  const installedCatalog = useMemo(() => {
    const keys = new Set(installedIds);
    const names = apps.map((app) => catalogMatchKey(app.name)).filter(Boolean);
    const result = new Set<string>();
    for (const item of CATALOG) {
      const key = recKey(item);
      const name = catalogMatchKey(item.name);
      if (keys.has(key) || keys.has(item.ident) || (name && names.some((entry) => entry === name || entry.startsWith(`${name} `)))) {
        result.add(key);
      }
    }
    return result;
  }, [apps, installedIds]);
  const [recCategory, setRecCategory] = useState('TÃ¼mÃ¼');
  const [recQuery, setRecQuery] = useState('');
  const [selectedRec, setSelectedRec] = useState<Set<string>>(new Set());
  const [recSource, setRecSource] = useState<'all' | PackageSource>('all');
  const [managerStatus, setManagerStatus] = useState<PackageManagerStatus[]>([]);
  const [installQueue, setInstallQueue] = useState<InstallProgress | null>(null);
  const [installing, setInstalling] = useState(false);
  const installRequestId = useRef('');
  const [updateQueueProgress, setUpdateQueueProgress] = useState<InstallProgress | null>(null);
  const [updatingQueue, setUpdatingQueue] = useState(false);
  const updateQueueRequestId = useRef('');
  const [networkBytesPerSecond, setNetworkBytesPerSecond] = useState(0);

  const firewallCritical = firewallRules.filter((rule) => rule.severity === 'critical').length;
  const firewallMedium = firewallRules.filter((rule) => rule.severity === 'medium').length;
  const visibleFirewall = firewallFilter === 'all' ? firewallRules : firewallRules.filter((rule) => rule.severity === firewallFilter);
  const malwareFindings = [...(malwareResult?.findings ?? [])].sort((a, b) => {
    const rank = { critical: 0, medium: 1, low: 2, info: 3 };
    return rank[a.severity] - rank[b.severity];
  });
  const visibleMalware = malwareFindings.filter((finding) => {
    if (malwareFilter !== 'all' && finding.severity !== malwareFilter) return false;
    if (!malwareQuery.trim()) return true;
    const needle = malwareQuery.trim().toLocaleLowerCase();
    return [finding.title, finding.detail, finding.path ?? '', finding.engine].some((value) => value.toLocaleLowerCase().includes(needle));
  });
  const malwareInspected = malwareResult ? Object.values(malwareResult.scanned).reduce((sum, count) => sum + count, 0) : 0;

  const [healthCheckBusy, setHealthCheckBusy] = useState(false);
  const [healthCheckResult, setHealthCheckResult] = useState<HealthSnapshot | null>(null);
  const [healthHistory, setHealthHistory] = useState<HealthSnapshot[]>(() => readHealthHistory());
  const [undoLogEntries, setUndoLogEntries] = useState<import('../shared/types').UndoEntry[]>([]);
  const [diagBusy, setDiagBusy] = useState(false);

  // Sistem saÄŸlÄ±k skoru (0-100)
  const healthScore = useMemo(() => {
    let score = 0;
    // GÃ¼ncellemeler: %30
    const pendingUpdates = updates.filter((u) => !ignoredUpdates.some((r) => r.ident === u.ident)).length;
    score += pendingUpdates === 0 ? 30 : Math.max(0, 30 - pendingUpdates * 5);
    // Malware: %25
    const criticalMalware = malwareFindings.filter((f) => f.severity === 'critical').length;
    score += criticalMalware === 0 ? 25 : Math.max(0, 25 - criticalMalware * 8);
    // Disk: %20 (dolu disk yÃ¼zdesi %85 Ã¼zeri dÃ¼ÅŸÃ¼k)
    const lowDiskDrives = driveSnapshots.filter((s) => s.diskPercent > 85).length;
    score += lowDiskDrives === 0 ? 20 : Math.max(0, 20 - lowDiskDrives * 6);
    // KayÄ±t defteri: %15
    const brokenReg = regIssues.filter((i) => i.risk === 'critical').length;
    score += brokenReg === 0 ? 15 : Math.max(0, 15 - brokenReg * 3);
    // BaÅŸlangÄ±Ã§: %10
    const startupItemsCount = startupItems.length;
    score += startupItemsCount <= 5 ? 10 : Math.max(0, 10 - Math.floor(startupItemsCount / 5));
    return Math.min(100, Math.max(0, score));
  }, [updates, ignoredUpdates, malwareFindings, driveSnapshots, regIssues, startupItems]);

  // HTML rapor dÄ±ÅŸa aktarma
  const [reportBusy, setReportBusy] = useState(false);

  const notify = useCallback((kind: Toast['kind'], text: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const entry: NotificationEntry = { id, kind, text, timestamp: Date.now(), read: false };
    setNotificationHistory((prev) => [entry, ...prev].slice(0, 200));
    setToast({ id, kind, text, timestamp: Date.now() });
  }, []);

  const generateHtmlReport = useCallback(async () => {
    setReportBusy(true);
    try {
      const [, apps, updatesList, pendingRestarts] = await Promise.all([
        api.systemSnapshot().catch(() => null),
        api.installedApps().catch(() => [] as InstalledApp[]),
        api.updateList('all').catch(() => [] as Package[]),
        api.pendingRestarts().catch(() => [] as PendingRestart[]),
      ]);

      const pendingUpdates = (updatesList as Package[]).filter((u: Package) => !ignoredUpdates.some((r) => r.ident === u.ident));
      const criticalMalware = malwareFindings.filter((f) => f.severity === 'critical');
      const lowDiskDrives = driveSnapshots.filter((s) => s.diskPercent > 85);
      const criticalReg = regIssues.filter((i) => i.risk === 'critical');

      const html = `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="UTF-8">
<title>Pars Sistem YÃ¶neticisi - Sistem Raporu</title>
<style>
  body { font-family: 'Segoe UI', system-ui, sans-serif; background: #171719; color: #f4f4f5; margin: 20px; }
  h1 { color: #d9a441; border-bottom: 2px solid #d9a441; padding-bottom: 8px; }
  h2 { color: #f2d894; margin-top: 24px; }
  table { border-collapse: collapse; width: 100%; margin: 12px 0; }
  th, td { border: 1px solid #44444d; padding: 8px 12px; text-align: left; font-size: 13px; }
  th { background: #212125; color: #d9a441; }
  tr:nth-child(even) { background: #212125; }
  .score { font-size: 32px; font-weight: 700; color: #f2d894; }
  .badge { padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 600; }
  .badge-green { background: #92d6aa; color: #0b2a19; }
  .badge-warn { background: #e6bd72; color: #3b2a00; }
  .badge-danger { background: #e58b8b; color: #3b1010; }
  .muted { color: #b3b3bc; font-size: 12px; }
  .card { background: #212125; border: 1px solid #44444d; border-radius: 8px; padding: 16px; margin: 12px 0; }
</style>
</head>
<body>
  <h1>Pars Sistem YÃ¶neticisi - Sistem Raporu</h1>
  <p class="muted">OluÅŸturulma: ${new Date().toLocaleString('tr-TR')}</p>

  <div class="card">
    <h2>Sistem SaÄŸlÄ±k Skoru: <span class="score">${healthScore}</span>/100</span></h2>
    <table>
      <tr><th>Kategori</th><th>DeÄŸer</th><th>Durum</th></tr>
      <tr><td>GÃ¼ncellemeler</td><td>${pendingUpdates.length} bekliyor</td><td><span class="badge ${pendingUpdates.length === 0 ? 'badge-green' : 'badge-warn'}">${pendingUpdates.length === 0 ? 'GÃ¼ncel' : 'GÃ¼ncelleme gerekli'}</span></td></tr>
      <tr><td>Kritik Malware</td><td>${criticalMalware.length} bulgu</td><td><span class="badge ${criticalMalware.length === 0 ? 'badge-green' : 'badge-danger'}">${criticalMalware.length === 0 ? 'Temiz' : 'Tehdit var'}</span></td></tr>
      <tr><td>Dolu Disk</td><td>${lowDiskDrives.length} disk</td><td><span class="badge ${lowDiskDrives.length === 0 ? 'badge-green' : 'badge-warn'}">${lowDiskDrives.length === 0 ? 'Yeterli' : 'Doluluk yÃ¼ksek'}</span></td></tr>
      <tr><td>KayÄ±t Defteri Sorunu</td><td>${criticalReg.length} girdi</td><td><span class="badge ${criticalReg.length === 0 ? 'badge-green' : 'badge-warn'}">${criticalReg.length === 0 ? 'Temiz' : 'BakÄ±m gerekli'}</span></td></tr>
    </table>
  </div>

  <div class="card">
    <h2>Sistem Ã–zeti</h2>
    <table>
      <tr><th>Ã–zellik</th><th>DeÄŸer</th></tr>
      <tr><td>Ä°ÅŸletim Sistemi</td><td>${CAPABILITIES.kind}</td></tr>
      <tr><td>Kurulu Uygulama</td><td>${apps.length}</td></tr>
      <tr><td>GÃ¼ncelleme Bekleyen</td><td>${pendingUpdates.length}</td></tr>
      <tr><td>SÃ¼rÃ¼cÃ¼ GÃ¼ncellemesi</td><td>${driverScan?.updates.length ?? 0}</td></tr>
      <tr><td>KayÄ±t Sorunu</td><td>${regIssues.length || regStats?.broken || 0}</td></tr>
      <tr><td>Bekleyen Yeniden BaÅŸlatma</td><td>${pendingRestarts.length}</td></tr>
      <tr><td>Tarama Edilen (Malware)</td><td>${malwareInspected}</td></tr>
    </table>
  </div>

  <div class="card">
    <h2>GÃ¼ncellemeler (${pendingUpdates.length})</h2>
    <table>
      <tr><th>Uygulama</th><th>Mevcut</td><th>Yeni</td><th>Kaynak</th></tr>
      ${pendingUpdates
        .slice(0, 20)
        .map((u) => `<tr><td>${u.name}</td><td>${u.version}</td><td>${u.available}</td><td>${u.source}</td></tr>`)
        .join('')}
      ${pendingUpdates.length > 20 ? `<tr><td colspan="4" class="muted">...ve ${pendingUpdates.length - 20} daha</td></tr>` : ''}
    </table>
  </div>

  <div class="card">
    <h2>Kritik Malware BulgularÄ± (${criticalMalware.length})</h2>
    <table>
      <tr><th>BaÅŸlÄ±k</th><th>Motor</th><th>Yol</th></tr>
      ${criticalMalware
        .slice(0, 20)
        .map((f) => `<tr><td>${f.title}</td><td>${f.engine}</td><td class="muted small">${f.path ?? 'â€”'}</td></tr>`)
        .join('')}
      ${criticalMalware.length > 20 ? `<tr><td colspan="3" class="muted">...ve ${criticalMalware.length - 20} daha</td></tr>` : ''}
    </table>
  </div>

  <div class="card">
    <h2>Kritik KayÄ±t Defteri Girdileri (${criticalReg.length})</h2>
    <table>
      <tr><th>Kategori</th><th>Ad</th><th>KÃ¶k</th></tr>
      ${criticalReg
        .slice(0, 20)
        .map((i) => `<tr><td>${i.category}</td><td>${i.name}</td><td>${i.label}</td></tr>`)
        .join('')}
      ${criticalReg.length > 20 ? `<tr><td colspan="3" class="muted">...ve ${criticalReg.length - 20} daha</td></tr>` : ''}
    </table>
  </div>

  <div class="card">
    <h2>Diskler</h2>
    <table>
      <tr><th>Disk</th><th>Doluluk</th><th>BoÅŸ / Toplam</th></tr>
      ${driveSnapshots.map((d) => `<tr><td>${d.diskPath}</td><td>${d.diskPercent.toFixed(0)}%</td><td class="muted small">${sizeText(d.diskFree)} / ${sizeText(d.diskTotal)}</td></tr>`).join('')}
    </table>
  </div>

  <p class="muted" style="margin-top: 24px;">Bu rapor Pars Sistem YÃ¶neticisi tarafÄ±ndan oluÅŸturulmuÅŸtur. Hassas veri iÃ§ermez.</p>
</body>
</html>`;

      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Pars-Sistem-Raporu-${new Date().toISOString().slice(0, 10)}.html`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      notify('ok', 'Sistem raporu indirildi');
    } catch (error) {
      notify('error', `Rapor oluÅŸturulamadÄ±: ${(error as Error).message}`);
    } finally {
      setReportBusy(false);
    }
  }, [ignoredUpdates, malwareFindings, driveSnapshots, regIssues, regStats, healthScore, driverScan, malwareInspected, notify]);

  const dismissNotification = useCallback((id: string) => {
    setNotificationHistory((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    setToast(null);
  }, []);

  const pushUndo = useCallback(
    (entry: Omit<UndoEntry, 'id' | 'timestamp' | 'expiresAt'>) => {
      const id = `undo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const now = Date.now();
      const fullEntry: UndoEntry = { ...entry, id, timestamp: now, expiresAt: now + 30000 };
      setUndoStack((prev) => [fullEntry, ...prev].slice(0, 10));
      const timer = setTimeout(() => {
        setUndoStack((prev) => prev.filter((e) => e.id !== id));
        undoRef.current.delete(id);
      }, 30000);
      undoRef.current.set(id, timer);
      notify('info', `${entry.title} â€” 30 saniye iÃ§inde geri alÄ±nabilir`);
    },
    [notify],
  );

  const executeUndo = useCallback(
    (id: string) => {
      const entry = undoStack.find((e) => e.id === id);
      if (!entry) return;
      const timer = undoRef.current.get(id);
      if (timer) clearTimeout(timer);
      undoRef.current.delete(id);
      setUndoStack((prev) => prev.filter((e) => e.id !== id));
      void Promise.resolve(entry.onUndo())
        .then(() => {
          notify('ok', `${entry.title} geri alÄ±ndÄ±`);
        })
        .catch((error: Error) => {
          notify('error', `${entry.title} geri alÄ±namadÄ±: ${error.message}`);
        });
    },
    [undoStack, notify],
  );

  const clearExpiredUndo = useCallback(() => {
    const now = Date.now();
    setUndoStack((prev) => {
      const valid = prev.filter((e) => e.expiresAt > now);
      prev.forEach((e) => {
        if (!valid.includes(e)) {
          const timer = undoRef.current.get(e.id);
          if (timer) clearTimeout(timer);
          undoRef.current.delete(e.id);
        }
      });
      return valid;
    });
  }, []);

  const copyToClipboard = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        notify('ok', 'Panoya kopyalandÄ±');
      } catch {
        notify('error', 'KopyalanamadÄ±');
      }
    },
    [notify],
  );

  // AyarlarÄ± dÄ±ÅŸa aktar
  const exportSettings = useCallback(async () => {
    try {
      const settings = await api.getSettings();
      const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Pars-Ayarlar-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      notify('ok', 'Ayarlar dÄ±ÅŸa aktarÄ±ldÄ±');
    } catch (error) {
      notify('error', `Ayarlar dÄ±ÅŸa aktarÄ±lamadÄ±: ${(error as Error).message}`);
    }
  }, [notify]);

  // AyarlarÄ± iÃ§eri aktar
  const importSettings = useCallback(
    async (file: File) => {
      setSettingsImportBusy(true);
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as Partial<Settings>;
        // Her anahtarÄ± ayrÄ± ayrÄ± set et
        const keys: (keyof Settings)[] = [
          'language',
          'theme',
          'autoUpdateScan',
          'autoLeftoverScan',
          'silentInstall',
          'enterpriseSilentPrereqs',
          'startWithWindows',
          'startMinimizedToTray',
          'closeBehavior',
          'updateSource',
          'updateCheckOnStartup',
          'backupRetention',
          'restorePointBeforeChanges',
          'fontSize',
          'accent',
          'autoScan',
          'autoScanInterval',
          'drive',
          'excludedFolders',
          'excludedExtensions',
        ];
        for (const key of keys) {
          if (parsed[key] !== undefined) {
            await api.setSettings({ [key]: parsed[key] });
          }
        }
        await refreshSettings?.();
        notify('ok', 'Ayarlar iÃ§eri aktarÄ±ldÄ±');
      } catch (error) {
        notify('error', `Ayarlar iÃ§eri aktarÄ±lamadÄ±: ${(error as Error).message}`);
      } finally {
        setSettingsImportBusy(false);
      }
      // refreshSettings bu bloÄŸun altÄ±nda tanÄ±mlÄ± ve kimliÄŸi sabit; kapanÄ±ÅŸ Ã§alÄ±ÅŸma anÄ±nda geÃ§erli.
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notify],
  );

  // Arka plan otomatik tarama (malware + kayÄ±t defteri)
  useEffect(() => {
    if (!settings?.autoScan) return;
    const intervalMs = (settings.autoScanInterval || 24) * 60 * 60 * 1000;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let running = false;

    const runScan = async () => {
      if (running) return;
      running = true;
      try {
        await api.malwareScan(['signatures', 'heuristics'], `auto-${Date.now()}`);
      } catch {
        // sessiz
      }
      try {
        await api.registryScan(['uninstall', 'app-paths']);
      } catch {
        // sessiz
      }
      running = false;
    };

    runScan();
    timer = setInterval(runScan, intervalMs);
    return () => {
      if (timer) clearInterval(timer);
      running = false;
    };
  }, [settings?.autoScan, settings?.autoScanInterval]);

  const refreshProcesses = useCallback(async () => {
    setProcessesLoading(true);
    try {
      const list = await api.processList();
      setProcesses(list);
    } catch {
      setProcesses([]);
    } finally {
      setProcessesLoading(false);
    }
  }, []);
  const processesRequested = useRef(false);
  // Sekme ilk aÃ§Ä±ldÄ±ÄŸÄ±nda listeyi bir kez otomatik yÃ¼kle.
  useEffect(() => {
    if (tab !== 'processes' || processesRequested.current) return;
    processesRequested.current = true;
    void refreshProcesses();
  }, [tab, refreshProcesses]);

  const refreshPowerPlans = useCallback(async () => {
    setPowerLoading(true);
    try {
      const list = await api.powerPlans();
      setPowerPlans(list);
    } catch {
      setPowerPlans([]);
    } finally {
      setPowerLoading(false);
    }
  }, []);

  const setPowerPlan = useCallback(
    async (guid: string) => {
      // AnÄ±nda geri bildirim: seÃ§ilen plan aktif gÃ¶rÃ¼nÃ¼r, ardÄ±ndan gerÃ§ek durum tazelenir.
      setPowerPlans((prev) => prev.map((plan) => ({ ...plan, active: plan.guid === guid })));
      const result = await api.powerSet(guid);
      if (result.ok) {
        notify('ok', result.message);
      } else {
        notify('error', result.message);
      }
      await refreshPowerPlans();
    },
    [notify, refreshPowerPlans],
  );

  useEffect(() => {
    const cleanup = api.onLog((entry) => setLogs((prev) => [...prev.slice(-500), entry]));
    return cleanup;
  }, []);

  useEffect(() => {
    const cleanup = api.onLeftoverProgress((progress) => {
      if (progress.requestId === leftoverRequestId.current) setLeftoverProgress(progress);
    });
    return cleanup;
  }, []);

  // Klavye kÄ±sayollarÄ±
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Input/textarea iÃ§indeysek kÄ±sayollarÄ± engelle
      const target = event.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return;

      if (event.ctrlKey || event.metaKey) {
        switch (event.key.toLowerCase()) {
          case 'f':
            event.preventDefault();
            setTab('search');
            setSearchQuery('');
            break;
          case 'u':
            event.preventDefault();
            setTab('updates');
            break;
          case 's':
            event.preventDefault();
            setTab('settings');
            break;
          case 'a':
            event.preventDefault();
            setTab('apps');
            break;
          case 'h':
            event.preventDefault();
            setShowNotificationHistory((prev) => !prev);
            break;
          case 'q':
            event.preventDefault();
            void api.windowAction('close');
            break;
        }
      }

      if (event.key === 'Escape') {
        setThemeMenuOpen(false);
        setConfirm(null);
        setShowNotificationHistory(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(clearExpiredUndo, 10000);
    return () => window.clearInterval(timer);
  }, [clearExpiredUndo]);

  // Font boyutu Ã¶lÃ§eÄŸini CSS deÄŸiÅŸkenine uygula
  useEffect(() => {
    const scale = settings?.fontSize === 'small' ? 0.9 : settings?.fontSize === 'large' ? 1.1 : 1;
    document.documentElement.style.setProperty('--font-scale', String(scale));
  }, [settings?.fontSize]);

  // "Sistem" temasÄ±: iÅŸletim sisteminin aÃ§Ä±k/koyu tercihini izle.
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener('change', handler);
    return () => media.removeEventListener('change', handler);
  }, []);

  useEffect(() => {
    const cleanup = api.onMalwareProgress((progress) => {
      if (progress.requestId === malwareRequestId.current) setMalwareProgress(progress);
    });
    return cleanup;
  }, []);

  useEffect(() => {
    const cleanup = api.onInstallProgress((progress) => {
      if (progress.requestId !== installRequestId.current) return;
      setInstallQueue(progress);
    });
    return cleanup;
  }, []);

  useEffect(() => {
    const cleanup = api.onUpdateQueueProgress((progress) => {
      if (progress.requestId !== updateQueueRequestId.current) return;
      setUpdateQueueProgress(progress);
    });
    return cleanup;
  }, []);

  useEffect(() => {
    const cleanup = api.onUpdateProgress((progress) => setUpdateProgress(progress));
    return cleanup;
  }, []);

  useEffect(() => {
    if (!updatingQueue && !installing) return;
    let alive = true;
    let busy = false;
    const sample = () => {
      if (busy) return;
      busy = true;
      void api
        .networkSpeed()
        .then((value) => {
          if (alive) setNetworkBytesPerSecond(value);
        })
        .catch(() => undefined)
        .finally(() => {
          busy = false;
        });
    };
    sample();
    const timer = window.setInterval(sample, 10_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [updatingQueue, installing]);

  useEffect(() => {
    void api
      .packageManagerStatus()
      .then(setManagerStatus)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void api
      .isMaximized()
      .then(setMaximized)
      .catch(() => undefined);
    return api.onMaximizedChange(setMaximized);
  }, []);

  useEffect(() => {
    void api
      .registryBackupPath()
      .then(setBackupPath)
      .catch(() => undefined);
    void api
      .firewallBackupPath()
      .then(setFirewallBackupPath)
      .catch(() => undefined);
    void api
      .scheduleList()
      .then(setSchedules)
      .catch(() => undefined);
  }, []);

  const currentTheme: Theme = settings?.theme ?? 'windows11';
  const appliedTheme = currentTheme === 'system' ? (systemDark ? 'fluent' : 'windows11') : currentTheme;

  useEffect(() => {
    document.documentElement.dataset.theme = appliedTheme;
  }, [appliedTheme]);

  // Aksan rengi: seÃ§ili palet, Ã§Ã¶zÃ¼len temaya gÃ¶re CSS deÄŸiÅŸkenlerine yazÄ±lÄ±r.
  useEffect(() => {
    const palette = ACCENTS[settings?.accent ?? 'amber'][appliedTheme === 'fluent' ? 'dark' : 'light'];
    const root = document.documentElement;
    root.style.setProperty('--accent', palette.accent);
    root.style.setProperty('--accent-rgb', palette.rgb);
    root.style.setProperty('--accent-2', palette.accent);
    root.style.setProperty('--accent-2-rgb', palette.rgb);
    root.style.setProperty('--accent-soft', `rgba(${palette.rgb}, .14)`);
    root.style.setProperty('--nav-icon-color', palette.accent);
    root.style.setProperty('--active-text', palette.active);
    root.style.setProperty('--btn-primary-bg', `linear-gradient(135deg, ${palette.from}, ${palette.to})`);
    root.style.setProperty('--btn-primary-border', palette.accent);
    root.style.setProperty('--btn-primary-text', palette.text);
    root.style.setProperty('--btn-primary-hover', `linear-gradient(135deg, ${palette.from}, ${palette.from})`);
  }, [settings?.accent, appliedTheme]);

  function applyTheme(value: Theme) {
    setSettings((prev) => (prev ? { ...prev, theme: value } : prev));
    setThemeMenuOpen(false);
    void api.setSettings({ theme: value }).catch((error: Error) => notify('error', error.message));
  }

  function applyAccent(value: AccentColor) {
    setSettings((prev) => (prev ? { ...prev, accent: value } : prev));
    void api.setSettings({ accent: value }).catch((error: Error) => notify('error', error.message));
  }

  useEffect(() => {
    if (!themeMenuOpen) return;
    const closeOnOutside = (event: MouseEvent) => {
      if (!(event.target as HTMLElement).closest('.theme-switcher')) setThemeMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setThemeMenuOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [themeMenuOpen]);

  const updateSourceValue = settings?.updateSource;
  useEffect(() => {
    if (updateSourceValue !== undefined) setUpdateSourceInput(updateSourceValue);
  }, [updateSourceValue]);

  useEffect(() => {
    void api
      .localeList()
      .then(setLocales)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void api
      .managedPolicyFiles()
      .then(setManagedFixes)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const cleanup = api.onCloseRequest(() => setClosePrompt(true));
    return cleanup;
  }, []);

  useEffect(() => {
    let active = true;
    void api
      .localeDictionary(lang)
      .then((result) => {
        if (active) setDictionary(result);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [lang]);

  useEffect(() => {
    void api
      .systemDrives()
      .then((list) => {
        if (!list.length) return;
        setDrives(list);
        setRecycleDrives(new Set(list));
      })
      .catch(() => undefined);
  }, []);

  // Sabit temizleme kategorileri sayfa aÃ§Ä±lmadan yÃ¼klenir; Tara yalnÄ±zca boyutlarÄ± gÃ¼nceller.
  useEffect(() => {
    let active = true;
    void api
      .diskTargets()
      .then((items) => {
        if (active) setDiskTargets(items);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const run = useCallback(
    async (label: string, action: () => Promise<void>, success?: string) => {
      setBusy(label);
      try {
        await action();
        if (success) notify('ok', success);
      } catch (error) {
        notify('error', `${label}: ${(error as Error).message}`);
      } finally {
        setBusy(null);
      }
    },
    [notify],
  );

  /** KaldÄ±rma/gÃ¼ncelleme/sÃ¼rÃ¼cÃ¼ deÄŸiÅŸikliklerinden Ã¶nce isteÄŸe baÄŸlÄ± geri yÃ¼kleme noktasÄ± alÄ±r. */
  async function ensureRestorePoint(): Promise<boolean> {
    if (settings?.restorePointBeforeChanges === false) return true;
    const result = await api.repairRun('restore-point');
    if (!result.ok) {
      notify('info', tf('Geri yÃ¼kleme noktasÄ± oluÅŸturulamadÄ±: {message}', { message: result.message }));
      return false;
    }
    return true;
  }

  const startMalwareScan = useCallback(() => {
    const requestId = `malware-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    malwareRequestId.current = requestId;
    setMalwareProgress(null);
    setMalwareResult(null);
    setSelectedMalware(new Set());
    void run(t('Tehdit taramasÄ± sÃ¼rÃ¼yor'), async () => {
      const result = await api.malwareScan(malwareEngines, requestId);
      setMalwareResult(result);
      if (result.cancelled) notify('info', t('Tarama iptal edildi.'));
    });
  }, [malwareEngines, notify, run, t]);

  const malwareTargets = useCallback(
    (ids: Set<string>): MalwareTarget[] =>
      malwareFindings
        .filter((finding) => ids.has(finding.id) && finding.path)
        .map((finding) => ({
          id: finding.id,
          path: finding.path as string,
          engine: finding.engine,
          title: finding.title,
        })),
    [malwareFindings],
  );

  const refreshQuarantine = useCallback(async () => {
    setSelectedMalware(new Set());
    setSelectedQuarantine(new Set());
    try {
      setQuarantineItems(await api.malwareQuarantineList());
    } catch {
      /* sessiz */
    }
  }, []);

  const reportMalwareActions = useCallback(
    (results: MalwareActionResult[]) => {
      const ok = results.filter((result) => result.ok).length;
      const failed = results.find((result) => !result.ok);
      const summary = tf('{ok}/{total} dosya iÅŸlemi tamamlandÄ±.', { ok, total: results.length });
      notify(failed && !ok ? 'error' : ok === results.length ? 'ok' : 'info', failed ? `${summary} Â· ${failed.message}` : summary);
    },
    [notify, tf],
  );

  const quarantineSelected = useCallback(() => {
    const targets = malwareTargets(selectedMalware);
    if (!targets.length) return;
    setConfirm({
      title: t('Karantinaya alma onayÄ±'),
      message: tf(
        '{count} dosya karantinaya alÄ±nacak.\n\nDosyalar kullanÄ±cÄ± karantina klasÃ¶rÃ¼ne taÅŸÄ±nÄ±r ve geri yÃ¼klenebilir. Ä°ÅŸlem sonlandÄ±rÄ±lmaz, kayÄ±t defteri deÄŸiÅŸtirilmez.',
        { count: targets.length },
      ),
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        { label: t('Karantinaya al'), value: 'quarantine', kind: 'primary' },
      ],
      onChoose: (value) => {
        if (value !== 'quarantine') return;
        void run(t('Dosyalar karantinaya alÄ±nÄ±yor'), async () => {
          reportMalwareActions(await api.malwareQuarantine(targets));
          await refreshQuarantine();
        });
      },
    });
  }, [malwareTargets, refreshQuarantine, reportMalwareActions, run, selectedMalware, setConfirm, t, tf]);

  const deleteSelectedFindings = useCallback(() => {
    const targets = malwareTargets(selectedMalware);
    if (!targets.length) return;
    setConfirm({
      title: t('KalÄ±cÄ± silme onayÄ±'),
      message: tf(
        '{count} dosya kalÄ±cÄ± olarak silinecek. Bu iÅŸlem geri alÄ±namaz.\n\nYalnÄ±zca korumalÄ± olmayan kullanÄ±cÄ± dosyalarÄ± silinir; iÅŸlem sonlandÄ±rma ve kayÄ±t defteri yazma yapÄ±lmaz.',
        { count: targets.length },
      ),
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        { label: t('KalÄ±cÄ± sil'), value: 'delete', kind: 'danger' },
      ],
      onChoose: (value) => {
        if (value !== 'delete') return;
        void run(t('Dosyalar kalÄ±cÄ± olarak siliniyor'), async () => {
          reportMalwareActions(await api.malwareDeleteFiles(targets));
          await refreshQuarantine();
        });
      },
    });
  }, [malwareTargets, refreshQuarantine, reportMalwareActions, run, selectedMalware, setConfirm, t, tf]);

  const restoreSelectedQuarantine = useCallback(() => {
    const ids = [...selectedQuarantine];
    if (!ids.length) return;
    setConfirm({
      title: t('Geri yÃ¼kleme onayÄ±'),
      message: tf('{count} dosya Ã¶zgÃ¼n konumuna geri yÃ¼klenecek. AynÄ± adda dosya varsa geri yÃ¼kleme atlanÄ±r.', { count: ids.length }),
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        { label: t('Geri yÃ¼kle'), value: 'restore', kind: 'primary' },
      ],
      onChoose: (value) => {
        if (value !== 'restore') return;
        void run(t('Dosyalar geri yÃ¼kleniyor'), async () => {
          reportMalwareActions(await api.malwareQuarantineRestore(ids));
          await refreshQuarantine();
        });
      },
    });
  }, [refreshQuarantine, reportMalwareActions, run, selectedQuarantine, setConfirm, t, tf]);

  const deleteSelectedQuarantine = useCallback(() => {
    const ids = [...selectedQuarantine];
    if (!ids.length) return;
    setConfirm({
      title: t('Karantina silme onayÄ±'),
      message: tf('Karantinadaki {count} dosya kalÄ±cÄ± olarak silinecek. Bu iÅŸlem geri alÄ±namaz.', { count: ids.length }),
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        { label: t('KalÄ±cÄ± sil'), value: 'delete', kind: 'danger' },
      ],
      onChoose: (value) => {
        if (value !== 'delete') return;
        void run(t('Karantina kalÄ±cÄ± olarak temizleniyor'), async () => {
          reportMalwareActions(await api.malwareQuarantineDelete(ids));
          await refreshQuarantine();
        });
      },
    });
  }, [refreshQuarantine, reportMalwareActions, run, selectedQuarantine, setConfirm, t, tf]);

  const exportMalwareReport = useCallback(
    (format: 'json' | 'txt') => {
      const engineLabel = (id: MalwareEngine) => t(MALWARE_ENGINES.find((item) => item.id === id)?.label ?? id);
      const rows = visibleMalware.map((finding) => ({
        severity: finding.severity,
        engine: engineLabel(finding.engine),
        title: translateMalwareTitle(finding.title, lang),
        detail: translateMalwareDetail(finding.detail, lang),
        path: finding.path ?? '',
      }));
      const content =
        format === 'json'
          ? JSON.stringify(
              {
                generatedAt: new Date().toISOString(),
                version: '3.2.9',
                engines: malwareEngines.map(engineLabel),
                scanned: malwareResult?.scanned ?? {},
                totalFindings: malwareResult?.findings.length ?? 0,
                shownFindings: rows.length,
                findings: rows,
              },
              null,
              2,
            )
          : [
              'Pars Sistem Yoneticisi - Malware report',
              `Generated: ${new Date().toISOString()}`,
              `Engines: ${malwareEngines.map(engineLabel).join(', ')}`,
              `Inspected: ${malwareInspected}`,
              `Total findings: ${malwareResult?.findings.length ?? 0}`,
              `Shown findings: ${rows.length}`,
              '',
              ...rows.map((row, index) =>
                [
                  `${index + 1}. [${row.severity.toUpperCase()}] ${row.title}`,
                  `   Engine: ${row.engine}`,
                  `   Detail: ${row.detail}`,
                  `   Path: ${row.path || '-'}`,
                ].join('\n'),
              ),
            ].join('\r\n');
      void run(t(format === 'json' ? 'JSON raporu' : 'TXT raporu'), async () => {
        const result = await api.malwareExportReport(content, format);
        notify(result.ok ? 'ok' : 'error', result.message);
      });
    },
    [lang, malwareEngines, malwareInspected, malwareResult, notify, run, t, visibleMalware],
  );

  const startRepair = (action: RepairAction) => {
    const backupLabel = repairBackupPath || '%LOCALAPPDATA%\\ParsSistemYoneticisi\\repair_backups';
    const message = action.confirm
      ? t(action.confirm)
      : action.readOnly
        ? t('Salt okunur tarama baÅŸlatÄ±lacak. Sistemde deÄŸiÅŸiklik yapÄ±lmaz.')
        : action.backup
          ? tf(
              '{title} Ã§alÄ±ÅŸtÄ±rÄ±lacak. DeÄŸiÅŸiklikten Ã¶nce zorunlu yedek alÄ±nÄ±r; yedek alÄ±namazsa iÅŸlem yapÄ±lmaz.\nYedekler: {path}',
              {
                title: t(action.title),
                path: backupLabel,
              },
            )
          : t('Bu iÅŸlem Windows tarafÄ±ndan yÃ¶netici izniyle Ã§alÄ±ÅŸtÄ±rÄ±lÄ±r ve uzun sÃ¼rebilir. Devam edilsin mi?');
    setConfirm({
      title: t(action.title),
      message,
      warning: action.warning
        ? t(action.warning)
        : action.rebootRequired
          ? t('Ä°ÅŸlem sonrasÄ±nda yeniden baÅŸlatma gerekebilir. KaydedilmemiÅŸ iÅŸlerinizi kaydedin.')
          : undefined,
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        { label: action.danger ? t('Yeniden baÅŸlat') : t('BaÅŸlat'), value: 'start', kind: action.danger ? 'danger' : 'primary' },
      ],
      onChoose: (value) => {
        if (value !== 'start') return;
        void run(t(action.title), async () => {
          const result = await api.repairRun(action.id);
          setRepairResult(result);
          let text = result.message;
          if (result.backupPath) text += ` ${tf('Yedek: {path}', { path: result.backupPath })}`;
          if (result.rebootRequired) text += ` ${t('Yeniden baÅŸlatma gerekiyor.')}`;
          notify(result.ok ? 'ok' : 'error', text);
        });
      },
    });
  };

  const checkAppUpdate = useCallback(
    async (announce = false): Promise<AppUpdateInfo | null> => {
      setUpdateBusy(true);
      setUpdateProgress(null);
      try {
        const result = await api.appUpdateCheck();
        setAppUpdate(result);
        // BaÅŸlangÄ±Ã§ kontrolÃ¼nde sessizce "gÃ¼ncel" sanÄ±lmasÄ±n: kaynak hatasÄ± gÃ¶rÃ¼nÃ¼r olsun.
        if (result.error) notify('error', result.message);
        else if (announce) notify(result.available ? 'ok' : 'info', result.message);
        return result;
      } catch (error) {
        notify('error', tf('GÃ¼ncelleme kontrolÃ¼ baÅŸarÄ±sÄ±z: {message}', { message: (error as Error).message }));
        return null;
      } finally {
        setUpdateBusy(false);
      }
    },
    [notify, tf],
  );

  const installAppUpdate = useCallback(
    async (filePath: string) => {
      try {
        const result = await api.appUpdateInstall(filePath);
        notify(result.ok ? 'ok' : 'error', result.ok ? translate(result.message, lang) : result.message);
      } catch (error) {
        notify('error', (error as Error).message);
      }
    },
    [lang, notify],
  );

  const downloadAppUpdate = useCallback(
    async (info: AppUpdateInfo) => {
      setUpdateBusy(true);
      setUpdateProgress(null);
      setUpdateDownloading(true);
      setDownloadedUpdate(null);
      try {
        const result = await api.appUpdateDownload(info);
        setDownloadedUpdate(result);
        if (!result.ok) {
          notify('error', result.message);
          return;
        }
        notify('ok', result.message);
        setConfirm({
          title: t('GÃ¼ncellemeyi kur'),
          message: info.portable
            ? t(
                'Portable sÃ¼rÃ¼mde dosya kendiliÄŸinden deÄŸiÅŸtirilemez. Ä°ndirilenler klasÃ¶rÃ¼ aÃ§Ä±lacak; yeni exeâ€™yi eskisinin Ã¼zerine kopyalayÄ±p uygulamayÄ± yeniden baÅŸlatÄ±n.',
              )
            : t(
                'Kurulum baÅŸlatÄ±lacak ve uygulama gÃ¼ncellendikten sonra kendiliÄŸinden yeniden aÃ§Ä±lacak. Devam etmek istiyor musunuz?',
              ),
          options: [
            { label: t('Sonra'), value: 'later' },
            { label: t('Kur'), value: 'install', kind: 'primary' },
          ],
          onChoose: (value) => {
            if (value === 'install' && result.path) void installAppUpdate(result.path);
          },
        });
      } catch (error) {
        notify('error', (error as Error).message);
      } finally {
        setUpdateDownloading(false);
        setUpdateProgress(null);
        setUpdateBusy(false);
      }
    },
    [installAppUpdate, notify, t],
  );

  const promptAppUpdate = useCallback(
    (info: AppUpdateInfo) => {
      setConfirm({
        title: t('Yeni sÃ¼rÃ¼m bulundu'),
        message: tf('{current} â†’ {latest}\n\n{notes}', {
          current: info.currentVersion,
          latest: info.latestVersion,
          notes: info.notes || t('SÃ¼rÃ¼m notu yok.'),
        }),
        options: [
          { label: t('Sonra'), value: 'later' },
          { label: t('Ä°ndir'), value: 'download', kind: 'primary' },
        ],
        onChoose: (value) => {
          if (value === 'download') void downloadAppUpdate(info);
        },
      });
    },
    [downloadAppUpdate, t, tf],
  );

  useEffect(() => {
    if (updatePrompted.current || !settings?.updateCheckOnStartup) return;
    updatePrompted.current = true;
    void (async () => {
      const info = await checkAppUpdate();
      if (info?.available) promptAppUpdate(info);
    })();
  }, [checkAppUpdate, promptAppUpdate, settings?.updateCheckOnStartup]);

  useEffect(() => {
    if (tab !== 'startup' || startupItems.length) return;
    void run(t('BaÅŸlangÄ±Ã§ listesi yenileniyor'), async () => setStartupItems(await api.startupList())).catch(() => undefined);
  }, [tab, startupItems.length, run, t]);

  useEffect(() => {
    if (tab !== 'startup' || startupTimings.length) return;
    void api
      .startupTimings()
      .then(setStartupTimings)
      .catch(() => undefined);
  }, [tab, startupTimings.length]);

  useEffect(() => {
    if (tab !== 'bloatware' || bloatware.length) return;
    void run(t('Ã–n yÃ¼klÃ¼ yazÄ±lÄ±mlar taranÄ±yor'), async () => setBloatware(await api.bloatwareScan())).catch(() => undefined);
  }, [tab, bloatware.length, run, t]);

  useEffect(() => {
    if (tab !== 'firewall' || firewallRules.length) return;
    void run(t('GÃ¼venlik duvarÄ± kurallarÄ± denetleniyor'), async () => setFirewallRules(await api.firewallScan())).catch(() => undefined);
  }, [tab, firewallRules.length, run, t]);

  useEffect(() => {
    if (tab !== 'schedule' || schedules.length) return;
    void api
      .scheduleList()
      .then(setSchedules)
      .catch(() => undefined);
  }, [tab, schedules.length]);

  useEffect(() => {
    if (tab !== 'power' || powerPlans.length) return;
    void refreshPowerPlans();
  }, [tab, powerPlans.length, refreshPowerPlans]);

  useEffect(() => {
    if (tab !== 'malware') return;
    void api
      .malwareQuarantineList()
      .then(setQuarantineItems)
      .catch(() => undefined);
  }, [tab]);

  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 });
    const group = groupForTab(tab);
    setExpandedGroups(group ? new Set([group]) : new Set());
  }, [tab]);

  useEffect(() => {
    if (tab !== 'repair') return;
    void api
      .repairBackupFolder()
      .then(setRepairBackupPath)
      .catch(() => undefined);
  }, [tab]);

  useEffect(() => {
    if (tab !== 'contextmenu') return;
    void api
      .contextMenuStatus()
      .then(setContextMenu)
      .catch(() => notify('error', t('SaÄŸ tÄ±k menÃ¼sÃ¼ durumu alÄ±namadÄ±.')));
    void api
      .shellExtensions()
      .then(setShellExtensions)
      .catch(() => notify('error', t('SaÄŸ tÄ±k eklentileri okunamadÄ±.')));
  }, [tab, notify, t]);

  const refreshSnapshot = useCallback(async () => {
    setDrivesLoading(true);
    let main: SystemSnapshot | null = null;
    try {
      main = await api.systemSnapshot(settings?.drive);
      setSnapshot(main);
    } catch {
      /* sessiz */
    }
    // Her alt Ã§aÄŸrÄ± baÄŸÄ±msÄ±z: etiket veya tek sÃ¼rÃ¼cÃ¼ hatasÄ± disk kartÄ±nÄ± boÅŸaltmaz.
    try {
      const list = await api.systemDrives();
      if (list.length) setDrives(list);
      try {
        setDriveLabels(await api.systemDriveLabels());
      } catch {
        /* etiketler opsiyonel */
      }
      const results = await Promise.all(
        list.slice(0, 12).map(async (drive) => {
          try {
            return await api.systemSnapshot(drive);
          } catch {
            return null;
          }
        }),
      );
      const valid = results.filter((item): item is SystemSnapshot => !!item);
      setDriveSnapshots((prev) => {
        if (valid.length) return valid;
        if (prev.length) return prev;
        return main ? [main] : [];
      });
    } catch {
      setDriveSnapshots((prev) => (prev.length ? prev : main ? [main] : []));
    } finally {
      setDrivesLoading(false);
    }
  }, [settings?.drive]);

  function openLink(url: string) {
    void api.openExternal(url).catch((error: Error) => notify('error', error.message));
  }

  const refreshUpdates = useCallback(
    async (source: 'all' | PackageSource = updateSource) => {
      const [list, statuses, ignored, restarts] = await Promise.all([
        api.updateList(source),
        api.packageManagerStatus().catch(() => managerStatus),
        api.ignoredUpdates().catch(() => []),
        api.pendingRestarts().catch(() => []),
      ]);
      setManagerStatus(statuses);
      setUpdates(list);
      setIgnoredUpdates(ignored);
      setPendingRestarts(restarts);
      setSelectedUpdates(new Set());
    },
    [updateSource, managerStatus],
  );

  const refreshPins = useCallback(async () => {
    setPins(await api.wingetPins());
  }, []);

  useEffect(() => {
    if (tab === 'updates') void refreshPins().catch(() => undefined);
  }, [tab, refreshPins]);

  async function runHealthCheck() {
    setHealthCheckBusy(true);
    try {
      await refreshSnapshot();
      if (malwareResult === null) {
        await run(t('Kötü amaçlı yazılım taranıyor'), async () => {
          const result = await api.malwareScan(malwareEngines);
          setMalwareResult(result);
        }).catch(() => undefined);
      }
      if (!regIssues.length && !regStats) {
        await run(t('Kayıt defteri taranıyor'), async () => {
          const result = await api.registryScan(['uninstall', 'app-paths']);
          setRegIssues(result.issues);
          setRegStats(result.stats);
        }).catch(() => undefined);
      }
      if (!driverScan) {
        await run(t('Sürücüler taranıyor'), async () => setDriverScan(await api.driversScan())).catch(() => undefined);
      }
      const quarantined = (await api.malwareQuarantineList().catch(() => [])).length;
      const snap = buildHealthSnapshot({
        updates,
        ignoredUpdates,
        malwareFindings,
        driveSnapshots,
        regIssues,
        regStats,
        snapshot,
        startupItems,
        pendingRestarts,
        driverScan,
        quarantinedMalware: quarantined,
      });
      setHealthCheckResult(snap);
      setHealthHistory(saveHealthSnapshot(snap));
      notify('ok', tf('Sağlık denetimi tamamlandı: {score}/100', { score: snap.score }));
    } catch (error) {
      notify('error', tf('Sağlık denetimi başarısız: {message}', { message: (error as Error).message }));
    } finally {
      setHealthCheckBusy(false);
    }
  }

  async function refreshUndoLog() {
    try {
      setUndoLogEntries(await api.undoList());
    } catch {
      setUndoLogEntries([]);
    }
  }

  async function createDiagnosticBundle() {
    setDiagBusy(true);
    try {
      const result = await api.diagnosticsCreate();
      if (result.ok) notify('ok', tf('Tanı paketi oluşturuldu: {path}', { path: result.path }));
      else notify('error', result.message || t('Tanı paketi oluşturulamadı.'));
    } catch (error) {
      notify('error', (error as Error).message);
    } finally {
      setDiagBusy(false);
    }
  }

  useEffect(() => {
    void api.setTrayUpdateCount(updates.length).catch(() => undefined);
  }, [updates.length]);

  useEffect(() => {
    const cleanup = api.onNavigateTab((next) => setTab(next));
    return cleanup;
  }, []);

  useEffect(() => {
    if (tab !== 'home' && tab !== 'updates') return;
    void api
      .pendingRestarts()
      .then(setPendingRestarts)
      .catch(() => undefined);
    void api
      .ignoredUpdates()
      .then(setIgnoredUpdates)
      .catch(() => undefined);
  }, [tab]);

  async function openPackageDetails(pkg: Package) {
    setPackageDetail(null);
    setPackageDetailLoading(true);
    try {
      setPackageDetail(await api.packageDetails(pkg));
    } catch (error) {
      notify(
        'error',
        tf('{name} iÃ§in paket ayrÄ±ntÄ±larÄ± alÄ±namadÄ±: {message}', { name: pkg.name, message: (error as Error).message }),
      );
    } finally {
      setPackageDetailLoading(false);
    }
  }

  async function ignoreUpdate(pkg: Package, onlyAvailable: boolean) {
    const rules = await api.ignoreUpdate({
      name: pkg.name,
      ident: pkg.ident,
      source: pkg.source,
      available: onlyAvailable ? pkg.available : '',
    });
    setIgnoredUpdates(rules);
    await refreshUpdates();
    notify(
      'ok',
      onlyAvailable
        ? tf('{name} iÃ§in {version} sÃ¼rÃ¼mÃ¼ yok sayÄ±lÄ±yor.', { name: pkg.name, version: pkg.available })
        : tf('{name} iÃ§in gÃ¼ncellemeler yok sayÄ±lÄ±yor.', { name: pkg.name }),
    );
  }

  async function unignoreUpdate(rule: IgnoredUpdateRule) {
    const rules = await api.unignoreUpdate({ ident: rule.ident, source: rule.source, available: rule.available });
    setIgnoredUpdates(rules);
    await refreshUpdates();
    notify('ok', tf('{name} gÃ¼ncelleme listesine geri eklendi.', { name: rule.name }));
  }

  const refreshApps = useCallback(async () => {
    const list = await api.installedApps();
    setApps(list);
    setInstalledIds(installedIdSet(list));
    setSelectedApps(new Set());
  }, []);

  /** Kurulum sonrasÄ± kartlar anÄ±nda "kurulu" olur; gecikmeli tarama winget verisiyle doÄŸrular. */
  const refreshAfterInstall = useCallback(async (installed: Array<{ ident: string; source: string }>) => {
    const optimistic = installed.flatMap((item) => [item.ident, `${item.source}:${item.ident}`]).filter(Boolean);
    setInstalledIds((prev) => new Set([...prev, ...optimistic]));
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 1500));
      const list = await api.installedApps();
      setApps(list);
      setInstalledIds((prev) => new Set([...prev, ...installedIdSet(list), ...optimistic]));
      setSelectedApps(new Set());
    } catch {
      // DoÄŸrulama taramasÄ± baÅŸarÄ±sÄ±z olsa bile iyimser "kurulu" durumu korunur.
    }
  }, []);

  /** winget kaldÄ±rma iÅŸlemi bazen gecikmeli yansÄ±r; liste kaybolana kadar birkaÃ§ kez yenilenir. */
  const refreshAfterUninstall = useCallback(
    async (removed: InstalledApp[]) => {
      const keys = new Set(removed.map(appKey));
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const list = await api.installedApps();
        setApps(list);
        setInstalledIds(installedIdSet(list));
        setSelectedApps(new Set());
        if (!list.some((app) => keys.has(appKey(app)))) break;
        if (attempt < 3) await new Promise((resolve) => window.setTimeout(resolve, 1200));
      }
      await refreshUpdates();
    },
    [refreshUpdates],
  );

  const refreshDrivers = useCallback(async () => {
    const result = await api.driversScan();
    setDriverScan(result);
    setSelectedDrivers(new Set());
  }, []);

  const refreshSettings = useCallback(async () => {
    const current = await api.getSettings();
    const winget = await api.wingetVersion();
    const merged = { ...current, wingetAvailable: winget.available, wingetVersion: winget.version };
    setSettings(merged);
    return merged;
  }, []);

  const refreshPrerequisites = useCallback(async () => {
    const list = await api.prereqScan();
    setPrerequisites(list);
    return list;
  }, []);

  const installPrerequisites = useCallback(
    async (items: Prerequisite[]) => {
      setPrereqBusy(items.map((item) => item.id).join(','));
      try {
        for (const item of items) {
          notify('info', tf('Kurulum sÃ¼rÃ¼yor: {name}', { name: item.name }));
          const result = await api.prereqInstall(item.id);
          notify(
            result.ok ? 'ok' : 'error',
            result.ok ? result.message : tf('Kurulum baÅŸarÄ±sÄ±z: {message}', { message: result.message }),
          );
        }
        await refreshPrerequisites();
        await refreshSettings();
      } finally {
        setPrereqBusy(null);
      }
    },
    [tf, notify, refreshPrerequisites, refreshSettings],
  );

  const requestPrerequisiteInstall = useCallback(
    (items: Prerequisite[]) => {
      const pending = items.filter((item) => !item.installed && item.installable);
      if (!pending.length || prereqBusy) return;
      setConfirm({
        title: t('Kurulum onayÄ±'),
        message: tf('Åu bileÅŸenler kurulacak: {names}\n\nKurulum arka planda ve sessiz yÃ¼rÃ¼r; sonuÃ§ bildirilecektir.', {
          names: pending.map((item) => item.name).join(', '),
        }),
        options: [
          { label: t('VazgeÃ§'), value: 'cancel' },
          { label: t('Kur'), value: 'install', kind: 'primary' },
        ],
        onChoose: (value) => {
          if (value === 'install') void installPrerequisites(pending);
        },
      });
    },
    [installPrerequisites, prereqBusy, t, tf],
  );

  const runEnterprisePrerequisites = useCallback(async () => {
    setPrereqBusy('enterprise');
    try {
      const results = await api.prereqAutoInstall();
      const ok = results.filter((result) => result.ok).length;
      notify(
        results.length ? (ok === results.length ? 'ok' : 'error') : 'info',
        results.length
          ? tf('Kurumsal kurulum tamamlandÄ±: {ok}/{total} baÅŸarÄ±lÄ±.', { ok, total: results.length })
          : t('Kurumsal kurulumda eksik bileÅŸen yok.'),
      );
      await refreshPrerequisites();
      await refreshSettings();
    } finally {
      setPrereqBusy(null);
    }
  }, [notify, refreshPrerequisites, refreshSettings, t, tf]);

  useEffect(() => {
    if (!settings || prereqPrompted.current) return;
    prereqPrompted.current = true;
    void (async () => {
      try {
        if (settings.enterpriseSilentPrereqs) {
          await runEnterprisePrerequisites();
          return;
        }
        const list = await refreshPrerequisites();
        const missing = list.filter((item) => item.required && !item.installed);
        if (!missing.length) return;
        setConfirm({
          title: t('Gerekli bileÅŸenler'),
          message: tf('Eksik gerekli bileÅŸenler var: {names}', { names: missing.map((item) => item.name).join(', ') }),
          options: [
            { label: t('Sonra'), value: 'later' },
            { label: t('Åimdi kur'), value: 'install', kind: 'primary' },
          ],
          onChoose: (value) => {
            if (value === 'install') requestPrerequisiteInstall(missing);
          },
        });
      } catch {
        // AÃ§Ä±lÄ±ÅŸta eksik bileÅŸen taramasÄ± baÅŸarÄ±sÄ±zsa uygulama yine kullanÄ±labilir.
      }
    })();
  }, [requestPrerequisiteInstall, runEnterprisePrerequisites, settings, refreshPrerequisites, t, tf]);

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    void (async () => {
      try {
        const loaded = await refreshSettings();
        await refreshSnapshot();
        // Ä°lk Ã§izim ve ilk etkileÅŸim tamamlanmadan aÄŸÄ±r taramalar baÅŸlamasÄ±n.
        await new Promise((resolve) => setTimeout(resolve, 3000));
        if (loaded.autoUpdateScan) void run(t('GÃ¼ncellemeler taranÄ±yor'), refreshUpdates).catch(() => undefined);
        void run(t('Kurulu uygulamalar okunuyor'), refreshApps).catch(() => undefined);
      } catch (error) {
        notify('error', tf('BaÅŸlatma hatasÄ±: {message}', { message: (error as Error).message }));
      }
    })();
  }, [notify, refreshApps, refreshSettings, refreshSnapshot, refreshUpdates, run, t, tf]);

  useEffect(() => {
    let busy = false;
    const timer = window.setInterval(() => {
      if (busy || document.hidden) return;
      busy = true;
      void refreshSnapshot().finally(() => {
        busy = false;
      });
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [refreshSnapshot]);

  useEffect(() => {
    if (settings) void refreshSnapshot();
  }, [refreshSnapshot, settings]);

  const filteredApps = useMemo(() => {
    const query = appQuery.toLocaleLowerCase('tr-TR').trim();
    if (!query) return apps;
    return apps.filter((app) => `${app.name} ${app.publisher} ${app.version} ${app.ident}`.toLocaleLowerCase('tr-TR').includes(query));
  }, [apps, appQuery]);

  const filteredDrivers = useMemo(() => {
    const list = driverScan?.installed ?? [];
    const query = driverQuery.toLocaleLowerCase('tr-TR').trim();
    if (!query) return list;
    return list.filter((item) =>
      `${item.device} ${item.manufacturer} ${item.provider} ${item.version} ${item.deviceClass}`.toLocaleLowerCase('tr-TR').includes(query),
    );
  }, [driverQuery, driverScan]);

  const diskTotalSize = useMemo(() => diskTargets.reduce((total, item) => total + (item.available ? item.size : 0), 0), [diskTargets]);

  const selectedDiskSize = useMemo(
    () => diskTargets.reduce((total, item) => total + (selectedDisk.has(item.key) && item.available ? item.size : 0), 0),
    [diskTargets, selectedDisk],
  );

  const filteredRecommended = useMemo(() => {
    const locale = lang === 'tr' ? 'tr-TR' : 'en';
    const query = recQuery.toLocaleLowerCase(locale).trim();
    const categoryOrder = new Map(CATEGORIES.map((category, index) => [category, index]));
    return CATALOG.filter(
      (item) =>
        // Kurulu uygulamalar kÃ¼tÃ¼phanede listelenmez; kurulum bitince listeden dÃ¼ÅŸer.
        !installedCatalog.has(recKey(item)) &&
        (recCategory === 'TÃ¼mÃ¼' || item.category === recCategory) &&
        (recSource === 'all' || (item.source ?? 'winget') === recSource) &&
        (!query ||
          `${catalogText(item.name, lang)} ${item.ident} ${catalogText(item.description, lang)} ${catalogText(item.category, lang)}`
            .toLocaleLowerCase(locale)
            .includes(query)),
    ).sort((a, b) => {
      const left = categoryOrder.get(a.category) ?? CATEGORIES.length;
      const right = categoryOrder.get(b.category) ?? CATEGORIES.length;
      return left - right || catalogText(a.name, lang).localeCompare(catalogText(b.name, lang), locale);
    });
  }, [installedCatalog, lang, recCategory, recQuery, recSource]);

  /** Sekmelerdeki kategori sÄ±rasÄ±yla aynÄ± sÄ±ralamada kart Ã¼stÃ¼ baÅŸlÄ±klarÄ± Ã¼retir. */
  const groupedRecommended = useMemo(() => {
    const groups: Array<{ category: string; items: RecommendedSoftware[] }> = [];
    const byCategory = new Map<string, RecommendedSoftware[]>();
    for (const item of filteredRecommended) {
      let items = byCategory.get(item.category);
      if (!items) {
        items = [];
        byCategory.set(item.category, items);
        groups.push({ category: item.category, items });
      }
      items.push(item);
    }
    return groups;
  }, [filteredRecommended]);

  const selectedRecommended = useMemo(() => CATALOG.filter((item) => selectedRec.has(recKey(item))), [selectedRec]);

  function toggle(setter: Dispatch<SetStateAction<Set<string>>>, key: string) {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function addKitToSelection(kit: (typeof KITS)[number]) {
    const keys = kitItems(kit)
      .map(recKey)
      .filter((key) => !installedCatalog.has(key));
    setSelectedRec((prev) => {
      if (keys.every((key) => prev.has(key))) return prev;
      const next = new Set(prev);
      keys.forEach((key) => next.add(key));
      return next;
    });
  }

  function toggleAll<T>(items: T[], keyOf: (item: T) => string, selected: Set<string>, setter: Dispatch<SetStateAction<Set<string>>>) {
    setter(selected.size === items.length ? new Set() : new Set(items.map(keyOf)));
  }

  const filteredRegIssues = useMemo(
    () =>
      regIssues.filter((issue) => {
        if (regFilter === 'broken') return issue.fixable === true;
        if (regFilter === 'warning') return issue.risk === 'critical' || issue.category === 'com-hijack';
        if (regFilter === 'critical') return issue.system === true || issue.risk === 'critical';
        return true;
      }),
    [regIssues, regFilter],
  );

  useEffect(() => {
    if (tab === 'packages') {
      void api
        .packageBackupList()
        .then(setPackageBackups)
        .catch((error: Error) => notify('error', error.message));
    }
    if (tab === 'privacy') {
      void api
        .privacyList()
        .then(setPrivacyTweaks)
        .catch((error: Error) => notify('error', error.message));
    }
    if (tab === 'tweaks') {
      void api
        .tweaksList()
        .then(setSystemTweaks)
        .catch((error: Error) => notify('error', error.message));
      void api
        .tweaksBackupFolder()
        .then(setTweakBackupPath)
        .catch(() => undefined);
    }
    if (tab === 'profiles') {
      void api
        .profileList()
        .then(setProfiles)
        .catch((error: Error) => notify('error', error.message));
    }
    if (tab === 'dns') {
      void api
        .dnsProviders()
        .then(setDnsProviders)
        .catch((error: Error) => notify('error', error.message));
      void api
        .dnsCurrent()
        .then(setDnsCurrentState)
        .catch((error: Error) => notify('error', error.message));
    }
    if (tab === 'analysis' && !analysisRoot) {
      setAnalysisRoot(settings?.drive || (CAPABILITIES.kind === 'windows' ? 'C:\\' : '/'));
    }
  }, [tab, settings?.drive, analysisRoot, notify]);

  function askFileDelete(mode: 'recycle' | 'permanent') {
    const paths = [...selectedFiles];
    if (!paths.length) return;
    setConfirm({
      title: mode === 'recycle' ? t('SeÃ§ilen dosyalarÄ± kutuya taÅŸÄ±') : t('SeÃ§ilen dosyalarÄ± kalÄ±cÄ± sil'),
      message:
        mode === 'recycle'
          ? tf("{count} dosya Geri DÃ¶nÃ¼ÅŸÃ¼m Kutusu'na taÅŸÄ±nacak. Referans klasÃ¶rler ve hariÃ§ tutulanlar atlanÄ±r.", {
              count: paths.length,
            })
          : tf('{count} dosya kalÄ±cÄ± olarak silinecek. Bu iÅŸlem geri alÄ±namaz.', { count: paths.length }),
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        {
          label: mode === 'recycle' ? t('Kutuya taÅŸÄ±') : t('KalÄ±cÄ± sil'),
          value: 'delete',
          kind: mode === 'recycle' ? 'primary' : 'danger',
        },
      ],
      onChoose: (value) => {
        if (value !== 'delete') return;
        void run(t('Dosyalar iÅŸleniyor'), async () => {
          const results = await api.fileDelete(paths, referenceRoots, mode);
          const ok = results.filter((result) => result.ok).length;
          notify(ok ? 'ok' : 'error', tf('{ok}/{total} dosya iÅŸlendi.', { ok, total: results.length }));
          setSelectedFiles(new Set());
          setFileResult(
            await api.fileScan({
              roots: fileRoots,
              referenceRoots,
              minSize: Math.max(1, Number(fileMinSize) || 128) * 1024 * 1024,
              maxResults: 200_000,
            }),
          );
        });
      },
    });
  }

  function askAutorun(item: AutorunItem, enabled: boolean) {
    const label = enabled ? t('Girdiyi etkinleÅŸtir') : t('Girdiyi devre dÄ±ÅŸÄ± bÄ±rak');
    setConfirm({
      title: `${label}: ${item.name}`,
      message:
        item.category === 'service'
          ? t('Servisin baÅŸlangÄ±Ã§ durumu deÄŸiÅŸtirilecek. Ã–zgÃ¼n durum yedek dosyasÄ±na kaydedilir.')
          : item.category === 'task'
            ? t('ZamanlÄ± gÃ¶revin durumu deÄŸiÅŸtirilecek. Ã–zgÃ¼n durum yedek dosyasÄ±na kaydedilir.')
            : t('KayÄ±t deÄŸeri deÄŸiÅŸtirilmeden Ã¶nce .reg yedeÄŸi alÄ±nÄ±r; yedek alÄ±namazsa deÄŸiÅŸiklik yapÄ±lmaz.'),
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        { label: label, value: 'apply', kind: enabled ? 'primary' : 'danger' },
      ],
      onChoose: (value) => {
        if (value !== 'apply') return;
        void run(label, async () => {
          const result = await api.autorunSet(item, enabled);
          notify(
            result.ok ? 'ok' : 'error',
            result.ok ? `${result.message}${result.backupPath ? ` ${t('Yedek:')} ${result.backupPath}` : ''}` : result.message,
          );
          setAutoruns(await api.autorunScan());
        });
      },
    });
  }

  function askPrivacy(tweak: PrivacyTweak, apply: boolean) {
    const label = apply ? t('AyarÄ± uygula') : t('Eski ayarÄ± geri yÃ¼kle');
    setConfirm({
      title: `${label}: ${tweak.title}`,
      message: apply
        ? t('Ayar uygulanmadan Ã¶nce ilgili kayÄ±t anahtarÄ±nÄ±n .reg yedeÄŸi alÄ±nÄ±r ve Ã¶zgÃ¼n deÄŸer saklanÄ±r.')
        : t('Ã–zgÃ¼n deÄŸer geri yazÄ±lacak; deÄŸiÅŸiklikten Ã¶nce yeniden .reg yedeÄŸi alÄ±nÄ±r.'),
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        { label: label, value: 'apply', kind: apply ? 'primary' : 'danger' },
      ],
      onChoose: (value) => {
        if (value !== 'apply') return;
        void run(label, async () => {
          const result = await api.privacySet(tweak, apply);
          notify(result.ok ? 'ok' : 'error', result.ok ? result.message : result.message);
          setPrivacyTweaks(await api.privacyList());
        });
      },
    });
  }

  function askTweak(tweak: SystemTweak, apply: boolean) {
    const label = apply ? t('AyarÄ± uygula') : t('Geri al');
    setConfirm({
      title: `${label}: ${tweak.title}`,
      message: apply
        ? tf(
            '{title} uygulanacak. DeÄŸiÅŸiklik Ã¶ncesi zorunlu .reg yedeÄŸi alÄ±nÄ±r ve Ã¶zgÃ¼n deÄŸer JSON dosyasÄ±na kaydedilir; yedek alÄ±namazsa ayar deÄŸiÅŸtirilmez.',
            { title: t(tweak.title) },
          )
        : t('Ã–zgÃ¼n deÄŸer geri yazÄ±lacak. Mevcut durum yeniden yedeklenir; Ã¶nceki JSON kaydÄ±ndan Ã¶zgÃ¼n deÄŸer okunur.'),
      warning: tweak.admin ? t('Bu ayar yÃ¶netici izni gerektirir.') : undefined,
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        { label, value: 'apply', kind: apply ? 'primary' : 'danger' },
      ],
      onChoose: (value) => {
        if (value !== 'apply') return;
        void run(label, async () => {
          const result = await api.tweaksSet(tweak.id, apply);
          setTweakActionResult(result);
          notify(
            result.ok ? 'ok' : 'error',
            result.ok ? `${result.message}${result.backupPath ? ` ${t('Yedek:')} ${result.backupPath}` : ''}` : result.message,
          );
          setSystemTweaks(await api.tweaksList());
        });
      },
    });
  }

  function askProfile(profile: OptimizationProfile, apply: boolean) {
    const label = apply ? t('Profili uygula') : t('Profili geri al');
    setConfirm({
      title: `${label}: ${profile.title}`,
      message: tf(
        '{title} profili {count} ayarÄ± {action}. Her ayar iÃ§in ayrÄ± yedek alÄ±nÄ±r; baÅŸarÄ±sÄ±z ayarlar raporlanÄ±r ve diÄŸerlerine devam edilir.',
        {
          title: profile.title,
          count: profile.tweakIds.length,
          action: apply ? t('uygulayacak') : t('geri alacak'),
        },
      ),
      warning: t('Profil uygulandÄ±ktan sonra bazÄ± ayarlar iÃ§in yeniden baÅŸlatma gerekebilir.'),
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        { label, value: 'apply', kind: apply ? 'primary' : 'danger' },
      ],
      onChoose: (value) => {
        if (value !== 'apply') return;
        void run(label, async () => {
          const result = await api.profileApply(profile.id as ProfileId, apply);
          setProfileResult(result);
          notify(result.ok ? 'ok' : 'error', result.message);
          setSystemTweaks(await api.tweaksList());
        });
      },
    });
  }

  function askDnsSwitch(provider: DnsProvider) {
    setConfirm({
      title: tf('DNS deÄŸiÅŸtir: {name}', { name: provider.name }),
      message: tf(
        'Etkin tÃ¼m aÄŸ baÄŸdaÅŸtÄ±rÄ±cÄ±larÄ±nÄ±n DNS sunucularÄ± {primary} ve {secondary} olarak ayarlanacak. DeÄŸiÅŸiklikten Ã¶nce arabirim kayÄ±t defteri yedeÄŸi alÄ±nÄ±r.',
        {
          primary: provider.primary,
          secondary: provider.secondary,
        },
      ),
      warning: t('BaÄŸlantÄ± kÄ±sa sÃ¼re kesilebilir. VPN veya kurumsal DNS kullanÄ±yorsanÄ±z devam etmeyin.'),
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        { label: t('DeÄŸiÅŸtir'), value: 'apply', kind: 'primary' },
      ],
      onChoose: (value) => {
        if (value !== 'apply') return;
        void run(t('DNS deÄŸiÅŸtiriliyor'), async () => {
          const result = await api.dnsSwitch(provider.id as DnsProviderId);
          if (!result.ok) throw new Error(result.message);
          setDnsSwitchResult(result.message);
          notify('ok', `${result.message}${result.backupPath ? ` ${t('Yedek:')} ${result.backupPath}` : ''}`);
          setDnsCurrentState(await api.dnsCurrent());
        });
      },
    });
  }

  function askDnsReset() {
    setConfirm({
      title: t('DNS ayarlarÄ±nÄ± sÄ±fÄ±rla'),
      message: t(
        'Etkin aÄŸ baÄŸdaÅŸtÄ±rÄ±cÄ±larÄ±ndaki Ã¶zel DNS sunucularÄ± kaldÄ±rÄ±lacak ve adresler DHCPâ€™den alÄ±nacak. Arabirim kayÄ±t defteri yedeÄŸi zorunludur.',
      ),
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        { label: t('SÄ±fÄ±rla'), value: 'apply', kind: 'danger' },
      ],
      onChoose: (value) => {
        if (value !== 'apply') return;
        void run(t('DNS sÄ±fÄ±rlanÄ±yor'), async () => {
          const result = await api.dnsReset();
          if (!result.ok) throw new Error(result.message);
          setDnsSwitchResult(result.message);
          notify('ok', `${result.message}${result.backupPath ? ` ${t('Yedek:')} ${result.backupPath}` : ''}`);
          setDnsCurrentState(await api.dnsCurrent());
        });
      },
    });
  }

  function updateSchedule(id: string, patch: Partial<ScheduleTask>) {
    const next = schedules.map((task) => (task.id === id ? { ...task, ...patch } : task));
    setSchedules(next);
    void api
      .scheduleSave(next)
      .then(setSchedules)
      .catch((error: Error) => notify('error', error.message));
  }

  function patchSettings(patch: Partial<Settings>) {
    setSettings((prev) => (prev ? { ...prev, ...patch } : prev));
    void api.setSettings(patch).catch((error: Error) => notify('error', error.message));
  }

  function applyContextMenuStyle(style: ContextMenuStyle) {
    const label = style === 'windows10' ? t('Windows 10 saÄŸ tÄ±k menÃ¼sÃ¼ne geÃ§') : t('Windows 11 menÃ¼sÃ¼ne geÃ§');
    setConfirm({
      title: label,
      message: t(
        'Bu iÅŸlem HKCU kayÄ±t defterini deÄŸiÅŸtirir ve Windows Gezginiâ€™ni yeniden baÅŸlatÄ±r. AÃ§Ä±k dosya pencereleri kapanabilir.',
      ),
      options: [
        { label: t('Sonra'), value: 'later' },
        { label: t('DeÄŸiÅŸtir'), value: 'apply', kind: 'primary' },
      ],
      onChoose: (value) => {
        if (value !== 'apply') return;
        void run(label, async () => {
          const result = await api.contextMenuSet(style);
          const explorer = result.explorerRestarted
            ? t('Gezgin yeniden baÅŸlatÄ±ldÄ±.')
            : t('Gezgin yeniden baÅŸlatÄ±lamadÄ±; oturumu kapatÄ±p aÃ§Ä±n.');
          notify(
            result.ok ? 'ok' : 'error',
            result.ok
              ? `${t('MenÃ¼ stili gÃ¼ncellendi.')} ${explorer}`
              : tf('MenÃ¼ stili deÄŸiÅŸtirilemedi: {message}', { message: result.message }),
          );
          setContextMenu(await api.contextMenuStatus());
        });
      },
    });
  }

  function toggleShellExtension(item: ShellExtensionItem) {
    const enabled = !item.enabled;
    const label = enabled ? tf('{name} eklentisini aÃ§', { name: item.label }) : tf('{name} eklentisini kapat', { name: item.label });
    setConfirm({
      title: label,
      message: enabled
        ? t(
            'SeÃ§ili saÄŸ tÄ±k eklentisi yeniden etkinleÅŸtirilecek. DeÄŸiÅŸiklikten Ã¶nce .reg yedeÄŸi alÄ±nÄ±r ve Windows Gezgini yeniden baÅŸlatÄ±lÄ±r.',
          )
        : t(
            'SeÃ§ili saÄŸ tÄ±k eklentisi Gezgin menÃ¼sÃ¼nde gizlenecek. DeÄŸiÅŸiklikten Ã¶nce .reg yedeÄŸi alÄ±nÄ±r ve Windows Gezgini yeniden baÅŸlatÄ±lÄ±r.',
          ),
      warning: item.isSystem
        ? t(
            'Bu girdi Windows veya imzalÄ± bir sistem bileÅŸenine ait olabilir. KapatÄ±lmasÄ± sistem araÃ§larÄ±nÄ± gizleyebilir; yedek dosyasÄ±yla geri alÄ±nabilir.',
          )
        : undefined,
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        { label: enabled ? t('AÃ§') : t('Kapat'), value: 'apply', kind: enabled ? 'primary' : 'danger' },
      ],
      onChoose: (value) => {
        if (value !== 'apply') return;
        setShellExtensionBusy(item.id);
        void run(label, async () => {
          const result: ShellExtensionActionResult = await api.shellExtensionSet(item.id, enabled);
          notify(
            result.ok ? 'ok' : 'error',
            result.ok ? result.message : tf('SaÄŸ tÄ±k eklentisi deÄŸiÅŸtirilemedi: {message}', { message: result.message }),
          );
          if (result.backupPath) notify('info', tf('Yedek: {path}', { path: result.backupPath }));
          if (result.explorerRestarted) notify('info', t('Gezgin yeniden baÅŸlatÄ±ldÄ±.'));
          setShellExtensions(await api.shellExtensions());
        }).finally(() => setShellExtensionBusy(null));
      },
    });
  }

  function requestClose() {
    const behavior = settings?.closeBehavior ?? 'ask';
    if (behavior === 'tray') {
      void api.windowAction('close-to-tray');
      return;
    }
    if (behavior === 'quit') {
      void api.windowAction('close');
      return;
    }
    setRememberClose(false);
    setClosePrompt(true);
  }

  function chooseClose(target: 'tray' | 'quit') {
    if (rememberClose) patchSettings({ closeBehavior: target });
    setClosePrompt(false);
    void api.windowAction(target === 'tray' ? 'close-to-tray' : 'close');
  }

  function saveRegFix(id: ManagedPolicyFixId) {
    void run(t('Dosya kaydediliyor'), async () => {
      const result = await api.managedPolicySave(id);
      notify(result.ok ? 'ok' : result.message === 'Kaydetme iptal edildi.' ? 'info' : 'error', result.message);
    });
  }

  function applyRegFix(id: ManagedPolicyFixId) {
    const fix = managedFixes.find((item) => item.id === id);
    setConfirm({
      title: t('.reg dosyasÄ±nÄ± uygula'),
      message: tf('{title} â€” Yedek alÄ±nmadan hiÃ§bir ilke anahtarÄ± silinmez. {warning}', {
        title: t(fix?.title ?? ''),
        warning: t(fix?.warning ?? ''),
      }),
      options: [
        { label: t('Sonra'), value: 'later' },
        { label: t('Uygula'), value: 'apply', kind: 'primary' },
      ],
      onChoose: (value) => {
        if (value !== 'apply') return;
        void run(t('.reg dosyasÄ± uygulanÄ±yor'), async () => {
          const result = await api.managedPolicyApply(id);
          notify(result.ok ? 'ok' : 'error', result.message);
        });
      },
    });
  }

  function addFolders(paths: string[]) {
    if (!settings) return;
    const clean = paths.map((item) => item.trim()).filter(Boolean);
    if (!clean.length) return;
    const current = settings.excludedFolders.map((item) => item.toLowerCase());
    const added = [...new Set(clean.filter((item) => !current.includes(item.toLowerCase())))];
    if (!added.length) {
      notify('info', t('KlasÃ¶r zaten ekli.'));
      return;
    }
    patchSettings({ excludedFolders: [...settings.excludedFolders, ...added] });
    setFolderInput('');
  }

  function addExtensions(value: string) {
    if (!settings) return;
    const extensions = parseExtensions(value);
    if (!extensions.length) {
      notify('info', t('GeÃ§erli bir uzantÄ± girin (Ã¶rn. .log).'));
      return;
    }
    patchSettings({ excludedExtensions: [...new Set([...settings.excludedExtensions, ...extensions])] });
    setExtensionInput('');
  }

  async function openLeftovers(apps: InstalledApp[]) {
    const label = apps.length === 1 ? apps[0].name : tf('{count} uygulama', { count: apps.length });
    const requestId = `scan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    leftoverRequestId.current = requestId;
    leftoverCancelled.current = false;
    setLeftoverTarget({ label, apps });
    setLeftovers([]);
    setSelectedLeftovers(new Set());
    setLeftoverProgress(null);
    setLeftoverScanning(true);
    await run(t('KalÄ±ntÄ±lar taranÄ±yor'), async () => {
      try {
        // Tek tarama: kÃ¶k dizinler bir kez gezilir, tÃ¼m uygulamalar aynÄ± anda eÅŸleÅŸtirilir.
        const scanned = await api.scanLeftoversBatch(
          apps.map((app) => ({ name: app.name, ident: app.ident, installLocation: app.installLocation })),
          requestId,
        );
        const merged = new Map<string, Leftover>();
        for (const group of scanned) {
          for (const item of group.items) if (!merged.has(item.path)) merged.set(item.path, item);
        }
        const result = [...merged.values()];
        setLeftovers(result);
        setSelectedLeftovers(new Set(result.map((item) => item.path)));
        if (leftoverCancelled.current) notify('info', t('Tarama iptal edildi; bulunan Ã¶ÄŸeler listelendi.'));
        else if (!result.length) notify('info', tf('{name} iÃ§in kalÄ±ntÄ± bulunamadÄ±.', { name: label }));
      } finally {
        setLeftoverScanning(false);
        setLeftoverProgress(null);
      }
    });
  }

  function cancelLeftoverScan() {
    leftoverCancelled.current = true;
    api.cancelLeftovers(leftoverRequestId.current);
  }

  function askLeftoverDelete(mode: 'recycle' | 'permanent') {
    const items = leftovers.filter((item) => selectedLeftovers.has(item.path));
    if (!items.length) {
      notify('info', t('Silmek iÃ§in en az bir kalÄ±ntÄ± seÃ§in.'));
      return;
    }
    const perform = () =>
      run(t('KalÄ±ntÄ±lar siliniyor'), async () => {
        const results = await api.deleteLeftovers(items, mode);
        const ok = results.filter((result) => result.ok).length;
        setLeftovers((prev) => prev.filter((item) => !results.some((result) => result.ok && result.path === item.path)));
        setSelectedLeftovers(new Set());
        notify(ok ? 'ok' : 'error', tf('{ok}/{total} kalÄ±ntÄ± temizlendi.', { ok, total: results.length }));
      });

    if (mode === 'permanent') {
      setConfirm({
        title: t('KalÄ±cÄ± silme onayÄ±'),
        message: tf(
          "{count} Ã¶ÄŸe Geri DÃ¶nÃ¼ÅŸÃ¼m Kutusu'na gitmeden kalÄ±cÄ± olarak silinecek. Bu iÅŸlem geri alÄ±namaz. Devam edilsin mi?",
          {
            count: items.length,
          },
        ),
        options: [
          { label: t('VazgeÃ§'), value: 'cancel' },
          { label: t('Evet, kalÄ±cÄ± olarak sil'), value: 'delete', kind: 'danger' },
        ],
        onChoose: (value) => {
          if (value === 'delete') void perform();
        },
      });
    } else {
      void perform();
    }
  }

  const refreshBloatware = useCallback(async () => {
    const list = await api.bloatwareScan();
    setBloatware(list);
    setSelectedBloatware(new Set());
  }, []);

  function removeSelectedBloatware() {
    const chosen = bloatware.filter((item) => selectedBloatware.has(item.id));
    if (!chosen.length) {
      notify('info', t('KaldÄ±rmak iÃ§in en az bir yazÄ±lÄ±m seÃ§in.'));
      return;
    }
    const windows = chosen.filter((item) => item.kind === 'windows-app').length;
    setConfirm({
      title: t('Ã–n yÃ¼klÃ¼ yazÄ±lÄ±mlarÄ± kaldÄ±r'),
      message: tf('{count} yazÄ±lÄ±m kaldÄ±rÄ±lacak: {win} Windows uygulamasÄ±, {oem} OEM yazÄ±lÄ±mÄ±.', {
        count: chosen.length,
        win: windows,
        oem: chosen.length - windows,
      }),
      warning: t(
        'Bu iÅŸlem geri alÄ±namaz. KaldÄ±rÄ±lan uygulamalar Microsoft Store veya Ã¼retici web sitesi Ã¼zerinden yeniden yÃ¼klenebilir.',
      ),
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        { label: t('Evet, kalÄ±cÄ± olarak kaldÄ±r'), value: 'remove', kind: 'danger' },
      ],
      onChoose: (value) => {
        if (value !== 'remove') return;
        void run(tf('{count} yazÄ±lÄ±m kaldÄ±rÄ±lÄ±yor', { count: chosen.length }), async () => {
          if (
            !(await ensureRestorePoint()) &&
            !window.confirm(
              t('Geri yÃ¼kleme noktasÄ± oluÅŸturulamadÄ±. SeÃ§ilen uygulamalarÄ±n kaldÄ±rÄ±lmasÄ±na yine de devam etmek istiyor musunuz?'),
            )
          ) {
            return;
          }
          const results = await api.bloatwareRemove(chosen);
          const ok = results.filter((result) => result.ok).length;
          await refreshBloatware();
          notify(ok ? 'ok' : 'error', tf('{ok}/{total} yazÄ±lÄ±m kaldÄ±rÄ±ldÄ±.', { ok, total: results.length }));
        });
      },
    });
  }

  async function installSoftware(items: RecommendedSoftware[]) {
    if (!items.length) return;
    const silent = settings?.silentInstall ?? true;
    const requestId = `install-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    installRequestId.current = requestId;
    setInstallQueue(null);
    setInstalling(true);
    try {
      if (
        !(await ensureRestorePoint()) &&
        !window.confirm(t('Geri yÃ¼kleme noktasÄ± oluÅŸturulamadÄ±. Kurulum iÅŸlemine yine de devam etmek istiyor musunuz?'))
      ) {
        return;
      }
      const results = await api.installQueue(
        items.map((item) => ({
          name: item.name,
          ident: item.ident,
          source: item.source ?? 'winget',
        })),
        silent,
        requestId,
      );
      const ok = results.filter((result) => result.ok).length;
      const succeeded = new Set(results.filter((result) => result.ok).map((result) => `${result.source}:${result.ident}`));
      setFailedInstallItems(items.filter((item) => !succeeded.has(`${item.source ?? 'winget'}:${item.ident}`)));
      notify(ok === results.length ? 'ok' : 'error', tf('{ok}/{total} kurulum tamamlandÄ±.', { ok, total: results.length }));
      await refreshAfterInstall(
        results
          .filter((result) => result.ok)
          .map((result) => ({
            ident: result.ident,
            source: result.source,
          })),
      );
      setSelectedRec(new Set());
    } catch (error) {
      setFailedInstallItems(items);
      notify('error', tf('Kurulum kuyruÄŸu baÅŸlatÄ±lamadÄ±: {message}', { message: (error as Error).message }));
    } finally {
      setInstalling(false);
      setInstallQueue(null);
    }
  }

  function cancelInstallQueue() {
    api.installCancel(installRequestId.current);
    notify('info', t('Kurulum kuyruÄŸu iptal ediliyorâ€¦'));
  }

  async function uninstallOne(app: InstalledApp): Promise<boolean> {
    const result = await api.uninstallApp({
      name: app.name,
      ident: app.ident,
      version: app.version,
      installLocation: app.installLocation,
    });
    if (result.ok) {
      notify('ok', result.message);
      pushUndo({
        title: `${app.name} kaldÄ±rÄ±ldÄ±`,
        description: app.ident,
        onUndo: async () => {
          // Geri alma: winget ile yeniden kurmayÄ± dene
          await api.wingetInstall(app.ident, true);
        },
      });
    } else notify('error', result.message);
    return result.ok;
  }

  function scanLeftoversAfterRemoval(apps: InstalledApp[]) {
    if (!apps.length || !settings?.autoLeftoverScan) return;
    // Ãœretici kaldÄ±rÄ±cÄ±sÄ± biter bitmez kalÄ±ntÄ± taramasÄ± aÃ§Ä±lÄ±r.
    // Dosya/kayÄ±t silme ise yalnÄ±zca kullanÄ±cÄ± Ã¶ÄŸeleri seÃ§ip ayrÄ±ca onayladÄ±ÄŸÄ±nda yapÄ±lÄ±r.
    void openLeftovers(apps);
  }

  async function uninstallApp(app: InstalledApp) {
    setConfirm({
      title: tf('{name} kaldÄ±rÄ±lsÄ±n mÄ±?', { name: app.name }),
      message: tf(
        '{name} uygulamasÄ±nÄ±n kendi kaldÄ±rÄ±cÄ±sÄ± Ã§alÄ±ÅŸtÄ±rÄ±lacak. Etkinse deÄŸiÅŸiklikten Ã¶nce geri yÃ¼kleme noktasÄ± alÄ±nÄ±r; oluÅŸturulamazsa iÅŸlem durur. KaldÄ±rma bitince kalÄ±ntÄ±lar otomatik taranÄ±r; silme iÃ§in ayrÄ±ca onay istenir.',
        { name: app.name },
      ),
      warning: t(
        'Bu iÅŸlem geri alÄ±namaz. KaldÄ±rÄ±lan uygulamalar Microsoft Store veya Ã¼retici web sitesi Ã¼zerinden yeniden yÃ¼klenebilir.',
      ),
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        { label: t('KaldÄ±r'), value: 'remove', kind: 'danger' },
      ],
      onChoose: (value) => {
        if (value !== 'remove') return;
        void run(tf('{name} kaldÄ±rÄ±lÄ±yor', { name: app.name }), async () => {
          if (
            !(await ensureRestorePoint()) &&
            !window.confirm(t('Geri yÃ¼kleme noktasÄ± oluÅŸturulamadÄ±. KaldÄ±rma iÅŸlemine yine de devam etmek istiyor musunuz?'))
          ) {
            return;
          }
          const removed = await uninstallOne(app);
          await refreshAfterUninstall(removed ? [app] : []);
          if (removed) scanLeftoversAfterRemoval([app]);
        });
      },
    });
  }

  async function upgradePackages(items: Package[]) {
    if (!items.length) return;
    const silent = settings?.silentInstall ?? true;
    const requestId = `update-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    updateQueueRequestId.current = requestId;
    setUpdateQueueProgress(null);
    setUpdatingQueue(true);
    try {
      if (
        !(await ensureRestorePoint()) &&
        !window.confirm(t('Geri yÃ¼kleme noktasÄ± oluÅŸturulamadÄ±. GÃ¼ncellemeleri yine de devam etmek istiyor musunuz?'))
      ) {
        return;
      }
      const results = await api.updateQueue(items, silent, requestId);
      const ok = results.filter((result) => result.ok).length;
      const succeeded = new Set(results.filter((result) => result.ok).map((result) => `${result.source}:${result.ident}`));
      setFailedUpdateItems(items.filter((item) => !succeeded.has(`${item.source}:${item.ident}`)));
      notify(ok === results.length ? 'ok' : 'error', tf('{ok}/{total} gÃ¼ncelleme tamamlandÄ±.', { ok, total: results.length }));
      for (const result of results.filter((entry) => !entry.ok)) {
        notify('error', tf('{name} gÃ¼ncellenemedi: {message}', { name: result.name, message: result.message }));
      }
      await refreshUpdates();
      await refreshApps();
    } catch (error) {
      setFailedUpdateItems(items);
      notify('error', tf('GÃ¼ncelleme kuyruÄŸu baÅŸlatÄ±lamadÄ±: {message}', { message: (error as Error).message }));
    } finally {
      setUpdatingQueue(false);
      setUpdateQueueProgress(null);
    }
  }

  function cancelUpdateQueue() {
    api.updateQueueCancel(updateQueueRequestId.current);
    notify('info', t('GÃ¼ncelleme kuyruÄŸu iptal ediliyorâ€¦'));
  }

  function cancelAllQueues() {
    if (installing) api.installCancel(installRequestId.current);
    if (updatingQueue) api.updateQueueCancel(updateQueueRequestId.current);
    notify('info', t('Aktif kuyruklar iptal ediliyorâ€¦'));
  }

  function requestPin() {
    const ident = pinIdent.trim();
    if (!ident) {
      notify('error', t('Paket kimliÄŸi gerekli.'));
      return;
    }
    setConfirm({
      title: tf('{ident} sabitlensin mi?', { ident }),
      message: t('Paket mevcut sÃ¼rÃ¼mÃ¼nde sabitlenir ve winget gÃ¼ncellemelerinde atlanÄ±r.'),
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        { label: t('Sabitle'), value: 'pin', kind: 'danger' },
      ],
      onChoose: (value) => {
        if (value !== 'pin') return;
        void run(
          tf('{ident} sabitleniyor', { ident }),
          async () => {
            const code = await api.wingetPinAdd(ident);
            if (code !== 0) throw new Error(tf('winget pin add kod {code}.', { code }));
            setPinIdent('');
            await refreshPins();
          },
          tf('{ident} sabitlendi.', { ident }),
        );
      },
    });
  }

  function requestUnpin(pin: WingetPin) {
    setConfirm({
      title: tf('{ident} sabitlemesi kaldÄ±rÄ±lsÄ±n mÄ±?', { ident: pin.ident }),
      message: t('Paket yeniden winget gÃ¼ncellemelerine dahil edilir.'),
      options: [
        { label: t('VazgeÃ§'), value: 'cancel' },
        { label: t('Sabitlemeyi kaldÄ±r'), value: 'unpin', kind: 'danger' },
      ],
      onChoose: (value) => {
        if (value !== 'unpin') return;
        void run(
          tf('{ident} sabitlemesi kaldÄ±rÄ±lÄ±yor', { ident: pin.ident }),
          async () => {
            const code = await api.wingetPinRemove(pin.ident);
            if (code !== 0) throw new Error(tf('winget pin remove kod {code}.', { code }));
            await refreshPins();
          },
          tf('{ident} sabitlemesi kaldÄ±rÄ±ldÄ±.', { ident: pin.ident }),
        );
      },
    });
  }

  const activeProgress = updatingQueue ? updateQueueProgress : installQueue;
  const activeTitle = updatingQueue ? t('GÃ¼ncelleme kuyruÄŸu') : t('Kurulum kuyruÄŸu');

  return (
    <div className="app-root">
      <a className="skip-link" href="#main-content">
        {t('Ä°Ã§eriÄŸe atla')}
      </a>
      <header
        className="window-bar"
        onDoubleClick={(event) => {
          if ((event.target as HTMLElement).closest('button')) return;
          void api.windowAction('maximize');
        }}
      >
        <div className="window-title-area">
          <img className="window-icon" src="./icon.png" alt="" />
          <span className="window-title">
            {t('Pars Sistem YÃ¶neticisi')}
            <span className="window-sep"> â€” </span>
            {t(TABS.find((item) => item.id === tab)?.label ?? '')}
          </span>
        </div>
        <div className="window-controls">
          <div className="theme-switcher">
            <button
              className={`window-btn theme-btn${themeMenuOpen ? ' open' : ''}`}
              title={t('TemayÄ± deÄŸiÅŸtir')}
              aria-label={t('TemayÄ± deÄŸiÅŸtir')}
              aria-expanded={themeMenuOpen}
              aria-haspopup="menu"
              onClick={() => setThemeMenuOpen((open) => !open)}
            >
              <Glyph name={currentTheme === 'system' ? 'SunMoon' : appliedTheme === 'fluent' ? 'Moon' : 'Sun'} size={15} />
            </button>
            {themeMenuOpen && (
              <div
                className="theme-menu"
                role="menu"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setThemeMenuOpen(false);
                }}
              >
                <button
                  role="menuitemradio"
                  aria-checked={currentTheme === 'windows11'}
                  className={currentTheme === 'windows11' ? 'active' : ''}
                  onClick={() => applyTheme('windows11')}
                >
                  <span className="theme-icon" aria-hidden="true">
                    <Glyph name="Sun" size={14} />
                  </span>
                  {t('AÃ§Ä±k Mod')}
                </button>
                <button
                  role="menuitemradio"
                  aria-checked={currentTheme === 'fluent'}
                  className={currentTheme === 'fluent' ? 'active' : ''}
                  onClick={() => applyTheme('fluent')}
                >
                  <span className="theme-icon" aria-hidden="true">
                    <Glyph name="Moon" size={14} />
                  </span>
                  {t('Koyu Mod')}
                </button>
                <button
                  role="menuitemradio"
                  aria-checked={currentTheme === 'system'}
                  className={currentTheme === 'system' ? 'active' : ''}
                  onClick={() => applyTheme('system')}
                >
                  <span className="theme-icon" aria-hidden="true">
                    <Glyph name="SunMoon" size={14} />
                  </span>
                  {t('Sistem')}
                </button>
              </div>
            )}
          </div>
          <button
            className="window-btn"
            title={t('Pencereyi kÃ¼Ã§Ã¼lt')}
            aria-label={t('Pencereyi kÃ¼Ã§Ã¼lt')}
            onClick={() => void api.windowAction('minimize')}
          >
            <Glyph name="Minus" size={14} />
          </button>
          <button
            className="window-btn"
            title={t(maximized ? 'Pencereyi geri yÃ¼kle' : 'Pencereyi bÃ¼yÃ¼t')}
            aria-label={t(maximized ? 'Pencereyi geri yÃ¼kle' : 'Pencereyi bÃ¼yÃ¼t')}
            onClick={() => void api.windowAction('maximize')}
          >
            <Glyph name={maximized ? 'Maximize2' : 'Maximize'} size={14} />
          </button>
          <button className="window-btn window-close" title={t('Kapat')} aria-label={t('Kapat')} onClick={requestClose}>
            <Glyph name="X" size={14} />
          </button>
        </div>
      </header>

      {(updatingQueue || installing) && (
        <div className="global-progress" role="status" aria-live="polite">
          <div className="global-progress-info">
            <b>{activeTitle}</b>
            <span className="global-progress-name">
              {activeProgress
                ? activeProgress.phase === 'done'
                  ? t('TamamlandÄ±')
                  : updatingQueue
                    ? t('GÃ¼ncelleniyor')
                    : t('Kuruluyor')
                : t('BaÅŸlatÄ±lÄ±yorâ€¦')}
              {activeProgress ? `: ${activeProgress.name}` : ''}
            </span>
            <span className="muted small global-progress-count">
              {activeProgress ? tf('{current}/{total}', { current: activeProgress.index + 1, total: activeProgress.total }) : ''}
            </span>
            <span className="muted small global-progress-network">
              {t('AÄŸ')}: {networkBytesPerSecond ? `${sizeText(networkBytesPerSecond)}/s` : 'â€”'}
            </span>
            <span className="global-progress-metrics mono">
              {activeProgress ? `${activeProgress.percent}%` : '0%'}
              {activeProgress?.speed ? ` Â· ${activeProgress.speed}` : ''}
            </span>
            <button className="btn btn-small btn-danger-ghost" onClick={updatingQueue ? cancelUpdateQueue : cancelInstallQueue}>
              <UiIcon label="Ä°ptal et" />
              {t('Ä°ptal et')}
            </button>
            <button className="btn btn-small btn-danger-ghost" onClick={cancelAllQueues}>
              <UiIcon label="TÃ¼mÃ¼nÃ¼ iptal et" />
              {t('TÃ¼mÃ¼nÃ¼ iptal et')}
            </button>
          </div>
          <div className="global-progress-track">
            <div className="global-progress-fill" style={{ width: `${activeProgress?.percent ?? 0}%` }} />
          </div>
          {activeProgress?.line && <div className="global-progress-line mono">{activeProgress.line}</div>}
        </div>
      )}

      <div className="app-shell">
        <aside className={`sidebar ${navCollapsed ? 'collapsed' : ''}`}>
          <div className="brand">
            <img className="brand-mark" src="./icon.png" alt="" />
            <div className="brand-text">
              <strong>{t('Pars Sistem YÃ¶neticisi')}</strong>
              <small>{t('Sistem BakÄ±m Merkezi')}</small>
            </div>
            <button
              className="nav-toggle"
              title={t(navCollapsed ? 'Sekmeleri geniÅŸlet' : 'Sekmeleri daralt')}
              aria-label={t(navCollapsed ? 'Sekmeleri geniÅŸlet' : 'Sekmeleri daralt')}
              aria-expanded={!navCollapsed}
              onClick={() => setNavCollapsed((value) => !value)}
            >
              <UiIcon icon="ChevronsRight" />
            </button>
          </div>
          <nav>
            <button
              className={`nav-item nav-item-home ${tab === 'home' ? 'active' : ''}`}
              aria-current={tab === 'home' ? 'page' : undefined}
              title={t('Anasayfa')}
              onClick={() => setTab('home')}
            >
              <span className="nav-icon">
                <Glyph name="House" size={14} />
              </span>
              <span>{t('Anasayfa')}</span>
            </button>
            {TAB_GROUPS.map((group) => {
              const open = expandedGroups.has(group.id);
              const active = group.tabs.includes(tab);
              return (
                <div className={`nav-group ${open ? 'open' : ''} ${active ? 'has-active' : ''}`} key={group.id}>
                  <button
                    className="nav-group-header"
                    aria-expanded={open}
                    title={t(group.label)}
                    onClick={() => {
                      if (navCollapsed) setNavCollapsed(false);
                      setExpandedGroups((prev) => {
                        const next = new Set(prev);
                        if (next.has(group.id)) next.delete(group.id);
                        else {
                          next.clear();
                          next.add(group.id);
                        }
                        return next;
                      });
                    }}
                  >
                    <span className="nav-group-icon" aria-hidden="true">
                      <Glyph name={group.icon} size={13} />
                    </span>
                    <span className="nav-group-label">{t(group.label)}</span>
                    <span className="nav-arrow" aria-hidden="true">
                      â€º
                    </span>
                  </button>
                  <div className="nav-group-items">
                    <div>
                      {group.tabs.map((id) => {
                        const item = TABS.find((candidate) => candidate.id === id);
                        if (!item) return null;
                        return (
                          <button
                            key={item.id}
                            className={`nav-item ${tab === item.id ? 'active' : ''}`}
                            title={t(item.label)}
                            onClick={() => setTab(item.id)}
                          >
                            <span className="nav-icon">
                              <Glyph name={item.icon} size={15} />
                            </span>
                            <span>{t(item.label)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
          </nav>
          <div className="sidebar-bottom">
            <button
              className={`nav-item nav-item-settings ${tab === 'settings' ? 'active' : ''}`}
              aria-current={tab === 'settings' ? 'page' : undefined}
              title={t('Ayarlar')}
              onClick={() => setTab('settings')}
            >
              <span className="nav-icon">
                <Glyph name="Settings" size={14} />
              </span>
              <span>{t('Ayarlar')}</span>
            </button>
            <div className="sidebar-links">
              <button title={t('GitHub deposu')} aria-label={t('GitHub deposu')} onClick={() => openLink(APP_LINKS.github)}>
                <UiIcon label="GitHub" />
              </button>
              <button title={t('Web sitesi')} aria-label={t('Web sitesi')} onClick={() => openLink(APP_LINKS.website)}>
                <UiIcon label="Web sitesi" />
              </button>
              <button title={t('Destek ol')} aria-label={t('Destek ol')} onClick={() => openLink(APP_LINKS.coffee)}>
                <UiIcon label="Destek ol" />
              </button>
              <button title={t('Lisans ve telif hakkÄ±')} aria-label={t('Lisans ve telif hakkÄ±')} onClick={() => setTab('settings')}>
                <UiIcon label="Lisans ve telif hakkÄ±" />
              </button>
            </div>
            <div className="sidebar-foot">
              <span className="dot" style={{ background: 'var(--accent)' }} />
              {t('Sistem BakÄ±m Merkezi Â· v3.2.9')}
            </div>
          </div>
        </aside>

        <main className="main">
          <header className={`topbar ${busy ? 'is-busy' : ''}`}>
            <div className="topbar-title">
              <h1>
                <UiIcon icon={TABS.find((item) => item.id === tab)?.icon} />
                {t(TABS.find((item) => item.id === tab)?.label ?? '')}
              </h1>
              {busy ? (
                <p className="busy-line" role="status" aria-live="polite">
                  <span className="scan-track" aria-hidden="true">
                    <span className="scan-beam" />
                  </span>
                  <span className="busy-label">
                    {busy}
                    <span className="busy-dots" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                  </span>
                </p>
              ) : (
                <p>{t('Sistem bakÄ±m ve yazÄ±lÄ±m yÃ¶netimi paneli')}</p>
              )}
            </div>
            <div className="top-stats">
              <button className="palette-trigger" onClick={() => setPaletteOpen(true)} title="Ctrl+K">
                <UiIcon icon="Search" />
                {t('Araâ€¦')}
                <kbd>Ctrl K</kbd>
              </button>
              <span>
                <b>{updates.length}</b> {t('gÃ¼ncelleme')}
              </span>
              {updateDownloading && (
                <div className="update-download" role="status" aria-live="polite">
                  <div className="update-download-head">
                    <UiIcon icon="Download" />
                    <b>{t('GÃ¼ncelleme indiriliyor')}</b>
                    <strong className="mono">{updateProgress?.percent ?? 0}%</strong>
                  </div>
                  <div className="update-download-track" aria-hidden="true">
                    <i style={{ width: `${updateProgress?.percent ?? 0}%` }} />
                  </div>
                  <small className="mono">
                    {updateProgress
                      ? tf('{downloaded} / {total}', {
                          downloaded: sizeText(updateProgress.downloaded),
                          total: updateProgress.total ? sizeText(updateProgress.total) : 'â€”',
                        })
                      : t('BaÄŸlanÄ±yor...')}
                  </small>
                </div>
              )}
              {appUpdate?.available && (
                <button className="update-chip" disabled={updateBusy} onClick={() => promptAppUpdate(appUpdate)}>
                  <UiIcon label="Yeni sÃ¼rÃ¼m" />
                  {t('Yeni sÃ¼rÃ¼m')} {appUpdate.latestVersion}
                </button>
              )}
            </div>
          </header>

          <div className="content" id="main-content" ref={contentRef}>
            <ErrorBoundary lang={lang}>
              {tab === 'home' && (
                <section className="page page-home">
                  <header className="page-head">
                    <div>
                      <h2>
                        <UiIcon label="Anasayfa" />
                        {t('Anasayfa')}
                      </h2>
                      <p className="muted">{t('Sistem durumu ve hÄ±zlÄ± iÅŸlemler')}</p>
                    </div>
                    <div className="page-actions">
                      <button className="btn" onClick={() => void run(t('Bilgiler yenileniyor'), refreshSnapshot)}>
                        <UiIcon label="Yenile" />
                        {t('Yenile')}
                      </button>
                      <button
                        className="btn"
                        onClick={() => void api.openMonitorWindow().catch((error: Error) => notify('error', error.message))}
                      >
                        <UiIcon label="Sistem izleyici" />
                        {t('Sistem izleyici')}
                      </button>
                      <button className="btn" disabled={reportBusy} onClick={() => void generateHtmlReport()}>
                        <UiIcon label="Rapor dÄ±ÅŸa aktar" />
                        {reportBusy ? t('OluÅŸturuluyorâ€¦') : t('Rapor indir')}
                      </button>
                    </div>
                  </header>

                  <div className="card health-card">
                    <div
                      className="health-ring"
                      style={{
                        background: `conic-gradient(${healthScore >= 80 ? 'var(--green)' : healthScore >= 50 ? 'var(--warn)' : 'var(--danger)'} ${Math.max(0, Math.min(100, healthScore)) * 3.6}deg, var(--track) 0deg)`,
                      }}
                    >
                      <div className="health-ring-inner">
                        <b>{healthScore}</b>
                        <small>/100</small>
                      </div>
                    </div>
                    <div className="health-body">
                      <h3>
                        <UiIcon label="Sistem saÄŸlÄ±ÄŸÄ±" />
                        {t('Sistem SaÄŸlÄ±k Skoru')}
                      </h3>
                      <p className="muted small">{t('GÃ¼ncelleme, gÃ¼venlik, disk ve kayÄ±t defteri durumlarÄ±na gÃ¶re hesaplanÄ±r.')}</p>
                      <div className="health-factors">
                        <span className="health-factor">
                          <b>{updates.filter((u) => !ignoredUpdates.some((r) => r.ident === u.ident)).length}</b>
                          {t('gÃ¼ncelleme')}
                        </span>
                        <span className="health-factor">
                          <b>{malwareFindings.filter((f) => f.severity === 'critical').length}</b>
                          {t('kritik bulgu')}
                        </span>
                        <span className="health-factor">
                          <b>{driveSnapshots.filter((s) => s.diskPercent > 85).length}</b>
                          {t('dolu disk')}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="grid-3">
                    <Meter
                      icon="cpu"
                      label={t('CPU KullanÄ±mÄ±')}
                      value={snapshot?.cpuPercent ?? 0}
                      text={`${snapshot?.cpuPercent.toFixed(0) ?? 'â€”'}%`}
                      tone="var(--meter-cpu)"
                    />
                    <Meter
                      icon="ram"
                      label={t('RAM KullanÄ±mÄ±')}
                      value={snapshot?.memoryPercent ?? 0}
                      text={`${snapshot?.memoryPercent.toFixed(0) ?? 'â€”'}% Â· ${sizeText(snapshot?.memoryAvailable ?? 0)} ${t('BoÅŸ')}`}
                      tone="var(--meter-ram)"
                    />
                    <Meter
                      icon="disk"
                      label={`${t('BoÅŸ Depolama')} (${snapshot?.diskPath || 'C:\\'})`}
                      value={snapshot?.diskPercent ?? 0}
                      text={`${sizeText(snapshot?.diskFree ?? 0)} / ${sizeText(snapshot?.diskTotal ?? 0)}`}
                      tone="var(--meter-disk)"
                    />
                  </div>
                  {pendingRestarts.length > 0 && (
                    <div className="card pending-restart-card">
                      <div className="card-top">
                        <h3 style={{ margin: 0 }}>
                          <UiIcon label="Yeniden baÅŸlatma gerekiyor" />
                          {t('Yeniden baÅŸlatma gerekiyor')}
                        </h3>
                        <span className="badge badge-warn">{pendingRestarts.length}</span>
                      </div>
                      <p className="muted small">
                        {t(
                          'AÅŸaÄŸÄ±daki paket iÅŸlemleri tamamlandÄ±; deÄŸiÅŸikliklerin etkinleÅŸmesi iÃ§in bilgisayarÄ± yeniden baÅŸlatÄ±n. KayÄ±tlar gerÃ§ek yeniden baÅŸlatmaya kadar korunur.',
                        )}
                      </p>
                      <div className="mini-list">
                        {pendingRestarts.slice(0, 6).map((item) => (
                          <div className="setting-row" key={`${item.source}:${item.ident}:${item.operation}`}>
                            <div>
                              <strong>{item.name}</strong>
                              <small>
                                {item.ident || item.source} Â·{' '}
                                {t(item.operation === 'install' ? 'Kurulum' : item.operation === 'update' ? 'GÃ¼ncelleme' : 'KaldÄ±rma')}
                              </small>
                            </div>
                            <span className="mono small">
                              {t('kod')} {item.code}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="home-columns">
                    <div className="card">
                      <div className="card-head">
                        <h3>
                          <UiIcon label="TÃ¼m diskler" />
                          {t('TÃ¼m diskler')}
                        </h3>
                        <button className="btn btn-small" onClick={() => void run(t('Disk bilgileri yenileniyor'), refreshSnapshot)}>
                          <UiIcon label="Yenile" />
                          {t('Yenile')}
                        </button>
                      </div>
                      <div className="drive-grid">
                        {driveSnapshots.map((drive) => (
                          <div className="drive-card" key={drive.diskPath}>
                            <div className="drive-card-head">
                              <div className="drive-card-name">
                                <b>{drive.diskPath}</b>
                                <small>{driveLabels[drive.diskPath] || driveLabels[drive.diskPath.slice(0, 2)] || t('Yerel Disk')}</small>
                              </div>
                              <span className="muted small">{drive.diskPercent.toFixed(0)}%</span>
                            </div>
                            <div className="meter-track">
                              <div className="meter-fill" style={{ width: `${drive.diskPercent}%`, background: 'var(--meter-disk)' }} />
                            </div>
                            <div className="muted small mono">
                              {sizeText(drive.diskFree)} / {sizeText(drive.diskTotal)}
                            </div>
                          </div>
                        ))}
                        {!driveSnapshots.length && (
                          <div className="disk-loading" role="status" aria-live="polite">
                            <span className="disk-spin" aria-hidden="true" />
                            <span>{t(drivesLoading ? 'Disk bilgileri alÄ±nÄ±yorâ€¦' : 'Disk bilgisi alÄ±namadÄ±.')}</span>
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="card">
                      <h3>
                        <UiIcon label="Sistem Ã¶zeti" />
                        {t('Sistem Ã¶zeti')}
                      </h3>
                      <dl className="summary">
                        <div>
                          <dt>{t('Kurulu uygulama')}</dt>
                          <dd>{apps.length}</dd>
                        </div>
                        <div>
                          <dt>{t('GÃ¼ncelleme bekleyen')}</dt>
                          <dd>{updates.length}</dd>
                        </div>
                        <div>
                          <dt>{t('Ã–nerilen yazÄ±lÄ±m')}</dt>
                          <dd>{CATALOG.length}</dd>
                        </div>
                      </dl>
                    </div>
                  </div>
                  <div className="card welcome">
                    <h2>
                      <UiIcon label="HoÅŸ geldiniz" />
                      {t('HoÅŸ geldiniz')}
                    </h2>
                    <p>
                      {t(
                        'Bu panel winget tabanlÄ± gÃ¼ncelleme ve kurulum, uygulamalarÄ±n kendi kaldÄ±rÄ±cÄ±larÄ±yla kaldÄ±rma; disk temizleme; bozuk kayÄ±t defteri girdisi tarama ve gÃ¼venli temizleme iÅŸlemlerini tek arayÃ¼zde toplar. TÃ¼m silme iÅŸlemleri onay gerektirir; kayÄ±t defteri silmeden Ã¶nce .reg yedeÄŸi alÄ±nÄ±r.',
                      )}
                    </p>
                    <div className="quick-actions">
                      <button className="btn btn-primary" onClick={() => setTab('updates')}>
                        <UiIcon label="GÃ¼ncellemeleri gÃ¶ster" />
                        {t('GÃ¼ncellemeleri gÃ¶ster')}
                      </button>
                      <button className="btn" onClick={() => setTab('disk')}>
                        <UiIcon label="Diski temizle" />
                        {t('Diski temizle')}
                      </button>
                      <button className="btn" onClick={() => setTab('registry')}>
                        <UiIcon label="KayÄ±t defterini tara" />
                        {t('KayÄ±t defterini tara')}
                      </button>
                    </div>
                    <button className="btn" onClick={() => void runHealthCheck()} disabled={healthCheckBusy}>
                      {healthCheckBusy ? t('Taranıyor…') : t('Sağlık denetimi')}
                    </button>
                    <button className="btn" onClick={() => void createDiagnosticBundle()} disabled={diagBusy}>
                      {diagBusy ? t('Hazırlanıyor…') : t('Tanı paketi oluştur')}
                    </button>
                  </div>
                  <div className="card" style={{ marginTop: 12 }}>
                    <h3>{t('Sa?l?k ve geri alma')}</h3>
                    <p className="muted">
                      {healthCheckResult
                        ? tf('Son sa?l?k denetimi: {score}/100 ({date})', {
                            score: healthCheckResult.score,
                            date: new Date(healthCheckResult.at).toLocaleString(),
                          })
                        : t('Hen?z sa?l?k denetimi ?al??t?r?lmad?.')}
                    </p>
                    {healthHistory.length > 0 && <p className="muted">{tf('Ge?mi? kay?t: {count}', { count: healthHistory.length })}</p>}
                    <div className="quick-actions" style={{ marginTop: 8 }}>
                      <button className="btn" onClick={() => void refreshUndoLog()}>
                        {t('Geri alma ge?mi?ini yenile')}
                      </button>
                    </div>
                    {undoLogEntries.length > 0 && (
                      <ul className="muted" style={{ marginTop: 8 }}>
                        {undoLogEntries.slice(0, 8).map((e) => (
                          <li key={e.id}>
                            {e.title} ({new Date(e.at).toLocaleString()})
                            <button
                              className="btn btn-small"
                              style={{ marginLeft: 8 }}
                              onClick={() =>
                                void run(
                                  t('Geri al?n?yor'),
                                  async () => {
                                    await api.undoRun(e.id);
                                    await refreshUndoLog();
                                  },
                                  t('??lem geri al?nd?.'),
                                )
                              }
                            >
                              {t('Geri al')}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </section>
              )}

              {tab === 'updates' && (
                <section className="page">
                  <header className="page-head">
                    <div>
                      <h2>
                        <UiIcon label="GÃ¼ncellemeler" />
                        {t('GÃ¼ncellemeler')}
                      </h2>
                      <p className="muted">
                        {updates.length
                          ? tf('{count} uygulama iÃ§in gÃ¼ncelleme var', { count: updates.length })
                          : t('TÃ¼m programlar gÃ¼ncel')}
                      </p>
                    </div>
                    <div className="page-actions">
                      <button className="btn" onClick={() => void run(t('GÃ¼ncellemeler taranÄ±yor'), refreshUpdates)}>
                        <UiIcon label="Yeniden tara" />
                        {t('Yeniden tara')}
                      </button>
                      <button
                        className="btn btn-primary"
                        disabled={!updates.length}
                        onClick={() =>
                          void upgradePackages(selectedUpdates.size ? updates.filter((pkg) => selectedUpdates.has(pkgKey(pkg))) : updates)
                        }
                      >
                        <UiIcon label="SeÃ§ilenleri gÃ¼ncelle" />
                        {selectedUpdates.size ? t('SeÃ§ilenleri gÃ¼ncelle') : t('TÃ¼mÃ¼nÃ¼ gÃ¼ncelle')}
                      </button>
                      {failedUpdateItems.length > 0 && (
                        <button className="btn" disabled={updatingQueue} onClick={() => void upgradePackages(failedUpdateItems)}>
                          <UiIcon label="Yeniden dene" />
                          {tf('BaÅŸarÄ±sÄ±zlarÄ± yeniden dene ({count})', { count: failedUpdateItems.length })}
                        </button>
                      )}
                    </div>
                  </header>
                  <SourceDock
                    value={updateSource}
                    onChange={(source) => {
                      setUpdateSource(source);
                      void run(t('GÃ¼ncellemeler taranÄ±yor'), () => refreshUpdates(source)).catch(() => undefined);
                    }}
                    statuses={managerStatus}
                    t={t}
                    title={t('GÃ¼ncelleme kaynaÄŸÄ±')}
                    titleIcon="RefreshCw"
                    sources={UPDATE_DOCK_SOURCES}
                  />
                  {updates.length ? (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th className="col-check">
                              <input
                                type="checkbox"
                                checked={selectedUpdates.size === updates.length}
                                onChange={() => toggleAll(updates, pkgKey, selectedUpdates, setSelectedUpdates)}
                              />
                            </th>
                            <th>{t('Uygulama')}</th>
                            <th>{t('Kimlik')}</th>
                            <th>{t('Mevcut')}</th>
                            <th>{t('Yeni')}</th>
                            <th>{t('Kaynak')}</th>
                            <th className="col-actions">{t('Ä°ÅŸlem')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {updates.map((pkg) => (
                            <tr key={pkgKey(pkg)}>
                              <td>
                                <input
                                  type="checkbox"
                                  checked={selectedUpdates.has(pkgKey(pkg))}
                                  onChange={() => toggle(setSelectedUpdates, pkgKey(pkg))}
                                />
                              </td>
                              <td>
                                <div className="cell-app">
                                  <Avatar name={pkg.name} src={updateIcon(pkg, apps)} />
                                  <b>{pkg.name}</b>
                                </div>
                              </td>
                              <td className="mono">{pkg.ident}</td>
                              <td>
                                <span className="version-current" title={t('Mevcut sÃ¼rÃ¼m')}>
                                  {pkg.version}
                                </span>
                              </td>
                              <td>
                                <span className="badge badge-green">{pkg.available}</span>
                              </td>
                              <td>{sourceLabel(pkg.source)}</td>
                              <td className="col-actions">
                                <div className="row-actions">
                                  <button className="link-btn" onClick={() => void openPackageDetails(pkg)}>
                                    {t('Detay')}
                                  </button>
                                  <button
                                    className="link-btn"
                                    title={t('YalnÄ±zca bu hedef sÃ¼rÃ¼mÃ¼ atla')}
                                    onClick={() => void ignoreUpdate(pkg, true)}
                                  >
                                    {t('SÃ¼rÃ¼mÃ¼ atla')}
                                  </button>
                                  <button
                                    className="link-btn danger"
                                    title={t('Paketin tÃ¼m gÃ¼ncellemelerini yok say')}
                                    onClick={() => void ignoreUpdate(pkg, false)}
                                  >
                                    {t('Yok say')}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="all-updated">
                      <div className="all-updated-icon" aria-hidden="true">
                        <Glyph name="Check" size={14} />
                      </div>
                      <h3>
                        <UiIcon label="TÃ¼m programlar gÃ¼ncel" />
                        {t('TÃ¼m programlar gÃ¼ncel')}
                      </h3>
                      <p className="muted">
                        {t(
                          'Kurulu uygulamalarÄ±nÄ±zÄ±n tamamÄ± gÃ¼ncel gÃ¶rÃ¼nÃ¼yor. Yeni sÃ¼rÃ¼mler Ã§Ä±ktÄ±ÄŸÄ±nda burada gÃ¶rebilirsiniz.',
                        )}
                      </p>
                      <button className="btn" onClick={() => void run(t('GÃ¼ncellemeler taranÄ±yor'), refreshUpdates)}>
                        <UiIcon label="Yeniden tara" />
                        {t('Yeniden tara')}
                      </button>
                    </div>
                  )}
                  {ignoredUpdates.length > 0 && (
                    <div className="card">
                      <div className="card-top">
                        <h3 style={{ margin: 0 }}>
                          <UiIcon label="Yok sayÄ±lan gÃ¼ncellemeler" />
                          {t('Yok sayÄ±lan gÃ¼ncellemeler')}
                        </h3>
                        <div className="toolbar-actions">
                          <span className="badge">{ignoredUpdates.length}</span>
                          <button className="btn btn-small" onClick={() => setShowIgnoredUpdates((value) => !value)}>
                            {showIgnoredUpdates ? t('Gizle') : t('GÃ¶ster')}
                          </button>
                        </div>
                      </div>
                      {showIgnoredUpdates && (
                        <div className="table-wrap">
                          <table>
                            <thead>
                              <tr>
                                <th>{t('Uygulama')}</th>
                                <th>{t('Kimlik')}</th>
                                <th>{t('SÃ¼rÃ¼m')}</th>
                                <th>{t('Kaynak')}</th>
                                <th className="col-actions">{t('Ä°ÅŸlem')}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {ignoredUpdates.map((rule) => (
                                <tr key={`${rule.source}:${rule.ident}:${rule.available}`}>
                                  <td>{rule.name}</td>
                                  <td className="mono">{rule.ident}</td>
                                  <td>{rule.available || t('TÃ¼m sÃ¼rÃ¼mler')}</td>
                                  <td>{rule.source}</td>
                                  <td>
                                    <button className="link-btn" onClick={() => void unignoreUpdate(rule)}>
                                      {t('Geri ekle')}
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                  <div className="card">
                    <div className="card-top">
                      <h3 style={{ margin: 0 }}>
                        <UiIcon label="SÃ¼rÃ¼m sabitleme" />
                        {t('SÃ¼rÃ¼m sabitleme')}
                      </h3>
                      <span className="badge">{pins.length}</span>
                    </div>
                    <p className="muted small">
                      {t('Sabitlenen paketler winget gÃ¼ncellemelerinde atlanÄ±r. Kimlik winget kataloÄŸundaki biÃ§imde olmalÄ±dÄ±r.')}
                    </p>
                    <div className="toolbar-actions">
                      <input
                        className="search"
                        placeholder={t('Paket kimliÄŸi (Ã¶rn. Microsoft.Edge)')}
                        value={pinIdent}
                        onChange={(event) => setPinIdent(event.target.value)}
                      />
                      <button className="btn" disabled={!pinIdent.trim()} onClick={requestPin}>
                        <UiIcon label="Sabitle" />
                        {t('Sabitle')}
                      </button>
                      <button className="btn" onClick={() => void run(t('Sabitlemeler yenileniyor'), refreshPins)}>
                        <UiIcon label="Yenile" />
                        {t('Yenile')}
                      </button>
                    </div>
                    {pins.length ? (
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>{t('Uygulama')}</th>
                              <th>{t('Kimlik')}</th>
                              <th>{t('Sabitlenen sÃ¼rÃ¼m')}</th>
                              <th>{t('TÃ¼r')}</th>
                              <th className="col-actions">{t('Ä°ÅŸlem')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {pins.map((pin) => (
                              <tr key={pin.ident}>
                                <td>{pin.name}</td>
                                <td className="mono">{pin.ident}</td>
                                <td className="mono">{pin.pinnedVersion || pin.version || 'â€”'}</td>
                                <td>{t(pin.blocking ? 'GÃ¼ncellemeyi engelle' : 'SÃ¼rÃ¼mÃ¼ koru')}</td>
                                <td>
                                  <button className="btn btn-danger-ghost" onClick={() => requestUnpin(pin)}>
                                    {t('KaldÄ±r')}
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="muted small">{t('SabitlenmiÅŸ paket yok.')}</p>
                    )}
                  </div>
                </section>
              )}

              {tab === 'apps' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="Kurulu uygulamalar" />
                        {t('Kurulu uygulamalar')}
                      </h2>
                      <p className="muted">
                        {t(
                          'KaldÄ±rma tamamlanÄ±nca dosya ve kayÄ±t defteri kalÄ±ntÄ±larÄ± otomatik taranÄ±r; silme iÃ§in seÃ§im ve onay gerekir.',
                        )}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <input
                        className="search"
                        placeholder={t('Uygulama araâ€¦')}
                        value={appQuery}
                        onChange={(event) => setAppQuery(event.target.value)}
                      />
                      <button className="btn" onClick={() => void run(t('Liste yenileniyor'), refreshApps)}>
                        <UiIcon label="Yenile" />
                        {t('Yenile')}
                      </button>
                      <button
                        className="btn btn-danger-ghost"
                        disabled={!selectedApps.size}
                        onClick={() => {
                          const chosen = apps.filter((app) => selectedApps.has(appKey(app)));
                          setConfirm({
                            title: t('UygulamalarÄ± kaldÄ±r'),
                            message: tf(
                              '{count} uygulama kendi kaldÄ±rÄ±cÄ±larÄ±yla kaldÄ±rÄ±lacak. Etkinse deÄŸiÅŸiklikten Ã¶nce geri yÃ¼kleme noktasÄ± alÄ±nÄ±r; oluÅŸturulamazsa iÅŸlem durur. KaldÄ±rÄ±cÄ± pencereleri aÃ§Ä±labilir; kalÄ±ntÄ±lar otomatik taranÄ±r ve silme iÃ§in ayrÄ±ca onay istenir.',
                              { count: chosen.length },
                            ),
                            options: [
                              { label: t('Ä°ptal'), value: 'cancel' },
                              { label: t('KaldÄ±r'), value: 'remove', kind: 'danger' },
                            ],
                            onChoose: (value) => {
                              if (value !== 'remove') return;
                              void run(tf('{count} uygulama kaldÄ±rÄ±lÄ±yor', { count: chosen.length }), async () => {
                                if (
                                  !(await ensureRestorePoint()) &&
                                  !window.confirm(
                                    t(
                                      'Geri yÃ¼kleme noktasÄ± oluÅŸturulamadÄ±. SeÃ§ilen uygulamalarÄ±n kaldÄ±rÄ±lmasÄ±na yine de devam etmek istiyor musunuz?',
                                    ),
                                  )
                                ) {
                                  return;
                                }
                                const removed: InstalledApp[] = [];
                                for (const app of chosen) {
                                  if (await uninstallOne(app)) removed.push(app);
                                }
                                await refreshAfterUninstall(removed);
                                // Tarama yalnÄ±zca tÃ¼m kaldÄ±rma iÅŸlemleri bittikten sonra baÅŸlatÄ±lÄ±r.
                                if (removed.length) scanLeftoversAfterRemoval(removed);
                              });
                            },
                          });
                        }}
                      >
                        <UiIcon label="SeÃ§ilenleri kaldÄ±r" />
                        {t('SeÃ§ilenleri kaldÄ±r')}
                      </button>
                    </div>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th className="col-check">
                            <input
                              type="checkbox"
                              checked={filteredApps.length > 0 && selectedApps.size >= filteredApps.length}
                              onChange={() => toggleAll(filteredApps, appKey, selectedApps, setSelectedApps)}
                            />
                          </th>
                          <th>{t('Uygulama')}</th>
                          <th>{t('YayÄ±ncÄ±')}</th>
                          <th>{t('SÃ¼rÃ¼m')}</th>
                          <th>{t('Boyut')}</th>
                          <th className="col-actions">{t('Ä°ÅŸlem')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredApps.map((app) => (
                          <tr key={appKey(app)}>
                            <td>
                              <input
                                type="checkbox"
                                checked={selectedApps.has(appKey(app))}
                                onChange={() => toggle(setSelectedApps, appKey(app))}
                              />
                            </td>
                            <td>
                              <div className="cell-app">
                                <Avatar name={app.name} src={app.icon} />
                                <b>{app.name}</b>
                              </div>
                            </td>
                            <td>{app.publisher || 'â€”'}</td>
                            <td>{app.version || 'â€”'}</td>
                            <td className="mono">{app.size ? sizeText(app.size) : 'â€”'}</td>
                            <td className="col-actions">
                              <div className="row-actions">
                                <button className="link-btn danger" onClick={() => void uninstallApp(app)}>
                                  <span className="trash-icon" aria-hidden="true">
                                    <Glyph name="Trash2" size={14} />
                                  </span>
                                  {t('KaldÄ±r')}
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                        {!filteredApps.length && (
                          <tr>
                            <td colSpan={6} className="empty">
                              {t('Uygulama bulunamadÄ±.')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  <p className="muted small">
                    {tf(
                      'Toplam {count} uygulama listeleniyor. Ä°konlar kayÄ±t defterinden; boyutlar EstimatedSize veya kurulum klasÃ¶rÃ¼ Ã¶lÃ§Ã¼mÃ¼nden alÄ±nÄ±r.',
                      { count: apps.length },
                    )}
                  </p>
                </section>
              )}

              {tab === 'bloatware' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="Gereksiz YazÄ±lÄ±m Temizleyici" />
                        {t('Gereksiz YazÄ±lÄ±m Temizleyici')}
                      </h2>
                      <p className="muted">{t('Windows ile birlikte gelen uygulamalar ve Ã¼retici (OEM) yazÄ±lÄ±mlarÄ± listelenir.')}</p>
                    </div>
                    <div className="toolbar-actions">
                      <button className="btn" onClick={() => void run(t('Liste yenileniyor'), refreshBloatware)}>
                        <UiIcon label="Yenile" />
                        {t('Yenile')}
                      </button>
                      <button className="btn btn-danger-ghost" disabled={!selectedBloatware.size} onClick={removeSelectedBloatware}>
                        <UiIcon label="SeÃ§ilenleri kaldÄ±r" />
                        {t('SeÃ§ilenleri kaldÄ±r')}
                      </button>
                    </div>
                  </div>

                  <div className="danger-zone danger-zone-page">
                    <b>{t('DÄ°KKAT â€” BU Ä°ÅLEM GERÄ° ALINAMAZ')}</b>
                    <p>{t('KaldÄ±rÄ±lan uygulamalar iÃ§in yedek veya geri yÃ¼kleme noktasÄ± oluÅŸturulmaz.')}</p>
                    <p>
                      {t(
                        'KaldÄ±rÄ±lan Windows uygulamalarÄ± ve OEM yazÄ±lÄ±mlarÄ± Microsoft Store veya Ã¼retici web sitesi Ã¼zerinden yeniden yÃ¼klenebilir.',
                      )}
                    </p>
                  </div>

                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th className="col-check">
                            <input
                              type="checkbox"
                              checked={bloatware.length > 0 && selectedBloatware.size >= bloatware.length}
                              onChange={() => toggleAll(bloatware, (item) => item.id, selectedBloatware, setSelectedBloatware)}
                            />
                          </th>
                          <th>{t('Uygulama')}</th>
                          <th>{t('TÃ¼r')}</th>
                          <th>{t('YayÄ±ncÄ±')}</th>
                          <th>{t('AÃ§Ä±klama')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bloatware.map((item) => (
                          <tr key={item.id}>
                            <td>
                              <input
                                type="checkbox"
                                checked={selectedBloatware.has(item.id)}
                                onChange={() => toggle(setSelectedBloatware, item.id)}
                              />
                            </td>
                            <td>
                              <div className="cell-app">
                                <Avatar name={item.name} src={appIconForName(item.name, apps)} />
                                <b>{item.name}</b>
                              </div>
                              {item.version && <div className="muted small">{item.version}</div>}
                            </td>
                            <td>
                              <span className={`badge ${item.kind === 'oem-app' ? 'badge-warn' : ''}`}>
                                {item.kind === 'windows-app' ? t('Windows uygulamasÄ±') : t('OEM yazÄ±lÄ±mÄ±')}
                              </span>
                            </td>
                            <td>{item.publisher || 'â€”'}</td>
                            <td className="small">
                              {item.reason}
                              {item.provisioned && <div className="muted">{t('Yeni kullanÄ±cÄ±lar iÃ§in de kaldÄ±rÄ±lÄ±r.')}</div>}
                            </td>
                          </tr>
                        ))}
                        {!bloatware.length && (
                          <tr>
                            <td colSpan={5} className="empty">
                              {t('Ã–n yÃ¼klÃ¼ yazÄ±lÄ±m bulunamadÄ±.')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  <p className="muted small">
                    {tf('{count} yazÄ±lÄ±m listeleniyor. KaldÄ±rma PowerShell ve winget ile yapÄ±lÄ±r.', { count: bloatware.length })}
                  </p>
                </section>
              )}

              {tab === 'startup' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="BaÅŸlangÄ±Ã§ uygulamalarÄ±" />
                        {t('BaÅŸlangÄ±Ã§ uygulamalarÄ±')}
                      </h2>
                      <p className="muted">
                        {t('Windows baÅŸlarken Ã§alÄ±ÅŸan uygulamalarÄ± kapatÄ±p aÃ§abilirsiniz. DeÄŸiÅŸiklikler anÄ±nda geÃ§erlidir.')}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <button
                        className="btn"
                        onClick={() =>
                          void run(t('BaÅŸlangÄ±Ã§ listesi yenileniyor'), async () => setStartupItems(await api.startupList()))
                        }
                      >
                        <UiIcon label="Yenile" />
                        {t('Yenile')}
                      </button>
                    </div>
                  </div>
                  <div className="stat-strip">
                    <span>
                      {t('Toplam')}: <b>{startupItems.length}</b>
                    </span>
                    <span>
                      {t('Etkin')}: <b>{startupItems.filter((item) => item.enabled).length}</b>
                    </span>
                    <span>
                      {t('Devre dÄ±ÅŸÄ±')}: <b>{startupItems.filter((item) => !item.enabled).length}</b>
                    </span>
                  </div>
                  <div className="card">
                    <div className="card-head">
                      <div>
                        <h3>
                          <UiIcon label="Ä°lk 10 baÅŸlangÄ±Ã§ uygulamasÄ±" />
                          {t('Ä°lk 10 baÅŸlangÄ±Ã§ uygulamasÄ±')}
                        </h3>
                        <p className="muted small">{t('Ã–nyÃ¼kleme sonrasÄ± iÅŸlem baÅŸlangÄ±Ã§ zamanÄ± (yaklaÅŸÄ±k).')}</p>
                      </div>
                      <button
                        className="btn btn-small"
                        onClick={() =>
                          void run(t('BaÅŸlangÄ±Ã§ zamanlarÄ± yenileniyor'), async () => setStartupTimings(await api.startupTimings()))
                        }
                      >
                        <UiIcon label="Yenile" />
                        {t('Yenile')}
                      </button>
                    </div>
                    <div className="timing-chart">
                      {startupTimings.map((timing) => {
                        const max = Math.max(1, startupTimings[startupTimings.length - 1]?.seconds ?? 1);
                        return (
                          <div className="timing-row" key={`${timing.processName}-${timing.seconds}`}>
                            <span className="timing-label" title={timing.command}>
                              {timing.name}
                            </span>
                            <div className="timing-track">
                              <div className="timing-fill" style={{ width: `${Math.max(2, (timing.seconds / max) * 100)}%` }} />
                            </div>
                            <span className="mono small">{timing.seconds.toFixed(1)} sn</span>
                          </div>
                        );
                      })}
                      {!startupTimings.length && <p className="empty">{t('BaÅŸlangÄ±Ã§ zamanÄ± Ã¶lÃ§Ã¼lemedi.')}</p>}
                    </div>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>{t('Uygulama')}</th>
                          <th>{t('Komut')}</th>
                          <th>{t('Konum')}</th>
                          <th>{t('Kapsam')}</th>
                          <th className="col-actions">{t('Durum')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {startupItems.map((item) => (
                          <tr key={item.id} className={item.enabled ? undefined : 'muted'}>
                            <td>
                              <div className="cell-app">
                                <Avatar name={item.name} src={appIconForName(item.name, apps)} />
                                <b>{item.name}</b>
                              </div>
                            </td>
                            <td className="mono small" title={item.command}>
                              {item.command}
                            </td>
                            <td className="small">{t(item.location)}</td>
                            <td>
                              <span className="badge">{t(item.scope === 'user' ? 'KullanÄ±cÄ±' : 'Sistem')}</span>
                            </td>
                            <td className="col-actions">
                              <div className="row-actions">
                                <button
                                  className={`btn btn-small ${item.enabled ? 'btn-danger-ghost' : 'btn-primary'}`}
                                  onClick={() =>
                                    void run(t('BaÅŸlangÄ±Ã§ ayarÄ± gÃ¼ncelleniyor'), async () => {
                                      const message = await api.startupSet(item, !item.enabled);
                                      setStartupItems((prev) =>
                                        prev.map((current) => (current.id === item.id ? { ...current, enabled: !item.enabled } : current)),
                                      );
                                      notify('ok', t(message));
                                    })
                                  }
                                >
                                  <UiIcon label="Kapat" />
                                  {item.enabled ? t('Kapat') : t('AÃ§')}
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                        {!startupItems.length && (
                          <tr>
                            <td colSpan={5} className="empty">
                              {t('HenÃ¼z tarama yapÄ±lmadÄ± veya baÅŸlangÄ±Ã§ Ã¶ÄŸesi bulunamadÄ±.')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  <p className="muted small">
                    {t('Devre dÄ±ÅŸÄ± bÄ±rakÄ±lan girdiler yedeklenir; istediÄŸiniz zaman geri aÃ§abilirsiniz.')}
                  </p>
                </section>
              )}

              {tab === 'firewall' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="GÃ¼venlik duvarÄ± denetimi" />
                        {t('GÃ¼venlik duvarÄ± denetimi')}
                      </h2>
                      <p className="muted">
                        {t(
                          'Etkin gelen kurallar denetlenir; kapsamÄ± geniÅŸ, programÄ± eksik veya imzasÄ±z ikili dosyalarÄ± olanlar listelenir.',
                        )}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <button
                        className="btn"
                        onClick={() =>
                          void run(t('GÃ¼venlik duvarÄ± kurallarÄ± denetleniyor'), async () => setFirewallRules(await api.firewallScan()))
                        }
                      >
                        <UiIcon label="Tara" />
                        {t('Tara')}
                      </button>
                    </div>
                  </div>
                  <div className="stat-strip">
                    <span>
                      {t('Kritik')}: <b className="danger-text">{firewallCritical}</b>
                    </span>
                    <span>
                      {t('Orta')}: <b className="warn-text">{firewallMedium}</b>
                    </span>
                    <span>
                      {t('Toplam')}: <b>{firewallRules.length}</b>
                    </span>
                  </div>
                  <div className="filter-row">
                    {(
                      [
                        ['all', 'TÃ¼mÃ¼'],
                        ['critical', 'Kritik'],
                        ['medium', 'Orta'],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        className={`chip ${firewallFilter === value ? 'chip-active' : ''}`}
                        onClick={() => setFirewallFilter(value)}
                      >
                        <UiIcon icon={value === 'all' ? 'SquareCheck' : value === 'critical' ? 'OctagonX' : 'TriangleAlert'} />
                        {t(label)}
                      </button>
                    ))}
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>{t('Kural')}</th>
                          <th>{t('Program')}</th>
                          <th>{t('Kapsam')}</th>
                          <th>{t('Ä°mza')}</th>
                          <th>{t('Ã–nem')}</th>
                          <th>{t('GerekÃ§e')}</th>
                          <th className="col-actions">{t('Ä°ÅŸlem')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleFirewall.map((rule) => (
                          <tr key={rule.id}>
                            <td>
                              <b>{rule.name}</b>
                              <div className="muted small mono">{rule.id}</div>
                            </td>
                            <td className="small mono" title={rule.program}>
                              {rule.program || 'â€”'}
                            </td>
                            <td className="small">
                              <div>
                                {t('Uzak')}: {rule.remoteAddress || 'Any'}
                              </div>
                              <div>
                                {t('Yerel port')}: {rule.localPort || 'Any'}
                              </div>
                              <div>
                                {t('Uzak port')}: {rule.remotePort || 'Any'}
                              </div>
                            </td>
                            <td className="small">{t(rule.signature)}</td>
                            <td>
                              <span className={`badge ${rule.severity === 'critical' ? 'badge-danger' : 'badge-warn'}`}>
                                {t(rule.severity === 'critical' ? 'KRÄ°TÄ°K' : 'ORTA')}
                              </span>
                            </td>
                            <td className="small">{rule.reasons.map((reason) => t(reason)).join(', ')}</td>
                            <td className="col-actions">
                              <div className="row-actions">
                                <button
                                  className="link-btn"
                                  onClick={() =>
                                    setConfirm({
                                      title: t('KuralÄ± devre dÄ±ÅŸÄ± bÄ±rak'),
                                      message: tf(
                                        '"{name}" adlÄ± gÃ¼venlik duvarÄ± kuralÄ± devre dÄ±ÅŸÄ± bÄ±rakÄ±lacak. DeÄŸiÅŸiklik anÄ±nda geÃ§erlidir.',
                                        { name: rule.name },
                                      ),
                                      options: [
                                        { label: t('VazgeÃ§'), value: 'cancel' },
                                        { label: t('Devre dÄ±ÅŸÄ± bÄ±rak'), value: 'disable', kind: 'danger' },
                                      ],
                                      onChoose: (value) => {
                                        if (value !== 'disable') return;
                                        void run(t('Kural gÃ¼ncelleniyor'), async () => {
                                          notify('ok', t(await api.firewallSet(rule.id, false)));
                                          setFirewallRules((prev) => prev.filter((item) => item.id !== rule.id));
                                        });
                                      },
                                    })
                                  }
                                >
                                  <UiIcon label="Devre dÄ±ÅŸÄ± bÄ±rak" />
                                  {t('Devre dÄ±ÅŸÄ± bÄ±rak')}
                                </button>
                                <button
                                  className="link-btn danger"
                                  onClick={() =>
                                    setConfirm({
                                      title: t('KuralÄ± sil'),
                                      message: tf(
                                        '"{name}" adlÄ± kural silinecek. Silmeden Ã¶nce JSON yedeÄŸi alÄ±nacak.\nYedekler: {path}',
                                        {
                                          name: rule.name,
                                          path: firewallBackupPath || '%LOCALAPPDATA%\\ParsSistemYoneticisi\\firewall_backups',
                                        },
                                      ),
                                      options: [
                                        { label: t('VazgeÃ§'), value: 'cancel' },
                                        { label: t('Yedekle ve sil'), value: 'delete', kind: 'danger' },
                                      ],
                                      onChoose: (value) => {
                                        if (value !== 'delete') return;
                                        void run(t('Kural siliniyor'), async () => {
                                          notify('ok', t(await api.firewallDelete(rule.id)));
                                          setFirewallRules((prev) => prev.filter((item) => item.id !== rule.id));
                                        });
                                      },
                                    })
                                  }
                                >
                                  <UiIcon label="Sil" />
                                  {t('Sil')}
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                        {!visibleFirewall.length && (
                          <tr>
                            <td colSpan={7} className="empty">
                              {t('HenÃ¼z tarama yapÄ±lmadÄ± veya bu filtreye uygun kural bulunamadÄ±.')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  <p className="muted small">
                    {t(
                      'Devre dÄ±ÅŸÄ± bÄ±rakÄ±lan kurallar listeden kalkar; yeniden aÃ§mak iÃ§in Windows GÃ¼venlik DuvarÄ± konsolunu kullanÄ±n.',
                    )}
                  </p>
                </section>
              )}

              {tab === 'malware' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="KÃ¶tÃ¼ amaÃ§lÄ± yazÄ±lÄ±m taramasÄ±" />
                        {t('KÃ¶tÃ¼ amaÃ§lÄ± yazÄ±lÄ±m taramasÄ±')}
                      </h2>
                      <p className="muted">
                        {t(
                          'Ã‡oklu motorlu yerel denetim: imzalar, sezgisel analiz, betik analizi, sistem bÃ¼tÃ¼nlÃ¼ÄŸÃ¼, kalÄ±cÄ±lÄ±k, Defender, HOSTS/DNS ve tarayÄ±cÄ± eklentileri.',
                        )}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <button className="btn btn-primary" disabled={!malwareEngines.length || !!busy} onClick={startMalwareScan}>
                        <UiIcon label="TaramayÄ± baÅŸlat" />
                        {t('TaramayÄ± baÅŸlat')}
                      </button>
                      <button
                        className="btn"
                        disabled={!busy || !malwareProgress || malwareProgress.status === 'cancelled'}
                        onClick={() => {
                          api.cancelMalwareScan(malwareRequestId.current);
                          setMalwareProgress((prev) => (prev ? { ...prev, status: 'cancelled' } : prev));
                        }}
                      >
                        <UiIcon label="TaramayÄ± iptal et" />
                        {t(malwareProgress?.status === 'cancelled' ? 'Ä°ptal ediliyorâ€¦' : 'TaramayÄ± iptal et')}
                      </button>
                    </div>
                  </div>
                  <div className="filter-row">
                    {MALWARE_ENGINES.map((engine) => (
                      <button
                        key={engine.id}
                        className={`chip ${malwareEngines.includes(engine.id) ? 'chip-active' : ''}`}
                        onClick={() =>
                          setMalwareEngines((prev) =>
                            prev.includes(engine.id) ? prev.filter((id) => id !== engine.id) : [...prev, engine.id],
                          )
                        }
                      >
                        <UiIcon icon="Shield" />
                        {t(engine.label)}
                      </button>
                    ))}
                  </div>
                  <p className="muted small">
                    {t(
                      'Tarama salt okunurdur; karantina ve silme yalnÄ±zca seÃ§tiÄŸiniz dosyalara, aÃ§Ä±k onayla ve Windowsâ€™ta uygulanÄ±r. Ä°ÅŸlem sonlandÄ±rma ve kayÄ±t defteri yazma yapÄ±lmaz. AntivirÃ¼s yerine geÃ§mez.',
                    )}
                  </p>
                  {malwareProgress && busy && (
                    <div className="scan-progress">
                      <div className="scan-progress-head">
                        <span>
                          {t(MALWARE_ENGINES.find((engine) => engine.id === malwareProgress.engine)?.label ?? malwareProgress.engine)} Â·{' '}
                          {t(
                            malwareProgress.status === 'running'
                              ? 'Tehdit taramasÄ± sÃ¼rÃ¼yor'
                              : malwareProgress.status === 'cancelled'
                                ? 'Ä°ptal ediliyorâ€¦'
                                : 'Tarama tamamlandÄ±.',
                          )}
                        </span>
                        <span>
                          {malwareProgress.index}/{malwareProgress.total} Â· {t('Taranan')}: {malwareProgress.scanned} Â·{' '}
                          {t('Toplam bulgu')}: {malwareProgress.findings}
                        </span>
                      </div>
                      <div className="progress-track">
                        <div
                          className="progress-fill"
                          style={{ width: `${Math.round((malwareProgress.index / Math.max(1, malwareProgress.total)) * 100)}%` }}
                        />
                      </div>
                    </div>
                  )}
                  {malwareResult && (
                    <>
                      <div className="stat-strip">
                        <span>
                          {t('Toplam bulgu')}: <b>{malwareFindings.length}</b>
                        </span>
                        <span>
                          {t('Kritik')}:{' '}
                          <b className="danger-text">{malwareFindings.filter((item) => item.severity === 'critical').length}</b>
                        </span>
                        <span>
                          {t('Orta')}: <b className="warn-text">{malwareFindings.filter((item) => item.severity === 'medium').length}</b>
                        </span>
                        <span>
                          {t('Taranan')}: <b>{malwareInspected}</b>
                        </span>
                        <span>
                          {t('GÃ¶sterilen')}: <b>{visibleMalware.length}</b>
                        </span>
                        <span>
                          {t('SÃ¼re')}: <b>{(malwareResult.durationMs / 1000).toFixed(1)} sn</b>
                        </span>
                      </div>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>{t('Motor sonuÃ§larÄ±')}</th>
                              <th>{t('Taranan')}</th>
                              <th>{t('Bulgu sayÄ±sÄ±')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {malwareEngines.map((id) => (
                              <tr key={id}>
                                <td>{t(MALWARE_ENGINES.find((engine) => engine.id === id)?.label ?? id)}</td>
                                <td>{malwareResult.scanned[id] ?? 0}</td>
                                <td>{malwareFindings.filter((finding) => finding.engine === id).length}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <div className="filter-row">
                        <span className="muted small">{t('Bulgu filtresi')}:</span>
                        {MALWARE_SEVERITY_FILTERS.map((filter) => (
                          <button
                            key={filter.id}
                            className={`chip ${malwareFilter === filter.id ? 'chip-active' : ''}`}
                            onClick={() => setMalwareFilter(filter.id)}
                          >
                            {t(filter.label)}
                          </button>
                        ))}
                        <input
                          className="search"
                          placeholder={t('Bulgu araâ€¦')}
                          value={malwareQuery}
                          onChange={(event) => setMalwareQuery(event.target.value)}
                        />
                        <button className="btn btn-small" disabled={!visibleMalware.length} onClick={() => exportMalwareReport('json')}>
                          <UiIcon label="Rapor dÄ±ÅŸa aktar" />
                          {t('JSON raporu')}
                        </button>
                        <button className="btn btn-small" disabled={!visibleMalware.length} onClick={() => exportMalwareReport('txt')}>
                          <UiIcon label="Rapor dÄ±ÅŸa aktar" />
                          {t('TXT raporu')}
                        </button>
                      </div>
                      <div className="filter-row">
                        <button className="btn btn-small" disabled={!selectedMalware.size || !!busy} onClick={quarantineSelected}>
                          <UiIcon label="Karantinaya al" />
                          {t('Karantinaya al')}
                        </button>
                        <button
                          className="btn btn-small btn-danger-ghost"
                          disabled={!selectedMalware.size || !!busy}
                          onClick={deleteSelectedFindings}
                        >
                          <UiIcon label="KalÄ±cÄ± sil" />
                          {t('KalÄ±cÄ± sil')}
                        </button>
                        <span className="muted small">{t('Dosya yolu olmayan bulgular iÅŸleme alÄ±nmaz.')}</span>
                      </div>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th className="col-check">
                                <input
                                  type="checkbox"
                                  checked={
                                    visibleMalware.some((item) => item.path) &&
                                    malwareTargets(selectedMalware).length === visibleMalware.filter((item) => item.path).length
                                  }
                                  onChange={() =>
                                    setSelectedMalware(new Set(visibleMalware.filter((item) => item.path).map((item) => item.id)))
                                  }
                                />
                              </th>
                              <th>{t('Ã–nem')}</th>
                              <th>{t('Motor')}</th>
                              <th>{t('Bulgu')}</th>
                              <th>{t('Detay')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {visibleMalware.map((finding) => (
                              <tr key={finding.id}>
                                <td>
                                  <input
                                    type="checkbox"
                                    disabled={!finding.path}
                                    checked={selectedMalware.has(finding.id)}
                                    onChange={() => toggle(setSelectedMalware, finding.id)}
                                  />
                                </td>
                                <td>
                                  <span
                                    className={`badge ${finding.severity === 'critical' ? 'badge-danger' : finding.severity === 'medium' ? 'badge-warn' : ''}`}
                                  >
                                    {t(
                                      finding.severity === 'critical'
                                        ? 'KRÄ°TÄ°K'
                                        : finding.severity === 'medium'
                                          ? 'ORTA'
                                          : finding.severity === 'low'
                                            ? 'DÃ¼ÅŸÃ¼k'
                                            : 'Bilgi',
                                    )}
                                  </span>
                                </td>
                                <td className="small">
                                  {t(MALWARE_ENGINES.find((engine) => engine.id === finding.engine)?.label ?? finding.engine)}
                                </td>
                                <td>
                                  <b>{translateMalwareTitle(finding.title, lang)}</b>
                                  {finding.path && <div className="muted small mono">{finding.path}</div>}
                                </td>
                                <td className="small">{translateMalwareDetail(finding.detail, lang)}</td>
                              </tr>
                            ))}
                            {!visibleMalware.length && (
                              <tr>
                                <td colSpan={5} className="empty">
                                  {t(
                                    malwareFindings.length
                                      ? 'FiltrelenmiÅŸ bulgu yok.'
                                      : 'SeÃ§ilen motorlarda ÅŸÃ¼pheli bulgu bulunamadÄ±.',
                                  )}
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                      <div className="filter-row">
                        <b>{t('Karantina')}</b>
                        <span className="muted small">{t('Karantinadaki dosyalar geri yÃ¼klenebilir veya kalÄ±cÄ± silinebilir.')}</span>
                        <button className="btn btn-small" disabled={!selectedQuarantine.size || !!busy} onClick={restoreSelectedQuarantine}>
                          <UiIcon label="Geri yÃ¼kle" />
                          {t('Geri yÃ¼kle')}
                        </button>
                        <button
                          className="btn btn-small btn-danger-ghost"
                          disabled={!selectedQuarantine.size || !!busy}
                          onClick={deleteSelectedQuarantine}
                        >
                          <UiIcon label="KarantinayÄ± temizle" />
                          {t('KarantinayÄ± temizle')}
                        </button>
                      </div>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th className="col-check">
                                <input
                                  type="checkbox"
                                  checked={quarantineItems.length > 0 && selectedQuarantine.size === quarantineItems.length}
                                  onChange={() => toggleAll(quarantineItems, (item) => item.id, selectedQuarantine, setSelectedQuarantine)}
                                />
                              </th>
                              <th>{t('Dosya')}</th>
                              <th>{t('Ã–zgÃ¼n konum')}</th>
                              <th>{t('Motor')}</th>
                              <th>{t('Karantina tarihi')}</th>
                              <th>{t('Boyut')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {quarantineItems.map((item) => (
                              <tr key={item.id}>
                                <td>
                                  <input
                                    type="checkbox"
                                    checked={selectedQuarantine.has(item.id)}
                                    onChange={() => toggle(setSelectedQuarantine, item.id)}
                                  />
                                </td>
                                <td className="small">{item.name}</td>
                                <td className="small mono">{item.path}</td>
                                <td className="small">
                                  {t(MALWARE_ENGINES.find((engine) => engine.id === item.engine)?.label ?? item.engine)}
                                </td>
                                <td className="small">{new Date(item.quarantinedAt).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US')}</td>
                                <td className="mono small">{sizeText(item.size)}</td>
                              </tr>
                            ))}
                            {!quarantineItems.length && (
                              <tr>
                                <td colSpan={6} className="empty">
                                  {t('Karantinada dosya yok.')}
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </section>
              )}

              {tab === 'disk' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="Disk temizleme" />
                        {t('Disk temizleme')}
                      </h2>
                      <p className="muted">
                        {t(
                          'Kategoriler sabittir; Tara yalnÄ±zca boyutlarÄ± gÃ¼nceller. SeÃ§tiklerinizi temizleyin; kilitli dosyalar atlanÄ±r ve klasÃ¶rlerin kendisi silinmez.',
                        )}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <button
                        className="btn"
                        onClick={() =>
                          void run(t('Disk taranÄ±yor'), async () => {
                            setDiskTargets(await api.diskScan());
                            setDiskScanned(true);
                          })
                        }
                      >
                        <UiIcon label="Tara" />
                        {t('Tara')}
                      </button>
                      <button
                        className="btn"
                        onClick={() =>
                          void api
                            .diskCleanupLogPath()
                            .then((file) => api.openPath(file))
                            .catch((error: Error) => notify('error', error.message))
                        }
                      >
                        <UiIcon label="Temizlik kaydÄ±nÄ± aÃ§" />
                        {t('Temizlik kaydÄ±nÄ± aÃ§')}
                      </button>
                      <button
                        className="btn btn-danger-ghost"
                        disabled={!selectedDisk.size}
                        onClick={() => {
                          const names = diskTargets.filter((item) => selectedDisk.has(item.key)).map((item) => item.name);
                          setConfirm({
                            title: t('Disk temizleme onayÄ±'),
                            message: tf(
                              '{names} kategorisi temizlenecek.\n\nBu iÅŸlem kalÄ±cÄ±dÄ±r. Geri DÃ¶nÃ¼ÅŸÃ¼m Kutusu seÃ§iliyse ÅŸu sÃ¼rÃ¼cÃ¼lerin kutusu boÅŸaltÄ±lacaktÄ±r: {drives}',
                              {
                                names: names.join(', '),
                                drives: [...recycleDrives].join(', ') || t('sistem sÃ¼rÃ¼cÃ¼sÃ¼'),
                              },
                            ),
                            options: [
                              { label: t('VazgeÃ§'), value: 'cancel' },
                              { label: t('Temizle'), value: 'clean', kind: 'danger' },
                            ],
                            onChoose: (value) => {
                              if (value === 'clean')
                                void run(t('Disk temizleniyor'), async () => {
                                  const results = await api.diskClean([...selectedDisk], [...recycleDrives]);
                                  const ok = results.filter((result) => result.ok).length;
                                  notify(ok ? 'ok' : 'error', tf('{ok}/{total} kategori temizlendi.', { ok, total: results.length }));
                                  setDiskTargets(await api.diskScan());
                                  setDiskScanned(true);
                                  setSelectedDisk(new Set());
                                });
                            },
                          });
                        }}
                      >
                        <UiIcon label="SeÃ§ilenleri temizle" />
                        {t('SeÃ§ilenleri temizle')}
                      </button>
                    </div>
                  </div>
                  {diskScanned && (
                    <div className="notice disk-scan-summary" aria-live="polite">
                      <div>
                        <b>{tf('Tarama tamamlandÄ±: toplam {size} temizlenebilir alan bulundu.', { size: sizeText(diskTotalSize) })}</b>
                        <p className="muted">
                          {tf('SeÃ§ili {count} kategori: {size}', { count: selectedDisk.size, size: sizeText(selectedDiskSize) })}
                        </p>
                      </div>
                    </div>
                  )}
                  <div className="notice recycle-drives">
                    <div>
                      <b>{t('Geri DÃ¶nÃ¼ÅŸÃ¼m Kutusu sÃ¼rÃ¼cÃ¼leri')}</b>
                      <p className="muted">{t('Kutu boÅŸaltma iÅŸlemi yalnÄ±zca iÅŸaretli sÃ¼rÃ¼cÃ¼lerde uygulanÄ±r.')}</p>
                    </div>
                    <div className="chips">
                      {drives.map((drive) => (
                        <button
                          key={drive}
                          className={`chip ${recycleDrives.has(drive) ? 'active' : ''}`}
                          onClick={() => toggle(setRecycleDrives, drive)}
                        >
                          <UiIcon icon="HardDrive" />
                          {drive}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th className="col-check">
                            <input
                              type="checkbox"
                              checked={diskTargets.length > 0 && selectedDisk.size === diskTargets.length}
                              onChange={() => toggleAll(diskTargets, (item) => item.key, selectedDisk, setSelectedDisk)}
                            />
                          </th>
                          <th>{t('Kategori')}</th>
                          <th>{t('AÃ§Ä±klama')}</th>
                          <th>{t('Durum')}</th>
                          <th>{t('Boyut')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {diskTargets.map((item) => (
                          <tr key={item.key}>
                            <td>
                              <input
                                type="checkbox"
                                checked={selectedDisk.has(item.key)}
                                onChange={() => toggle(setSelectedDisk, item.key)}
                              />
                            </td>
                            <td>
                              <b>{item.name}</b>
                              {item.needsAdmin && <span className="badge badge-warn">{t('yÃ¶netici')}</span>}
                            </td>
                            <td className="muted">{item.description}</td>
                            <td>
                              {item.available ? (
                                <span className="badge badge-green">
                                  {item.count ? tf('{count} Ã¶ÄŸe', { count: item.count }) : t('hazÄ±r')}
                                </span>
                              ) : (
                                <span className="badge">{t('yok')}</span>
                              )}
                            </td>
                            <td className="mono">{item.available ? sizeText(item.size) : 'â€”'}</td>
                          </tr>
                        ))}
                        {!diskTargets.length && (
                          <tr>
                            <td colSpan={5} className="empty">
                              {t('Kategoriler yÃ¼kleniyorâ€¦')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {tab === 'drivers' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="SÃ¼rÃ¼cÃ¼ yÃ¶netimi" />
                        {t('SÃ¼rÃ¼cÃ¼ yÃ¶netimi')}
                      </h2>
                      <p className="muted">
                        {t(
                          'Kurulu sÃ¼rÃ¼cÃ¼ler listelenir; Windows Update Ã¼zerinden sÃ¼rÃ¼cÃ¼ gÃ¼ncellemeleri taranÄ±r. Kurulumdan Ã¶nce yedek alÄ±nabilir.',
                        )}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <button className="btn" onClick={() => void run(t('SÃ¼rÃ¼cÃ¼ler taranÄ±yor'), refreshDrivers)}>
                        <UiIcon label="Tara" />
                        {t('Tara')}
                      </button>
                      <button
                        className="btn"
                        onClick={() =>
                          void run(t('SÃ¼rÃ¼cÃ¼ler yedekleniyor'), async () => {
                            const result = await api.driversBackup();
                            notify(result.ok ? 'ok' : 'error', result.message);
                          })
                        }
                      >
                        <UiIcon label="Yedek al" />
                        {t('Yedek al')}
                      </button>
                      <button
                        className="btn btn-primary"
                        disabled={!driverScan?.updates.length || !selectedDrivers.size}
                        onClick={() => {
                          const chosen = driverScan?.updates.filter((item) => selectedDrivers.has(item.id)) ?? [];
                          void run(tf('{count} sÃ¼rÃ¼cÃ¼ gÃ¼ncelleniyor', { count: chosen.length }), async () => {
                            if (
                              !(await ensureRestorePoint()) &&
                              !window.confirm(
                                t(
                                  'Geri yÃ¼kleme noktasÄ± oluÅŸturulamadÄ±. SÃ¼rÃ¼cÃ¼ gÃ¼ncellemelerine yine de devam etmek istiyor musunuz?',
                                ),
                              )
                            ) {
                              return;
                            }
                            const results = await api.driversInstall(
                              chosen.map((item) => item.id),
                              driverBackupBefore,
                            );
                            const ok = results.filter((result) => result.ok).length;
                            notify(ok ? 'ok' : 'error', tf('{ok}/{total} gÃ¼ncelleme tamamlandÄ±.', { ok, total: results.length }));
                            if (results.some((result) => result.rebootRequired))
                              notify('info', t('DeÄŸiÅŸikliklerin tamamlanmasÄ± iÃ§in yeniden baÅŸlatma gerekiyor.'));
                            await refreshDrivers();
                          });
                        }}
                      >
                        <UiIcon label="SeÃ§ilenleri kur" />
                        {t('SeÃ§ilenleri kur')}
                      </button>
                    </div>
                  </div>
                  {driverScan && (
                    <div className="stat-strip">
                      <span>
                        {t('Kurulu sÃ¼rÃ¼cÃ¼')}: <b>{driverScan.installed.length}</b>
                      </span>
                      <span className="danger-text">
                        {t('GÃ¼ncellemeler')}: <b>{driverScan.updates.length}</b>
                      </span>
                      <span>
                        {t('YÃ¶netici')}: <b>{t(driverScan.isAdmin ? 'evet' : 'hayÄ±r')}</b>
                      </span>
                    </div>
                  )}
                  <div className="card">
                    <div className="card-top">
                      <span className="card-label">{t('Kurulum seÃ§enekleri')}</span>
                    </div>
                    <label className="toggle-row" style={{ borderBottom: 'none', padding: '4px 0' }}>
                      <span>
                        <strong>{t('Kurulumdan Ã¶nce sÃ¼rÃ¼cÃ¼ yedeÄŸi al')}</strong>
                        <small>{t('Windows DISM ile tÃ¼m sÃ¼rÃ¼cÃ¼ler yedeklenir; yedek alÄ±namazsa kurulum yine devam eder.')}</small>
                      </span>
                      <input
                        type="checkbox"
                        checked={driverBackupBefore}
                        onChange={(event) => setDriverBackupBefore(event.target.checked)}
                      />
                      <span className="switch" aria-hidden="true" />
                    </label>
                  </div>
                  <div className="card">
                    <h3>
                      <UiIcon label="GÃ¼ncellemeler" />
                      {t('GÃ¼ncellemeler')}
                    </h3>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th className="col-check">
                              <input
                                type="checkbox"
                                checked={(driverScan?.updates.length ?? 0) > 0 && selectedDrivers.size === driverScan?.updates.length}
                                onChange={() =>
                                  toggleAll(driverScan?.updates ?? [], (item) => item.id, selectedDrivers, setSelectedDrivers)
                                }
                              />
                            </th>
                            <th>{t('BaÅŸlÄ±k')}</th>
                            <th>{t('Ãœretici / Model')}</th>
                            <th>{t('SÃ¼rÃ¼m')}</th>
                            <th>{t('Boyut')}</th>
                            <th>{t('Yeniden baÅŸlatma')}</th>
                            <th className="col-actions">{t('Ä°ÅŸlem')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(driverScan?.updates ?? []).map((item) => (
                            <tr key={item.id}>
                              <td>
                                <input
                                  type="checkbox"
                                  checked={selectedDrivers.has(item.id)}
                                  onChange={() => toggle(setSelectedDrivers, item.id)}
                                />
                              </td>
                              <td>
                                <b>{item.title}</b>
                                {item.mandatory && <span className="badge badge-warn">{t('zorunlu')}</span>}
                                {item.downloaded && <span className="badge badge-green">{t('indirildi')}</span>}
                              </td>
                              <td>{[item.manufacturer, item.model].filter(Boolean).join(' / ') || 'â€”'}</td>
                              <td className="mono">{item.version || 'â€”'}</td>
                              <td className="mono">{sizeText(item.size)}</td>
                              <td>{item.reboot}</td>
                              <td className="col-actions">
                                <button
                                  className="link-btn"
                                  onClick={() =>
                                    void run(t('SÃ¼rÃ¼cÃ¼ indiriliyor'), async () => {
                                      const results = await api.driversDownload([item.id]);
                                      notify(results[0]?.ok ? 'ok' : 'error', results[0]?.message ?? t('Ä°ndirme sonucu alÄ±namadÄ±.'));
                                      await refreshDrivers();
                                    })
                                  }
                                >
                                  <UiIcon label="Ä°ndir" />
                                  {t('Ä°ndir')}
                                </button>
                              </td>
                            </tr>
                          ))}
                          {!driverScan?.updates.length && (
                            <tr>
                              <td colSpan={7} className="empty">
                                {t('SÃ¼rÃ¼cÃ¼ gÃ¼ncellemesi bulunamadÄ±. Yeniden taramak iÃ§in â€œTaraâ€ dÃ¼ÄŸmesine basÄ±n.')}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  <div className="card">
                    <div className="toolbar">
                      <h3>
                        <UiIcon label="Kurulu sÃ¼rÃ¼cÃ¼ler" />
                        {t('Kurulu sÃ¼rÃ¼cÃ¼ler')}
                      </h3>
                      <input
                        className="search"
                        placeholder={t('SÃ¼rÃ¼cÃ¼ araâ€¦')}
                        value={driverQuery}
                        onChange={(event) => setDriverQuery(event.target.value)}
                      />
                    </div>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>{t('Cihaz')}</th>
                            <th>{t('Ãœretici')}</th>
                            <th>{t('SaÄŸlayÄ±cÄ±')}</th>
                            <th>{t('SÃ¼rÃ¼m')}</th>
                            <th>{t('Tarih')}</th>
                            <th>{t('SÄ±nÄ±f')}</th>
                            <th>{t('Ä°mza')}</th>
                            <th>{t('Durum')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredDrivers.map((item, index) => (
                            <tr key={`${item.inf}-${item.device}-${index}`}>
                              <td>
                                <b>{item.device}</b>
                              </td>
                              <td>{item.manufacturer || 'â€”'}</td>
                              <td>{item.provider || 'â€”'}</td>
                              <td className="mono">{item.version || 'â€”'}</td>
                              <td className="mono">{item.date || 'â€”'}</td>
                              <td>{item.deviceClass || 'â€”'}</td>
                              <td>
                                {item.signed ? (
                                  <span className="badge badge-green">{t('imzalÄ±')}</span>
                                ) : (
                                  <span className="badge badge-warn">{t('imzasÄ±z')}</span>
                                )}
                              </td>
                              <td>{item.status || 'â€”'}</td>
                            </tr>
                          ))}
                          {!filteredDrivers.length && (
                            <tr>
                              <td colSpan={8} className="empty">
                                {t('Kurulu sÃ¼rÃ¼cÃ¼ bulunamadÄ± veya henÃ¼z taranmadÄ±.')}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </section>
              )}

              {tab === 'recommended' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="Uygulama KÃ¼tÃ¼phanesi" />
                        {t('Uygulama KÃ¼tÃ¼phanesi')}
                      </h2>
                      <p className="muted">
                        {t(
                          'HazÄ±r kitlerle toplu seÃ§im yapabilir veya kutucuÄŸa tÄ±klayarak uygulamayÄ± seÃ§ebilirsiniz; saÄŸdaki listeden kurulumu yÃ¶netin.',
                        )}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <input
                        className="search"
                        placeholder={t('YazÄ±lÄ±m araâ€¦')}
                        value={recQuery}
                        onChange={(event) => setRecQuery(event.target.value)}
                      />
                    </div>
                  </div>
                  <SourceDock
                    value={recSource}
                    onChange={setRecSource}
                    statuses={managerStatus}
                    t={t}
                    title={t('Paket yÃ¶neticisi')}
                    titleIcon="Settings"
                    compact
                  />
                  <CategoryDock
                    value={recCategory}
                    onChange={setRecCategory}
                    categories={['TÃ¼mÃ¼', ...CATEGORIES]}
                    t={(text) => catalogText(t(text), lang)}
                    compact
                  />
                  <section className="kit-section" aria-labelledby="kit-heading">
                    <div className="kit-head">
                      <h3 id="kit-heading">
                        <UiIcon icon="Boxes" />
                        {t('HazÄ±r kitler')}
                      </h3>
                      <p className="muted">
                        {t('Bir kit seÃ§ildiÄŸinde uygulamalarÄ± saÄŸdaki listeye ekler; kurulum iÃ§in onayÄ±nÄ±z istenir.')}
                      </p>
                    </div>
                    <div className="kit-grid">
                      {KITS.map((kit) => {
                        const items = kitItems(kit).filter((item) => !installedCatalog.has(recKey(item)));
                        const added = items.length > 0 && items.every((item) => selectedRec.has(recKey(item)));
                        return (
                          <button
                            key={kit.id}
                            type="button"
                            className={`kit-card ${added ? 'added' : ''}`}
                            aria-pressed={added}
                            disabled={added || !items.length}
                            aria-label={added ? t('Eklendi') : tf('{kit} kitini seÃ§ime ekle', { kit: t(kit.name) })}
                            onClick={() => addKitToSelection(kit)}
                          >
                            <span className="kit-icon">
                              <UiIcon icon={kit.icon} size={22} />
                            </span>
                            <span className="kit-copy">
                              <b>{t(kit.name)}</b>
                              <small>{t(kit.description)}</small>
                              <em>{tf('{count} uygulama', { count: items.length })}</em>
                            </span>
                            <span className="kit-action">
                              <UiIcon icon={added ? 'Check' : 'Plus'} />
                              {added ? t('Eklendi') : t('Ekle')}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                  <div className="library-layout">
                    <div className="software-grid library-grid">
                      {groupedRecommended.map(({ category, items }) => (
                        <Fragment key={category}>
                          <div className="library-group-head">
                            <UiIcon icon={categoryIcon(category)} />
                            <h3>{catalogText(t(category), lang)}</h3>
                            <span className="library-group-count">{tf('{count} uygulama', { count: items.length })}</span>
                            {recSource !== 'all' && <span className="library-group-source">{sourceLabel(recSource)}</span>}
                          </div>
                          {items.map((item) => {
                            const installed = installedCatalog.has(recKey(item));
                            const key = recKey(item);
                            return (
                              <div
                                key={key}
                                role="button"
                                tabIndex={0}
                                className={`software-card library-card ${installed ? 'installed' : ''} ${selectedRec.has(key) ? 'selected' : ''}`}
                                onClick={() => toggle(setSelectedRec, key)}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault();
                                    toggle(setSelectedRec, key);
                                  }
                                }}
                                aria-pressed={selectedRec.has(key)}
                              >
                                <div className="software-head">
                                  <Avatar name={catalogText(item.name, lang)} src={favicon(item)} />
                                  <div className="software-title">
                                    <b>{catalogText(item.name, lang)}</b>
                                    <small>
                                      {catalogText(item.category, lang)} Â· {sourceLabel(item.source)}
                                    </small>
                                  </div>
                                  <input
                                    type="checkbox"
                                    checked={selectedRec.has(key)}
                                    onChange={() => toggle(setSelectedRec, key)}
                                    onClick={(event) => event.stopPropagation()}
                                  />
                                </div>
                                <p>{catalogText(item.description, lang)}</p>
                                <div className="software-foot">
                                  <code>{item.ident}</code>
                                  {installed && <span className="badge badge-green">{t('kurulu')}</span>}
                                  <button
                                    type="button"
                                    className="link-btn software-detail"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      void openPackageDetails({
                                        name: item.name,
                                        ident: item.ident,
                                        version: '',
                                        available: '',
                                        source: item.source ?? 'winget',
                                      });
                                    }}
                                    onKeyDown={(event) => event.stopPropagation()}
                                  >
                                    {t('Detay')}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </Fragment>
                      ))}
                      {!filteredRecommended.length && <p className="empty">{t('Kriterlere uygun yazÄ±lÄ±m yok.')}</p>}
                    </div>
                    <aside className={`library-selection${selectedRecommended.length ? ' has-selection' : ''}`}>
                      <h3>
                        <UiIcon label="SeÃ§ilen uygulamalar" />
                        {t('SeÃ§ilen uygulamalar')}
                      </h3>
                      <p className="muted">{t('Kurulum iÃ§in aÅŸaÄŸÄ±daki uygulamalar seÃ§ildi.')}</p>
                      {selectedRecommended.length ? (
                        <ul className="selected-list">
                          {selectedRecommended.map((item) => (
                            <li key={recKey(item)}>
                              <span className="selected-item">
                                <Avatar name={catalogText(item.name, lang)} src={favicon(item)} />
                                <span className="selected-name">{catalogText(item.name, lang)}</span>
                              </span>
                              <button className="btn btn-small" onClick={() => toggle(setSelectedRec, recKey(item))}>
                                {t('KaldÄ±r')}
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="empty">{t('HenÃ¼z uygulama seÃ§ilmedi.')}</p>
                      )}
                      <button
                        className="btn btn-primary library-install"
                        disabled={installing || !selectedRecommended.length}
                        onClick={() => void installSoftware(selectedRecommended)}
                      >
                        <UiIcon label="YÃ¼kle" />
                        {installing ? t('Kuruluyorâ€¦') : t('YÃ¼kle')}
                      </button>
                      {failedInstallItems.length > 0 && (
                        <button
                          className="btn library-retry"
                          disabled={installing}
                          onClick={() => void installSoftware(failedInstallItems)}
                        >
                          <UiIcon label="Yeniden dene" />
                          {tf('BaÅŸarÄ±sÄ±zlarÄ± yeniden kur ({count})', { count: failedInstallItems.length })}
                        </button>
                      )}
                    </aside>
                  </div>
                </section>
              )}

              {tab === 'registry' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="KayÄ±t defteri taramasÄ±" />
                        {t('KayÄ±t defteri taramasÄ±')}
                      </h2>
                      <p className="muted">
                        {t(
                          'Dokuz kapsam salt okunur taranÄ±r. YalnÄ±zca kanÄ±tlanmÄ±ÅŸ bozuk Uninstall/App Paths girdileri zorunlu .reg yedek ve aÃ§Ä±k onayla silinebilir; UserChoice, COM, servis ve referans kayÄ±tlarÄ±na dokunulmaz.',
                        )}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <button
                        className="btn"
                        onClick={() =>
                          void run(t('KayÄ±t defteri taranÄ±yor'), async () => {
                            const result = await api.registryScan(regScopes);
                            setRegIssues(result.issues);
                            setRegStats(result.stats);
                            setSelectedReg(new Set());
                          })
                        }
                      >
                        <UiIcon label="Tara" />
                        {t('Tara')}
                      </button>
                      <button
                        className="btn btn-small"
                        onClick={() => {
                          void api
                            .registryBackupPath()
                            .then((folder) => api.openPath(folder))
                            .catch((error: Error) => notify('error', error.message));
                        }}
                      >
                        <UiIcon label="Yedek klasÃ¶rÃ¼nÃ¼ aÃ§" />
                        {t('Yedek klasÃ¶rÃ¼nÃ¼ aÃ§')}
                      </button>
                      <button
                        className="btn btn-small"
                        disabled={!regIssues.length}
                        onClick={() =>
                          void run(t('JSON raporu kaydediliyor'), async () => {
                            const result = await api.registryExportReport('json');
                            notify(result.ok ? 'ok' : 'error', result.message);
                          })
                        }
                      >
                        <UiIcon label="Raporu JSON kaydet" />
                        {t('Raporu JSON kaydet')}
                      </button>
                      <button
                        className="btn btn-small"
                        disabled={!regIssues.length}
                        onClick={() =>
                          void run(t('CSV raporu kaydediliyor'), async () => {
                            const result = await api.registryExportReport('csv');
                            notify(result.ok ? 'ok' : 'error', result.message);
                          })
                        }
                      >
                        <UiIcon label="Raporu CSV kaydet" />
                        {t('Raporu CSV kaydet')}
                      </button>
                      <button
                        className="btn btn-danger-ghost"
                        disabled={!selectedReg.size}
                        onClick={() => {
                          const chosenForConfirm = regIssues.filter((issue) => selectedReg.has(regKey(issue)) && issue.fixable);
                          const systemCount = chosenForConfirm.filter((issue) => issue.system).length;
                          const warning = systemCount
                            ? `\n${tf('DÄ°KKAT: SeÃ§ilenlerden {count} tanesi sistem/korumalÄ± bileÅŸendir. Yedek alÄ±nmadan silinmez.', { count: systemCount })}`
                            : '';
                          setConfirm({
                            title: t('KayÄ±t girdilerini sil'),
                            message:
                              tf(
                                '{count} bozuk girdi silinecek. Her girdi iÃ§in Ã¶nce yedek alÄ±nacak; yedek alÄ±namazsa girdi silinmeyecek.\nYedekler: %LOCALAPPDATA%\\ParsSistemYoneticisi\\registry_backups',
                                { count: chosenForConfirm.length },
                              ) + warning,
                            options: [
                              { label: t('VazgeÃ§'), value: 'cancel' },
                              { label: t('Yedekle ve sil'), value: 'delete', kind: 'danger' },
                            ],
                            onChoose: (value) => {
                              if (value !== 'delete') return;
                              void run(t('KayÄ±t girdileri siliniyor'), async () => {
                                const chosen = regIssues.filter((issue) => selectedReg.has(regKey(issue)) && issue.fixable);
                                const results = await api.registryDelete(chosen);
                                const ok = results.filter((result) => result.ok).length;
                                notify(ok ? 'ok' : 'error', tf('{ok}/{total} girdi silindi.', { ok, total: results.length }));
                                const rescan = await api.registryScan(regScopes);
                                setRegIssues(rescan.issues);
                                setRegStats(rescan.stats);
                                setSelectedReg(new Set());
                              });
                            },
                          });
                        }}
                      >
                        <UiIcon label="SeÃ§ilenleri sil" />
                        {t('SeÃ§ilenleri sil')}
                      </button>
                    </div>
                  </div>
                  <div className="filter-row">
                    <span className="muted small">{t('Kapsamlar')}:</span>
                    {REG_SCAN_SCOPES.map((scope) => {
                      const active = regScopes.includes(scope);
                      const label = REG_SCOPE_LABELS[scope];
                      return (
                        <label key={scope} className={`chip ${active ? 'chip-active' : ''}`}>
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={() => setRegScopes((prev) => (active ? prev.filter((item) => item !== scope) : [...prev, scope]))}
                          />{' '}
                          <UiIcon label={label} />
                          {t(label)}
                        </label>
                      );
                    })}
                  </div>
                  <div className="filter-row">
                    <span className="muted small">{t('Filtre')}:</span>
                    {(
                      [
                        ['all', 'TÃ¼mÃ¼'],
                        ['broken', 'Bozuk'],
                        ['warning', 'GÃ¼venlik uyarÄ±sÄ±'],
                        ['critical', 'Sistem kritik'],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        className={`chip ${regFilter === value ? 'chip-active' : ''}`}
                        onClick={() => setRegFilter(value)}
                      >
                        <UiIcon label={label} />
                        {t(label)}
                      </button>
                    ))}
                  </div>
                  {regStats && (
                    <div className="stat-strip">
                      <span>
                        {t('Ä°ncelenen')}: <b>{regStats.scanned}</b>
                      </span>
                      <span>
                        {t('Bulgular')}: <b>{regStats.findings}</b>
                      </span>
                      <span>
                        {t('KorumalÄ± sistem girdisi')}: <b>{regStats.protected}</b>
                      </span>
                      <span>
                        {t('Sistem bileÅŸeni')}: <b>{regStats.system}</b>
                      </span>
                      <span className="danger-text">
                        {t('Bozuk')}: <b>{regStats.broken}</b>
                      </span>
                    </div>
                  )}
                  {regIssues.length > 0 && (
                    <p className="muted small">
                      {regIssues.some((issue) => issue.fixable)
                        ? tf('{total} bulgu Â· {fixable} tanesi yedekli silmeye uygun; yalnÄ±zca bunlar seÃ§ilebilir.', {
                            total: regIssues.length,
                            fixable: regIssues.filter((issue) => issue.fixable).length,
                          })
                        : tf('{total} bulgu salt rapordur; gÃ¼venli silmeye uygun girdi yok. Tikler bu yÃ¼zden devre dÄ±ÅŸÄ±.', {
                            total: regIssues.length,
                          })}
                    </p>
                  )}
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th className="col-check">
                            <input
                              type="checkbox"
                              disabled={!filteredRegIssues.some((issue) => issue.fixable)}
                              checked={
                                filteredRegIssues.some((issue) => issue.fixable) &&
                                filteredRegIssues.filter((issue) => issue.fixable).every((issue) => selectedReg.has(regKey(issue)))
                              }
                              onChange={() =>
                                toggleAll(
                                  filteredRegIssues.filter((issue) => issue.fixable),
                                  regKey,
                                  selectedReg,
                                  setSelectedReg,
                                )
                              }
                            />
                          </th>
                          <th>{t('Kategori')}</th>
                          <th>{t('Risk')}</th>
                          <th>{t('Uygulama')}</th>
                          <th>{t('Sorun')}</th>
                          <th>{t('Ã–neri')}</th>
                          <th>{t('Detay')}</th>
                          <th>{t('KÃ¶k')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredRegIssues.map((issue) => {
                          const categoryLabel = REG_SCOPE_LABELS[issue.category || 'uninstall'];
                          const risk = issue.risk || 'warning';
                          const riskClass =
                            risk === 'critical' ? 'badge badge-danger' : risk === 'warning' ? 'badge badge-warn' : 'badge badge-green';
                          return (
                            <tr key={regKey(issue)}>
                              <td>
                                <input
                                  type="checkbox"
                                  disabled={!issue.fixable}
                                  title={issue.fixable ? t('Yedekli silmeye uygun') : t('Salt rapor; silinmez')}
                                  checked={selectedReg.has(regKey(issue))}
                                  onChange={() => toggle(setSelectedReg, regKey(issue))}
                                />
                              </td>
                              <td>
                                <span className="badge">
                                  <UiIcon label={categoryLabel} />
                                  {t(categoryLabel)}
                                </span>
                              </td>
                              <td>
                                <span className={riskClass}>{t(REG_RISK_LABELS[risk])}</span>
                              </td>
                              <td>
                                <b>{issue.name}</b>
                                {issue.system && <span className="badge badge-warn">{t('SÄ°STEM')}</span>}
                              </td>
                              <td>
                                <span className="badge badge-warn">{t(issue.reason)}</span>
                                {issue.signature && <span className="badge">{issue.signature}</span>}
                              </td>
                              <td className="small">{issue.recommendation ? t(issue.recommendation) : 'â€”'}</td>
                              <td className="mono small" title={issue.detail}>
                                {issue.detail}
                              </td>
                              <td>
                                <span className="badge">{issue.label}</span>
                              </td>
                            </tr>
                          );
                        })}
                        {!filteredRegIssues.length && (
                          <tr>
                            <td colSpan={8} className="empty">
                              {t('Bu filtreye uygun bulgu yok.')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  <p className="muted small">
                    {t('Rapor dÄ±ÅŸa aktarÄ±mÄ± yalnÄ±zca kanÄ±t kaydÄ±dÄ±r; .reg yedeklerinin yerine geÃ§mez.')}
                  </p>
                </section>
              )}

              {tab === 'schedule' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="ZamanlanmÄ±ÅŸ temizlik" />
                        {t('ZamanlanmÄ±ÅŸ temizlik')}
                      </h2>
                      <p className="muted">
                        {t(
                          'Temizlik, gÃ¼ncelleme taramasÄ± ve paket yedeÄŸi planlarÄ±nÄ± etkinleÅŸtirin; gÃ¶revler uygulama aÃ§Ä±kken belirtilen saatte Ã§alÄ±ÅŸÄ±r. Geri dÃ¶nÃ¼ÅŸÃ¼m kutusu hiÃ§bir temizlik planÄ±na dahil edilmez, gÃ¼ncellemeler zamanlanmÄ±ÅŸ taramada otomatik kurulmaz.',
                        )}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <button
                        className="btn"
                        onClick={() => void run(t('Zamanlamalar yenileniyor'), async () => setSchedules(await api.scheduleList()))}
                      >
                        <UiIcon label="Yenile" />
                        {t('Yenile')}
                      </button>
                    </div>
                  </div>
                  <div className="schedule-grid">
                    {schedules.map((task) => (
                      <div className="card schedule-card" key={task.id}>
                        <div className="schedule-head">
                          <span className="schedule-icon">
                            <Glyph name={SCHEDULE_INFO[task.kind].icon} size={18} />
                          </span>
                          <div>
                            <h3>
                              <UiIcon icon="CalendarClock" />
                              {t(task.name)}
                            </h3>
                            <p className="muted small">{t(SCHEDULE_INFO[task.kind].description)}</p>
                          </div>
                        </div>
                        <Toggle
                          label={t('Etkin')}
                          hint={t('ZamanlayÄ±cÄ± yalnÄ±zca etkin planlarÄ± Ã§alÄ±ÅŸtÄ±rÄ±r.')}
                          checked={task.enabled}
                          onChange={(value) => updateSchedule(task.id, { enabled: value })}
                        />
                        <div className="setting-row compact">
                          <div>
                            <strong>{t('Saat')}</strong>
                          </div>
                          <input
                            type="time"
                            value={task.time}
                            onChange={(event) => updateSchedule(task.id, { time: event.target.value })}
                          />
                        </div>
                        {(task.kind === 'weekly-full' || task.kind === 'package-backup') && (
                          <div className="setting-row compact">
                            <div>
                              <strong>{t('HaftanÄ±n gÃ¼nÃ¼')}</strong>
                            </div>
                            <select
                              value={task.dayOfWeek ?? 0}
                              onChange={(event) => updateSchedule(task.id, { dayOfWeek: Number(event.target.value) })}
                            >
                              {['Pazar', 'Pazartesi', 'SalÄ±', 'Ã‡arÅŸamba', 'PerÅŸembe', 'Cuma', 'Cumartesi'].map((day, index) => (
                                <option key={day} value={index}>
                                  {t(day)}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        {task.kind === 'monthly-deep' && (
                          <div className="setting-row compact">
                            <div>
                              <strong>{t('AyÄ±n gÃ¼nÃ¼')}</strong>
                            </div>
                            <input
                              type="number"
                              min={1}
                              max={28}
                              value={task.dayOfMonth ?? 1}
                              onChange={(event) =>
                                updateSchedule(task.id, { dayOfMonth: Math.min(28, Math.max(1, Number(event.target.value))) })
                              }
                            />
                          </div>
                        )}
                        {task.kind === 'custom' && (
                          <div className="setting-row compact">
                            <div>
                              <strong>{t('AralÄ±k (gÃ¼n)')}</strong>
                            </div>
                            <input
                              type="number"
                              min={1}
                              max={365}
                              value={task.intervalDays ?? 7}
                              onChange={(event) =>
                                updateSchedule(task.id, { intervalDays: Math.min(365, Math.max(1, Number(event.target.value))) })
                              }
                            />
                          </div>
                        )}
                        <dl className="summary compact">
                          <div>
                            <dt>{t('Son Ã§alÄ±ÅŸma')}</dt>
                            <dd className="small">{task.lastRun ? new Date(task.lastRun).toLocaleString() : 'â€”'}</dd>
                          </div>
                          <div>
                            <dt>{t('Sonraki Ã§alÄ±ÅŸma')}</dt>
                            <dd className="small">{task.nextRun ? new Date(task.nextRun).toLocaleString() : 'â€”'}</dd>
                          </div>
                        </dl>
                        <button
                          className="btn"
                          onClick={() =>
                            void run(tf('{name} Ã§alÄ±ÅŸtÄ±rÄ±lÄ±yor', { name: t(task.name) }), async () => {
                              const result = await api.scheduleRun(task);
                              notify(result.ran ? 'ok' : 'error', t(result.message));
                              setSchedules(await api.scheduleList());
                            })
                          }
                        >
                          <UiIcon label="Åimdi Ã§alÄ±ÅŸtÄ±r" />
                          {t('Åimdi Ã§alÄ±ÅŸtÄ±r')}
                        </button>
                      </div>
                    ))}
                    {!schedules.length && <p className="empty">{t('Zamanlama listesi yÃ¼klenemedi.')}</p>}
                  </div>
                </section>
              )}

              {tab === 'search' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="Uygulama ara ve indir" />
                        {t('Uygulama ara ve indir')}
                      </h2>
                      <p className="muted">
                        {t(
                          'TÃ¼m paket kaynaklarÄ±nda (winget, Chocolatey, npm, Scoop, pip, uv, Bun, .NET Tool, PSGallery) arama yapÄ±n; indirin veya doÄŸrudan kurun.',
                        )}
                      </p>
                    </div>
                  </div>
                  <form
                    className="search-bar"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (!searchQuery.trim()) return;
                      void run(t('Katalogda aranÄ±yor'), async () => {
                        setSearchResults(await api.packageSearch(searchQuery.trim()));
                      });
                    }}
                  >
                    <input
                      className="search big"
                      placeholder={t('Ã–rn. firefox, vscode, 7zipâ€¦')}
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                    />
                    <button className="btn btn-primary" type="submit">
                      <UiIcon label="Ara" />
                      {t('Ara')}
                    </button>
                  </form>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>{t('Uygulama')}</th>
                          <th>{t('Kimlik')}</th>
                          <th>{t('SÃ¼rÃ¼m')}</th>
                          <th>{t('Kaynak')}</th>
                          <th className="col-actions">{t('Ä°ÅŸlem')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {searchResults.map((pkg) => (
                          <tr key={pkgKey(pkg) + pkg.source}>
                            <td>
                              <div className="cell-app">
                                <Avatar name={pkg.name} src={updateIcon(pkg, apps)} />
                                <b>{pkg.name}</b>
                              </div>
                            </td>
                            <td className="mono">{pkg.ident}</td>
                            <td>{pkg.version || 'â€”'}</td>
                            <td>{pkg.source || 'winget'}</td>
                            <td className="col-actions">
                              <div className="row-actions">
                                <button className="link-btn" onClick={() => void openPackageDetails(pkg)}>
                                  {t('Detay')}
                                </button>
                                <button
                                  className="link-btn"
                                  onClick={() =>
                                    void run(t('Ä°ndiriliyor'), async () => {
                                      const result = await api.wingetDownload(pkg.ident);
                                      notify(result.ok ? 'ok' : 'info', result.message);
                                    })
                                  }
                                >
                                  <UiIcon label="Ä°ndir" />
                                  {t('Ä°ndir')}
                                </button>
                                <button
                                  className="link-btn primary"
                                  onClick={() =>
                                    void installSoftware([
                                      { name: pkg.name, ident: pkg.ident, category: 'Arama', description: pkg.version },
                                    ])
                                  }
                                >
                                  <UiIcon label="Kur" />
                                  {t('Kur')}
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                        {!searchResults.length && (
                          <tr>
                            <td colSpan={5} className="empty">
                              {t('Arama sonucu yok.')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {tab === 'contextmenu' && (
                <section className="page narrow">
                  <div className="card settings-card">
                    <h2>
                      <UiIcon label="SaÄŸ tÄ±k menÃ¼sÃ¼" />
                      {t('SaÄŸ tÄ±k menÃ¼sÃ¼')}
                    </h2>
                    <p className="muted small">
                      {t(
                        'Windows 10 ve Windows 11 saÄŸ tÄ±k menÃ¼leri arasÄ±nda geÃ§iÅŸ yapÄ±n. DeÄŸiÅŸiklik oturum aÃ§an kullanÄ±cÄ±ya Ã¶zgÃ¼dÃ¼r.',
                      )}
                    </p>
                    <div className="setting-row">
                      <div>
                        <strong>{t('Mevcut stil')}</strong>
                        <small>
                          {contextMenu?.style === 'windows10'
                            ? t('Klasik menÃ¼ (Windows 10)')
                            : contextMenu?.style === 'windows11'
                              ? t('Modern menÃ¼ (Windows 11)')
                              : t('AlgÄ±lanamadÄ±')}
                        </small>
                      </div>
                      <span
                        className={`badge ${contextMenu?.style === 'windows10' ? 'badge-green' : contextMenu?.style === 'windows11' ? 'badge-danger' : ''}`}
                      >
                        {contextMenu?.style === 'windows10' ? 'Windows 10' : contextMenu?.style === 'windows11' ? 'Windows 11' : 'â€”'}
                      </span>
                    </div>
                    <div className="row-actions">
                      <button
                        className="btn"
                        disabled={contextMenu?.style === 'windows10'}
                        onClick={() => applyContextMenuStyle('windows10')}
                      >
                        <UiIcon label="Windows 10 saÄŸ tÄ±k menÃ¼sÃ¼ne geÃ§" />
                        {t('Windows 10 saÄŸ tÄ±k menÃ¼sÃ¼ne geÃ§')}
                      </button>
                      <button
                        className="btn"
                        disabled={contextMenu?.style === 'windows11'}
                        onClick={() => applyContextMenuStyle('windows11')}
                      >
                        <UiIcon label="Windows 11 menÃ¼sÃ¼ne geÃ§" />
                        {t('Windows 11 menÃ¼sÃ¼ne geÃ§')}
                      </button>
                    </div>
                  </div>

                  <div className="card settings-card">
                    <h2>
                      <UiIcon label="SaÄŸ tÄ±k menÃ¼sÃ¼ eklentileri" />
                      {t('SaÄŸ tÄ±k menÃ¼sÃ¼ eklentileri')}
                    </h2>
                    <p className="muted small">
                      {t(
                        'WinRAR, 7-Zip ve benzeri programlarÄ±n Gezgin saÄŸ tÄ±k menÃ¼sÃ¼ne eklediÄŸi girdileri buradan kapatabilirsiniz. Her deÄŸiÅŸiklikten Ã¶nce .reg yedeÄŸi alÄ±nÄ±r.',
                      )}
                    </p>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>{t('Eklenti')}</th>
                            <th>{t('Konum')}</th>
                            <th>{t('TÃ¼r')}</th>
                            <th>{t('Durum')}</th>
                            <th>{t('Ä°ÅŸlem')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {shellExtensions.map((item) => (
                            <tr key={item.id}>
                              <td>
                                <b>{item.label}</b>
                                <div className="muted small mono">{item.name}</div>
                              </td>
                              <td>{item.location}</td>
                              <td>{item.kind === 'shellex' ? t('MenÃ¼ eklentisi') : t('Komut')}</td>
                              <td>
                                <span className={`badge ${item.enabled ? 'badge-green' : ''}`}>
                                  {item.strategy === 'unsupported' ? t('Desteklenmiyor') : item.enabled ? t('Etkin') : t('KapalÄ±')}
                                </span>
                              </td>
                              <td>
                                <button
                                  className="btn btn-small"
                                  disabled={shellExtensionBusy !== null || item.strategy === 'unsupported'}
                                  onClick={() => toggleShellExtension(item)}
                                >
                                  <UiIcon label="Kapat" />
                                  {shellExtensionBusy === item.id ? 'â€¦' : item.enabled ? t('Kapat') : t('AÃ§')}
                                </button>
                              </td>
                            </tr>
                          ))}
                          {!shellExtensions.length && (
                            <tr>
                              <td colSpan={5} className="empty">
                                {t('SaÄŸ tÄ±k menÃ¼sÃ¼ eklentisi bulunamadÄ±.')}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                    <p className="muted small" style={{ marginTop: 10 }}>
                      {t(
                        'Sistem bileÅŸenlerini kapatmak Gezgin Ã¶zelliklerini gizleyebilir. Yedek dosyalarÄ±nÄ± iÃ§e aktararak geri alabilirsiniz.',
                      )}
                    </p>
                  </div>
                </section>
              )}

              {tab === 'processes' && (
                <ProcessesTab
                  processes={processes}
                  visible={visibleProcesses}
                  query={processQuery}
                  onQueryChange={setProcessQuery}
                  loading={processesLoading}
                  onRefresh={() => void refreshProcesses()}
                  sort={processSort}
                  onToggleSort={toggleProcessSort}
                  t={t}
                />
              )}

              {tab === 'power' && (
                <PowerTab
                  plans={powerPlans}
                  loading={powerLoading}
                  onRefresh={() => void refreshPowerPlans()}
                  onActivate={(guid) => void setPowerPlan(guid)}
                  t={t}
                />
              )}

              {tab === 'debugging' && <DebuggingTab fixes={managedFixes} onSave={saveRegFix} onApply={applyRegFix} t={t} />}

              {tab === 'settings' && settings && (
                <section className="page narrow">
                  <header className="page-head">
                    <div>
                      <h2>
                        <UiIcon label="Ayarlar" />
                        {t('Ayarlar')}
                      </h2>
                      <p className="muted">{t('Uygulama, gÃ¼venlik ve gÃ¶rÃ¼nÃ¼m tercihleri.')}</p>
                    </div>
                  </header>
                  <div className="card settings-card">
                    <h2>
                      <UiIcon label="Genel ayarlar" />
                      {t('Genel ayarlar')}
                    </h2>
                    <div className="setting-row">
                      <div>
                        <strong>{t('Dil')}</strong>
                        <small>{t('ArayÃ¼z dili. DeÄŸiÅŸiklik anÄ±nda uygulanÄ±r.')}</small>
                      </div>
                      <select value={lang} onChange={(event) => patchSettings({ language: event.target.value })}>
                        {[...new Set(['tr', 'en', ...locales])].map((code) => (
                          <option key={code} value={code}>
                            {localeName(code, lang)}
                            {code === 'tr' ? ' Â· TÃ¼rkÃ§e' : code === 'en' ? ' Â· English' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <p className="muted small">
                      {t('Ek diller, Ã§eviri klasÃ¶rÃ¼ne eklediÄŸiniz JSON dosyalarÄ±ndan gelir; eksik Ã§eviriler Ä°ngilizce gÃ¶sterilir.')}
                    </p>
                    <button
                      className="btn"
                      onClick={() =>
                        void api
                          .localeFolder()
                          .then((folder) => api.openPath(folder))
                          .catch((error: Error) => notify('error', error.message))
                      }
                    >
                      <UiIcon label="Ã‡eviri klasÃ¶rÃ¼nÃ¼ aÃ§" />
                      {t('Ã‡eviri klasÃ¶rÃ¼nÃ¼ aÃ§')}
                    </button>
                    <div className="setting-row">
                      <div>
                        <strong>{t('Tema')}</strong>
                        <small>{t('Uygulama temasÄ±. DeÄŸiÅŸiklik anÄ±nda uygulanÄ±r.')}</small>
                      </div>
                      <select value={settings.theme} onChange={(event) => applyTheme(event.target.value as Theme)}>
                        <option value="windows11">{t('AÃ§Ä±k Mod')}</option>
                        <option value="fluent">{t('Koyu Mod')}</option>
                        <option value="system">{t('Sistem')}</option>
                      </select>
                    </div>
                    <div className="setting-row">
                      <div>
                        <strong>{t('Aksan rengi')}</strong>
                        <small>{t('DÃ¼ÄŸmeler, aktif Ã¶ÄŸeler ve ikonlar bu rengi izler.')}</small>
                      </div>
                      <div className="accent-picker" role="group" aria-label={t('Aksan rengi')}>
                        {(Object.keys(ACCENTS) as AccentColor[]).map((accentId) => (
                          <button
                            key={accentId}
                            type="button"
                            className={`accent-swatch ${(settings.accent ?? 'amber') === accentId ? 'active' : ''}`}
                            style={{ background: ACCENTS[accentId][appliedTheme === 'fluent' ? 'dark' : 'light'].accent }}
                            aria-label={t(ACCENT_LABELS[accentId])}
                            aria-pressed={(settings.accent ?? 'amber') === accentId}
                            title={t(ACCENT_LABELS[accentId])}
                            onClick={() => applyAccent(accentId)}
                          />
                        ))}
                      </div>
                    </div>
                    <div className="setting-row">
                      <div>
                        <strong>{t('YazÄ± boyutu')}</strong>
                        <small>{t('ArayÃ¼z yazÄ± tipi boyutunu deÄŸiÅŸtirir.')}</small>
                      </div>
                      <select
                        value={settings.fontSize}
                        onChange={(event) => {
                          setSettings((prev) => (prev ? { ...prev, fontSize: event.target.value as 'small' | 'base' | 'large' } : prev));
                          void api.setSettings({ fontSize: event.target.value as 'small' | 'base' | 'large' });
                        }}
                      >
                        <option value="small">{t('KÃ¼Ã§Ã¼k')}</option>
                        <option value="base">{t('Normal')}</option>
                        <option value="large">{t('BÃ¼yÃ¼k')}</option>
                      </select>
                    </div>
                    <Toggle
                      label={t('Otomatik tarama')}
                      hint={t('Belirli aralÄ±klarla malware ve kayÄ±t defteri taramasÄ± yapar.')}
                      checked={settings.autoScan}
                      onChange={(value) => {
                        setSettings((prev) => (prev ? { ...prev, autoScan: value } : prev));
                        void api.setSettings({ autoScan: value });
                      }}
                    />
                    <div className="setting-row">
                      <div>
                        <strong>{t('Tarama aralÄ±ÄŸÄ±')}</strong>
                        <small>{t('KaÃ§ saatte bir otomatik tarama yapÄ±lacaÄŸÄ±nÄ± belirtir.')}</small>
                      </div>
                      <select
                        value={settings.autoScanInterval}
                        disabled={!settings.autoScan}
                        onChange={(event) => {
                          const v = Number(event.target.value);
                          setSettings((prev) => (prev ? { ...prev, autoScanInterval: v } : prev));
                          void api.setSettings({ autoScanInterval: v });
                        }}
                      >
                        <option value="1">1 saat</option>
                        <option value="6">6 saat</option>
                        <option value="12">12 saat</option>
                        <option value="24">24 saat</option>
                      </select>
                    </div>
                    <Toggle
                      label={t('AÃ§Ä±lÄ±ÅŸta gÃ¼ncellemeleri tara')}
                      hint={t('Uygulama aÃ§Ä±ldÄ±ÄŸÄ±nda winget gÃ¼ncellemelerini arar.')}
                      checked={settings.autoUpdateScan}
                      onChange={(value) => {
                        setSettings((prev) => (prev ? { ...prev, autoUpdateScan: value } : prev));
                        void api.setSettings({ autoUpdateScan: value });
                      }}
                    />
                    <>
                      <Toggle
                        label={t('KaldÄ±rma sonrasÄ± kalÄ±ntÄ± taramasÄ±')}
                        hint={t(
                          'Ãœretici kaldÄ±rÄ±cÄ±sÄ± bitince dosya ve kayÄ±t defteri kalÄ±ntÄ±larÄ±nÄ± otomatik tarar; silme iÃ§in ayrÄ±ca onay ister.',
                        )}
                        checked={settings.autoLeftoverScan}
                        onChange={(value) => {
                          setSettings((prev) => (prev ? { ...prev, autoLeftoverScan: value } : prev));
                          void api.setSettings({ autoLeftoverScan: value });
                        }}
                      />
                      <Toggle
                        label={t('DeÄŸiÅŸiklik Ã¶ncesi geri yÃ¼kleme noktasÄ±')}
                        hint={t(
                          'KaldÄ±rma, gÃ¼ncelleme ve sÃ¼rÃ¼cÃ¼ kurulumundan Ã¶nce Sistem KorumasÄ± geri yÃ¼kleme noktasÄ± oluÅŸturulur. BaÅŸarÄ±sÄ±z olursa iÅŸlem iptal edilir; kapatÄ±rsanÄ±z yalnÄ±zca mevcut yedekler kullanÄ±lÄ±r.',
                        )}
                        checked={settings.restorePointBeforeChanges}
                        onChange={(value) => patchSettings({ restorePointBeforeChanges: value })}
                      />
                      <Toggle
                        label={t('Sessiz kurulum/gÃ¼ncelleme')}
                        hint={t('MÃ¼mkÃ¼n olduÄŸunda kurulum sihirbazlarÄ±nÄ± gÃ¶stermeden tamamlar.')}
                        checked={settings.silentInstall}
                        onChange={(value) => {
                          setSettings((prev) => (prev ? { ...prev, silentInstall: value } : prev));
                          void api.setSettings({ silentInstall: value });
                        }}
                      />
                      <Toggle
                        label={t('Windows ile baÅŸlat')}
                        hint={t('Oturum aÃ§Ä±ldÄ±ÄŸÄ±nda uygulama otomatik Ã§alÄ±ÅŸÄ±r.')}
                        checked={settings.startWithWindows}
                        onChange={(value) => {
                          setSettings((prev) => (prev ? { ...prev, startWithWindows: value } : prev));
                          void api.setSettings({ startWithWindows: value });
                        }}
                      />
                      <Toggle
                        label={t('Sistem tepsisinde baÅŸlat')}
                        hint={t('Windows ile baÅŸlatÄ±ldÄ±ÄŸÄ±nda pencere gÃ¶sterilmez, simge tepside yer alÄ±r.')}
                        checked={settings.startMinimizedToTray}
                        onChange={(value) => {
                          setSettings((prev) => (prev ? { ...prev, startMinimizedToTray: value } : prev));
                          void api.setSettings({ startMinimizedToTray: value });
                        }}
                      />
                    </>
                    <div className="setting-row">
                      <div>
                        <strong>{t('Kapatma davranÄ±ÅŸÄ±')}</strong>
                        <small>{t('Kapat dÃ¼ÄŸmesi veya Alt+F4 ile ne yapÄ±lacaÄŸÄ±nÄ± belirler.')}</small>
                      </div>
                      <select
                        value={settings.closeBehavior}
                        onChange={(event) => patchSettings({ closeBehavior: event.target.value as Settings['closeBehavior'] })}
                      >
                        <option value="ask">{t('Her zaman sor')}</option>
                        <option value="tray">{t('Sistem tepsisine kÃ¼Ã§Ã¼lt')}</option>
                        <option value="quit">{t('UygulamayÄ± kapat')}</option>
                      </select>
                    </div>
                    <div className="setting-row">
                      <div>
                        <strong>{t('SÃ¼rÃ¼cÃ¼')}</strong>
                        <small>{t('Anasayfadaki boÅŸ alan kartÄ±nda gÃ¶sterilecek sÃ¼rÃ¼cÃ¼.')}</small>
                      </div>
                      <select
                        value={settings.drive}
                        onChange={(event) => {
                          const value = event.target.value;
                          setSettings((prev) => (prev ? { ...prev, drive: value } : prev));
                          void api.setSettings({ drive: value });
                        }}
                      >
                        {drives.map((drive) => (
                          <option key={drive} value={drive}>
                            {drive}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="card settings-card">
                    <div className="card-top">
                      <h2 style={{ margin: 0 }}>
                        <UiIcon label="Uygulama gÃ¼ncelleyici" />
                        {t('Uygulama gÃ¼ncelleyici')}
                      </h2>
                      <div className="row-actions">
                        <button className="btn" disabled={updateBusy} onClick={() => void checkAppUpdate(true)}>
                          <UiIcon label="GÃ¼ncelleme kontrol et" />
                          {t('GÃ¼ncelleme kontrol et')}
                        </button>
                        {downloadedUpdate?.path && (
                          <button className="btn btn-primary" onClick={() => void installAppUpdate(downloadedUpdate.path!)}>
                            <UiIcon label="Ä°ndirilen kurulumu baÅŸlat" />
                            {t('Ä°ndirilen kurulumu baÅŸlat')}
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="muted small">
                      {t(
                        'UygulamanÄ±n kendi sÃ¼rÃ¼mÃ¼nÃ¼ kontrol eder. YazÄ±lÄ±mlarÄ± gÃ¼ncellemekten ayrÄ±dÄ±r; winget gÃ¼ncellemeleri iÃ§in GÃ¼ncellemeler sekmesini kullanÄ±n.',
                      )}
                    </p>
                    <dl className="summary">
                      <div>
                        <dt>{t('Mevcut sÃ¼rÃ¼m')}</dt>
                        <dd className="mono">{appUpdate?.currentVersion || 'â€”'}</dd>
                      </div>
                      <div>
                        <dt>{t('Son sÃ¼rÃ¼m')}</dt>
                        <dd className="mono">{appUpdate?.latestVersion || 'â€”'}</dd>
                      </div>
                      <div>
                        <dt>{t('Durum')}</dt>
                        <dd>
                          {appUpdate
                            ? appUpdate.error
                              ? t('Kontrol baÅŸarÄ±sÄ±z')
                              : appUpdate.available
                                ? t('Yeni sÃ¼rÃ¼m var')
                                : t('GÃ¼ncel')
                            : 'â€”'}
                        </dd>
                      </div>
                    </dl>
                    {appUpdate?.notes && <p className="muted small">{appUpdate.notes}</p>}
                    {appUpdate && <p className={appUpdate.error ? 'update-error small' : 'muted small'}>{appUpdate.message}</p>}
                    {updateBusy && (
                      <div className="update-progress">
                        <div
                          className="update-progress-track"
                          role="progressbar"
                          aria-label={updateDownloading ? t('GÃ¼ncelleme indiriliyor') : t('Kontrol ediliyor...')}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={updateProgress?.percent ?? 0}
                        >
                          <span style={{ width: `${updateProgress?.percent ?? 0}%` }} />
                        </div>
                        <small className="muted">
                          {updateDownloading
                            ? updateProgress
                              ? tf('%{percent} Â· {downloaded} / {total}', {
                                  percent: updateProgress.percent,
                                  downloaded: sizeText(updateProgress.downloaded),
                                  total: updateProgress.total ? sizeText(updateProgress.total) : 'â€”',
                                })
                              : t('Ä°ndiriliyor...')
                            : t('Kontrol ediliyor...')}
                        </small>
                      </div>
                    )}
                    <div className="setting-row">
                      <div>
                        <strong>{t('GÃ¼ncelleme kaynaÄŸÄ±')}</strong>
                        <small>
                          {t(
                            'BoÅŸ bÄ±rakÄ±lÄ±rsa varsayÄ±lan gÃ¼ncelleme kaynaÄŸÄ± (GitHub Pages) kullanÄ±lÄ±r. HTTPS adresi veya yerel klasÃ¶r yazabilirsiniz; HTTP adresleri gÃ¼venlik nedeniyle reddedilir.',
                          )}
                        </small>
                      </div>
                      <input
                        className="search"
                        value={updateSourceInput}
                        placeholder={t('Ã–rn. https://sunucu/guncelleme veya C:\\Yayin')}
                        onChange={(event) => setUpdateSourceInput(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') patchSettings({ updateSource: updateSourceInput.trim() });
                        }}
                      />
                    </div>
                    <div className="inline-form">
                      <button className="btn" onClick={() => patchSettings({ updateSource: updateSourceInput.trim() })}>
                        <UiIcon label="KaynaÄŸÄ± kaydet" />
                        {t('KaynaÄŸÄ± kaydet')}
                      </button>
                      <button
                        className="btn"
                        onClick={() => {
                          setUpdateSourceInput(DEFAULT_UPDATE_SOURCE);
                          patchSettings({ updateSource: DEFAULT_UPDATE_SOURCE });
                        }}
                      >
                        <UiIcon label="VarsayÄ±lan kaynaÄŸa dÃ¶n" />
                        {t('VarsayÄ±lan kaynaÄŸa dÃ¶n')}
                      </button>
                      <button
                        className="btn"
                        onClick={() =>
                          void api
                            .pickFolders()
                            .then((items) => {
                              if (items[0]) {
                                setUpdateSourceInput(items[0]);
                                patchSettings({ updateSource: items[0] });
                              }
                            })
                            .catch((error: Error) => notify('error', error.message))
                        }
                      >
                        <UiIcon label="KlasÃ¶r seÃ§" />
                        {t('KlasÃ¶r seÃ§')}
                      </button>
                      <button
                        className="btn"
                        onClick={() =>
                          void api
                            .appUpdateFolder()
                            .then((folder) => api.openPath(folder))
                            .catch((error: Error) => notify('error', error.message))
                        }
                      >
                        <UiIcon label="Ä°ndirilenler klasÃ¶rÃ¼" />
                        {t('Ä°ndirilenler klasÃ¶rÃ¼')}
                      </button>
                    </div>
                    <Toggle
                      label={t('AÃ§Ä±lÄ±ÅŸta uygulama gÃ¼ncellemesini kontrol et')}
                      hint={t('Uygulama aÃ§Ä±ldÄ±ÄŸÄ±nda yeni sÃ¼rÃ¼m yayÄ±nlanmÄ±ÅŸsa onay sorar.')}
                      checked={settings.updateCheckOnStartup}
                      onChange={(value) => patchSettings({ updateCheckOnStartup: value })}
                    />
                  </div>

                  <div className="card settings-card">
                    <h2>
                      <UiIcon label="Destek ve baÄŸlantÄ±lar" />
                      {t('Destek ve baÄŸlantÄ±lar')}
                    </h2>
                    <p className="muted small">
                      {t('Projeyi kullanmaya devam etmek iÃ§in destek olabilir veya kaynak kodunu inceleyebilirsiniz.')}
                    </p>
                    <div className="settings-links">
                      <button className="btn btn-primary" onClick={() => openLink(APP_LINKS.coffee)}>
                        <UiIcon label="Destek ol" />
                        {t('Buy me a coffee Â· Destek ol')}
                      </button>
                      <button className="btn" onClick={() => openLink(APP_LINKS.github)}>
                        <UiIcon label="GitHub" />
                        {t('GitHub deposu')}
                      </button>
                      <button className="btn" onClick={() => openLink(APP_LINKS.website)}>
                        <UiIcon label="Web sitesi" />
                        {t('Web sitesi')}
                      </button>
                    </div>
                    <div className="license-box">
                      <h3>
                        <UiIcon label="Lisans ve telif hakkÄ±" />
                        {t('Lisans ve telif hakkÄ±')}
                      </h3>
                      <p>
                        {t(
                          'Bu yazÄ±lÄ±m MIT lisansÄ± altÄ±nda daÄŸÄ±tÄ±lÄ±r. TÃ¼m telif haklarÄ± Pars Sistem YÃ¶neticisi geliÅŸtiricilerine aittir. Kaynak kodunu GitHub deposunda inceleyebilirsiniz.',
                        )}
                      </p>
                      <button className="link-btn" onClick={() => openLink(APP_LINKS.license)}>
                        <UiIcon label="Lisans metnini aÃ§" />
                        {t('Lisans metnini aÃ§')}
                      </button>
                    </div>
                  </div>

                  <div className="card settings-card">
                    <h2>
                      <UiIcon label="HariÃ§ Tutulanlar" />
                      {t('HariÃ§ Tutulanlar')}
                    </h2>
                    <p className="muted small">
                      {t(
                        'Bu klasÃ¶rlerdeki dosyalar ve bu uzantÄ±lÄ± dosyalar tarama, temizleme ve silme iÅŸlemlerinden tamamen Ã§Ä±karÄ±lÄ±r.',
                      )}
                    </p>

                    <h3>
                      <UiIcon label="KlasÃ¶rler" />
                      {t('KlasÃ¶rler')}
                    </h3>
                    <div className="exclude-list">
                      {settings.excludedFolders.map((folder) => (
                        <div className="exclude-item" key={folder}>
                          <code title={folder}>{folder}</code>
                          <button
                            className="link-btn danger"
                            onClick={() => patchSettings({ excludedFolders: settings.excludedFolders.filter((item) => item !== folder) })}
                          >
                            <UiIcon label="KaldÄ±r" />
                            {t('KaldÄ±r')}
                          </button>
                        </div>
                      ))}
                      {!settings.excludedFolders.length && <p className="muted small">{t('HariÃ§ tutulan klasÃ¶r yok.')}</p>}
                    </div>
                    <div className="inline-form">
                      <input
                        className="search"
                        placeholder={t("Yol yazÄ±p Ekle'ye basabilirsiniz veya klasÃ¶r seÃ§in.")}
                        value={folderInput}
                        onChange={(event) => setFolderInput(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') addFolders([folderInput]);
                        }}
                      />
                      <button className="btn" onClick={() => addFolders([folderInput])}>
                        <UiIcon label="Ekle" />
                        {t('Ekle')}
                      </button>
                      <button
                        className="btn"
                        onClick={() =>
                          void api
                            .pickFolders()
                            .then(addFolders)
                            .catch((error: Error) => notify('error', error.message))
                        }
                      >
                        <UiIcon label="KlasÃ¶r seÃ§" />
                        {t('KlasÃ¶r seÃ§')}
                      </button>
                    </div>

                    <h3>
                      <UiIcon label="UzantÄ±lar" />
                      {t('UzantÄ±lar')}
                    </h3>
                    <div className="exclude-list chips">
                      {settings.excludedExtensions.map((extension) => (
                        <button
                          key={extension}
                          className="chip chip-active"
                          title={t('KaldÄ±r')}
                          onClick={() =>
                            patchSettings({ excludedExtensions: settings.excludedExtensions.filter((item) => item !== extension) })
                          }
                        >
                          <UiIcon icon="Puzzle" />
                          {extension} Ã—
                        </button>
                      ))}
                      {!settings.excludedExtensions.length && <p className="muted small">{t('HariÃ§ tutulan uzantÄ± yok.')}</p>}
                    </div>
                    <div className="inline-form">
                      <input
                        className="search"
                        placeholder={t('Ã–rn. .iso, .zip, .log â€” virgÃ¼l veya boÅŸlukla ayÄ±rÄ±n.')}
                        value={extensionInput}
                        onChange={(event) => setExtensionInput(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') addExtensions(extensionInput);
                        }}
                      />
                      <button className="btn" onClick={() => addExtensions(extensionInput)}>
                        <UiIcon label="UzantÄ± ekle" />
                        {t('UzantÄ± ekle')}
                      </button>
                    </div>
                  </div>

                  <div className="card settings-card">
                    <div className="card-top">
                      <h2 style={{ margin: 0 }}>
                        <UiIcon label="Gerekli bileÅŸenler" />
                        {t('Gerekli bileÅŸenler')}
                      </h2>
                      <div className="row-actions">
                        <button
                          className="btn"
                          onClick={() =>
                            void run(t('Sistem taramasÄ± tamamlandÄ±.'), async () => {
                              await refreshPrerequisites();
                            })
                          }
                        >
                          <UiIcon label="Tara" />
                          {t('Tara')}
                        </button>
                        <button
                          className="btn"
                          disabled={!settings.enterpriseSilentPrereqs || Boolean(prereqBusy)}
                          onClick={() => void run(t('Kurumsal kurulum sÃ¼rÃ¼yor'), () => runEnterprisePrerequisites())}
                        >
                          <UiIcon label="Kurumsal kurulumu Ã§alÄ±ÅŸtÄ±r" />
                          {t('Kurumsal kurulumu Ã§alÄ±ÅŸtÄ±r')}
                        </button>
                        <button
                          className="btn btn-primary"
                          disabled={!prerequisites.some((item) => !item.installed && item.installable) || Boolean(prereqBusy)}
                          onClick={() => requestPrerequisiteInstall(prerequisites)}
                        >
                          <UiIcon label="Eksikleri kur" />
                          {t('Eksikleri kur')}
                        </button>
                      </div>
                    </div>
                    <p className="muted small">
                      {t(
                        'Yerel bileÅŸenleri ve paket yÃ¶neticilerini tarar. Kurulumlar aÃ§Ä±k onayla baÅŸlar; kurumsal mod aÃ§Ä±ksa eksik paket yÃ¶neticileri aÃ§Ä±lÄ±ÅŸta sessizce kurulur.',
                      )}
                    </p>
                    <Toggle
                      label={t('Kurumsal sessiz kurulum')}
                      hint={t(
                        'AÃ§Ä±k olduÄŸunda eksik paket yÃ¶neticileri aÃ§Ä±lÄ±ÅŸta onay sormadan arka planda kurulur. VarsayÄ±lan kapalÄ±dÄ±r.',
                      )}
                      checked={settings.enterpriseSilentPrereqs}
                      onChange={(value) => patchSettings({ enterpriseSilentPrereqs: value })}
                    />
                    <div className="prereq-list">
                      {prerequisites.map((item) => (
                        <div className="prereq-item" key={item.id}>
                          <div>
                            <strong>{item.name}</strong>
                            <small>{item.description}</small>
                            <small className="mono">{item.version || 'â€”'}</small>
                          </div>
                          <div className="prereq-meta">
                            <span className={`badge ${item.installed ? 'badge-green' : 'badge-danger'}`}>
                              {item.installed ? t('Kurulu') : t('Eksik')}
                            </span>
                            <span className="muted small">{item.required ? t('Zorunlu') : t('Ä°steÄŸe baÄŸlÄ±')}</span>
                            <span className="muted small">{item.bundled ? t('GÃ¶mÃ¼lÃ¼ onarÄ±m betiÄŸi') : t('Ä°nternetten indir')}</span>
                            {!item.installed && item.installable && (
                              <button
                                className="link-btn primary"
                                disabled={Boolean(prereqBusy)}
                                onClick={() => requestPrerequisiteInstall([item])}
                              >
                                <UiIcon label="Kur" />
                                {prereqBusy === item.id ? 'â€¦' : t('Kur')}
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                      {!prerequisites.length && <p className="muted small">â€¦</p>}
                    </div>
                  </div>

                  <>
                    <div className="card settings-card">
                      <h2>
                        <UiIcon label="KayÄ±t defteri .reg yedeÄŸi" />
                        {t('KayÄ±t defteri .reg yedeÄŸi')}
                      </h2>
                      <p className="muted small">{t('Silinen kayÄ±t girdileri iÃ§in .reg yedekleri bu klasÃ¶re yazÄ±lÄ±r.')}</p>
                      <div className="setting-row path-setting">
                        <code className="path-value" title={backupPath}>
                          {backupPath || 'â€”'}
                        </code>
                        <button className="btn" disabled={!backupPath} onClick={() => void api.openPath(backupPath)}>
                          <UiIcon label="Yedek klasÃ¶rÃ¼nÃ¼ aÃ§" />
                          {t('Yedek klasÃ¶rÃ¼nÃ¼ aÃ§')}
                        </button>
                      </div>
                    </div>
                    <div className="card settings-card">
                      <h2>
                        <UiIcon label="GÃ¼venlik duvarÄ± kural yedeÄŸi" />
                        {t('GÃ¼venlik duvarÄ± kural yedeÄŸi')}
                      </h2>
                      <p className="muted small">{t('Silinen gÃ¼venlik duvarÄ± kurallarÄ±nÄ±n JSON yedekleri bu klasÃ¶re yazÄ±lÄ±r.')}</p>
                      <div className="setting-row path-setting">
                        <code className="path-value" title={firewallBackupPath}>
                          {firewallBackupPath || 'â€”'}
                        </code>
                        <button className="btn" disabled={!firewallBackupPath} onClick={() => void api.openPath(firewallBackupPath)}>
                          <UiIcon label="Yedek klasÃ¶rÃ¼nÃ¼ aÃ§" />
                          {t('Yedek klasÃ¶rÃ¼nÃ¼ aÃ§')}
                        </button>
                      </div>
                    </div>
                  </>
                  <div className="card settings-card">
                    <h2>
                      <UiIcon label="winget durumu" />
                      {t('winget durumu')}
                    </h2>
                    <dl className="summary">
                      <div>
                        <dt>{t('Durum')}</dt>
                        <dd>{settings.wingetAvailable ? t('KullanÄ±labilir') : t('BulunamadÄ±')}</dd>
                      </div>
                      <div>
                        <dt>{t('SÃ¼rÃ¼m')}</dt>
                        <dd className="mono">{settings.wingetVersion || 'â€”'}</dd>
                      </div>
                    </dl>
                    <p className="muted small">
                      {t('Uygulama yÃ¶netici izinleriyle Ã§alÄ±ÅŸÄ±r; winget bilgisi yalnÄ±zca bu bÃ¶lÃ¼mde gÃ¶sterilir.')}
                    </p>
                    <button
                      className="btn"
                      onClick={() =>
                        void run(t('Kaynaklar gÃ¼ncelleniyor'), async () => {
                          const code = await api.wingetSourceUpdate();
                          notify(
                            code === 0 ? 'ok' : 'error',
                            code === 0 ? t('winget kaynaklarÄ± gÃ¼ncellendi.') : tf('Kaynak gÃ¼ncelleme hatasÄ± (kod {code}).', { code }),
                          );
                          await refreshSettings();
                        })
                      }
                    >
                      <UiIcon label="KaynaklarÄ± gÃ¼ncelle" />
                      {t('KaynaklarÄ± gÃ¼ncelle')}
                    </button>
                  </div>
                  <div className="card settings-card">
                    <div className="card-top">
                      <h2 style={{ margin: 0 }}>
                        <UiIcon label="Son iÅŸlemler" />
                        {t('Son iÅŸlemler')}
                      </h2>
                      <button className="link-btn" onClick={() => setLogs([])}>
                        <UiIcon label="Temizle" />
                        {t('Temizle')}
                      </button>
                    </div>
                    <div className="mini-list">
                      {logs
                        .slice(-12)
                        .reverse()
                        .map((entry, index) => (
                          <div key={`${entry.time}-${index}`} className="mini-row">
                            <span className="time">{entry.time}</span>
                            <span className="tag">{entry.scope}</span>
                            <span className="line" title={entry.line}>
                              {entry.line}
                            </span>
                          </div>
                        ))}
                      {!logs.length && <p className="muted">{t('HenÃ¼z iÅŸlem yok.')}</p>}
                    </div>
                  </div>
                  <div className="card settings-card">
                    <div className="card-top">
                      <h2 style={{ margin: 0 }}>
                        <UiIcon label="AyarlarÄ± dÄ±ÅŸa aktar" />
                        {t('AyarlarÄ± dÄ±ÅŸa aktar / Ä°Ã§eri aktar')}
                      </h2>
                    </div>
                    <p className="muted small">
                      {t('TÃ¼m uygulama ayarlarÄ±nÄ± JSON dosyasÄ± olarak yedekleyebilir veya baÅŸka bir bilgisayara aktarabilirsiniz.')}
                    </p>
                    <div className="inline-form">
                      <button className="btn" disabled={settingsImportBusy} onClick={() => void exportSettings()}>
                        <UiIcon label="AyarlarÄ± dÄ±ÅŸa aktar" />
                        {settingsImportBusy ? 'Ä°ÅŸleniyorâ€¦' : 'AyarlarÄ± DÄ±ÅŸa Aktar'}
                      </button>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 12 }}>
                        <input
                          type="file"
                          accept=".json"
                          style={{ display: 'none' }}
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            if (file) void importSettings(file);
                          }}
                        />
                        <button className="btn" disabled={settingsImportBusy}>
                          <UiIcon label="Dosya seÃ§" />
                          {t('Dosya SeÃ§ ve Ä°Ã§e Aktar')}
                        </button>
                      </label>
                    </div>
                  </div>
                  <div className="card settings-card">
                    <div className="card-top">
                      <h2 style={{ margin: 0 }}>
                        <UiIcon label="API Sunucusu" />
                        {t('Yerel API Sunucusu')}
                      </h2>
                      <span className="badge">{apiServerStatus?.running ? t('Ã‡alÄ±ÅŸÄ±yor') : t('DurdurulmuÅŸ')}</span>
                    </div>
                    <p className="muted small">{t('YalnÄ±zca 127.0.0.1 Ã¼zerinden eriÅŸilebilir. Harici eriÅŸim yoktur.')}</p>
                    <div className="setting-row">
                      <div>
                        <strong>{t('API Sunucusu')}</strong>
                        <small>{t('Yerel HTTP API sunucusunu etkinleÅŸtirir.')}</small>
                      </div>
                      <Toggle
                        label={t('Etkin')}
                        hint={t('API sunucusunu baÅŸlatÄ±r veya durdurur.')}
                        checked={settings.apiServerEnabled}
                        onChange={(value) => {
                          patchSettings({ apiServerEnabled: value });
                          if (value) {
                            void api
                              .apiServerStart()
                              .then(() => setApiServerStatus({ ok: true, enabled: true, port: settings.apiServerPort, running: true }))
                              .catch(() => setApiServerStatus({ ok: false, enabled: false, port: settings.apiServerPort, running: false }));
                          } else {
                            void api
                              .apiServerStop()
                              .then(() => setApiServerStatus({ ok: true, enabled: false, port: settings.apiServerPort, running: false }))
                              .catch(() => setApiServerStatus({ ok: false, enabled: false, port: settings.apiServerPort, running: false }));
                          }
                        }}
                      />
                    </div>
                    <div className="setting-row">
                      <div>
                        <strong>{t('Port')}</strong>
                        <small>{t('API sunucusu iÃ§in port numarasÄ± (Ã¶rn. 8765).')}</small>
                      </div>
                      <input
                        type="number"
                        min="1024"
                        max="65535"
                        value={settings.apiServerPort}
                        disabled={settings.apiServerEnabled}
                        onChange={(event) => {
                          const value = Number(event.target.value);
                          if (Number.isFinite(value) && value >= 1024 && value <= 65535) patchSettings({ apiServerPort: value });
                        }}
                      />
                    </div>
                    <div className="inline-form">
                      <button
                        className="btn"
                        disabled={settingsImportBusy || settings.apiServerEnabled}
                        onClick={() =>
                          void api
                            .apiServerStart()
                            .then(() => setApiServerStatus({ ok: true, enabled: true, port: settings.apiServerPort, running: true }))
                            .catch(() => setApiServerStatus({ ok: false, enabled: false, port: settings.apiServerPort, running: false }))
                        }
                      >
                        <UiIcon label="BaÅŸlat" />
                        {t('BaÅŸlat')}
                      </button>
                      <button
                        className="btn"
                        disabled={settingsImportBusy || !settings.apiServerEnabled}
                        onClick={() =>
                          void api
                            .apiServerStop()
                            .then(() => setApiServerStatus({ ok: true, enabled: false, port: settings.apiServerPort, running: false }))
                            .catch(() => setApiServerStatus({ ok: false, enabled: false, port: settings.apiServerPort, running: false }))
                        }
                      >
                        <UiIcon label="Durdur" />
                        {t('Durdur')}
                      </button>
                    </div>
                    <p className="muted small">{tf('Ã–rnek: http://127.0.0.1:{port}/api/health', { port: settings.apiServerPort })}</p>
                  </div>
                  <div className="card settings-card">
                    <div className="card-top">
                      <h2 style={{ margin: 0 }}>
                        <UiIcon label="Ã‡Ä±kÄ±ÅŸ Raporu" />
                        {t('Ã‡Ä±kÄ±ÅŸ RaporlarÄ±')}
                      </h2>
                    </div>
                    <p className="muted small">
                      {t(
                        'Uygulama Ã§Ã¶kÃ¼ÅŸ anÄ±nda oluÅŸturulan hata raporlarÄ±. Raporlar yerelde saklanÄ±r ve dÄ±ÅŸarÄ±ya gÃ¶nderilmez.',
                      )}
                    </p>
                    <div className="toolbar-actions">
                      <button
                        className="btn"
                        disabled={settingsImportBusy}
                        onClick={() =>
                          void api.crashReportsList().then((r) => {
                            if (r.ok) setCrashReports(r.reports);
                            else notify('error', r.message || 'Bilinmeyen hata');
                          })
                        }
                      >
                        <UiIcon label="Yenile" />
                        {t('Yenile')}
                      </button>
                      <button
                        className="btn btn-danger-ghost"
                        disabled={settingsImportBusy || crashReports.length === 0}
                        onClick={() =>
                          void api.crashReportsDeleteAll().then((r) => {
                            if (r.ok) {
                              notify('ok', r.message);
                              setCrashReports([]);
                            } else notify('error', r.message);
                          })
                        }
                      >
                        <UiIcon label="TÃ¼mÃ¼nÃ¼ Sil" />
                        {t('TÃ¼mÃ¼nÃ¼ Sil')}
                      </button>
                    </div>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>{t('Zaman')}</th>
                            <th>{t('Versiyon')}</th>
                            <th>{t('Platform')}</th>
                            <th>{t('Hata')}</th>
                            <th>{t('Ä°ÅŸlem')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {crashReports.map((report) => (
                            <tr key={report.id}>
                              <td className="mono small">{new Date(report.timestamp).toLocaleString('tr-TR')}</td>
                              <td className="mono small">{report.version}</td>
                              <td className="mono small">{report.platform}</td>
                              <td className="mono small" title={report.errorMessage}>
                                {report.errorMessage?.length > 50 ? report.errorMessage.slice(0, 50) + 'â€¦' : report.errorMessage}
                              </td>
                              <td>
                                <button
                                  className="btn btn-small btn-danger-ghost"
                                  onClick={() =>
                                    void api.crashReportsDelete(report.id).then((r) => {
                                      if (r.ok) {
                                        notify('ok', r.message);
                                        setCrashReports(crashReports.filter((cr) => cr.id !== report.id));
                                      } else notify('error', r.message);
                                    })
                                  }
                                >
                                  Sil
                                </button>
                              </td>
                            </tr>
                          ))}
                          {!crashReports.length && (
                            <tr>
                              <td colSpan={5} className="empty">
                                {t('HenÃ¼z Ã§Ã¶kÃ¼ÅŸ raporu yok.')}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </section>
              )}

              {tab === 'packages' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="YazÄ±lÄ±m listesi yedeÄŸi" />
                        {t('YazÄ±lÄ±m listesi yedeÄŸi')}
                      </h2>
                      <p className="muted">
                        {t(
                          'winget ile kurulu paketlerin listesini yedekler; yeni bir Windows kurulumundan sonra seÃ§tiÄŸiniz paketleri geri yÃ¼kler.',
                        )}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <button
                        className="btn btn-primary"
                        onClick={() =>
                          void run(t('Paket listesi yedekleniyor'), async () => {
                            const result = await api.packageExport();
                            notify(result.ok ? 'ok' : 'error', result.message);
                            setPackageBackups(await api.packageBackupList());
                          })
                        }
                      >
                        <UiIcon label="Yeni yedek oluÅŸtur" />
                        {t('Yeni yedek oluÅŸtur')}
                      </button>
                      <button
                        className="btn"
                        disabled={!packageBackups?.folder}
                        onClick={() => packageBackups && void api.openPath(packageBackups.folder)}
                      >
                        <UiIcon label="Yedek klasÃ¶rÃ¼nÃ¼ aÃ§" />
                        {t('Yedek klasÃ¶rÃ¼nÃ¼ aÃ§')}
                      </button>
                      <button
                        className="btn"
                        onClick={() =>
                          void run(t('Liste dosyasÄ± okunuyor'), async () => {
                            const picked = await api.pickPackageList();
                            if (!picked.length) return;
                            const entries = await api.packageReadBackup(picked[0]);
                            setPackageFile(picked[0]);
                            setPackageEntries(entries);
                            setSelectedPackages(new Set(entries.map((entry) => entry.id)));
                          })
                        }
                      >
                        <UiIcon label="Liste dosyasÄ± seÃ§" />
                        {t('Liste dosyasÄ± seÃ§')}
                      </button>
                      <label className="retention-control">
                        {t('Saklanacak yedek sayÄ±sÄ±')}
                        <input
                          className="search"
                          type="number"
                          min={1}
                          max={50}
                          value={settings?.backupRetention ?? 10}
                          onChange={(event) => {
                            const value = Number(event.target.value);
                            if (Number.isFinite(value) && value >= 1 && value <= 50) patchSettings({ backupRetention: Math.floor(value) });
                          }}
                        />
                      </label>
                    </div>
                  </div>
                  <div className="notice">
                    <div>
                      <b>{t('Yedek nasÄ±l Ã§alÄ±ÅŸÄ±r?')}</b>
                      <p className="muted">
                        {t(
                          'DÄ±ÅŸa aktarma winget export JSON dosyasÄ± Ã¼retir. Geri yÃ¼klemede yalnÄ±zca iÅŸaretlediÄŸiniz kimlikler geÃ§ici bir dosyaya yazÄ±lÄ±r ve winget import ile kurulur; program verileri yedeklenmez.',
                        )}
                      </p>
                      <p className="muted">
                        {t('Yeni yedek oluÅŸturulduÄŸunda yalnÄ±zca en yeni dosyalar korunur; eski yedekler silinir.')}
                      </p>
                    </div>
                  </div>
                  <div className="card">
                    <div className="card-top">
                      <h3 style={{ margin: 0 }}>
                        <UiIcon label="KayÄ±tlÄ± yedekler" />
                        {t('KayÄ±tlÄ± yedekler')}
                      </h3>
                      <span className="muted small">
                        {packageBackups?.files.length ?? 0} {t('dosya')}
                      </span>
                    </div>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>{t('Dosya')}</th>
                            <th>{t('Tarih')}</th>
                            <th>{t('Paket')}</th>
                            <th>{t('Boyut')}</th>
                            <th>{t('Ä°ÅŸlem')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(packageBackups?.files || []).map((file) => (
                            <tr key={file.path} className={packageFile === file.path ? 'selected-row' : ''}>
                              <td className="mono small">{file.name}</td>
                              <td className="small">{new Date(file.createdAt).toLocaleString('tr-TR')}</td>
                              <td>{file.count}</td>
                              <td className="mono small">{sizeText(file.size)}</td>
                              <td>
                                <button
                                  className="btn btn-small"
                                  onClick={() =>
                                    void run(t('Yedek okunuyor'), async () => {
                                      const entries = await api.packageReadBackup(file.path);
                                      setPackageFile(file.path);
                                      setPackageEntries(entries);
                                      setSelectedPackages(new Set(entries.map((entry) => entry.id)));
                                    })
                                  }
                                >
                                  <UiIcon label="Ä°ncele" />
                                  {t('Ä°ncele')}
                                </button>
                              </td>
                            </tr>
                          ))}
                          {!packageBackups?.files.length && (
                            <tr>
                              <td colSpan={5} className="empty">
                                {t('HenÃ¼z yedek yok. Yeni yedek oluÅŸturun.')}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  {packageEntries.length > 0 && (
                    <div className="card">
                      <div className="card-top">
                        <h3 style={{ margin: 0 }}>
                          <UiIcon label="Geri yÃ¼klenecek paketler" />
                          {t('Geri yÃ¼klenecek paketler')}
                        </h3>
                        <div className="row-actions">
                          <button
                            className="btn btn-small"
                            onClick={() => setSelectedPackages(new Set(packageEntries.map((entry) => entry.id)))}
                          >
                            <UiIcon label="TÃ¼mÃ¼nÃ¼ seÃ§" />
                            {t('TÃ¼mÃ¼nÃ¼ seÃ§')}
                          </button>
                          <button className="btn btn-small" onClick={() => setSelectedPackages(new Set())}>
                            <UiIcon label="HiÃ§birini seÃ§me" />
                            {t('HiÃ§birini seÃ§me')}
                          </button>
                          <button
                            className="btn btn-primary btn-small"
                            disabled={!selectedPackages.size}
                            onClick={() => {
                              const count = selectedPackages.size;
                              const file = packageFile;
                              setConfirm({
                                title: t('Paketleri geri yÃ¼kle'),
                                message: tf('{count} paket winget import ile kurulacak. Ä°ÅŸlem uzun sÃ¼rebilir ve internet gerektirir.', {
                                  count,
                                }),
                                options: [
                                  { label: t('VazgeÃ§'), value: 'cancel' },
                                  { label: t('Geri yÃ¼kle'), value: 'import', kind: 'primary' },
                                ],
                                onChoose: (value) => {
                                  if (value !== 'import') return;
                                  void run(t('Paketler geri yÃ¼kleniyor'), async () => {
                                    const result = await api.packageImport(file, [...selectedPackages]);
                                    notify(result.ok ? 'ok' : 'error', result.message);
                                  });
                                },
                              });
                            }}
                          >
                            <UiIcon label="SeÃ§ilenleri geri yÃ¼kle" />
                            {t('SeÃ§ilenleri geri yÃ¼kle')}
                          </button>
                        </div>
                      </div>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th className="col-check">
                                <input
                                  type="checkbox"
                                  checked={selectedPackages.size === packageEntries.length}
                                  onChange={() => toggleAll(packageEntries, (entry) => entry.id, selectedPackages, setSelectedPackages)}
                                />
                              </th>
                              <th>{t('Paket')}</th>
                              <th>{t('Kimlik')}</th>
                              <th>{t('SÃ¼rÃ¼m')}</th>
                              <th>{t('Kaynak')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {packageEntries.map((entry) => (
                              <tr key={entry.id}>
                                <td>
                                  <input
                                    type="checkbox"
                                    checked={selectedPackages.has(entry.id)}
                                    onChange={() => toggle(setSelectedPackages, entry.id)}
                                  />
                                </td>
                                <td>
                                  <b>{entry.name}</b>
                                </td>
                                <td className="mono small">{entry.id}</td>
                                <td className="mono small">{entry.version || 'â€”'}</td>
                                <td className="small">{entry.source}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </section>
              )}

              {tab === 'duplicates' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="Dosya tarayÄ±cÄ±" />
                        {t('Dosya tarayÄ±cÄ±')}
                      </h2>
                      <p className="muted">
                        {t(
                          'Yinelenen, bÃ¼yÃ¼k ve boÅŸ dosyalarÄ± bulur. KorumalÄ± sistem yollarÄ±, sembolik baÄŸlantÄ±lar ve hariÃ§ tutulanlar atlanÄ±r.',
                        )}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <button
                        className="btn"
                        onClick={() =>
                          void api.pickScanFolders().then((folders) => {
                            if (folders.length) setFileRoots(folders);
                          })
                        }
                      >
                        <UiIcon label="Taranacak klasÃ¶rler" />
                        {t('Taranacak klasÃ¶rler')}
                      </button>
                      <button
                        className="btn"
                        onClick={() =>
                          void api.pickScanFolders().then((folders) => {
                            if (folders.length) setReferenceRoots(folders);
                          })
                        }
                      >
                        <UiIcon label="Referans klasÃ¶rler" />
                        {t('Referans klasÃ¶rler')}
                      </button>
                      <button
                        className="btn btn-primary"
                        disabled={!fileRoots.length}
                        onClick={() =>
                          void run(t('Dosyalar taranÄ±yor'), async () => {
                            const result = await api.fileScan({
                              roots: fileRoots,
                              referenceRoots,
                              minSize: Math.max(1, Number(fileMinSize) || 128) * 1024 * 1024,
                              maxResults: 200_000,
                            });
                            setFileResult(result);
                            setSelectedFiles(new Set());
                          })
                        }
                      >
                        <UiIcon label="Tara" />
                        {t('Tara')}
                      </button>
                    </div>
                  </div>
                  <div className="notice">
                    <div>
                      <b>{t('Referans klasÃ¶rler')}</b>
                      <p className="muted">
                        {t(
                          'Buradaki dosyalar taramada gÃ¶rÃ¼nÃ¼r ama asla silinmez. Ã–rneÄŸin yedeklerinizin olduÄŸu klasÃ¶rÃ¼ referans olarak ekleyin.',
                        )}
                      </p>
                    </div>
                    <div className="chips">
                      {fileRoots.map((root) => (
                        <span className="chip" key={root} title={root}>
                          {root}
                        </span>
                      ))}
                    </div>
                    <div className="chips">
                      {referenceRoots.map((root) => (
                        <span className="chip active" key={root} title={root}>
                          {root}
                        </span>
                      ))}
                    </div>
                    <label className="inline-field">
                      {t('En kÃ¼Ã§Ã¼k boyut (MB)')}
                      <input
                        type="number"
                        min="1"
                        max="1024"
                        value={fileMinSize}
                        onChange={(event) => setFileMinSize(event.target.value)}
                      />
                    </label>
                  </div>
                  {fileResult && (
                    <>
                      <div className="stats-grid">
                        <div className="stat">
                          <span>{t('Taranan dosya')}</span>
                          <b>{fileResult.scanned.toLocaleString('tr-TR')}</b>
                        </div>
                        <div className="stat">
                          <span>{t('Yinelenen grup')}</span>
                          <b>{fileResult.duplicates.length}</b>
                        </div>
                        <div className="stat">
                          <span>{t('Geri kazanÄ±labilir')}</span>
                          <b>{sizeText(fileResult.wasted)}</b>
                        </div>
                        <div className="stat">
                          <span>{t('SÃ¼re')}</span>
                          <b>{(fileResult.durationMs / 1000).toFixed(1)} sn</b>
                        </div>
                      </div>
                      <div className="toolbar">
                        <div>
                          <b>{tf('{count} dosya seÃ§ili', { count: selectedFiles.size })}</b>
                        </div>
                        <div className="toolbar-actions">
                          <button
                            className="btn btn-small"
                            onClick={() => {
                              const keep = new Set<string>();
                              fileResult.duplicates.forEach((group) => group.files.slice(1).forEach((file) => keep.add(file)));
                              setSelectedFiles(keep);
                            }}
                          >
                            <UiIcon label="Yinelenenlerde ilk dosyayÄ± koru" />
                            {t('Yinelenenlerde ilk dosyayÄ± koru')}
                          </button>
                          <>
                            <button
                              className="btn btn-danger-ghost btn-small"
                              disabled={!selectedFiles.size}
                              onClick={() => askFileDelete('permanent')}
                            >
                              <UiIcon label="KalÄ±cÄ± sil" />
                              {t('KalÄ±cÄ± sil')}
                            </button>
                            <button
                              className="btn btn-primary btn-small"
                              disabled={!selectedFiles.size}
                              onClick={() => askFileDelete('recycle')}
                            >
                              <UiIcon label="Geri DÃ¶nÃ¼ÅŸÃ¼m Kutusu'na taÅŸÄ±" />
                              {t("Geri DÃ¶nÃ¼ÅŸÃ¼m Kutusu'na taÅŸÄ±")}
                            </button>
                          </>
                        </div>
                      </div>
                      <div className="card">
                        <h3>
                          <UiIcon label="Yinelenen dosyalar" />
                          {t('Yinelenen dosyalar')}
                        </h3>
                        <div className="leftover-list">
                          {fileResult.duplicates.map((group: DuplicateGroup) => (
                            <div key={group.hash} className="duplicate-group">
                              <div className="muted small mono" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                {sizeText(group.size)} Â· {group.files.length} {t('kopya')} Â· SHA-256{' '}
                                <span className="mono" style={{ flex: 1, minWidth: 0 }}>
                                  {group.hash.slice(0, 16)}â€¦
                                </span>{' '}
                                <button className="link-btn" onClick={() => void copyToClipboard(group.hash)} title={t('Kopyala')}>
                                  ğŸ“‹
                                </button>
                              </div>
                              {group.files.map((file) => (
                                <label key={file} className="leftover-row">
                                  <input
                                    type="checkbox"
                                    checked={selectedFiles.has(file)}
                                    onChange={() => toggle(setSelectedFiles, file)}
                                  />
                                  <span className="path" title={file}>
                                    {file}
                                  </span>
                                </label>
                              ))}
                            </div>
                          ))}
                          {!fileResult.duplicates.length && <p className="empty">{t('Yinelenen dosya bulunamadÄ±.')}</p>}
                        </div>
                      </div>
                      <div className="card">
                        <h3>
                          <UiIcon label="En bÃ¼yÃ¼k dosyalar" />
                          {t('En bÃ¼yÃ¼k dosyalar')}
                        </h3>
                        <div className="leftover-list">
                          {fileResult.large.map((file) => (
                            <label key={file.path} className="leftover-row">
                              <input
                                type="checkbox"
                                checked={selectedFiles.has(file.path)}
                                onChange={() => toggle(setSelectedFiles, file.path)}
                              />
                              <span className="path" title={file.path}>
                                {file.path}
                              </span>
                              <span className="mono small">{sizeText(file.size)}</span>
                            </label>
                          ))}
                          {!fileResult.large.length && <p className="empty">{t('20 MB Ã¼zeri dosya bulunamadÄ±.')}</p>}
                        </div>
                      </div>
                      <div className="card">
                        <h3>
                          <UiIcon label="BoÅŸ dosya ve klasÃ¶rler" />
                          {t('BoÅŸ dosya ve klasÃ¶rler')}
                        </h3>
                        <div className="leftover-list">
                          {fileResult.empty.map((item) => (
                            <label key={item.path} className="leftover-row">
                              <input
                                type="checkbox"
                                checked={selectedFiles.has(item.path)}
                                onChange={() => toggle(setSelectedFiles, item.path)}
                              />
                              <span className={`kind kind-${item.kind === 'folder' ? 'folder' : 'file'}`}>
                                {t(item.kind === 'folder' ? 'KLASÃ–R' : 'DOSYA')}
                              </span>
                              <span className="path" title={item.path}>
                                {item.path}
                              </span>
                            </label>
                          ))}
                          {!fileResult.empty.length && <p className="empty">{t('BoÅŸ Ã¶ÄŸe bulunamadÄ±.')}</p>}
                        </div>
                      </div>
                      {!!fileResult.errors.length && (
                        <div className="notice">
                          <p className="muted small">{fileResult.errors.slice(0, 10).join('\n')}</p>
                        </div>
                      )}
                    </>
                  )}
                </section>
              )}

              {tab === 'analysis' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="Disk analizi" />
                        {t('Disk analizi')}
                      </h2>
                      <p className="muted">
                        {t(
                          'KlasÃ¶r boyutlarÄ±nÄ±, en bÃ¼yÃ¼k dosyalarÄ± ve uzantÄ± daÄŸÄ±lÄ±mÄ±nÄ± gÃ¶sterir. Salt okunur tarama yapar; hiÃ§bir ÅŸey silmez.',
                        )}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <input
                        className="path-input"
                        value={analysisRoot}
                        onChange={(event) => setAnalysisRoot(event.target.value)}
                        placeholder="C:\\"
                      />
                      <button
                        className="btn"
                        onClick={() =>
                          void api.pickScanFolders().then((folders) => {
                            if (folders[0]) setAnalysisRoot(folders[0]);
                          })
                        }
                      >
                        <UiIcon label="KlasÃ¶r seÃ§" />
                        {t('KlasÃ¶r seÃ§')}
                      </button>
                      <button
                        className="btn btn-primary"
                        disabled={!analysisRoot.trim()}
                        onClick={() =>
                          void run(t('Disk taranÄ±yor'), async () => setAnalysisResult(await api.diskAnalysis(analysisRoot.trim())))
                        }
                      >
                        <UiIcon label="Tara" />
                        {t('Tara')}
                      </button>
                    </div>
                  </div>
                  {analysisResult && (
                    <>
                      <div className="stats-grid">
                        <div className="stat">
                          <span>{t('Toplam boyut')}</span>
                          <b>{sizeText(analysisResult.total)}</b>
                        </div>
                        <div className="stat">
                          <span>{t('Dosya')}</span>
                          <b>{analysisResult.files.toLocaleString('tr-TR')}</b>
                        </div>
                        <div className="stat">
                          <span>{t('KlasÃ¶r')}</span>
                          <b>{analysisResult.folders.toLocaleString('tr-TR')}</b>
                        </div>
                        <div className="stat">
                          <span>{t('SÃ¼re')}</span>
                          <b>{(analysisResult.durationMs / 1000).toFixed(1)} sn</b>
                        </div>
                      </div>
                      <div className="card">
                        <div className="card-top">
                          <h3 style={{ margin: 0 }}>
                            <UiIcon label="Alan haritasÄ±" />
                            {t('Alan haritasÄ±')}
                          </h3>
                          <div className="row-actions">
                            <button
                              className={`chip ${analysisView === 'treemap' ? 'chip-active' : ''}`}
                              onClick={() => setAnalysisView('treemap')}
                            >
                              {t('Treemap')}
                            </button>
                            <button
                              className={`chip ${analysisView === 'sunburst' ? 'chip-active' : ''}`}
                              onClick={() => setAnalysisView('sunburst')}
                            >
                              {t('GÃ¼neÅŸ patlamasÄ±')}
                            </button>
                            {analysisView === 'sunburst' && (
                              <select
                                value={sunburstDepth}
                                onChange={(event) => setSunburstDepth(Number(event.target.value))}
                                aria-label={t('Halka derinliÄŸi')}
                              >
                                <option value="1">1</option>
                                <option value="2">2</option>
                                <option value="3">3</option>
                              </select>
                            )}
                            <span className="muted small">{analysisResult.root}</span>
                          </div>
                        </div>
                        {analysisView === 'treemap' ? (
                          <div className="treemap">
                            {treemap(analysisResult.tree).map((cell) => (
                              <button
                                key={cell.node.path}
                                className="treemap-cell"
                                style={{ left: `${cell.x}%`, top: `${cell.y}%`, width: `${cell.w}%`, height: `${cell.h}%` }}
                                title={`${cell.node.name} â€” ${sizeText(cell.node.size)}`}
                                onClick={() => void api.openPath(cell.node.path)}
                              >
                                <span>{cell.node.name}</span>
                                <small>{sizeText(cell.node.size)}</small>
                              </button>
                            ))}
                            {!analysisResult.tree.length && <p className="empty">{t('GÃ¶sterilecek klasÃ¶r yok.')}</p>}
                          </div>
                        ) : (
                          <Sunburst
                            nodes={analysisResult.tree}
                            total={analysisResult.total}
                            depth={sunburstDepth}
                            onOpen={(target) => void api.openPath(target)}
                            t={t}
                          />
                        )}
                      </div>
                      {analysisResult.changes && analysisResult.changes.length > 0 && (
                        <div className="card">
                          <div className="card-top">
                            <h3 style={{ margin: 0 }}>
                              <UiIcon label="Ã–nceki taramaya gÃ¶re" />
                              {t('Ã–nceki taramaya gÃ¶re deÄŸiÅŸim')}
                            </h3>
                            {analysisResult.previousAt && (
                              <span className="muted small">{new Date(analysisResult.previousAt).toLocaleString()}</span>
                            )}
                          </div>
                          <div className="mini-list">
                            {analysisResult.changes.map((row) => (
                              <div key={row.path} className="mini-row" title={row.path}>
                                <span className="line">{row.name}</span>
                                <span className="mono small" style={{ color: row.delta >= 0 ? 'var(--danger)' : 'var(--green)' }}>
                                  {row.delta >= 0 ? '+' : 'âˆ’'}
                                  {sizeText(Math.abs(row.delta))}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      <div className="two-column">
                        <div className="card">
                          <h3>
                            <UiIcon label="UzantÄ±lara gÃ¶re" />
                            {t('UzantÄ±lara gÃ¶re')}
                          </h3>
                          <div className="mini-list">
                            {analysisResult.extensions.slice(0, 12).map((row) => (
                              <div key={row.extension} className="mini-row">
                                <span className="tag">{row.extension}</span>
                                <span className="line">
                                  {row.files} {t('dosya')}
                                </span>
                                <span className="mono small">{sizeText(row.size)}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className="card">
                          <h3>
                            <UiIcon label="En bÃ¼yÃ¼k dosyalar" />
                            {t('En bÃ¼yÃ¼k dosyalar')}
                          </h3>
                          <div className="mini-list">
                            {analysisResult.topFiles.slice(0, 12).map((file) => (
                              <button
                                key={file.path}
                                className="mini-row link-row"
                                onClick={() => void api.openPath(file.path)}
                                title={file.path}
                              >
                                <UiIcon icon="FileText" />
                                <span className="line">{file.path.split('\\').pop()}</span>
                                <span className="mono small">{sizeText(file.size)}</span>
                              </button>
                            ))}
                            {!analysisResult.topFiles.length && <p className="empty">{t('20 MB Ã¼zeri dosya yok.')}</p>}
                          </div>
                        </div>
                      </div>
                    </>
                  )}
                </section>
              )}

              {tab === 'repair' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="Sistem onarÄ±mÄ±" />
                        {t('Sistem onarÄ±mÄ±')}
                      </h2>
                      <p className="muted">
                        {t(
                          'Salt okunur tanÄ±lama, Windows onarÄ±m komutlarÄ±, Update/aÄŸ sÄ±fÄ±rlama, bakÄ±m iÅŸlemleri ve WinRE rehberi tek yerde. YÃ¶netici izni gerektirir.',
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="notice">
                    <b>
                      <UiIcon label="Ã–nemli" />
                      {t('Ã–nemli')}
                    </b>
                    <p className="muted">
                      {t(
                        'SFC ve DISM tamamlanmasÄ± 30 dakikayÄ± bulabilir. Ä°ÅŸlem sÄ±rasÄ±nda bilgisayarÄ± kapatmayÄ±n. DeÄŸiÅŸiklik yapan iÅŸlemlerde yedek alÄ±namazsa hiÃ§bir deÄŸiÅŸiklik yapÄ±lmaz.',
                      )}
                    </p>
                  </div>
                  <div className="card">
                    <div className="card-top">
                      <h3 style={{ margin: 0 }}>
                        <UiIcon label="Yedekler" />
                        {t('Yedekler')}
                      </h3>
                      <button className="btn" disabled={!repairBackupPath} onClick={() => void api.openPath(repairBackupPath)}>
                        <UiIcon label="Yedek klasÃ¶rÃ¼nÃ¼ aÃ§" />
                        {t('Yedek klasÃ¶rÃ¼nÃ¼ aÃ§')}
                      </button>
                    </div>
                    <code className="path-value" title={repairBackupPath}>
                      {repairBackupPath || 'â€”'}
                    </code>
                  </div>
                  {REPAIR_GROUPS.map((group) => (
                    <div className="repair-group" key={group.title}>
                      <h3>
                        <UiIcon icon="Wrench" />
                        {t(group.title)}
                      </h3>
                      <p className="muted">{t(group.description)}</p>
                      <div className="feature-grid">
                        {group.actions.map((action) => (
                          <div className="card" key={action.id}>
                            <div className="card-top">
                              <div className="feature-icon">
                                <Glyph name={action.icon} size={20} />
                              </div>
                              {action.readOnly ? (
                                <span className="badge badge-green">{t('salt okunur')}</span>
                              ) : action.backup ? (
                                <span className="badge badge-warn">{t('yedek zorunlu')}</span>
                              ) : null}
                            </div>
                            <h3>
                              <UiIcon label={action.title} />
                              {t(action.title)}
                            </h3>
                            <p className="muted">{t(action.detail)}</p>
                            <button
                              className={`btn ${action.danger ? 'btn-danger' : action.readOnly ? '' : 'btn-primary'}`}
                              onClick={() => startRepair(action)}
                            >
                              <UiIcon label={action.danger ? 'Yeniden baÅŸlat' : 'BaÅŸlat'} />
                              {action.danger ? t('Yeniden baÅŸlat') : t('BaÅŸlat')}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                  <div className="repair-group">
                    <h3>
                      <UiIcon icon="LifeBuoy" />
                      {t('WinRE komut rehberi')}
                    </h3>
                    <p className="muted">
                      {t(
                        'AÅŸaÄŸÄ±daki komutlar yalnÄ±zca Windows Kurtarma OrtamÄ±â€™nda (GeliÅŸmiÅŸ baÅŸlatma â†’ Komut Ä°stemi) Ã§alÄ±ÅŸtÄ±rÄ±lmalÄ±dÄ±r. AÃ§Ä±k sistemde chkdsk /f, bootrec veya bcdboot kullanmayÄ±n.',
                      )}
                    </p>
                    <div className="card">
                      <div className="card-top">
                        <h3 style={{ margin: 0 }}>
                          <UiIcon label="Komutlar" />
                          {t('Komutlar')}
                        </h3>
                        <button
                          className="btn"
                          onClick={() =>
                            void run(
                              t('KomutlarÄ± kopyala'),
                              async () => {
                                await navigator.clipboard.writeText(WINRE_COMMANDS);
                              },
                              t('Komutlar panoya kopyalandÄ±.'),
                            )
                          }
                        >
                          <UiIcon label="KomutlarÄ± kopyala" />
                          {t('KomutlarÄ± kopyala')}
                        </button>
                      </div>
                      <pre className="log-block">{WINRE_COMMANDS}</pre>
                    </div>
                    <div className="feature-grid">
                      {[BCD_ACTION, RESTART_ACTION].map((action) => (
                        <div className="card" key={action.id}>
                          <div className="feature-icon">
                            <Glyph name={action.icon} size={20} />
                          </div>
                          <h3>
                            <UiIcon label={action.title} />
                            {t(action.title)}
                          </h3>
                          <p className="muted">{t(action.detail)}</p>
                          <button className={`btn ${action.danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => startRepair(action)}>
                            <UiIcon label={action.danger ? 'Yeniden baÅŸlat' : action.title} />
                            {action.danger ? t('Yeniden baÅŸlat') : t(action.title)}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                  {repairResult && (
                    <div className="card">
                      <div className="card-top">
                        <h3 style={{ margin: 0 }}>
                          <UiIcon label="Son iÅŸlem" />
                          {t('Son iÅŸlem')}
                        </h3>
                        <span className={`badge ${repairResult.ok ? 'badge-green' : 'badge-warn'}`}>
                          {repairResult.ok ? t('tamamlandÄ±') : t('sorun var')}
                        </span>
                      </div>
                      <p className="muted small">
                        {repairResult.message} Â· {(repairResult.durationMs / 1000).toFixed(1)} sn
                      </p>
                      {repairResult.backupPath && <p className="muted small">{tf('Yedek: {path}', { path: repairResult.backupPath })}</p>}
                      <pre className="log-block">{repairResult.lines.slice(-80).join('\n')}</pre>
                    </div>
                  )}
                </section>
              )}

              {tab === 'autoruns' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="GeliÅŸmiÅŸ baÅŸlangÄ±Ã§" />
                        {t('GeliÅŸmiÅŸ baÅŸlangÄ±Ã§')}
                      </h2>
                      <p className="muted">
                        {t(
                          'ZamanlÄ± gÃ¶revler, servisler, Winlogon, AppInit, IFEO ve WMI aboneliklerini listeler. Kritik girdiler otomatik deÄŸiÅŸtirilmez.',
                        )}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <select value={autorunFilter} onChange={(event) => setAutorunFilter(event.target.value as typeof autorunFilter)}>
                        {(['all', 'task', 'service', 'winlogon', 'appinit', 'ifeo', 'wmi', 'elevated'] as const).map((value) => (
                          <option key={value} value={value}>
                            {value === 'all' ? t('TÃ¼mÃ¼') : value === 'elevated' ? t('YÃ¼ksek yetkili') : value}
                          </option>
                        ))}
                      </select>
                      <button
                        className="btn btn-primary"
                        onClick={() => void run(t('BaÅŸlangÄ±Ã§ girdileri taranÄ±yor'), async () => setAutoruns(await api.autorunScan()))}
                      >
                        <UiIcon label="Tara" />
                        {t('Tara')}
                      </button>
                    </div>
                  </div>
                  {autoruns && (
                    <>
                      <div className="stats-grid">
                        <div className="stat">
                          <span>{t('Toplam girdi')}</span>
                          <b>{autoruns.items.length}</b>
                        </div>
                        <div className="stat">
                          <span>{t('Etkin')}</span>
                          <b>{autoruns.items.filter((item) => item.enabled).length}</b>
                        </div>
                        <div className="stat">
                          <span>{t('YÃ¼ksek yetkili')}</span>
                          <b>{autoruns.items.filter((item) => item.risk === 'elevated').length}</b>
                        </div>
                        <div className="stat">
                          <span>{t('SÃ¼re')}</span>
                          <b>{(autoruns.durationMs / 1000).toFixed(1)} sn</b>
                        </div>
                      </div>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>{t('TÃ¼r')}</th>
                              <th>{t('Ad')}</th>
                              <th>{t('Komut / deÄŸer')}</th>
                              <th>{t('Konum')}</th>
                              <th>{t('Durum')}</th>
                              <th>{t('Ä°ÅŸlem')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {autoruns.items
                              .filter(
                                (item) =>
                                  autorunFilter === 'all' ||
                                  (autorunFilter === 'elevated' ? item.risk === 'elevated' : item.category === autorunFilter),
                              )
                              .map((item) => (
                                <tr key={item.id}>
                                  <td>
                                    <span className="badge">{item.category}</span>
                                  </td>
                                  <td>
                                    <b>{item.name}</b>
                                    {item.risk === 'elevated' && <span className="badge badge-warn">{t('yÃ¼ksek')}</span>}
                                  </td>
                                  <td className="small mono" title={item.command}>
                                    {item.command.slice(0, 120) || 'â€”'}
                                  </td>
                                  <td className="small muted">{item.location || 'â€”'}</td>
                                  <td>
                                    {item.enabled ? (
                                      <span className="badge badge-green">{t('aÃ§Ä±k')}</span>
                                    ) : (
                                      <span className="badge">{t('kapalÄ±')}</span>
                                    )}
                                    <div className="muted small">{item.state}</div>
                                  </td>
                                  <td className="row-actions">
                                    <button
                                      className="btn btn-small"
                                      disabled={item.category === 'winlogon' || item.category === 'wmi'}
                                      onClick={() => askAutorun(item, !item.enabled)}
                                    >
                                      <UiIcon label="Kapat" />
                                      {item.enabled ? t('Kapat') : t('AÃ§')}
                                    </button>
                                  </td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      </div>
                      {!!autoruns.errors.length && (
                        <div className="notice">
                          <p className="muted small">{autoruns.errors.join('\n')}</p>
                        </div>
                      )}
                    </>
                  )}
                </section>
              )}

              {tab === 'privacy' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="Gizlilik ayarlarÄ±" />
                        {t('Gizlilik ayarlarÄ±')}
                      </h2>
                      <p className="muted">
                        {t(
                          'Windows gizlilik ve arayÃ¼z ayarlarÄ±. Her deÄŸiÅŸiklikten Ã¶nce .reg yedeÄŸi alÄ±nÄ±r ve Ã¶zgÃ¼n deÄŸer saklanÄ±r; dilediÄŸiniz ayarÄ± tek tek geri alabilirsiniz.',
                        )}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <button
                        className="btn"
                        onClick={() => void run(t('Ayarlar okunuyor'), async () => setPrivacyTweaks(await api.privacyList()))}
                      >
                        <UiIcon label="Yenile" />
                        {t('Yenile')}
                      </button>
                    </div>
                  </div>
                  {(['telemetry', 'privacy', 'interface'] as const).map((category) => {
                    const rows = privacyTweaks.filter((tweak) => tweak.category === category);
                    if (!rows.length) return null;
                    return (
                      <div className="card" key={category}>
                        <h3>
                          <UiIcon icon={category === 'telemetry' ? 'Radio' : category === 'privacy' ? 'Lock' : 'Palette'} />
                          {t(category === 'telemetry' ? 'Telemetri' : category === 'privacy' ? 'Gizlilik' : 'ArayÃ¼z')}
                        </h3>
                        <div className="mini-list privacy-list">
                          {rows.map((tweak) => (
                            <div className="setting-row" key={tweak.id}>
                              <div>
                                <strong>{t(tweak.title)}</strong>
                                <small>{t(tweak.description)}</small>
                                <div className="muted small mono">
                                  {tweak.hive}\\{tweak.location} â†’ {tweak.name}
                                </div>
                              </div>
                              <div className="row-actions">
                                <span className={`badge ${tweak.applied ? 'badge-green' : ''}`}>
                                  {tweak.applied ? t('uygulandÄ±') : t('varsayÄ±lan')}
                                </span>
                                <button className="btn btn-small" disabled={tweak.applied} onClick={() => askPrivacy(tweak, true)}>
                                  <UiIcon label="Uygula" />
                                  {t('Uygula')}
                                </button>
                                <button className="btn btn-small" disabled={!tweak.applied} onClick={() => askPrivacy(tweak, false)}>
                                  <UiIcon label="Geri al" />
                                  {t('Geri al')}
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </section>
              )}

              {tab === 'tweaks' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="Sistem ayarlarÄ±" />
                        {t('Sistem ayarlarÄ±')}
                      </h2>
                      <p className="muted">
                        {tf(
                          '{count} tersine Ã§evrilebilir Windows ve aÄŸ ayarÄ±; beÅŸ kategoride dÃ¼zenlenir. HiÃ§biri otomatik uygulanmaz.',
                          {
                            count: systemTweaks.length,
                          },
                        )}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <select value={tweakCategory} onChange={(event) => setTweakCategory(event.target.value as TweakCategory | 'all')}>
                        <option value="all">{t('TÃ¼m kategoriler')}</option>
                        {(Object.keys(TWEAK_CATEGORY_META) as TweakCategory[]).map((category) => (
                          <option key={category} value={category}>
                            {t(TWEAK_CATEGORY_META[category].label)}
                          </option>
                        ))}
                      </select>
                      <input
                        value={tweakQuery}
                        onChange={(event) => setTweakQuery(event.target.value)}
                        placeholder={t('Ayar araâ€¦')}
                        aria-label={t('Ayar ara')}
                      />
                      <button
                        className="btn"
                        onClick={() => void run(t('Ayarlar okunuyor'), async () => setSystemTweaks(await api.tweaksList()))}
                      >
                        <UiIcon label="Yenile" />
                        {t('Yenile')}
                      </button>
                      <button
                        className="btn"
                        title={t(
                          'UygulanmÄ±ÅŸ ayarlarÄ± yeni kullanÄ±cÄ±larÄ±n varsayÄ±lan profiline taÅŸÄ±yan bir PowerShell paketi oluÅŸturur.',
                        )}
                        onClick={() =>
                          void run(t('Sysprep paketi oluÅŸturuluyor'), async () => {
                            const result = await api.tweaksSysprep();
                            notify(result.ok ? 'ok' : 'info', result.message);
                          })
                        }
                      >
                        <UiIcon label="Sysprep paketi oluÅŸtur" />
                        {t('Sysprep paketi oluÅŸtur')}
                      </button>
                    </div>
                  </div>
                  <div className="notice">
                    <b>
                      <UiIcon label="Ã–nemli" />
                      {t('Ã–nemli')}
                    </b>
                    <p className="muted">
                      {t(
                        'Her deÄŸiÅŸiklikten Ã¶nce .reg yedeÄŸi alÄ±nÄ±r ve Ã¶zgÃ¼n deÄŸer JSON dosyasÄ±na kaydedilir. Yedek alÄ±namazsa ayar deÄŸiÅŸtirilmez. UserChoice, COM/CLSID, sertifika depolarÄ± ve dosya iliÅŸkilendirme sahipliÄŸi bu listede yer almaz.',
                      )}
                    </p>
                    {tweakBackupPath && <code className="path-value">{tweakBackupPath}</code>}
                  </div>
                  {(tweakActionResult || profileResult) && (
                    <div className="card">
                      <div className="card-top">
                        <h3 style={{ margin: 0 }}>
                          <UiIcon label="Son iÅŸlem" />
                          {t('Son iÅŸlem')}
                        </h3>
                        <span className={`badge ${(tweakActionResult?.ok ?? profileResult?.ok) ? 'badge-green' : 'badge-warn'}`}>
                          {(tweakActionResult?.ok ?? profileResult?.ok) ? t('tamamlandÄ±') : t('sorun var')}
                        </span>
                      </div>
                      <p className="muted">{tweakActionResult?.message ?? profileResult?.message}</p>
                      {tweakActionResult?.rebootRequired && (
                        <p className="muted small">{t('Bu ayar iÃ§in yeniden baÅŸlatma gerekebilir.')}</p>
                      )}
                      {!!profileResult?.failed.length && (
                        <ul className="muted small">
                          {profileResult.failed.map((item) => (
                            <li key={item.id}>
                              <code>{item.id}</code>: {item.message}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                  {(Object.keys(TWEAK_CATEGORY_META) as TweakCategory[]).map((category) => {
                    const rows = systemTweaks.filter(
                      (item) =>
                        item.category === category &&
                        (tweakCategory === 'all' || tweakCategory === category) &&
                        (!tweakQuery ||
                          `${item.title} ${item.description} ${item.id}`
                            .toLocaleLowerCase('tr')
                            .includes(tweakQuery.toLocaleLowerCase('tr'))),
                    );
                    if (!rows.length) return null;
                    const meta = TWEAK_CATEGORY_META[category];
                    return (
                      <div className="card" key={category}>
                        <div className="card-top">
                          <h3>
                            <UiIcon icon={meta.icon} />
                            {t(meta.label)}
                          </h3>
                          <span className="badge">{rows.length}</span>
                        </div>
                        <p className="muted">{t(meta.description)}</p>
                        <div className="mini-list privacy-list">
                          {rows.map((tweak) => (
                            <div className="setting-row" key={tweak.id}>
                              <div>
                                <strong>{t(tweak.title)}</strong>
                                <small>{t(tweak.description)}</small>
                                <div className="muted small mono">
                                  {tweak.mode === 'registry'
                                    ? `${tweak.hive}\\${tweak.location} â†’ ${tweak.name} = ${tweak.value}`
                                    : t('Komut tabanlÄ± ayar')}
                                </div>
                                <div className="muted small mono">
                                  {t('Åu anki deÄŸer:')} {tweak.current || 'â€”'}
                                </div>
                              </div>
                              <div className="row-actions">
                                {tweak.admin && <span className="badge badge-warn">{t('yÃ¶netici')}</span>}
                                {tweak.rebootRequired && <span className="badge">{t('yeniden baÅŸlatma')}</span>}
                                <span className={`badge ${tweak.applied ? 'badge-green' : ''}`}>
                                  {tweak.applied ? t('uygulandÄ±') : t('varsayÄ±lan')}
                                </span>
                                <button className="btn btn-small" disabled={tweak.applied} onClick={() => askTweak(tweak, true)}>
                                  <UiIcon label="Uygula" />
                                  {t('Uygula')}
                                </button>
                                <button className="btn btn-small" disabled={!tweak.applied} onClick={() => askTweak(tweak, false)}>
                                  <UiIcon label="Geri al" />
                                  {t('Geri al')}
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </section>
              )}

              {tab === 'profiles' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="Optimizasyon profilleri" />
                        {t('Optimizasyon profilleri')}
                      </h2>
                      <p className="muted">
                        {t(
                          'DÃ¶rt hazÄ±r profil, yalnÄ±zca onayladÄ±ÄŸÄ±nÄ±zda ve tek tek yedeklenerek uygulanÄ±r. Profilleri geri almak aynÄ± ayarlarÄ± Ã¶zgÃ¼n deÄŸerlerine dÃ¶ndÃ¼rÃ¼r.',
                        )}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <button
                        className="btn"
                        onClick={() => void run(t('Profiller okunuyor'), async () => setProfiles(await api.profileList()))}
                      >
                        <UiIcon label="Yenile" />
                        {t('Yenile')}
                      </button>
                    </div>
                  </div>
                  <div className="feature-grid">
                    {profiles.map((profile) => (
                      <div className="card" key={profile.id}>
                        <div className="card-top">
                          <div className="feature-icon">
                            <Glyph name={profile.icon} size={20} />
                          </div>
                          <span className="badge">{tf('{count} ayar', { count: profile.tweakIds.length })}</span>
                        </div>
                        <h3>
                          <UiIcon label={profile.title} />
                          {t(profile.title)}
                        </h3>
                        <p className="muted">{t(profile.description)}</p>
                        <div className="row-actions">
                          <button className="btn btn-primary btn-small" onClick={() => askProfile(profile, true)}>
                            <UiIcon label="Uygula" />
                            {t('Uygula')}
                          </button>
                          <button className="btn btn-small" onClick={() => askProfile(profile, false)}>
                            <UiIcon label="Geri al" />
                            {t('Geri al')}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  {profileResult && (
                    <div className="card">
                      <div className="card-top">
                        <h3 style={{ margin: 0 }}>
                          <UiIcon label="Profil sonucu" />
                          {t('Profil sonucu')}
                        </h3>
                        <span className={`badge ${profileResult.ok ? 'badge-green' : 'badge-warn'}`}>
                          {profileResult.ok ? t('tamamlandÄ±') : t('sorun var')}
                        </span>
                      </div>
                      <p className="muted">{profileResult.message}</p>
                      <p className="muted small">
                        {t('Uygulanan ayarlar:')} {profileResult.applied.join(', ') || 'â€”'}
                      </p>
                      <p className="muted small">
                        {t('Yedekler:')} {profileResult.backupPath}
                      </p>
                      {!!profileResult.failed.length && (
                        <ul className="muted small">
                          {profileResult.failed.map((item) => (
                            <li key={item.id}>
                              <code>{item.id}</code>: {item.message}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </section>
              )}

              {tab === 'dns' && (
                <section className="page">
                  <div className="toolbar">
                    <div>
                      <h2>
                        <UiIcon label="DNS karÅŸÄ±laÅŸtÄ±rma" />
                        {t('DNS karÅŸÄ±laÅŸtÄ±rma')}
                      </h2>
                      <p className="muted">
                        {t(
                          'BeÅŸ herkese aÃ§Ä±k DNS saÄŸlayÄ±cÄ±sÄ±nÄ±n gecikmesi Ã¶lÃ§Ã¼lÃ¼r; en dÃ¼ÅŸÃ¼k yanÄ±t sÃ¼resi seÃ§ilerek tek tÄ±kla uygulanabilir. DeÄŸiÅŸiklikten Ã¶nce arabirim kayÄ±t defteri yedeÄŸi alÄ±nÄ±r.',
                        )}
                      </p>
                    </div>
                    <div className="toolbar-actions">
                      <button
                        className="btn btn-primary"
                        onClick={() => void run(t('DNS sunucularÄ± Ã¶lÃ§Ã¼lÃ¼yor'), async () => setDnsBenchmark(await api.dnsBenchmark()))}
                      >
                        <UiIcon label="Ã–lÃ§" />
                        {t('Ã–lÃ§')}
                      </button>
                      <button
                        className="btn"
                        onClick={() => void run(t('DNS durumu okunuyor'), async () => setDnsCurrentState(await api.dnsCurrent()))}
                      >
                        <UiIcon label="Yenile" />
                        {t('Yenile')}
                      </button>
                      <button className="btn" onClick={askDnsReset}>
                        <UiIcon label="DHCPâ€™ye sÄ±fÄ±rla" />
                        {t('DHCPâ€™ye sÄ±fÄ±rla')}
                      </button>
                    </div>
                  </div>
                  <div className="notice">
                    <b>
                      <UiIcon label="Ã–nemli" />
                      {t('Ã–nemli')}
                    </b>
                    <p className="muted">
                      {t(
                        'Ã–lÃ§Ã¼m salt okunurdur; yalnÄ±zca nslookup sorgusu yapar. DNS deÄŸiÅŸtirme iÅŸlemi yÃ¶netici izni gerektirir ve etkin tÃ¼m aÄŸ baÄŸdaÅŸtÄ±rÄ±cÄ±larÄ±na uygulanÄ±r.',
                      )}
                    </p>
                  </div>
                  <div className="card">
                    <div className="card-top">
                      <h3 style={{ margin: 0 }}>
                        <UiIcon label="SaÄŸlayÄ±cÄ±lar" />
                        {t('SaÄŸlayÄ±cÄ±lar')}
                      </h3>
                      <span className="badge">{dnsProviders.length}</span>
                    </div>
                    <table className="dns-table">
                      <thead>
                        <tr>
                          <th>{t('SaÄŸlayÄ±cÄ±')}</th>
                          <th>{t('Birincil')}</th>
                          <th>{t('Ä°kincil')}</th>
                          <th>{t('Gecikme')}</th>
                          <th>{t('Durum')}</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {dnsProviders.map((provider) => {
                          const row = dnsBenchmark?.rows.find((item) => item.id === provider.id);
                          const measured = (dnsBenchmark?.rows ?? []).filter((item) => item.ok && item.latencyMs !== null);
                          const best = measured.length ? Math.min(...measured.map((item) => item.latencyMs as number)) : null;
                          return (
                            <tr key={provider.id}>
                              <td>
                                <strong>{provider.name}</strong>
                              </td>
                              <td className="mono">{provider.primary}</td>
                              <td className="mono">{provider.secondary}</td>
                              <td>
                                {row?.latencyMs !== null && row?.latencyMs !== undefined ? tf('{ms} ms', { ms: row.latencyMs }) : 'â€”'}
                              </td>
                              <td>
                                {row ? (
                                  <span
                                    className={`badge ${row.ok && row.latencyMs === best ? 'badge-green' : row.ok ? '' : 'badge-warn'}`}
                                  >
                                    {row.ok ? (row.latencyMs === best ? t('en hÄ±zlÄ±') : t('yanÄ±t verdi')) : t('yanÄ±t yok')}
                                  </span>
                                ) : (
                                  <span className="muted">{t('Ã¶lÃ§Ã¼lmedi')}</span>
                                )}
                              </td>
                              <td>
                                <button className="btn btn-small" onClick={() => askDnsSwitch(provider)}>
                                  <UiIcon label="Uygula" />
                                  {t('Uygula')}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {dnsBenchmark && (
                      <p className="muted small">
                        {tf(
                          '{sample} iÃ§in {count} saÄŸlayÄ±cÄ± Ã¶lÃ§Ã¼ldÃ¼; toplam {ms} ms. Her saÄŸlayÄ±cÄ± iki kez sorgulandÄ±, en dÃ¼ÅŸÃ¼k deÄŸer gÃ¶sterildi.',
                          { sample: dnsBenchmark.sample, count: dnsBenchmark.rows.length, ms: dnsBenchmark.durationMs },
                        )}
                      </p>
                    )}
                  </div>
                  <div className="card">
                    <div className="card-top">
                      <h3 style={{ margin: 0 }}>
                        <UiIcon label="Mevcut DNS sunucularÄ±" />
                        {t('Mevcut DNS sunucularÄ±')}
                      </h3>
                      <span className="badge">{dnsCurrentState?.adapters.length ?? 0}</span>
                    </div>
                    <p className="muted">{dnsCurrentState?.message || t('Etkin baÄŸdaÅŸtÄ±rÄ±cÄ±lar okunuyorâ€¦')}</p>
                    <div className="mini-list">
                      {(dnsCurrentState?.adapters ?? []).map((adapter) => (
                        <div className="setting-row" key={adapter.index}>
                          <div>
                            <strong>{adapter.name}</strong>
                            <small>
                              {t('ArayÃ¼z')} #{adapter.index}
                            </small>
                          </div>
                          <code className="mono">{adapter.servers.join(', ') || 'DHCP'}</code>
                        </div>
                      ))}
                    </div>
                    {dnsSwitchResult && <p className="muted small">{dnsSwitchResult}</p>}
                  </div>
                </section>
              )}
            </ErrorBoundary>
          </div>
        </main>

        {toast && (
          <div className={`toast toast-${toast.kind}`}>
            <span>{toast.text}</span>
            {toast.action && (
              <button
                className="btn btn-small"
                onClick={(e) => {
                  e.stopPropagation();
                  toast.action?.onClick();
                }}
              >
                {toast.action.label}
              </button>
            )}
            <button className="link-btn" onClick={() => setToast(null)} title={t('Kapat')}>
              &times;
            </button>
          </div>
        )}
        {showNotificationHistory && (
          <div className="modal-backdrop modal-front" onClick={() => setShowNotificationHistory(false)}>
            <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('Bildirim GeÃ§miÅŸi')}>
              <div className="card-top">
                <h2>
                  <UiIcon icon="Bell" />
                  {t('Bildirim GeÃ§miÅŸi')}
                </h2>
                <button className="link-btn danger" onClick={() => setNotificationHistory([])}>
                  {t('Temizle')}
                </button>
              </div>
              <div style={{ maxHeight: 400, overflowY: 'auto' }}>
                {notificationHistory.length === 0 ? (
                  <p className="muted empty">{t('HenÃ¼z bildirim yok.')}</p>
                ) : (
                  notificationHistory.map((n) => (
                    <div
                      key={n.id}
                      className={`toast-row ${n.read ? 'read' : ''}`}
                      style={{ cursor: 'pointer' }}
                      onClick={() => dismissNotification(n.id)}
                    >
                      <span className="mono small">{new Date(n.timestamp).toLocaleTimeString('tr-TR')}</span>
                      <span className={`badge ${n.kind === 'error' ? 'badge-danger' : n.kind === 'ok' ? 'badge-green' : ''}`}>
                        {n.kind}
                      </span>
                      <span>{n.text}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
        {undoStack.length > 0 && (
          <div className="undo-toast">
            <span className="muted small">{t('Son iÅŸlem geri alÄ±nabilir')}</span>
            {undoStack.map((entry) => (
              <div key={entry.id} className="undo-item">
                <span className="mono small">{new Date(entry.timestamp).toLocaleTimeString('tr-TR')}</span>
                <span>{entry.title}</span>
                <button className="btn btn-small btn-primary" onClick={() => executeUndo(entry.id)}>
                  {t('Geri Al')}
                </button>
                <button className="link-btn" onClick={() => setUndoStack((prev) => prev.filter((e) => e.id !== entry.id))}>
                  &times;
                </button>
              </div>
            ))}
          </div>
        )}

        {(packageDetailLoading || packageDetail) && (
          <div className="modal-backdrop" role="presentation">
            <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('Paket ayrÄ±ntÄ±larÄ±')}>
              {packageDetailLoading ? (
                <p className="muted">{t('Paket ayrÄ±ntÄ±larÄ± yÃ¼kleniyorâ€¦')}</p>
              ) : (
                packageDetail && (
                  <>
                    <h2>
                      <Avatar name={packageDetail.name} src={updateIcon(packageDetail, apps)} />
                      {packageDetail.name}
                    </h2>
                    <p className="muted">{packageDetail.description || t('Bu paket iÃ§in aÃ§Ä±klama bulunamadÄ±.')}</p>
                    <dl className="summary compact">
                      <div>
                        <dt>{t('YayÄ±ncÄ±')}</dt>
                        <dd>{packageDetail.publisher || 'â€”'}</dd>
                      </div>
                      <div>
                        <dt>{t('Kimlik')}</dt>
                        <dd className="mono">{packageDetail.ident}</dd>
                      </div>
                      <div>
                        <dt>{t('Kaynak')}</dt>
                        <dd>{sourceLabel(packageDetail.source)}</dd>
                      </div>
                      <div>
                        <dt>{t('Mevcut sÃ¼rÃ¼m')}</dt>
                        <dd>{packageDetail.version || 'â€”'}</dd>
                      </div>
                      <div>
                        <dt>{t('Yeni sÃ¼rÃ¼m')}</dt>
                        <dd>{packageDetail.available || 'â€”'}</dd>
                      </div>
                      <div>
                        <dt>{t('Kurucu tÃ¼rÃ¼')}</dt>
                        <dd>{packageDetail.installerType || 'â€”'}</dd>
                      </div>
                      <div>
                        <dt>{t('Ä°ndirme boyutu')}</dt>
                        <dd>{packageDetail.size !== undefined ? sizeText(packageDetail.size) : 'â€”'}</dd>
                      </div>
                      <div>
                        <dt>{t('Ana sayfa')}</dt>
                        <dd className="small">{packageDetail.homepage || 'â€”'}</dd>
                      </div>
                      <div>
                        <dt>{t('Ä°ndirme adresi')}</dt>
                        <dd className="small mono">{packageDetail.downloadUrl || 'â€”'}</dd>
                      </div>
                    </dl>
                  </>
                )
              )}
              <div className="modal-actions">
                <button
                  className="btn"
                  onClick={() => {
                    setPackageDetail(null);
                    setPackageDetailLoading(false);
                  }}
                >
                  <UiIcon label="Kapat" />
                  {t('Kapat')}
                </button>
              </div>
            </div>
          </div>
        )}

        {leftoverTarget && (
          <div className="modal-backdrop" role="presentation">
            <div className="modal wide" role="dialog" aria-modal="true" aria-label={t('KalÄ±ntÄ±lar')}>
              <h2>
                <Avatar name={leftoverTarget.label} src={appIconForName(leftoverTarget.label, apps)} />
                {tf('{name} â€” kalÄ±ntÄ±lar', { name: leftoverTarget.label })}
              </h2>
              <p className="muted">
                {tf(
                  'Bulunan {count} Ã¶ÄŸe. VarsayÄ±lan olarak Geri DÃ¶nÃ¼ÅŸÃ¼m Kutusu kullanÄ±lÄ±r; kalÄ±cÄ± silme aÃ§Ä±k onay gerektirir.',
                  {
                    count: leftovers.length,
                  },
                )}
              </p>
              {leftoverScanning && (
                <div className="scan-progress">
                  <div className="scan-progress-head">
                    <span>{t('KalÄ±ntÄ±lar taranÄ±yor')}</span>
                    <span>
                      {leftoverProgress?.percent ?? 0}% Â· {tf('{count} Ã¶ÄŸe', { count: leftoverProgress?.matches ?? 0 })}
                    </span>
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${leftoverProgress?.percent ?? 0}%` }} />
                  </div>
                  <button className="btn btn-danger-ghost" onClick={cancelLeftoverScan}>
                    <UiIcon label="TaramayÄ± iptal et" />
                    {t('TaramayÄ± iptal et')}
                  </button>
                </div>
              )}
              <div className="leftover-list">
                {leftovers.map((item) => (
                  <label key={item.path} className="leftover-row">
                    <input
                      type="checkbox"
                      checked={selectedLeftovers.has(item.path)}
                      onChange={() => toggle(setSelectedLeftovers, item.path)}
                    />
                    <span className={`kind kind-${item.kind}`}>
                      {t(item.kind === 'folder' ? 'KLASÃ–R' : item.kind === 'file' ? 'DOSYA' : 'KAYIT')}
                    </span>
                    <span className="path" title={item.path}>
                      {item.path}
                    </span>
                    <span className="mono small">{sizeText(item.size)}</span>
                  </label>
                ))}
                {!leftovers.length && <p className="empty">{t('KalÄ±ntÄ± bulunamadÄ±.')}</p>}
              </div>
              <div className="modal-actions">
                <button className="btn" onClick={() => setLeftoverTarget(null)}>
                  <UiIcon label="Kapat" />
                  {t('Kapat')}
                </button>
                <button className="btn btn-danger-ghost" disabled={!selectedLeftovers.size} onClick={() => askLeftoverDelete('permanent')}>
                  <UiIcon label="KalÄ±cÄ± olarak sil" />
                  {t('KalÄ±cÄ± olarak sil')}
                </button>
                <button className="btn btn-primary" disabled={!selectedLeftovers.size} onClick={() => askLeftoverDelete('recycle')}>
                  <UiIcon label="Geri DÃ¶nÃ¼ÅŸÃ¼m Kutusu'na taÅŸÄ±" />
                  {t("Geri DÃ¶nÃ¼ÅŸÃ¼m Kutusu'na taÅŸÄ±")}
                </button>
              </div>
            </div>
          </div>
        )}

        {closePrompt && (
          <div className="modal-backdrop modal-front" role="presentation">
            <div className="modal" role="dialog" aria-modal="true" aria-label={t('UygulamayÄ± kapat')}>
              <div className="modal-icon">
                <Glyph name="CircleHelp" size={14} />
              </div>
              <h2>
                <UiIcon label="UygulamayÄ± kapat" />
                {t('UygulamayÄ± kapat')}
              </h2>
              <p>{t('Sistem tepsisine kÃ¼Ã§Ã¼ltÃ¼lsÃ¼n mÃ¼?')}</p>
              <label className="modal-check">
                <input type="checkbox" checked={rememberClose} onChange={(event) => setRememberClose(event.target.checked)} />
                {t('Bu tercihi hatÄ±rla')}
              </label>
              <div className="modal-actions">
                <button className="btn" onClick={() => setClosePrompt(false)}>
                  <UiIcon label="VazgeÃ§" />
                  {t('VazgeÃ§')}
                </button>
                <button className="btn" onClick={() => chooseClose('quit')}>
                  <UiIcon label="UygulamayÄ± kapat" />
                  {t('UygulamayÄ± kapat')}
                </button>
                <button className="btn btn-primary" onClick={() => chooseClose('tray')}>
                  <UiIcon label="Tepsiye kÃ¼Ã§Ã¼lt" />
                  {t('Tepsiye kÃ¼Ã§Ã¼lt')}
                </button>
              </div>
            </div>
          </div>
        )}

        {confirm && <ConfirmDialog state={confirm} lang={lang} onClose={() => setConfirm(null)} />}
        {paletteOpen && (
          <div
            className="palette-backdrop"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setPaletteOpen(false);
            }}
          >
            <div className="palette" role="dialog" aria-modal="true" aria-label={t('Komut paleti')}>
              <input
                className="palette-input"
                autoFocus
                placeholder={t('Sekme araâ€¦')}
                value={paletteQuery}
                onChange={(event) => {
                  setPaletteQuery(event.target.value);
                  setPaletteIndex(0);
                }}
              />
              <div className="palette-list">
                {paletteItems.map((item, index) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`palette-item ${index === paletteIndex ? 'active' : ''}`}
                    onMouseEnter={() => setPaletteIndex(index)}
                    onClick={() => openTabFromPalette(item.id)}
                  >
                    <UiIcon icon={item.icon} />
                    {t(item.label)}
                  </button>
                ))}
                {!paletteItems.length && <div className="palette-empty">{t('EÅŸleÅŸen sekme yok.')}</div>}
              </div>
              <div className="palette-hint">
                <span>
                  <kbd>â†‘</kbd>
                  <kbd>â†“</kbd> gez
                </span>
                <span>
                  <kbd>Enter</kbd> aÃ§
                </span>
                <span>
                  <kbd>Esc</kbd> kapat
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function regKey(issue: RegIssue): string {
  // AynÄ± kayÄ±t anahtarÄ± iÃ§in birden Ã§ok neden Ã¼retilebilir; neden de anahtarÄ±n parÃ§asÄ±.
  return `${issue.category || 'uninstall'}|${issue.label}|${issue.hive || ''}|${issue.rootPath}|${issue.key}|${issue.valueName || ''}|${issue.reason}`;
}
