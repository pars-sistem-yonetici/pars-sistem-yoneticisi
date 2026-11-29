#!/usr/bin/env node
'use strict';

/**
 * Surum numarasini tek komutla tum kaynak dosyalarda gunceller.
 *
 * Kullanim:
 *   node scripts/bump-version.js 1.0.3
 *   node scripts/bump-version.js 1.0.3 --check    (sadece kontrol, yazmaz)
 *   npm run bump -- 1.0.3
 *
 * Guncellenen dosyalar:
 *   package.json, package-lock.json (ilk iki "version"),
 *   src/shared/i18n.ts ve src/renderer/App.tsx (baslik/altbilgi surumu),
 *   README.md, RELEASE_NOTES.md, RELEASE_NOTES_MACOS.md.
 * build/updates/latest.json bir yayin cikitisidir; burada yalnizca tutarligi
 * denetlenir, yeni ozetler `npm run publish -- --embed` ile uretilir.
 *
 * website/ ve docs/ dosyalari CI (ci-release.js) tarafindan uretilir;
 * bu script onlara dokunmaz.
 */

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const checkOnly = args.includes('--check') || args.includes('-n');
const versionArg = args.find((arg) => !arg.startsWith('-'));

if (!versionArg) {
  console.error('Kullanim: node scripts/bump-version.js <x.y.z> [--check]');
  process.exit(1);
}
if (!/^\d+\.\d+\.\d+$/.test(versionArg)) {
  console.error(`Gecersiz surum: ${versionArg}. Ornek: 1.0.3`);
  process.exit(1);
}

const version = versionArg;
const changes = [];

function replace(text, pattern, value, minCount, label) {
  let count = 0;
  const next = text.replace(pattern, (...matched) => {
    count += 1;
    return typeof value === 'function' ? value(...matched) : value;
  });
  if (count < minCount) {
    throw new Error(`${label}: beklenen alan bulunamadi (${count}/${minCount}).`);
  }
  return { text: next, count };
}

function update(relativePath, transform) {
  const file = path.join(root, relativePath);
  if (!fs.existsSync(file)) throw new Error(`Dosya bulunamadi: ${relativePath}`);
  const before = fs.readFileSync(file, 'utf8');
  const result = transform(before);
  if (!result || typeof result.text !== 'string') {
    throw new Error(`${relativePath}: gecersiz donusum.`);
  }
  if (result.text === before) {
    changes.push({ file: relativePath, count: 0 });
    return;
  }
  if (!checkOnly) fs.writeFileSync(file, result.text, 'utf8');
  changes.push({ file: relativePath, count: result.count || 0 });
}

update('package.json', (text) => {
  const r = replace(
    text,
    /^(\s*"version":\s*)"[^"]+"/m,
    (_full, prefix) => `${prefix}"${version}"`,
    1,
    'package.json',
  );
  return r;
});

update('package-lock.json', (text) => {
  let count = 0;
  const next = text.replace(/^(\s*"version":\s*)"\d+\.\d+\.\d+"/gm, (full, prefix) => {
    count += 1;
    return count <= 2 ? `${prefix}"${version}"` : full;
  });
  if (count < 2) throw new Error(`package-lock.json: ilk iki surum alani bulunamadi (${count}).`);
  return { text: next, count: 2 };
});

update('src/shared/i18n.ts', (text) => {
  let count = 0;
  let next = text.replace(/('Sistem Bakım Merkezi · v)\d+\.\d+\.\d+(')/g, (_full, prefix, suffix) => {
    count += 1;
    return `${prefix}${version}${suffix}`;
  });
  next = next.replace(/('System Maintenance Center · v)\d+\.\d+\.\d+(')/g, (_full, prefix, suffix) => {
    count += 1;
    return `${prefix}${version}${suffix}`;
  });
  if (count < 1) throw new Error('i18n.ts: baslik surumu bulunamadi.');
  return { text: next, count };
});

update('src/renderer/App.tsx', (text) => {
  let count = 0;
  let next = text.replace(/(Sistem Bakım Merkezi · v)\d+\.\d+\.\d+/g, (_full, prefix) => {
    count += 1;
    return `${prefix}${version}`;
  });
  next = next.replace(/(version: ')\d+\.\d+\.\d+(')/g, (_full, prefix, suffix) => {
    count += 1;
    return `${prefix}${version}${suffix}`;
  });
  if (count < 2) throw new Error(`App.tsx: altbilgi/rapor surumu bulunamadi (${count}/2).`);
  return { text: next, count };
});

