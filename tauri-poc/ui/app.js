const invoke = window.__TAURI__.core.invoke;

const state = { processes: [] };

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

function sizeText(size) {
  const value = Number(size) || 0;
  if (!value) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let amount = value;
  for (const unit of units) {
    if (amount < 1024 || unit === 'TB') return unit === 'B' ? `${Math.round(amount)} B` : `${amount.toFixed(1)} ${unit}`;
    amount /= 1024;
  }
  return `${amount.toFixed(1)} TB`;
}

function renderProcesses() {
  const query = document.getElementById('process-search').value.trim().toLocaleLowerCase('tr-TR');
  const rows = state.processes
    .filter((proc) => !query || `${proc.pid} ${proc.name} ${proc.commandLine || ''} ${proc.userName || ''}`.toLocaleLowerCase('tr-TR').includes(query))
    .slice(0, 60);
  document.getElementById('process-count').textContent = String(state.processes.length);
  document.getElementById('process-rows').innerHTML = rows.map((proc) => `
    <tr>
      <td class="mono">${proc.pid}</td>
      <td>${escapeHtml(proc.name)}</td>
      <td class="mono">${Number(proc.cpu || 0).toFixed(1)}%</td>
      <td class="mono">${sizeText(proc.memory)}</td>
    </tr>`).join('');
}

async function loadSnapshot() {
  try {
    const data = await invoke('system_snapshot');
    document.getElementById('stat-cpu').textContent = `${data.cpuPercent ?? 0}%`;
    document.getElementById('stat-ram').textContent = `${data.memoryPercent ?? 0}%`;
    document.getElementById('stat-free').textContent = `${((data.memoryAvailable ?? 0) / 1024 ** 3).toFixed(1)} / ${((data.memoryTotal ?? 0) / 1024 ** 3).toFixed(1)} GB`;
  } catch (error) {
    document.getElementById('stat-cpu').textContent = 'hata';
    console.error(error);
  }
}

async function loadPowerPlans() {
  const list = document.getElementById('power-list');
  try {
    const plans = await invoke('power_plans');
    list.innerHTML = plans.length
      ? plans.map((plan) => `
        <li class="${plan.active ? 'active' : ''}">
          <span>${escapeHtml(plan.name)}</span>
          <code>${escapeHtml(plan.guid)}</code>
          ${plan.active ? '<span class="badge">aktif</span>' : ''}
        </li>`).join('')
      : '<li class="muted">Güç planı bulunamadı.</li>';
  } catch (error) {
    list.innerHTML = `<li class="muted">Okunamadı: ${escapeHtml(error)}</li>`;
  }
}

async function loadProcesses() {
  try {
    const list = await invoke('list_processes');
    state.processes = (Array.isArray(list) ? list : [list]).sort((a, b) => (b.cpu || 0) - (a.cpu || 0) || (b.memory || 0) - (a.memory || 0));
    renderProcesses();
  } catch (error) {
    document.getElementById('process-rows').innerHTML = `<tr><td colspan="4" class="muted">İşlemler okunamadı: ${escapeHtml(error)}</td></tr>`;
  }
}

async function loadDrives() {
  const list = document.getElementById('drive-list');
  try {
    const [data, labels] = await Promise.all([
      invoke('system_drives'),
      invoke('system_drive_labels').catch(() => ({})),
    ]);
    const drives = (Array.isArray(data) ? data : [data]).filter(Boolean);
    list.innerHTML = drives.length
      ? drives.map((drive) => `
        <li>
          <span>${escapeHtml(drive.name)}: ${escapeHtml(labels[drive.name + ':'] || labels[drive.name] || '')}</span>
          <code>${sizeText(drive.free)} boş / ${sizeText((drive.free || 0) + (drive.used || 0))}</code>
        </li>`).join('')
      : '<li class="muted">Sürücü bulunamadı.</li>';
  } catch (error) {
    list.innerHTML = `<li class="muted">Okunamadı: ${escapeHtml(error)}</li>`;
  }
}

