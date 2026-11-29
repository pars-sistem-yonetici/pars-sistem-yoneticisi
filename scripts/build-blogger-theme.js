#!/usr/bin/env node
'use strict';

/**
 * docs/downloads/latest.json icindeki bilgilerle Blogger temasini uretir.
 *
 * Cikti:
 *   docs/blogger-theme.xml
 *   website/blogger-theme.xml
 *
 * Kullanim:
 *   node scripts/build-blogger-theme.js --version 1.0.3
 *
 * --version verilirse manifest ile karsilastirir; uyusmazsa hata verir.
 * --root, yerel denemeler icin depo kokunu degistirir (normalde gerekmez).
 */

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
function arg(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] || '' : '';
}

const root = arg('--root') ? path.resolve(arg('--root')) : path.resolve(__dirname, '..');
const assetBase = (arg('--asset-base') || 'https://pars-sistem-yonetici.github.io/pars-sistem-yoneticisi/assets/').replace(/\/?$/, '/');
const manifestPath = path.join(root, 'docs', 'downloads', 'latest.json');
if (!fs.existsSync(manifestPath)) {
  throw new Error(`Manifest bulunamadi: ${manifestPath}`);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const expectedVersion = arg('--version');
if (expectedVersion && manifest.version !== expectedVersion) {
  throw new Error(`Manifest surumu (${manifest.version}) ile istenen surum (${expectedVersion}) uyuşmuyor.`);
}

function xml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function megabytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '? MB';
  return `${(value / 1000000).toFixed(1).replace('.', ',')} MB`;
}

function assetName(url, fallback) {
  try {
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    return name || fallback;
  } catch (error) {
    return fallback;
  }
}

const releaseBase = `https://github.com/pars-sistem-yonetici/pars-sistem-yoneticisi/releases/download/${manifest.version}/`;
const releaseDir = path.join(root, 'release');

/** release/ içindeki SHA256SUMS dosyalarını dosya adına göre okur. */
function checksumMap(name) {
  const result = {};
  const file = path.join(releaseDir, name);
  if (!fs.existsSync(file)) return result;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/i);
    if (match) result[path.basename(match[2].trim())] = match[1].toLowerCase();
  }
  return result;
}

function sumFor(map, pattern) {
  const name = Object.keys(map).find((item) => pattern.test(item));
  return name ? map[name] : '';
}

function requireValue(value, label) {
  if (!value) throw new Error(`${label} için SHA-256 özeti bulunamadı; release/SHA256SUMS dosyalarını kontrol edin.`);
  return value;
}

function fileSize(name) {
  const file = path.join(releaseDir, name);
  return fs.existsSync(file) ? fs.statSync(file).size : 0;
}

const macSums = checksumMap('SHA256SUMS-macOS.txt');
const linuxSums = checksumMap('SHA256SUMS-Linux.txt');
const macArm64Dmg = `Pars.Sistem.Yoneticisi-${manifest.version}-arm64.dmg`;
const macArm64Zip = `Pars.Sistem.Yoneticisi-${manifest.version}-arm64.zip`;
const macX64Dmg = `Pars.Sistem.Yoneticisi-${manifest.version}-x64.dmg`;
const macX64Zip = `Pars.Sistem.Yoneticisi-${manifest.version}-x64.zip`;
const linuxAppImage = `Pars.Sistem.Yoneticisi-${manifest.version}-x64.AppImage`;
const linuxDeb = `Pars.Sistem.Yoneticisi-${manifest.version}-x64.deb`;

const values = {
  VERSION: xml(manifest.version),
  SETUP_URL: xml(manifest.url),
  PORTABLE_URL: xml(manifest.portableUrl),
  SETUP_FILE_NAME: xml(assetName(manifest.url, manifest.fileName)),
  PORTABLE_FILE_NAME: xml(assetName(manifest.portableUrl, manifest.portableFileName)),
  SETUP_SHA256: xml(manifest.sha256),
  PORTABLE_SHA256: xml(manifest.portableSha256),
  SETUP_SIZE_MB: xml(megabytes(manifest.size)),
  PORTABLE_SIZE_MB: xml(megabytes(manifest.portableSize)),
  ICON_URL: xml(assetBase + 'icon.png'),
  SHOT_HOME: xml(assetBase + 'screen-home.png'),
  SHOT_APPS: xml(assetBase + 'screen-apps.png'),
  SHOT_UPDATES: xml(assetBase + 'screen-updates.png'),
  SHOT_LIBRARY: xml(assetBase + 'screen-library.png'),
  SHOT_CONTEXT: xml(assetBase + 'screen-context.png'),
  MACOS_ARM64_DMG_URL: xml(releaseBase + macArm64Dmg),
  MACOS_ARM64_DMG_SHA: xml(requireValue(sumFor(macSums, /arm64.*\.dmg$/i), `${macArm64Dmg}`)),
  MACOS_ARM64_ZIP_URL: xml(releaseBase + macArm64Zip),
  MACOS_ARM64_ZIP_SHA: xml(requireValue(sumFor(macSums, /arm64.*\.zip$/i), `${macArm64Zip}`)),
  MACOS_X64_DMG_URL: xml(releaseBase + macX64Dmg),
  MACOS_X64_DMG_SHA: xml(requireValue(sumFor(macSums, /x64.*\.dmg$/i), `${macX64Dmg}`)),
  MACOS_X64_ZIP_URL: xml(releaseBase + macX64Zip),
  MACOS_X64_ZIP_SHA: xml(requireValue(sumFor(macSums, /x64.*\.zip$/i), `${macX64Zip}`)),
  LINUX_APPIMAGE_URL: xml(releaseBase + linuxAppImage),
  LINUX_APPIMAGE_SHA: xml(requireValue(sumFor(linuxSums, /x64.*\.AppImage$/i), `${linuxAppImage}`)),
  LINUX_APPIMAGE_SIZE_MB: xml(megabytes(fileSize(linuxAppImage))),
  LINUX_DEB_URL: xml(releaseBase + linuxDeb),
  LINUX_DEB_SHA: xml(requireValue(sumFor(linuxSums, /x64\.deb$/i), `${linuxDeb}`)),
  LINUX_DEB_SIZE_MB: xml(megabytes(fileSize(linuxDeb))),
};

