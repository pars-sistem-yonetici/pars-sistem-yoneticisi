#!/usr/bin/env node
'use strict';

/**
 * Gerçek React arayüzünü Tauri penceresi için hazırlar:
 * derlenmiş dist/ kopyalanır, window.api adaptörü enjekte edilir.
 *
 * Kullanım:
 *   node prepare-real-ui.js <dist klasörü> <hedef klasör> <api-adapter.js>
 */

const fs = require('fs');
const path = require('path');

const [source, destination, adapter] = process.argv.slice(2);
if (!source || !destination || !adapter) {
  console.error('Kullanım: node prepare-real-ui.js <dist> <hedef> <api-adapter.js>');
  process.exit(1);
}
if (!fs.existsSync(path.join(source, 'index.html'))) {
  throw new Error(`Derlenmiş arayüz bulunamadı: ${source}`);
}

fs.rmSync(destination, { recursive: true, force: true });
fs.cpSync(source, destination, { recursive: true });
fs.copyFileSync(adapter, path.join(destination, 'api-adapter.js'));

const indexFile = path.join(destination, 'index.html');
let html = fs.readFileSync(indexFile, 'utf8');
if (!html.includes('api-adapter.js')) {
  html = html.replace('<script type="module"', '<script src="api-adapter.js"></script>\n    <script type="module"');
  fs.writeFileSync(indexFile, html, 'utf8');
}
console.log(`Gerçek arayüz hazır: ${destination}`);