async function loadTheme() {
  const settings = await invoke('settings_get');
  document.body.dataset.theme = settings.theme === 'light' ? 'light' : 'dark';
  document.getElementById('theme').textContent = settings.theme === 'light' ? 'Koyu tema' : 'Açık tema';
}

document.getElementById('theme').addEventListener('click', async () => {
  const settings = await invoke('settings_get');
  await invoke('settings_set', { patch: { ...settings, theme: settings.theme === 'light' ? 'dark' : 'light' } });
  await loadTheme();
});

async function loadUpdates() {
  const tbody = document.getElementById('update-rows');
  tbody.innerHTML = '<tr><td colspan="4" class="muted">Taranıyor…</td></tr>';
  try {
    const list = await invoke('updates_list', { source: 'all' });
    document.getElementById('update-count').textContent = String(list.length);
    tbody.innerHTML = list.length
      ? list.map((pkg) => `
        <tr>
          <td>${escapeHtml(pkg.name)}</td>
          <td class="mono">${escapeHtml(pkg.version)}</td>
          <td class="mono">${escapeHtml(pkg.available)}</td>
          <td>${escapeHtml(pkg.source)}</td>
        </tr>`).join('')
      : '<tr><td colspan="4" class="muted">Güncelleme bulunamadı.</td></tr>';
  } catch (error) {
    tbody.innerHTML = `<tr><td colspan="4" class="muted">Okunamadı: ${escapeHtml(error)}</td></tr>`;
  }
}

async function loadTweaks() {
  const list = document.getElementById('tweak-list');
  list.innerHTML = '<li class="muted">Taranıyor…</li>';
  try {
    const items = await invoke('tweaks_list');
    document.getElementById('tweak-count').textContent = String(items.length);
    const rows = items.slice(0, 30).map((item) => `
      <li>
        <span>${escapeHtml(item.title)}</span>
        <code>${item.applied ? 'uygulanmış' : 'uygulanmamış'}</code>
      </li>`);
    if (items.length > 30) rows.push(`<li class="muted">… ve ${items.length - 30} ayar daha</li>`);
    list.innerHTML = rows.join('');
  } catch (error) {
    list.innerHTML = `<li class="muted">Okunamadı: ${escapeHtml(error)}</li>`;
  }
}

document.getElementById('scan-tweaks').addEventListener('click', () => { void loadTweaks(); });

async function loadFirewall() {
  const list = document.getElementById('firewall-list');
  list.innerHTML = '<li class="muted">Taranıyor…</li>';
  try {
    const items = await invoke('firewall_scan');
    document.getElementById('firewall-count').textContent = String(items.length);
    list.innerHTML = items.length
      ? items.slice(0, 40).map((item) => `
        <li>
          <span>${escapeHtml(item.name)}</span>
          <code>${escapeHtml(item.risk)} · ${escapeHtml(item.reason)}</code>
        </li>`).join('')
      : '<li class="muted">Riskli kural bulunamadı.</li>';
  } catch (error) {
    list.innerHTML = `<li class="muted">Okunamadı: ${escapeHtml(error)}</li>`;
  }
}

document.getElementById('scan-firewall').addEventListener('click', () => { void loadFirewall(); });

async function loadPrivacy() {
  const list = document.getElementById('privacy-list');
  list.innerHTML = '<li class="muted">Taranıyor…</li>';
  try {
    const items = await invoke('privacy_list');
    document.getElementById('privacy-count').textContent = String(items.length);
    list.innerHTML = items.map((item) => `
      <li>
        <span>${escapeHtml(item.title)}</span>
        <code>${item.applied ? 'uygulanmış' : 'uygulanmamış'}</code>
      </li>`).join('');
  } catch (error) {
    list.innerHTML = `<li class="muted">Okunamadı: ${escapeHtml(error)}</li>`;
  }
}

