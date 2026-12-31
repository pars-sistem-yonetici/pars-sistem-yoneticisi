'use strict';

/**
 * Uygulamanın saf mantığını (ayrıştırıcılar, doğrulayıcılar, katalog tutarlılığı)
 * Node'un yerleşik test çalıştırıcısıyla sınar. Electron bağımlılığı taklit edilir;
 * derleme çıktısı dist-electron kullanılır (`npm run build` önce çalışır).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'pars-test-'));
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: { getPath: () => userData, getVersion: () => '0.0.0-test', getName: () => 'Pars', isPackaged: false },
      ipcMain: { handle() {}, removeHandler() {} },
      BrowserWindow: class {},
      shell: {},
      dialog: {},
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const root = path.resolve(__dirname, '..');
const load = (relative) => require(path.join(root, 'dist-electron', relative));

const catalog = load('shared/catalog.js');
const platform = load('shared/platform.js');
const power = load('main/services/power.js');
const updates = load('main/services/updates.js');
const winget = load('main/services/winget.js');
const ipcGuard = load('main/ipc-guard.js');
const cleanup = load('main/services/cleanup-rules.js');
const diskAnalysis = load('main/services/diskAnalysis.js');
const fileScan = load('main/services/fileScan.js');
const disk = load('main/services/disk.js');

test('katalog seçim anahtarları benzersiz', () => {
  const keys = catalog.CATALOG.map(catalog.recKey);
  assert.equal(new Set(keys).size, keys.length);
});

test('her kit katalogda tamamen çözülür', () => {
  assert.ok(catalog.KITS.length > 0);
  for (const kit of catalog.KITS) {
    assert.equal(catalog.kitItems(kit).length, kit.keys.length, `${kit.id} eksik anahtar içeriyor`);
  }
});

test('platform yalnızca Windows yetenekleri sunar', () => {
  const capabilities = platform.getCapabilities();
  assert.equal(capabilities.kind, 'windows');
  assert.ok(!capabilities.tabs.includes('posixaudit'));
  assert.ok(!capabilities.packageSources.includes('apt'));
  assert.ok(!capabilities.packageSources.includes('brew'));
});

test('güç planları yerelleştirilmiş powercfg çıktısından doğru ayrıştırılır', () => {
  const output = [
    'Existing Power Schemes (* Active)',
    '-----------------------------------',
    'Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Dengeli) *',
    'Power Scheme GUID: 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c  (Yüksek performans)',
    'geçersiz satır',
  ].join('\r\n');
  const plans = power.parsePowerPlans(output);
  assert.equal(plans.length, 2);
  assert.deepEqual(plans[0], { guid: '381b4222-f694-41f0-9685-ff5bb260df2e', name: 'Dengeli', active: true });
  assert.equal(plans[1].active, false);
});

test('Chocolatey güncelleme satırları ayrıştırılır, sabitlenen atlanır', () => {
  const rows = updates.parseChocoUpdates('7zip|19.00|24.09|false\r\npinli|1.0|2.0|true\r\nbozuk satır');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ident, '7zip');
  assert.equal(rows[0].available, '24.09');
});

test('npm güncelleme JSON çıktısı ayrıştırılır', () => {
  const rows = updates.parseNpmUpdates(
    'uyarı\n{"typescript":{"current":"5.6.0","latest":"5.7.0"},"guncel":{"current":"1.0.0","latest":"1.0.0"}}',
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ident, 'typescript');
});

test('Scoop durum tablosu ayrıştırılır', () => {
  const rows = updates.parseScoopUpdates('Name  Version  Latest\n----  -------  ------\ngit   2.40.0   2.41.0\n');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ident, 'git');
});

test('winget bilinmeyen sürümü güncelleme saymaz', () => {
  const pkg = (available) => ({ name: 'x', ident: 'x.y', version: '1.0', available, source: 'winget' });
  assert.equal(winget.hasUpdate(pkg('Unknown')), false);
  assert.equal(winget.hasUpdate(pkg('n/a')), false);
  assert.equal(winget.hasUpdate(pkg('2.0')), true);
});

test('temizlik kural kataloğu benzersiz ve eksiksiz', () => {
  const rules = cleanup.CLEANUP_RULES;
  assert.ok(rules.length >= 10);
  const keys = rules.map((rule) => rule.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const rule of rules) {
    assert.ok(rule.name && rule.description, rule.key);
    assert.ok(rule.dirs || rule.files || rule.action, rule.key);
  }
  assert.equal(rules.filter((rule) => rule.action === 'recycle').length, 1);
  assert.equal(rules.filter((rule) => rule.action === 'flushdns').length, 1);
});

test('IPC doğrulayıcıları tip ve sınırları uygular', () => {
  assert.equal(ipcGuard.str({ max: 5 })('abcde', 'alan'), 'abcde');
  assert.throws(() => ipcGuard.str({ max: 5 })('abcdef', 'alan'));
  assert.equal(ipcGuard.bool(true, 'alan'), true);
  assert.throws(() => ipcGuard.bool('true', 'alan'));
  assert.equal(ipcGuard.oneOf(['a', 'b'])('a', 'alan'), 'a');
  assert.throws(() => ipcGuard.oneOf(['a', 'b'])('c', 'alan'));
});

test('disk analizi asenkron çalışır ve boyutları toplar', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pars-disk-'));
  fs.mkdirSync(path.join(root, 'alt'));
  fs.writeFileSync(path.join(root, 'a.txt'), 'x'.repeat(100));
  fs.writeFileSync(path.join(root, 'alt', 'b.log'), 'y'.repeat(50));
  const result = await diskAnalysis.analyzeDisk(root);
  assert.equal(result.total, 150);
  assert.equal(result.files, 2);
  assert.ok(result.extensions.some((row) => row.extension === '.txt' && row.size === 100));
  fs.rmSync(root, { recursive: true, force: true });
});

test('dosya taraması asenkron çalışır ve yinelenenleri bulur', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pars-files-'));
  fs.writeFileSync(path.join(root, 'a.txt'), 'x'.repeat(2048));
  fs.writeFileSync(path.join(root, 'b.txt'), 'x'.repeat(2048));
  fs.writeFileSync(path.join(root, 'empty.log'), '');
  const result = await fileScan.scanFiles({ roots: [root], minSize: 1024, maxResults: 1000 });
  assert.equal(result.scanned, 3);
  assert.equal(result.duplicates.length, 1);
  assert.equal(result.duplicates[0].size, 2048);
  assert.equal(result.duplicates[0].files.length, 2);
  assert.ok(result.empty.some((item) => item.path.endsWith('empty.log')));
  fs.rmSync(root, { recursive: true, force: true });
});

test('disk hedef taraması async boyut hesaplar', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pars-clean-'));
  fs.writeFileSync(path.join(root, 'a.bin'), 'z'.repeat(512));
  const targets = [
    {
      key: 'test',
      name: 'Test',
      description: '',
      dirs: [root],
      files: [],
      action: '',
      needsAdmin: false,
      size: 0,
      count: 0,
      available: false,
    },
  ];
  const result = await disk.scan(targets, () => undefined);
  assert.equal(result[0].size, 512);
  assert.equal(result[0].count, 1);
  assert.equal(result[0].available, true);
  fs.rmSync(root, { recursive: true, force: true });
});

test('preload sandbox için tek dosyaya paketlenir', () => {
  const text = fs.readFileSync(path.join(root, 'dist-electron', 'main', 'preload.js'), 'utf8');
  assert.ok(!/require\(["']\.\.?\//.test(text), 'preload yerel modül yüklememeli');
  assert.ok(/require\(["']electron["']\)/.test(text), 'electron harici kalmalı');
});


test('scheduler saves and lists tasks', () => {
  const scheduler = load('main/services/scheduler.js');
  const saved = scheduler.saveSchedules([
    { id: 'daily-light', kind: 'daily-light', name: 'Daily', enabled: true, time: '03:30' },
    { id: 'update-check', kind: 'update-check', name: 'Updates', enabled: false, time: '09:00' },
  ]);
  assert.equal(saved.length, 2);
  assert.equal(saved[0].enabled, true);
  assert.equal(saved[0].time, '03:30');
  const listed = scheduler.listSchedules();
  assert.equal(listed.length, 2);
  assert.equal(listed[1].kind, 'update-check');
});

test('scheduler dueTasks returns enabled due tasks only', () => {
  const scheduler = load('main/services/scheduler.js');
  scheduler.saveSchedules([
    { id: 'daily-light', kind: 'daily-light', name: 'Daily', enabled: true, time: '00:00', lastRun: '2000-01-01T00:00:00.000Z' },
    { id: 'update-check', kind: 'update-check', name: 'Updates', enabled: false, time: '00:00' },
  ]);
  const due = scheduler.dueTasks(new Date('2099-01-02T12:00:00.000Z'));
  assert.ok(due.some((t) => t.id === 'daily-light'));
  assert.ok(!due.some((t) => t.id === 'update-check'));
});

test('undo log records, lists and marks entries', async () => {
  const undo = load('main/services/undo-log.js');
  const entry = undo.appendUndoEntry({
    kind: 'registry-delete',
    title: 'Test entry',
    detail: 'detail',
    undoable: false,
  });
  assert.ok(entry.id);
  const list = undo.listUndoEntries();
  assert.ok(list.some((x) => x.id === entry.id));
  const result = await undo.undoEntry(entry.id);
  assert.equal(result.ok, false);
  undo.markUndoDone(entry.id, true);
  const after = undo.listUndoEntries();
  const done = after.find((x) => x.id === entry.id);
  assert.ok(done);
  assert.equal(done.done, true);
});

test('diagnostics bundle returns structured result', async () => {
  const diag = load('main/services/diagnostics.js');
  const result = await diag.createDiagnosticBundle();
  assert.equal(typeof result.ok, 'boolean');
  assert.equal(typeof result.message, 'string');
  assert.ok(Array.isArray(result.included));
  assert.ok(Array.isArray(result.skipped));
});
