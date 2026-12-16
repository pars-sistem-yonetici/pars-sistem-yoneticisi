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

  /** Tauri olay aboneliği; olay altyapısı yoksa sessizce noop döner. */
  const listen = (event, callback) => {
    const events = window.__TAURI__ && window.__TAURI__.event;
    if (!events || typeof events.listen !== 'function') return noopUnsubscribe();
    let unlisten = null;
    let closed = false;
    events.listen(event, (message) => callback(message.payload)).then((fn) => {
      if (closed) fn(); else unlisten = fn;
    }).catch(() => undefined);
    return () => { closed = true; if (unlisten) unlisten(); };
  };

  const handlers = {
    capabilities: () => CAPABILITIES,
    platform: () => 'windows',

    onLog: (callback) => listen('log', callback),
    onMaximizedChange: (callback) => listen('window-maximized', callback),
    onCloseRequest: (callback) => listen('window-close-request', callback),
    onNavigateTab: (callback) => listen('navigation-tab', callback),
    onMalwareProgress: (callback) => listen('malware-progress', callback),
    onInstallProgress: (callback) => listen('install-progress', callback),
    onUpdateQueueProgress: (callback) => listen('update-queue-progress', callback),
    onUpdateProgress: (callback) => listen('update-progress', callback),
    onLeftoverProgress: (callback) => listen('leftover-progress', callback),

    getSettings: async () => ({ ...DEFAULT_SETTINGS, ...(await invoke('settings_get')) }),
    setSettings: async (patch) => {
      const current = await handlers.getSettings();
      const next = { ...current, ...patch };
      await invoke('settings_set', { patch: next });
      return next;
    },

    systemSnapshot: () => invoke('system_snapshot'),
    // Rust tarafı ayrıntılı sürücü nesneleri döner; arayüz harf listesi bekler.
    systemDrives: async () => (await invoke('system_drives')).map((drive) => `${drive.name}:\\`),
    systemDriveLabels: () => invoke('system_drive_labels'),
    networkSpeed: () => invoke('network_speed'),
    isMaximized: () => invoke('window_is_maximized').catch(() => false),
    windowAction: (action) => invoke('window_action', { action }),
    openMonitorWindow: () => invoke('window_monitor'),

    updateList: (source) => invoke('updates_list', { source }),
    ignoredUpdates: () => invoke('ignored_updates_list'),
    ignoreUpdate: (rule) => invoke('updates_ignore', { rule }),
    unignoreUpdate: (rule) => invoke('updates_unignore', { rule }),
    pendingRestarts: () => invoke('pending_restarts'),
    setTrayUpdateCount: (count) => invoke('tray_set_update_count', { count }),

    installedApps: () => invoke('apps_installed'),
    // Henüz taşınmadı: arayüz doğrudan .length/.map/.some kullanıyor, null çökertiyor.
    bloatwareScan: () => invoke('bloatware_scan'),
    bloatwareRemove: (items) => invoke('bloatware_remove', { items }),
    driversScan: () => invoke('drivers_scan'),
    driversBackup: () => invoke('drivers_backup'),
    driversDownload: (ids) => invoke('drivers_download', { ids }),
    driversInstall: (ids, backup) => invoke('drivers_install', { ids, backup }),
    prereqScan: () => invoke('prereq_scan'),
    prereqInstall: (id) => invoke('prereq_install', { id }),
    prereqAutoInstall: () => invoke('prereq_auto_install'),
    scanLeftovers: (name, ident) => invoke('apps_leftovers', { name, ident }),
    scanLeftoversBatch: (targets, requestId) => invoke('scan_leftovers_batch', { targets, requestId: requestId ?? null }),
    deleteLeftovers: (items, mode) => invoke('delete_leftovers', { items, mode }),
    cancelLeftovers: (requestId) => invoke('cancel_leftovers', { requestId }),
    packageManagerStatus: () => invoke('package_manager_status'),
    packageSearch: (query) => invoke('package_search', { query, source: 'all' }),
    wingetVersion: () => invoke('winget_version'),
    wingetSourceUpdate: () => invoke('winget_source_update'),
    wingetList: () => invoke('winget_list'),
    wingetUpdates: () => invoke('updates_list', { source: 'winget' }),
    wingetSearch: (query) => invoke('package_search', { query, source: 'winget' }),
    packageDetails: (pkg) => invoke('package_details', { pkg }),
    wingetInstall: (ident, silent) => invoke('winget_install', { ident, silent }),
    wingetUpgrade: (pkg, silent) => invoke('winget_upgrade', { pkg, silent }),
    wingetUpgradeAll: (silent) => invoke('winget_upgrade_all', { silent }),
    wingetUninstall: (pkg, silent) => invoke('winget_uninstall', { pkg, silent }),
    wingetDownload: (ident) => invoke('winget_download', { ident }),
    uninstallApp: (app) => invoke('uninstall_app', { app }),
    installQueue: (items, silent, requestId) => invoke('install_queue', { items, silent, requestId: requestId ?? null }),
    updateQueue: (items, silent, requestId) => invoke('update_queue', { items, silent, requestId: requestId ?? null }),
    installCancel: (requestId) => invoke('install_cancel', { requestId }),
    updateQueueCancel: (requestId) => invoke('update_queue_cancel', { requestId }),
    packageImport: (filePath, idents) => invoke('package_import', { filePath, idents }),
    pickFolders: () => invoke('pick_folders'),
    pickScanFolders: () => invoke('pick_scan_folders'),
    pickPackageList: () => invoke('pick_package_list'),
    wingetPins: () => invoke('winget_pin_list'),
    // Arayüz başarılı işlemde 0 (çıkış kodu) bekler; Rust {ok,ident} döndürür.
    wingetPinAdd: async (ident) => { await invoke('winget_pin_add', { ident }); return 0; },
    wingetPinRemove: async (ident) => { await invoke('winget_pin_remove', { ident }); return 0; },

    openExternal: (url) => invoke('open_external', { url }),
    openPath: (targetPath) => invoke('open_path', { path: targetPath }),
    diskCleanupLogPath: () => invoke('cleanup_log_path'),

    startupList: () => invoke('startup_list'),
    startupSet: (item, enabled) => invoke('startup_set', { item, enabled }),
    startupTimings: () => invoke('startup_timings'),
    powerPlans: () => invoke('power_plans'),
    powerSet: (guid) => invoke('power_set', { guid }),
    processList: () => invoke('list_processes'),

    firewallScan: () => invoke('firewall_scan'),
    firewallSet: (id, enabled) => invoke('firewall_set', { id, enabled }),
    firewallDelete: (id) => invoke('firewall_delete', { id }),
    malwareScan: (engines, requestId) => invoke('malware_scan', { engines: Array.isArray(engines) ? engines : [], requestId: requestId ?? null }),
    cancelMalwareScan: (requestId) => invoke('cancel_malware_scan', { requestId }),
    malwareQuarantine: (targets) => invoke('malware_quarantine', { targets }),
    malwareQuarantineList: () => invoke('malware_quarantine_list'),
    malwareQuarantineRestore: (ids) => invoke('malware_quarantine_restore', { ids }),
    malwareQuarantineDelete: (ids) => invoke('malware_quarantine_delete', { ids }),
    malwareDeleteFiles: (targets) => invoke('malware_delete_files', { targets }),
    malwareExportReport: (content, format) => invoke('malware_export_report', { content, format }),
    diskTargets: () => invoke('disk_targets'),
    diskScan: async () => {
      const settings = await handlers.getSettings();
      return invoke('disk_scan', { drives: settings.drive ? [settings.drive] : [] });
    },
    diskClean: (keys, recycleDrives) => invoke('disk_clean', { keys, recycleDrives: recycleDrives ?? null }),
    diskAnalysis: (root) => invoke('analysis_scan', { root }),
    repairRun: (kind) => invoke('repair_run', { kind }),
    fileScan: (options) => invoke('files_scan', { roots: options?.roots ?? [], minSize: options?.minSize, maxResults: options?.maxResults }),
    fileDelete: (paths, referenceRoots, mode) => invoke('file_delete', { paths, referenceRoots: referenceRoots ?? [], mode }),
    registryScan: (scopes) => invoke('registry_scan', { scopes }),
    registryDelete: (issues) => invoke('registry_delete', { issues }),
    registryExportReport: (format) => invoke('registry_export', { format }),
    registryBackupPath: () => invoke('registry_backup_path'),
    firewallBackupPath: () => invoke('firewall_backup_path'),
    repairBackupFolder: () => invoke('repair_backup_folder'),
    scheduleList: () => invoke('schedule_list'),
    scheduleSave: (tasks) => invoke('schedule_save', { tasks }),
    scheduleRun: (task) => invoke('schedule_run', { task }),

    localeList: () => invoke('locale_list'),
    localeDictionary: (language) => invoke('locale_dictionary', { language }),
    localeFolder: () => invoke('locale_folder'),

    tweaksList: () => invoke('tweaks_list'),
    tweaksSet: (id, apply) => invoke('tweaks_set', { id, apply }),
    profileList: () => invoke('profile_list'),
    profileApply: (id, apply) => invoke('profile_apply', { id, apply }),
    tweaksBackupFolder: () => invoke('tweaks_backup_folder'),
    privacyList: () => invoke('privacy_list'),
    privacySet: (tweak, apply) => invoke('privacy_set', {
      id: typeof tweak === 'string' ? tweak : tweak?.id,
      apply,
    }),
    dnsProviders: () => invoke('dns_providers'),
    dnsCurrent: () => invoke('dns_current'),
    dnsBenchmark: () => invoke('dns_benchmark'),
    dnsSwitch: (id) => invoke('dns_switch', { id }),
    dnsReset: () => invoke('dns_reset'),
    contextMenuStatus: () => invoke('context_menu_status'),
    contextMenuSet: (style) => invoke('context_menu_set', { style }),
    shellExtensions: () => invoke('shell_ext_list'),
    shellExtensionSet: (id, enabled) => invoke('shell_extension_set', { id, enabled }),
    managedPolicyFiles: () => invoke('managed_policy_files'),
    managedPolicySave: (id) => invoke('managed_policy_save', { id }),
    managedPolicyApply: (id) => invoke('managed_policy_apply', { id }),
    autorunSet: (item, enabled) => invoke('autorun_set', { item, enabled }),

    appUpdateCheck: () => invoke('update_check'),
    appUpdateDownload: (info) => invoke('app_update_download', { info }),
    appUpdateInstall: (filePath) => invoke('app_update_install', { filePath }),
    appUpdateFolder: () => invoke('app_update_folder'),
    crashReportsList: () => invoke('crash_reports_list'),
    crashReportsDelete: (id) => invoke('crash_reports_delete', { id }),
    crashReportsDeleteAll: () => invoke('crash_reports_delete_all'),
    packageBackupList: () => invoke('package_backup_list'),
    packageBackupFolder: () => invoke('package_backup_folder'),
    packageExport: () => invoke('package_export'),
    packageReadBackup: (path) => invoke('package_read_backup', { path }),

    apiServerStart: async () => {
      const settings = await handlers.getSettings();
      const message = await invoke('api_server_start', { port: Number(settings.apiServerPort) || 8765 });
      return { ok: true, message };
    },
    apiServerStop: async () => ({ ok: true, message: await invoke('api_server_stop') }),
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