document.getElementById('scan-privacy').addEventListener('click', () => { void loadPrivacy(); });

async function loadDns() {
  const list = document.getElementById('dns-list');
  list.innerHTML = '<li class="muted">Okunuyor…</li>';
  try {
    const [current, providers] = await Promise.all([invoke('dns_current'), invoke('dns_providers')]);
    const adapters = current.adapters || [];
    list.innerHTML = (adapters.length
      ? adapters.map((adapter) => `
        <li>
          <span>${escapeHtml(adapter.name)}</span>
          <code>${escapeHtml((adapter.servers || []).join(', ') || 'otomatik')}</code>
        </li>`).join('')
      : `<li class="muted">${escapeHtml(current.message)}</li>`)
      + `<li class="muted">Sağlayıcılar: ${providers.map((provider) => escapeHtml(provider.name)).join(' · ')}</li>`;
  } catch (error) {
    list.innerHTML = `<li class="muted">Okunamadı: ${escapeHtml(error)}</li>`;
  }
}

document.getElementById('scan-dns').addEventListener('click', () => { void loadDns(); });

async function loadSchedules() {
  const list = document.getElementById('schedule-list');
  list.innerHTML = '<li class="muted">Okunuyor…</li>';
  try {
    const items = await invoke('schedule_list');
    document.getElementById('schedule-count').textContent = String(items.length);
    list.innerHTML = items.length
      ? items.slice(0, 20).map((item) => `
        <li>
          <span>${escapeHtml(item.title || item.kind || item.id || '')}</span>
          <code>${item.enabled ? 'etkin' : 'kapalı'}</code>
        </li>`).join('')
      : '<li class="muted">Kayıt yok.</li>';
  } catch (error) {
    list.innerHTML = `<li class="muted">Okunamadı: ${escapeHtml(error)}</li>`;
  }
}

document.getElementById('scan-schedule').addEventListener('click', () => { void loadSchedules(); });

async function runRepair(kind) {
  const out = document.getElementById('repair-output');
  out.textContent = `[${kind}] çalışıyor…`;
  try {
    const result = await invoke('repair_run', { kind });
    out.textContent = `[${kind}] çıkış kodu: ${result.code}\n\n` + (result.text || '(çıktı yok)');
  } catch (error) {
    out.textContent = `[${kind}] Hata: ${error}`;
  }
}

document.querySelectorAll('[data-repair]').forEach((button) => {
  button.addEventListener('click', () => { void runRepair(button.dataset.repair); });
});

async function runFileScan() {
  const root = document.getElementById('files-root').value.trim();
  if (!root) return;
  const summary = document.getElementById('files-summary');
  summary.textContent = 'Taranıyor…';
  try {
    const result = await invoke('files_scan', { roots: [root], minSize: 1024, maxResults: 200000 });
    summary.textContent = `${result.scanned} dosya · ${result.duplicates.length} yinelenen grup · ${sizeText(result.wasted)} kazanılabilir · ${(result.durationMs / 1000).toFixed(1)} sn`;
    document.getElementById('files-groups').innerHTML = result.duplicates.length
      ? result.duplicates.slice(0, 10).map((group) => `
        <li>
          <span>${escapeHtml(group.files[0].split('\\\\').pop())}</span>
          <code>${group.files.length} kopya · ${sizeText(group.size)}</code>
        </li>`).join('')
      : '<li class="muted">Yinelenen dosya yok.</li>';
  } catch (error) {
    summary.textContent = 'Hata: ' + String(error);
  }
}

document.getElementById('scan-files').addEventListener('click', () => { void runFileScan(); });