const TEMPLATE = `<?xml version="1.0" encoding="UTF-8" ?>
<!DOCTYPE html>
<html b:version="2" class="v2" expr:dir="data:blog.languageDirection" xmlns="http://www.w3.org/1999/xhtml" xmlns:b="http://www.google.com/2005/gml/b" xmlns:data="http://www.google.com/2005/gml/data" xmlns:expr="http://www.google.com/2005/gml/expr">
<head>
  <b:include data="blog" name="all-head-content"/>
  <title><data:blog.pageTitle/></title>
  <b:skin><![CDATA[
/* =========================================================
   Pars Sistem Yoneticisi -tam- Blogger temasi {{VERSION}}
   Grafit / amber. Tum icerik temanin icindedir.
   ========================================================= */
:root {
  color-scheme: dark;
  --bg: #0e1013;
  --surface: #15181d;
  --surface-2: #1b1f26;
  --surface-3: #222731;
  --line: #2b303a;
  --line-soft: #222630;
  --text: #f3f5f8;
  --muted: #a2aab8;
  --accent: #e6b450;
  --accent-strong: #f7d183;
  --accent-ink: #241a08;
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  margin: 0; min-width: 320px; min-height: 100vh;
  color: var(--text);
  font-family: "Segoe UI Variable Display", "Segoe UI", system-ui, -apple-system, sans-serif;
  font-size: 15px; line-height: 1.65;
  background-color: var(--bg);
  background-image:
    radial-gradient(900px 480px at 82% -6%, rgba(230,180,80,.12), transparent 60%),
    radial-gradient(700px 420px at 0% 18%, rgba(230,180,80,.05), transparent 60%),
    linear-gradient(rgba(255,255,255,.018) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255,255,255,.018) 1px, transparent 1px);
  background-size: auto, auto, 36px 36px, 36px 36px;
  background-attachment: fixed;
}
a { color: var(--accent-strong); text-decoration: none; }
a:hover { color: #fff; }
img { max-width: 100%; height: auto; }
code, .mono { font-family: "Cascadia Code", Consolas, "Courier New", monospace; font-size: .92em; }

.topbar {
  position: sticky; top: 0; z-index: 50;
  background: rgba(14,16,19,.82);
  border-bottom: 1px solid var(--line-soft);
  -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px);
}
.nav {
  max-width: 1140px; margin: 0 auto; padding: 12px 22px;
  display: flex; align-items: center; justify-content: space-between; gap: 18px; flex-wrap: wrap;
}
.brand { display: flex; align-items: center; gap: 10px; color: #fff; font-weight: 750; font-size: 16px; letter-spacing: .01em; }
.brand-mark {
  display: block; width: 34px; height: 34px; border-radius: 9px;
  object-fit: contain; flex: 0 0 auto;
  filter: drop-shadow(0 6px 14px rgba(230,180,80,.22));
}
.brand span { color: var(--accent); }
.links { display: flex; gap: 20px; flex-wrap: wrap; }
.links a { color: var(--muted); font-size: 13px; font-weight: 600; }
.links a:hover { color: var(--accent-strong); }

/* Kaydirma ile asagidan yukariya acilan bolumler */
.reveal {
  opacity: 0; transform: translateY(38px);
  transition: opacity .75s cubic-bezier(.2,.75,.2,1), transform .75s cubic-bezier(.2,.75,.2,1);
  transition-delay: var(--d, 0s); will-change: opacity, transform;
}
.reveal.is-visible { opacity: 1; transform: none; }

.hero { position: relative; overflow: hidden; border-bottom: 1px solid var(--line-soft); }
.hero:before {
  content: ""; position: absolute; width: 420px; height: 420px;
  right: -120px; top: -160px; border-radius: 50%;
  border: 1px solid rgba(230,180,80,.14);
  box-shadow: 0 0 0 60px rgba(230,180,80,.025), 0 0 0 120px rgba(230,180,80,.015);
}
.hero-inner {
  position: relative; max-width: 1140px; margin: 0 auto; padding: 76px 22px 68px;
  display: grid; grid-template-columns: minmax(0,1.15fr) minmax(280px,.85fr);
  gap: 54px; align-items: center;
}
.eyebrow {
  display: inline-flex; align-items: center; gap: 9px;
  color: var(--accent); font-size: 11px; font-weight: 800;
  letter-spacing: .2em; text-transform: uppercase; margin-bottom: 18px;
}
.eyebrow:before { content: ""; width: 22px; height: 1px; background: var(--accent); }
.hero h1 {
  margin: 0 0 18px; font-size: clamp(34px, 5vw, 56px); line-height: 1.08;
  letter-spacing: -.035em; font-weight: 800; color: #fff;
}
.hero h1 a { color: #fff; }
.hero p { margin: 0 0 26px; max-width: 620px; color: var(--muted); font-size: 17px; }
.pillrow { display: flex; gap: 9px; flex-wrap: wrap; margin-bottom: 30px; }
.pill {
  padding: 6px 12px; border-radius: 999px; border: 1px solid var(--line);
  background: rgba(255,255,255,.025); color: var(--muted); font-size: 12px; font-weight: 600;
}
.pill b { color: var(--accent-strong); }
.btnrow { display: flex; gap: 12px; flex-wrap: wrap; }
.btn, .btn-2 {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  padding: 13px 22px; border-radius: 11px; font-weight: 750; font-size: 14px;
  transition: transform .15s ease, border-color .15s ease, background .15s ease;
}
.btn {
  color: var(--accent-ink); background: linear-gradient(135deg, #f3cd7e, #d7a23f);
  border: 1px solid rgba(255,255,255,.16); box-shadow: 0 10px 26px rgba(215,162,63,.18);
}
.btn:hover { color: var(--accent-ink); background: linear-gradient(135deg, #ffdb94, #e2ad49); transform: translateY(-1px); }
.btn-2 { color: var(--text); background: rgba(255,255,255,.03); border: 1px solid var(--line); }
.btn-2:hover { color: #fff; border-color: var(--accent); transform: translateY(-1px); }

.release-card {
  border: 1px solid var(--line); border-radius: 20px; padding: 26px;
  background: linear-gradient(160deg, rgba(230,180,80,.09), rgba(21,24,29,.96) 42%);
  box-shadow: 0 24px 60px rgba(0,0,0,.34);
}
.release-card .tag { display: inline-block; color: var(--accent-strong); font-size: 11px; font-weight: 800; letter-spacing: .16em; text-transform: uppercase; margin-bottom: 10px; }
.release-card .ver { font-size: 40px; line-height: 1; font-weight: 800; letter-spacing: -.03em; color: #fff; margin-bottom: 8px; }
.release-card .desc { color: var(--muted); font-size: 13px; margin-bottom: 20px; }
.release-card .rows { display: grid; gap: 10px; margin-bottom: 20px; }
.release-row {
  display: flex; justify-content: space-between; gap: 14px; padding: 10px 12px;
  border-radius: 10px; background: rgba(255,255,255,.025);
  border: 1px solid var(--line-soft); font-size: 13px;
}
.release-row span { color: var(--muted); }
.release-row b { color: var(--text); }
.release-card .micro { color: var(--muted); font-size: 11px; line-height: 1.5; }

.wrap { max-width: 1140px; margin: 0 auto; padding: 58px 22px; }
.block { margin-bottom: 66px; }
.kicker { color: var(--accent); font-size: 11px; font-weight: 800; letter-spacing: .18em; text-transform: uppercase; margin: 0 0 10px; }
.section-title { margin: 0 0 10px; font-size: clamp(25px, 3.2vw, 32px); line-height: 1.2; letter-spacing: -.02em; color: #fff; }
.section-sub { margin: 0 0 30px; color: var(--muted); max-width: 720px; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 16px; }
.card {
  position: relative; background: linear-gradient(180deg, var(--surface), var(--surface-2));
  border: 1px solid var(--line); border-radius: 16px; padding: 24px;
  transition: border-color .18s ease, transform .18s ease;
}
.card:hover { border-color: rgba(230,180,80,.42); transform: translateY(-2px); }
.card h3 { margin: 0 0 8px; color: #fff; font-size: 17px; }
.card p { margin: 0; color: var(--muted); font-size: 14px; }
.card .num {
  display: inline-flex; width: 34px; height: 34px; align-items: center; justify-content: center;
  border-radius: 10px; background: rgba(230,180,80,.12); color: var(--accent-strong);
  font-weight: 800; font-size: 13px; margin-bottom: 14px; border: 1px solid rgba(230,180,80,.2);
}

.steps { display: grid; gap: 12px; counter-reset: s; position: relative; }
.steps:before { content: ""; position: absolute; left: 19px; top: 30px; bottom: 30px; width: 1px; background: var(--line); }
.step {
  position: relative; padding: 16px 20px 16px 62px;
  border: 1px solid var(--line); border-radius: 14px; background: var(--surface);
}
.step:before {
  counter-increment: s; content: counter(s); position: absolute; left: 0; top: 14px;
  width: 38px; height: 38px; border-radius: 12px; display: grid; place-items: center;
  background: var(--surface-3); border: 1px solid var(--line);
  color: var(--accent-strong); font-weight: 800; font-size: 14px; z-index: 1;
}
.step b { color: #fff; display: block; margin-bottom: 2px; }
.step span { color: var(--muted); font-size: 14px; display: block; }

.dlgrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 18px; }
.dlcard {
  position: relative; border: 1px solid var(--line); border-radius: 18px; padding: 26px;
  background: linear-gradient(180deg, var(--surface), var(--surface-2)); overflow: hidden;
}
.dlcard:before { content: ""; position: absolute; left: 0; right: 0; top: 0; height: 3px; background: var(--line); }
.dlcard.main:before { background: linear-gradient(90deg, var(--accent), var(--accent-strong)); }
.dlcard.main { border-color: rgba(230,180,80,.38); }
.dlcard h3 { margin: 6px 0 4px; color: #fff; font-size: 20px; }
.dlcard .meta { color: var(--muted); font-size: 13px; margin-bottom: 18px; }
.hash-label { display: block; color: var(--muted); font-size: 10px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; margin: 16px 0 6px; }
.hash {
  display: block; padding: 11px 13px; border-radius: 10px; background: #0b0d10;
  border: 1px solid var(--line); color: var(--accent-strong); font-size: 11px;
  word-break: break-all; line-height: 1.5;
}
.note {
  margin-top: 22px; padding: 16px 18px; border-left: 3px solid var(--accent);
  background: rgba(230,180,80,.06); border-radius: 0 12px 12px 0; color: var(--muted); font-size: 14px;
}
.note b { color: var(--accent-strong); }

/* Uygulama icinden alinmis ekran goruntuleri ile animasyonlu vitrin */
.showcase-frame {
  position: relative; aspect-ratio: 16 / 9; overflow: hidden;
  border: 1px solid var(--line); border-radius: 18px; background: #0b0d10;
  box-shadow: 0 26px 64px rgba(0,0,0,.4);
}
.showcase-frame:before {
  content: ""; position: absolute; inset: 0; z-index: 3; pointer-events: none;
  border-radius: 18px; box-shadow: inset 0 0 0 1px rgba(255,255,255,.04);
}
.shot {
  position: absolute; inset: 0; width: 100%; height: 100%;
  object-fit: cover; object-position: left top;
  opacity: 0; transform: scale(1.06); animation: shot-cycle 30s linear infinite;
}
.shot:nth-of-type(1) { animation-delay: 0s; }
.shot:nth-of-type(2) { animation-delay: 6s; }
.shot:nth-of-type(3) { animation-delay: 12s; }
.shot:nth-of-type(4) { animation-delay: 18s; }
.shot:nth-of-type(5) { animation-delay: 24s; }
@keyframes shot-cycle {
  0%   { opacity: 0; transform: scale(1.06); }
  1.6% { opacity: 1; transform: scale(1.02); }
  18.4%{ opacity: 1; transform: scale(1); }
  20%  { opacity: 0; transform: scale(1.01); }
  100% { opacity: 0; transform: scale(1.06); }
}
.showcase-bar {
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
  margin-top: 14px; padding: 12px 16px; border-radius: 12px;
  background: var(--surface); border: 1px solid var(--line);
}
.shot-caption {
  position: relative; flex: 1 1 220px; min-height: 20px; overflow: hidden;
}
.shot-caption span {
  position: absolute; left: 0; top: 0; white-space: nowrap;
  color: var(--text); font-size: 13px; font-weight: 650;
  opacity: 0; animation: label-cycle 30s linear infinite;
}
.shot-caption span:nth-of-type(1) { animation-delay: 0s; }
.shot-caption span:nth-of-type(2) { animation-delay: 6s; }
.shot-caption span:nth-of-type(3) { animation-delay: 12s; }
.shot-caption span:nth-of-type(4) { animation-delay: 18s; }
.shot-caption span:nth-of-type(5) { animation-delay: 24s; }
@keyframes label-cycle {
  0%   { opacity: 0; transform: translateY(8px); }
  1.6% { opacity: 1; transform: none; }
  18.4%{ opacity: 1; transform: none; }
  20%  { opacity: 0; transform: translateY(-8px); }
  100% { opacity: 0; transform: translateY(8px); }
}
.showcase-dots { display: flex; gap: 7px; flex: 0 0 auto; }
.showcase-dots i {
  display: block; width: 22px; height: 4px; border-radius: 999px;
  background: var(--line); overflow: hidden; position: relative;
}
.showcase-dots i:after {
  content: ""; position: absolute; inset: 0; width: 0;
  background: linear-gradient(90deg, var(--accent), var(--accent-strong));
  animation: dot-cycle 30s linear infinite;
}
.showcase-dots i:nth-of-type(1):after { animation-delay: 0s; }
.showcase-dots i:nth-of-type(2):after { animation-delay: 6s; }
.showcase-dots i:nth-of-type(3):after { animation-delay: 12s; }
.showcase-dots i:nth-of-type(4):after { animation-delay: 18s; }
.showcase-dots i:nth-of-type(5):after { animation-delay: 24s; }
@keyframes dot-cycle {
  0%   { width: 0; }
  1.6% { width: 100%; }
  20%  { width: 100%; }
  20.8%{ width: 0; }
  100% { width: 0; }
}
.showcase:hover .shot,
.showcase:hover .shot-caption span,
.showcase:hover .showcase-dots i:after { animation-play-state: paused; }

details.faq { border: 1px solid var(--line); border-radius: 13px; background: var(--surface); margin-bottom: 10px; overflow: hidden; }
details.faq summary {
  cursor: pointer; list-style: none; padding: 16px 44px 16px 18px;
  color: #fff; font-weight: 650; position: relative;
}
details.faq summary::-webkit-details-marker { display: none; }
details.faq summary:after {
  content: "+"; position: absolute; right: 18px; top: 14px; width: 24px; height: 24px;
  border-radius: 8px; display: grid; place-items: center;
  background: rgba(230,180,80,.1); color: var(--accent-strong); font-weight: 800;
}
details.faq[open] summary:after { content: "−"; }
details.faq p { margin: 0; padding: 0 18px 16px; color: var(--muted); font-size: 14px; }

.posts { display: grid; gap: 22px; }
.post { position: relative; background: var(--surface); border: 1px solid var(--line); border-radius: 18px; padding: 26px 26px 26px 30px; }
.post:before { content: ""; position: absolute; left: 0; top: 22px; bottom: 22px; width: 3px; border-radius: 3px; background: linear-gradient(180deg, var(--accent), transparent); }
.post-title { margin: 0 0 6px; font-size: 23px; line-height: 1.25; letter-spacing: -.01em; }
.post-title a { color: #fff; }
.post-title a:hover { color: var(--accent-strong); }
.post-meta { color: var(--muted); font-size: 12px; margin-bottom: 16px; }
.post-body { overflow-wrap: anywhere; color: var(--text); }
.post-body img { border-radius: 12px; }
.post-body pre { background: #0b0d10; border: 1px solid var(--line); border-radius: 12px; padding: 14px; overflow: auto; }

.footer { border-top: 1px solid var(--line-soft); background: rgba(14,16,19,.7); }
.footer-inner {
  max-width: 1140px; margin: 0 auto; padding: 28px 22px; color: var(--muted);
  font-size: 12px; display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap;
}
.footer-inner a { color: var(--accent); }

@media (max-width: 860px) {
  .hero-inner { grid-template-columns: 1fr; gap: 34px; padding: 56px 20px 48px; }
  .release-card { max-width: 520px; }
}
@media (max-width: 640px) {
  .nav { padding: 10px 16px; }
  .links { gap: 12px; }
  .links a { font-size: 12px; }
  .hero-inner { padding: 44px 16px 38px; }
  .hero h1 { font-size: 34px; }
  .wrap { padding: 42px 16px; }
  .block { margin-bottom: 50px; }
  .dlcard, .post { padding: 20px; }
  .step { padding-left: 56px; }
  .showcase-frame { border-radius: 14px; }
  .showcase-bar { padding: 10px 12px; }
}
@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
  .reveal { opacity: 1; transform: none; transition: none; }
  .shot { animation: none; opacity: 0; }
  .shot:nth-of-type(1) { opacity: 1; transform: none; }
  .shot-caption span { animation: none; opacity: 0; }
  .shot-caption span:nth-of-type(1) { opacity: 1; }
  .showcase-dots i:after { animation: none; width: 0; }
  .showcase-dots i:nth-of-type(1):after { width: 100%; }
}
  ]]></b:skin>
</head>
<body>
  <b:section class="topbar" id="navbar" maxwidgets="1" showaddelement="no">
    <b:widget id="PageList1" locked="false" title="Sayfalar" type="PageList" version="2">
      <b:includable id="main">
        <nav class="nav">
          <a class="brand" expr:href="data:blog.homepageUrl"><img class="brand-mark" src="{{ICON_URL}}" alt="Pars Sistem Yöneticisi" />Pars <span>Sistem Yöneticisi</span></a>
          <div class="links">
            <a href="#ozellikler">Özellikler</a>
            <a href="#vitrin">Ekranlar</a>
            <a href="#kurulum">Kurulum</a>
            <a href="#indir">İndir</a>
            <a href="#sss">SSS</a>
          </div>
        </nav>
      </b:includable>
    </b:widget>
  </b:section>

  <b:section class="hero" id="header" maxwidgets="1" showaddelement="no">
    <b:widget id="Header1" locked="false" title="Başlık" type="Header" version="2">
      <b:includable id="main">
        <div class="hero-inner">
          <div>
            <span class="eyebrow">Sistem bakım merkezi</span>
            <h1><a expr:href="data:blog.homepageUrl"><data:blog.title/></a></h1>
            <p>Windows, macOS ve Linux için sistem bakımı ve yazılım yönetimi tek panelde. Güncel birleşik sürüm:<b> {{VERSION}}</b></p>
            <div class="pillrow">
              <span class="pill">Sürüm <b>v{{VERSION}}</b></span>
              <span class="pill">Windows 10/11 x64</span>
              <span class="pill">macOS 13+ arm64/x64</span>
              <span class="pill">Linux x64 · deneysel</span>
              <span class="pill">İmzasız · SHA doğrulamalı</span>
            </div>
            <div class="btnrow">
              <a class="btn" href="#indir">Tüm platformları indir</a>
              <a class="btn-2" href="#platformlar">Platformları karşılaştır</a>
            </div>
          </div>
          <div class="release-card">
            <span class="tag">Güncel sürüm</span>
            <div class="ver">{{VERSION}}</div>
            <div class="desc">Doğrudan GitHub Releases üzerinden indirilir.</div>
            <div class="rows">
              <div class="release-row"><span>Windows</span><b>{{SETUP_SIZE_MB}} kurulum · {{PORTABLE_SIZE_MB}} portable</b></div>
              <div class="release-row"><span>macOS</span><b>DMG · ZIP (arm64 / x64)</b></div>
              <div class="release-row"><span>Linux</span><b>{{LINUX_APPIMAGE_SIZE_MB}} AppImage · {{LINUX_DEB_SIZE_MB}} deb</b></div>
              <div class="release-row"><span>Doğrulama</span><b>SHA-256</b></div>
            </div>
            <div class="micro">Dosya bütünlüğünü indirmeden sonra özetlerle kontrol edebilirsiniz.</div>
          </div>
        </div>
      </b:includable>
    </b:widget>
  </b:section>

  <b:section class="content" id="main" showaddelement="yes">
    <b:widget id="HTML2" locked="false" title="İçerik" type="HTML" version="2">
      <b:includable id="main">
        <div class="wrap">
          <div class="block reveal" id="ozellikler">
            <p class="kicker">Neler yapar?</p>
            <h2 class="section-title">Bakımı ve indirmeleri tek panelde yönetin</h2>
            <p class="section-sub">Windows’ta yazma özellikleri, macOS ve Linux’ta salt-okunur çekirdek. Kötü amaçlı yazılım taraması salt-okunurdur; Windows’ta seçili dosyalar için onaylı karantina/silme vardır.</p>
            <div class="grid">
              <div class="card reveal" style="--d:.05s"><div class="num">1</div><h3>Yazılım envanteri</h3><p>Kurulu uygulamaları listeler; sürüm ve boyut bilgilerini gösterir.</p></div>
              <div class="card reveal" style="--d:.1s"><div class="num">2</div><h3>Sağ tık eklentileri</h3><p>WinRAR ve 7-Zip gibi eklentileri tek tıkla kapatıp açar; kendi menüsünü eklemez.</p></div>
              <div class="card reveal" style="--d:.15s"><div class="num">3</div><h3>Güvenli temizlik</h3><p>Yıkıcı işlemlerde onay ister; yedek alınamazsa değişiklik yapmaz.</p></div>
              <div class="card reveal" style="--d:.2s"><div class="num">4</div><h3>İndirme kuyruğu</h3><p>Kurulum ve güncellemeleri sıraya alır; iptal, yüzde ve hız gösterir.</p></div>
              <div class="card reveal" style="--d:.25s"><div class="num">5</div><h3>Sistem görünümü</h3><p>Diskler, başlangıç süreleri ve ağ hızı tek ekranda görünür.</p></div>
              <div class="card reveal" style="--d:.3s"><div class="num">6</div><h3>Güncelleme kontrolü</h3><p>Yeni sürümü kontrol eder ve SHA doğrulamalı güncelleme sunar.</p></div>
            </div>

            <div class="section-head" id="platformlar" style="margin-top:42px">
              <h2 class="section-title">Üç platform, tek sürüm</h2>
              <p class="section-sub">{{VERSION}} birleşik sürümü Windows, macOS ve Linux paketlerini aynı release’de sunar. Kapsam platforma göre değişir; güvenlik modeli değişmez.</p>
            </div>
            <div class="grid">
              <div class="card reveal"><div class="num">▣</div><h3>Windows 10/11 x64</h3><p>Tam kapsam: winget ile yazılım yönetimi, kayıt defteri, güvenlik duvarı, sürücüler, sağ tık menüsü ve sistem ayarları. Yıkıcı işlemler yönetici izni, açık onay ve zorunlu yedek gerektirir.</p></div>
              <div class="card reveal"><div class="num">◈</div><h3>macOS 13+ · arm64/x64</h3><p>Salt-okunur çekirdek: envanter, Homebrew/npm güncelleme taraması, kötü amaçlı yazılım denetimi, HOSTS/DNS ve sistem bütünlüğü. Registry/UAC/servis sekmeleri gizlidir; self-update kapalıdır.</p></div>
              <div class="card reveal"><div class="num">⬡</div><h3>Linux x64 · deneysel</h3><p>Salt-okunur POSIX çekirdeği: apt/dnf/pacman/flatpak/snap yalnızca arama/listeleme için kullanılır. systemd/XDG desteği vardır; yazma eylemleri ve self-update kapalıdır.</p></div>
            </div>
            <p class="section-sub" style="margin-top:16px">SHA-256 özetleri ve tüm paketler aynı release’de: <a href="https://github.com/pars-sistem-yonetici/pars-sistem-yoneticisi/releases/tag/{{VERSION}}">{{VERSION}} release</a>.</p>
          </div>

          <div class="block reveal" id="vitrin">
            <p class="kicker">Uygulamadan</p>
            <h2 class="section-title">Paneli çalışırken görün</h2>
            <p class="section-sub">Gerçek arayüzden alınmış ekran görüntüleri otomatik olarak sırayla gösterilir. Üzerine gelerek durdurabilirsiniz.</p>
            <div class="showcase">
              <div class="showcase-frame">
                <img class="shot" src="{{SHOT_HOME}}" alt="Pars Sistem Yöneticisi anasayfa ekranı" />
                <img class="shot" src="{{SHOT_APPS}}" alt="Kurulu uygulamalar listesi" />
                <img class="shot" src="{{SHOT_UPDATES}}" alt="Çok kaynaklı güncellemeler ekranı" />
                <img class="shot" src="{{SHOT_LIBRARY}}" alt="Uygulama Kütüphanesi dock filtreleri" />
                <img class="shot" src="{{SHOT_CONTEXT}}" alt="Sağ tık menüsü eklentileri ekranı" />
              </div>
              <div class="showcase-bar">
                <div class="shot-caption">
                  <span>Anasayfa · sistem özeti ve disk durumu</span>
                  <span>Kurulu uygulamalar · sürüm ve boyut envanteri</span>
                  <span>Güncellemeler · winget, Chocolatey, npm ve Scoop taraması</span>
                  <span>Uygulama Kütüphanesi · dock kaynak ve kategori filtreleri</span>
                  <span>Sağ tık menüsü · üçüncü taraf eklentileri</span>
                </div>
                <div class="showcase-dots" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
              </div>
            </div>
          </div>

          <div class="block reveal" id="kurulum">
            <p class="kicker">Başlarken</p>
            <h2 class="section-title">Kurulum</h2>
            <p class="section-sub">Windows kurulumu yaklaşık 1 dakika sürer ve Windows 10/11 x64 gerektirir. macOS için DMG’yi Sürükle &amp; Bırak ile kurun; Linux için AppImage’ı çalıştırılabilir yapın veya .deb paketini kurun.</p>
            <div class="steps">
              <div class="step reveal" style="--d:.05s"><b>Kurulum dosyasını indirin</b><span>Aşağıdaki “Kurulumu indir” düğmesini kullanın.</span></div>
              <div class="step reveal" style="--d:.12s"><b>SHA-256 özetini doğrulayın</b><span>PowerShell: <code class="mono">Get-FileHash .\\{{SETUP_FILE_NAME}} -Algorithm SHA256</code></span></div>
              <div class="step reveal" style="--d:.19s"><b>Kurulumu başlatın</b><span>“Windows korudu” uyarısında <b>Daha fazla bilgi → Yine de çalıştır</b> seçin.</span></div>
              <div class="step reveal" style="--d:.26s"><b>Yönetici olarak açın</b><span>Sistem değişiklikleri için uygulama yönetici izni isteyecektir.</span></div>
            </div>
          </div>

          <div class="block reveal" id="indir">
            <p class="kicker">İndir</p>
            <h2 class="section-title">Üç platform, tek release</h2>
            <p class="section-sub">Windows kurulum/portable, macOS DMG/ZIP ve Linux AppImage/deb dosyaları aynı {{VERSION}} release’indedir. Her dosyanın SHA-256 özeti aşağıdadır.</p>
            <div class="dlgrid">
              <div class="dlcard main reveal" style="--d:.06s">
                <h3>Kurulum sürümü · Önerilen</h3>
                <div class="meta">{{SETUP_FILE_NAME}} · {{SETUP_SIZE_MB}} · NSIS</div>
                <a class="btn" href="{{SETUP_URL}}">Kurulumu indir</a>
                <span class="hash-label">SHA-256</span>
                <code class="hash">{{SETUP_SHA256}}</code>
              </div>
              <div class="dlcard reveal" style="--d:.14s">
                <h3>Portable sürüm</h3>
                <div class="meta">{{PORTABLE_FILE_NAME}} · {{PORTABLE_SIZE_MB}} · Kurulum gerektirmez</div>
                <a class="btn-2" href="{{PORTABLE_URL}}">Portable indir</a>
                <span class="hash-label">SHA-256</span>
                <code class="hash">{{PORTABLE_SHA256}}</code>
              </div>
              <div class="dlcard reveal" style="--d:.22s">
                <h3>macOS · arm64</h3>
                <div class="meta">{{VERSION}} · DMG / ZIP · Apple Silicon</div>
                <div class="btnrow"><a class="btn" href="{{MACOS_ARM64_DMG_URL}}">arm64 DMG</a><a class="btn-2" href="{{MACOS_ARM64_ZIP_URL}}">arm64 ZIP</a></div>
                <span class="hash-label">SHA-256 · DMG</span>
                <code class="hash">{{MACOS_ARM64_DMG_SHA}}</code>
                <span class="hash-label">SHA-256 · ZIP</span>
                <code class="hash">{{MACOS_ARM64_ZIP_SHA}}</code>
              </div>
              <div class="dlcard reveal" style="--d:.3s">
                <h3>macOS · x64</h3>
                <div class="meta">{{VERSION}} · DMG / ZIP · Intel</div>
                <div class="btnrow"><a class="btn" href="{{MACOS_X64_DMG_URL}}">x64 DMG</a><a class="btn-2" href="{{MACOS_X64_ZIP_URL}}">x64 ZIP</a></div>
                <span class="hash-label">SHA-256 · DMG</span>
                <code class="hash">{{MACOS_X64_DMG_SHA}}</code>
                <span class="hash-label">SHA-256 · ZIP</span>
                <code class="hash">{{MACOS_X64_ZIP_SHA}}</code>
              </div>
              <div class="dlcard reveal" style="--d:.38s">
                <h3>Linux x64 · deneysel</h3>
                <div class="meta">{{VERSION}} · {{LINUX_APPIMAGE_SIZE_MB}} AppImage · {{LINUX_DEB_SIZE_MB}} deb</div>
                <div class="btnrow"><a class="btn" href="{{LINUX_APPIMAGE_URL}}">AppImage indir</a><a class="btn-2" href="{{LINUX_DEB_URL}}">.deb indir</a></div>
                <span class="hash-label">SHA-256 · AppImage</span>
                <code class="hash">{{LINUX_APPIMAGE_SHA}}</code>
                <span class="hash-label">SHA-256 · deb</span>
                <code class="hash">{{LINUX_DEB_SHA}}</code>
              </div>
            </div>
            <div class="note"><b>İmza ve doğrulama:</b> Paketler kod imzasıyla yayınlanmadı. Windows SmartScreen ve macOS Gatekeeper uyarıları normaldir; indirmeden önce SHA-256 özetini doğrulayın. Tüm platform paketleri {{VERSION}} kaynak derlemesindendir; {{VERSION}} birleşik dağıtım etiketidir.</div>
          </div>

          <div class="block reveal" id="sss">
            <p class="kicker">SSS</p>
            <h2 class="section-title">Sık sorulan sorular</h2>
            <details class="faq reveal"><summary>Ücretsiz mi?</summary><p>Evet, kişisel kullanım için ücretsizdir.</p></details>
            <details class="faq reveal"><summary>winget kurulu değilse ne olur?</summary><p>Kurulum exe’si winget’i algılar ve eksikse Microsoft’un resmi kaynağından sessizce kurar. Başarısız olursa uygulama Ayarlar → Gerekli bileşenler alanından yeniden deneyebilirsiniz.</p></details>
            <details class="faq reveal"><summary>Portable sürüm kurulum gerektirmez mi?</summary><p>Portable sürümü doğrudan çalıştırabilirsiniz; kurulum sürümü Başlat menüsüne kısayol ekler.</p></details>
            <details class="faq reveal"><summary>Neden “Windows korudu” diyor?</summary><p>Çünkü exe henüz dijital olarak imzalanmadı. SHA-256 özetini kontrol edip “Yine de çalıştır” diyebilirsiniz.</p></details>
            <details class="faq reveal"><summary>Yedek almak zorunlu mu?</summary><p>Evet. Yıkıcı işlemlerde yedek alınamazsa uygulama değişiklik yapmaz.</p></details>
            <details class="faq reveal"><summary>Kendi sağ tık menüsünü ekliyor mu?</summary><p>Hayır. Uygulama kendi Gezgin girdisini eklemez; yalnızca mevcut üçüncü taraf eklentileri açıp kapatır.</p></details>
            <details class="faq reveal"><summary>macOS ve Linux’ta hangi işlemler kullanılabilir?</summary><p>Salt-okunur çekirdek: yazılım envanteri, güncelleme taraması, kötü amaçlı yazılım denetimi, HOSTS/DNS ve sistem bütünlüğü. Windows’a özgü kayıt defteri, UAC, kabuk menüsü, hizmet ve sürücü sekmeleri gizlidir.</p></details>
            <details class="faq reveal"><summary>Kendini güncelleme hangi platformlarda var?</summary><p>Yalnızca Windows’ta. macOS ve Linux’ta self-update kapalıdır; yeni sürümü elle indirin. Kötü amaçlı yazılım taraması tüm platformlarda salt-okunurdur; yalnızca Windows’ta seçili dosyalar için onaylı karantina/silme kullanılabilir. İşlem sonlandırma ve kayıt yazma yapılmaz.</p></details>
          </div>
        </div>
      </b:includable>
    </b:widget>

    <b:widget id="Blog1" locked="false" title="Yazılar" type="Blog" version="2">
      <b:includable id="main">
        <div class="wrap"><div class="posts">
          <b:loop values="data:posts" var="post">
            <article class="post reveal">
              <h2 class="post-title"><a expr:href="data:post.url"><data:post.title/></a></h2>
              <div class="post-meta"><data:post.timestamp/></div>
              <div class="post-body"><data:post.body/></div>
            </article>
          </b:loop>
        </div></div>
      </b:includable>
    </b:widget>
  </b:section>

  <b:section class="sidebar" id="sidebar-right" showaddelement="yes"/>

  <b:section class="footer" id="footer" maxwidgets="1" showaddelement="no">
    <b:widget id="HTML1" locked="false" title="Alt bilgi" type="HTML" version="2">
      <b:includable id="main">
        <div class="footer-inner">
          <span>Pars Sistem Yöneticisi · Sürüm {{VERSION}} · Windows 10/11 x64 · macOS 13+ · Linux x64</span>
          <span><a href="https://github.com/pars-sistem-yonetici/pars-sistem-yoneticisi">Kaynak kod</a> · <a href="https://pars-sistem-yonetici.github.io/pars-sistem-yoneticisi/">Web sitesi</a> · <a href="https://github.com/pars-sistem-yonetici/pars-sistem-yoneticisi/releases">Tüm sürümler</a></span>
        </div>
      </b:includable>
    </b:widget>
  </b:section>

  <script type="text/javascript">//<![CDATA[
  (function () {
    var items = document.querySelectorAll('.reveal');
    function showAll() {
      for (var i = 0; i < items.length; i++) items[i].classList.add('is-visible');
    }
    if (!('IntersectionObserver' in window)) { showAll(); return; }
    var observer = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].isIntersecting) {
          entries[i].target.classList.add('is-visible');
          observer.unobserve(entries[i].target);
        }
      }
    }, { threshold: 0.08, rootMargin: '0px 0px -6% 0px' });
    for (var i = 0; i < items.length; i++) observer.observe(items[i]);
    window.setTimeout(showAll, 6000);
  })();
  //]]></script>
</body>
</html>
`;

