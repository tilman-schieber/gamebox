#!/usr/bin/env node
/* Write the list of files the service worker caches (sw.js, between the
 * assets:start and assets:end markers): every file the site serves, without
 * tests, tools and dot-files. `--check` exits 1 if the list is out of date. */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SKIP_DIRS = new Set(['tools', 'node_modules']);
const SKIP_FILE = (f) => f.startsWith('.') || f.endsWith('.test.js') || f.endsWith('.md') || f === 'sw.js';

function walk(dir, rel = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;
    const r = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...walk(path.join(dir, entry.name), r));
    } else if (!SKIP_FILE(entry.name)) {
      out.push(r);
    }
  }
  return out;
}

function assets() {
  const files = walk(ROOT);
  // Directory URLs too, since links point at games/<id>/ rather than index.html.
  const dirs = files.filter((f) => f.endsWith('/index.html')).map((f) => f.slice(0, -'index.html'.length));
  return ['./', ...dirs.map((d) => `./${d}`), ...files.map((f) => `./${f}`)];
}

function render(list) {
  return list.map((a) => `  '${a}',`).join('\n');
}

const swPath = path.join(ROOT, 'sw.js');
const sw = fs.readFileSync(swPath, 'utf8');
const re = /( *\/\/ assets:start\n)[\s\S]*?( *\/\/ assets:end)/;
const next = sw.replace(re, `$1${render(assets())}\n$2`);

if (process.argv.includes('--check')) {
  if (next !== sw) { console.error('sw.js asset list is out of date: run node tools/update-sw.js'); process.exit(1); }
  console.log('sw.js asset list is up to date');
} else {
  fs.writeFileSync(swPath, next);
  console.log(`sw.js: ${assets().length} assets`);
}
