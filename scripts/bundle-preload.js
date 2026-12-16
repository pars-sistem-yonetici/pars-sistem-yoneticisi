#!/usr/bin/env node
'use strict';

/**
 * preload'u tek dosyaya paketler. Sandbox'lı preload yalnızca `electron`
 * modülünü yükleyebildiği için yerel `shared/*` importları bundle edilmelidir.
 * tsc çıktısının üzerine yazar; electron harici kalır.
 */

const path = require('path');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');

esbuild.buildSync({
  entryPoints: [path.join(root, 'src', 'main', 'preload.ts')],
  outfile: path.join(root, 'dist-electron', 'main', 'preload.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['electron'],
  logLevel: 'warning',
});

console.log('preload tek dosyaya paketlendi.');