let output = TEMPLATE.replace(/\{\{([A-Z0-9_]+)\}\}/g, (whole, key) => {
  if (!Object.prototype.hasOwnProperty.call(values, key)) {
    throw new Error(`Bilinmeyen yer tutucu: ${whole}`);
  }
  return values[key];
});

if (/\{\{[A-Z0-9_]+\}\}/.test(output)) {
  throw new Error('Yer tutucu kalmadi ama hala {{...}} var.');
}
if ((output.match(/<b:skin>/g) || []).length !== 1) {
  throw new Error('Blogger temasinda tam bir b:skin blogu bulunmali.');
}
for (const key of ['url', 'portableUrl', 'sha256', 'portableSha256']) {
  if (!manifest[key]) throw new Error(`Manifest alanı eksik: ${key}`);
}

for (const dir of ['docs', 'website']) {
  const targetDir = path.join(root, dir);
  if (!fs.existsSync(targetDir)) continue;
  fs.writeFileSync(path.join(targetDir, 'blogger-theme.xml'), output, 'utf8');
}

console.log(`Blogger temasi ${manifest.version} icin hazirlandi.`);
console.log(`  Kurulum : ${manifest.fileName} · ${megabytes(manifest.size)}`);
console.log(`  Portable: ${manifest.portableFileName} · ${megabytes(manifest.portableSize)}`);
console.log('  Cikti   : docs/blogger-theme.xml');