async function runAnalysis() {
  const root = document.getElementById('analysis-path').value.trim();
  if (!root) return;
  const summary = document.getElementById('analysis-summary');
  summary.textContent = 'Taranıyor…';
  try {
    const result = await invoke('analysis_scan', { root });
    summary.textContent = `${sizeText(result.total)} · ${result.files} dosya · ${result.folders} klasör · ${(result.durationMs / 1000).toFixed(1)} sn`;
    document.getElementById('analysis-ext').innerHTML = (result.extensions || []).slice(0, 10).map((row) => `
      <li>
        <span>${escapeHtml(row.extension)}</span>
        <code>${row.files} dosya · ${sizeText(row.size)}</code>
      </li>`).join('');
  } catch (error) {
    summary.textContent = 'Hata: ' + String(error);
  }
}

document.getElementById('scan-analysis').addEventListener('click', () => { void runAnalysis(); });

async function loadDiskTargets() {
  const list = document.getElementById('disk-list');
  list.innerHTML = '<li class="muted">Taranıyor…</li>';
  try {
    const targets = await invoke('disk_targets');
    document.getElementById('disk-count').textContent = String(targets.length);
    list.innerHTML = targets.map((target) => `
      <li class="${target.available ? '' : 'muted'}">
        <span>${escapeHtml(target.name)}</span>
        <code>${target.available ? sizeText(target.size) : 'yok'}</code>
      </li>`).join('');
  } catch (error) {
    list.innerHTML = `<li class="muted">Okunamadı: ${escapeHtml(error)}</li>`;
  }
}

document.getElementById('scan-disk').addEventListener('click', () => { void loadDiskTargets(); });

async function loadStartup() {
  const list = document.getElementById('startup-list');
  list.innerHTML = '<li class="muted">Taranıyor…</li>';
  try {
    const items = await invoke('startup_list');
    document.getElementById('startup-count').textContent = String(items.length);
    list.innerHTML = items.length
      ? items.slice(0, 40).map((item) => `
        <li>
          <span>${escapeHtml(item.name)}</span>
          <code title="${escapeHtml(item.command)}">${escapeHtml(item.location)}</code>
        </li>`).join('')
      : '<li class="muted">Kayıt bulunamadı.</li>';
  } catch (error) {
    list.innerHTML = `<li class="muted">Okunamadı: ${escapeHtml(error)}</li>`;
  }
}

document.getElementById('scan-startup').addEventListener('click', () => { void loadStartup(); });

let installedApps = [];

function renderApps() {
  const query = document.getElementById('app-search').value.trim().toLocaleLowerCase('tr-TR');
  const rows = installedApps
    .filter((app) => !query || `${app.name} ${app.publisher}`.toLocaleLowerCase('tr-TR').includes(query))
    .slice(0, 80);
  document.getElementById('app-rows').innerHTML = rows.length
    ? rows.map((app) => `
      <tr>
        <td>${escapeHtml(app.name)}</td>
        <td class="mono">${escapeHtml(app.version)}</td>
        <td>${escapeHtml(app.publisher)}</td>
        <td class="mono">${sizeText(app.size)}</td>
      </tr>`).join('')
    : '<tr><td colspan="4" class="muted">Kayıt bulunamadı.</td></tr>';
}

async function loadApps() {
  document.getElementById('app-rows').innerHTML = '<tr><td colspan="4" class="muted">Taranıyor…</td></tr>';
  try {
    installedApps = await invoke('apps_installed');
    document.getElementById('app-count').textContent = String(installedApps.length);
    renderApps();
  } catch (error) {
    document.getElementById('app-rows').innerHTML = `<tr><td colspan="4" class="muted">Okunamadı: ${escapeHtml(error)}</td></tr>`;
  }
}

document.getElementById('scan-apps').addEventListener('click', () => { void loadApps(); });
document.getElementById('app-search').addEventListener('input', renderApps);

async function loadManagers() {
  const strip = document.getElementById('manager-status');
  try {
    const list = await invoke('package_manager_status');
    strip.innerHTML = list.map((manager) => `
      <span class="manager ${manager.available ? 'ok' : ''}" title="${escapeHtml(manager.version || 'kurulu değil')}">
        ${escapeHtml(manager.label)}
      </span>`).join('');
  } catch (error) {
    strip.textContent = String(error);
  }
}

