/*
 * Tauri için window.api köprüsü.
 * Electron preload'un yerini alır: taşınmış kanallar Tauri komutlarına gider,
 * henüz taşınmayanlar arayüzü çökertmeyen tipe uygun yedekler döndürür.
 */
(function () {
  const invoke = window.__TAURI__ && window.__TAURI__.core ? window.__TAURI__.core.invoke : null;

  const CAPABILITIES = {
    kind: 'windows',
    label: 'Windows',
    tabs: [
      'home', 'updates', 'apps', 'packages', 'bloatware', 'startup', 'firewall', 'malware', 'disk', 'duplicates',
      'analysis', 'repair', 'drivers', 'recommended', 'registry', 'schedule', 'search', 'autoruns', 'privacy',
      'tweaks', 'profiles', 'dns', 'contextmenu', 'debugging', 'settings', 'processes', 'power',
    ],
    packageSources: ['winget', 'choco', 'npm', 'scoop', 'pip', 'uv', 'bun', 'dotnet', 'psgallery'],
    malwareEngines: ['signatures', 'heuristics', 'scripts', 'integrity', 'persistence', 'defender', 'hosts', 'browser'],
  };

  const DEFAULT_SETTINGS = {
    language: 'tr',
    theme: 'windows11',
    wingetVersion: '',
    wingetAvailable: false,
    autoUpdateScan: true,
    autoLeftoverScan: true,
    silentInstall: true,
    enterpriseSilentPrereqs: false,
    drive: 'C:\\',
    startWithWindows: true,
    startMinimizedToTray: true,
    closeBehavior: 'ask',
    updateSource: 'https://pars-sistem-yonetici.github.io/pars-sistem-yoneticisi/downloads',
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

  const noopUnsubscribe = () => () => undefined;

  const handlers = {
    capabilities: () => CAPABILITIES,
    platform: () => 'windows',

    onLog: noopUnsubscribe,
    onMaximizedChange: noopUnsubscribe,
    onCloseRequest: noopUnsubscribe,
    onNavigateTab: noopUnsubscribe,
    onMalwareProgress: noopUnsubscribe,
    onInstallProgress: noopUnsubscribe,
    onUpdateQueueProgress: noopUnsubscribe,
    onUpdateProgress: noopUnsubscribe,
    onLeftoverProgress: noopUnsubscribe,

    getSettings: async () => ({ ...DEFAULT_SETTINGS, ...(await invoke('settings_get')) }),
    setSettings: async (patch) => {
      const current = await handlers.getSettings();
      const next = { ...current, ...patch };
      await invoke('settings_set', { patch: { language: next.language, theme: next.theme } });
      return next;
    },

    systemSnapshot: () => invoke('system_snapshot'),
    // Rust tarafı ayrıntılı sürücü nesneleri döner; arayüz harf listesi bekler.
    systemDrives: async () => (await invoke('system_drives')).map((drive) => `${drive.name}:\\`),
    systemDriveLabels: () => invoke('system_drive_labels'),
    isMaximized: () => invoke('window_is_maximized').catch(() => false),
    windowAction: (action) => invoke('window_action', { action }),
    openMonitorWindow: () => invoke('window_monitor'),

    updateList: (source) => invoke('updates_list', { source }),
    ignoredUpdates: () => invoke('ignored_updates_list'),
    ignoreUpdate: (rule) => invoke('updates_ignore', { rule }),
    unignoreUpdate: (rule) => invoke('updates_unignore', { rule }),
    pendingRestarts: async () => [],
    setTrayUpdateCount: (count) => invoke('tray_set_update_count', { count }),

    installedApps: () => invoke('apps_installed'),
    // Henüz taşınmadı: arayüz doğrudan .length/.map/.some kullanıyor, null çökertiyor.
    bloatwareScan: () => Promise.resolve([]),
    driversScan: () => invoke('drivers_scan'),
    prereqScan: () => Promise.resolve([]),
    scanLeftovers: (name, ident) => invoke('apps_leftovers', { name, ident }),
    packageManagerStatus: () => invoke('package_manager_status'),
    packageSearch: (query) => invoke('package_search', { query, source: 'all' }),
    wingetVersion: () => invoke('winget_version'),
    wingetList: () => invoke('winget_list'),
    wingetPins: () => invoke('winget_pin_list'),
    // Arayüz başarılı işlemde 0 (çıkış kodu) bekler; Rust {ok,ident} döndürür.
    wingetPinAdd: async (ident) => { await invoke('winget_pin_add', { ident }); return 0; },
    wingetPinRemove: async (ident) => { await invoke('winget_pin_remove', { ident }); return 0; },

    openExternal: (url) => invoke('open_external', { url }),
    openPath: (targetPath) => invoke('open_path', { path: targetPath }),
    diskCleanupLogPath: () => invoke('cleanup_log_path'),

    startupList: () => invoke('startup_list'),
    startupTimings: () => invoke('startup_timings'),
    powerPlans: () => invoke('power_plans'),
    powerSet: (guid) => invoke('power_set', { guid }),
    processList: () => invoke('list_processes'),

    firewallScan: () => invoke('firewall_scan'),
    diskTargets: () => invoke('disk_targets'),
    diskScan: () => invoke('disk_scan', { drives: [] }),
    diskAnalysis: (root) => invoke('analysis_scan', { root }),
    fileScan: (options) => invoke('files_scan', { roots: options?.roots ?? [], minSize: options?.minSize, maxResults: options?.maxResults }),
    registryScan: (scopes) => invoke('registry_scan', { scopes }),
    registryBackupPath: () => invoke('registry_backup_path'),
    firewallBackupPath: () => invoke('firewall_backup_path'),
    repairBackupFolder: () => invoke('repair_backup_folder'),
    scheduleList: () => invoke('schedule_list'),

    localeList: () => invoke('locale_list'),
    localeDictionary: (language) => invoke('locale_dictionary', { language }),
    localeFolder: () => invoke('locale_folder'),

    tweaksList: () => invoke('tweaks_list'),
    tweaksSet: (id, apply) => invoke('tweaks_set', { id, apply }),
    profileList: () => invoke('profile_list'),
    privacyList: () => invoke('privacy_list'),
    privacySet: (id, apply) => invoke('privacy_set', { id, apply }),
    dnsProviders: () => invoke('dns_providers'),
    dnsCurrent: () => invoke('dns_current'),
    dnsBenchmark: () => invoke('dns_benchmark'),
    contextMenuStatus: () => invoke('context_menu_status'),
    shellExtensions: () => invoke('shell_ext_list'),

    appUpdateCheck: () => invoke('update_check'),
    appUpdateFolder: () => invoke('app_update_folder'),
    crashReportsList: () => invoke('crash_reports_list'),
    crashReportsDeleteAll: () => invoke('crash_reports_delete_all'),
    packageBackupList: () => invoke('package_backup_list'),
    packageBackupFolder: () => invoke('package_backup_folder'),
    packageExport: () => invoke('package_export'),
    packageReadBackup: (path) => invoke('package_read_backup', { path }),

    apiServerStart: (host, port, token) => invoke('api_server_start', { host, port, token }),
    apiServerStop: () => invoke('api_server_stop'),
    apiServerStatus: () => invoke('api_server_status'),
  };

  /** Taşınmamış kanallar için tipe uygun, çökertmeyen yedek. */
  function fallback(prop) {
    if (/^on[A-Z]/.test(prop)) return noopUnsubscribe;
    if (/(List|Updates|Apps|Plans|Providers|Pins|Schedules|Reports|Extensions|Targets|Drives|Engines|Files|Scopes|Issues|Entries|Servers|Folders)$/.test(prop)) {
      return () => Promise.resolve([]);
    }
    if (/(Path|Folder)$/.test(prop)) return () => Promise.resolve('');
    if (/(Status|Version)$/.test(prop)) return () => Promise.resolve({ available: false, version: '' });
    if (/^is[A-Z]/.test(prop)) return () => Promise.resolve(false);
    if (/^pick/.test(prop)) return () => Promise.resolve([]);
    return () => Promise.resolve(null);
  }

  window.api = new Proxy({}, {
    get(_target, prop) {
      if (typeof prop !== 'string') return undefined;
      if (prop in handlers) return handlers[prop];
      return fallback(prop);
    },
    has(_target, prop) {
      return typeof prop === 'string';
    },
  });
})();