update('README.md', (text) => {
  let count = 0;
  let next = text.replace(/Setup \d+\.\d+\.\d+\.exe/g, () => {
    count += 1;
    return `Setup ${version}.exe`;
  });
  next = next.replace(/("version":\s*")[^"]+(")/, (_full, prefix, suffix) => {
    count += 1;
    return `${prefix}${version}${suffix}`;
  });
  if (count < 1) throw new Error('README.md: surum ornekleri bulunamadi.');
  return { text: next, count };
});

update('RELEASE_NOTES.md', (text) => {
  let count = 0;
  let next = text.replace(/^# Pars Sistem Yöneticisi \d+\.\d+\.\d+/m, () => {
    count += 1;
    return `# Pars Sistem Yöneticisi ${version}`;
  });
  next = next.replace(/Setup \d+\.\d+\.\d+\.exe/g, () => {
    count += 1;
    return `Setup ${version}.exe`;
  });
  if (count < 1) throw new Error('RELEASE_NOTES.md: surum basligi bulunamadi.');
  return { text: next, count };
});

update('RELEASE_NOTES_MACOS.md', (text) => {
  let count = 0;
  const next = text.replace(/^# Pars Sistem Yöneticisi \d+\.\d+\.\d+/m, () => {
    count += 1;
    return `# Pars Sistem Yöneticisi ${version}`;
  });
  if (count < 1) throw new Error('RELEASE_NOTES_MACOS.md: surum basligi bulunamadi.');
  return { text: next, count };
});

// Gömülü manifest bir yayın çıktısıdır; sürüm metni değiştirilerek özetler
// eski sürümde kalmasın. Yalnızca kendi içinde tutarlılığı doğrulanır; yeni
// sürüm özeti gerçek exe üretildikten sonra `npm run publish -- --embed` ile yazılır.
update('build/updates/latest.json', (text) => {
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new Error('build/updates/latest.json: gecersiz JSON.'); }
  const tag = typeof parsed.url === 'string' ? parsed.url.match(/\/releases\/download\/([^/]+)\//) : null;
  if (!tag || tag[1] !== parsed.version) {
    throw new Error(`build/updates/latest.json: URL etiketi (${tag ? tag[1] : 'yok'}) manifest surumuyle (${parsed.version}) uyuşmuyor.`);
  }
  if (typeof parsed.fileName !== 'string' || !parsed.fileName.includes(parsed.version)) {
    throw new Error('build/updates/latest.json: dosya adi surumu icermiyor.');
  }
  if (typeof parsed.sha512 !== 'string' || !/^[0-9a-f]{128}$/i.test(parsed.sha512)) {
    throw new Error('build/updates/latest.json: gecerli bir SHA-512 ozeti yok.');
  }
  if (!Number.isInteger(parsed.size) || parsed.size <= 0) {
    throw new Error('build/updates/latest.json: gecerli bir dosya boyutu yok.');
  }
  if (parsed.portableUrl) {
    const portableTag = parsed.portableUrl.match(/\/releases\/download\/([^/]+)\//);
    if (!portableTag || portableTag[1] !== parsed.version) {
      throw new Error('build/updates/latest.json: portable URL etiketi surumle uyuşmuyor.');
    }
    if (typeof parsed.portableFileName !== 'string' || !/^[0-9a-f]{64}$/i.test(parsed.portableSha256 || '')) {
      throw new Error('build/updates/latest.json: portable alanlari eksik veya gecersiz.');
    }
  }
  return { text, count: 0 };
});

console.log(`${checkOnly ? 'KONTROL' : 'GUNCELLENDI'}: ${version}`);
for (const item of changes) {
  console.log(`  ${item.count ? '✓' : '–'} ${item.file}${item.count ? ` (${item.count} alan)` : ' (degisiklik yok)'}`);
}
if (!checkOnly) {
  console.log('\nSiradaki adim: RELEASE_NOTES.md icerigini gozden gecirip workflowu calistirin.');
}