async function runSearch(query) {
  const tbody = document.getElementById('search-rows');
  tbody.innerHTML = '<tr><td colspan="4" class="muted">Aranıyor…</td></tr>';
  try {
    const list = await invoke('package_search', { query, source: 'all' });
    tbody.innerHTML = list.length
      ? list.slice(0, 40).map((pkg) => `
        <tr>
          <td>${escapeHtml(pkg.name)}</td>
          <td class="mono">${escapeHtml(pkg.ident)}</td>
          <td class="mono">${escapeHtml(pkg.available)}</td>
          <td>${escapeHtml(pkg.source)}</td>
        </tr>`).join('')
      : '<tr><td colspan="4" class="muted">Sonuç bulunamadı.</td></tr>';
  } catch (error) {
    tbody.innerHTML = `<tr><td colspan="4" class="muted">Aranamadı: ${escapeHtml(error)}</td></tr>`;
  }
}

let searchTimer = null;
document.getElementById('package-search').addEventListener('input', (event) => {
  clearTimeout(searchTimer);
  const query = event.target.value.trim();
  if (!query) {
    document.getElementById('search-rows').innerHTML = '';
    return;
  }
  searchTimer = setTimeout(() => { void runSearch(query); }, 450);
});

document.getElementById('scan-updates').addEventListener('click', () => { void loadUpdates(); });
document.getElementById('process-search').addEventListener('input', renderProcesses);
document.getElementById('refresh').addEventListener('click', () => { void refreshAll(); });

async function refreshAll() {
  await Promise.allSettled([loadSnapshot(), loadPowerPlans(), loadDrives(), loadProcesses(), loadUpdates()]);
}

document.getElementById('open-monitor').addEventListener('click', () => { void invoke('window_monitor'); });
document.getElementById('open-real-ui').addEventListener('click', () => { void invoke('window_real_ui'); });

// İzleyici penceresi: aynı sayfa ?view=monitor ile açılır, normal arayüz gizlenir.
const isMonitorView = new URLSearchParams(location.search).get('view') === 'monitor';
if (isMonitorView) {
  document.body.classList.add('monitor-mode');
  const overlay = document.createElement('div');
  overlay.className = 'monitor-overlay';
  overlay.innerHTML = `
    <header class="monitor-head" data-tauri-drag-region><span>Sistem izleyici</span><button id="monitor-close" class="monitor-close" aria-label="Kapat">×</button></header>
    <div class="monitor-rows" id="monitor-values"></div>`;
  document.body.appendChild(overlay);
  document.getElementById('monitor-close').addEventListener('click', async () => {
    try {
      // Global Tauri API'sinde pencere modülü sınırlı; kendi komutumuzla kapatıyoruz.
      await window.__TAURI__.core.invoke('window_action', { action: 'close' });
    } catch {
      window.close();
    }
  });
  const updateMonitor = async () => {
    try {
      const snapshot = await invoke('system_snapshot');
      document.getElementById('monitor-values').innerHTML = `
        <div class="monitor-row"><span>CPU</span><b>${Number(snapshot.cpuPercent ?? 0).toFixed(0)}%</b></div>
        <div class="monitor-row"><span>RAM</span><b>${Number(snapshot.memoryPercent ?? 0).toFixed(0)}%</b></div>
        <div class="monitor-row"><span>Boş RAM</span><b>${((snapshot.memoryAvailable ?? 0) / 1024 ** 3).toFixed(1)} GB</b></div>`;
    } catch {
      // Ölçüm alınamazsa son değerler korunur.
    }
  };
  void updateMonitor();
  setInterval(updateMonitor, 3000);
} else {
  // İzleyici penceresi ağır taramaları başlatmaz.
  void loadTheme();
  void loadManagers();
  void refreshAll();
}
