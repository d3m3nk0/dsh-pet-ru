#!/usr/bin/env node
// Regression test: patching a pnpm-linked package must not rewrite the store.
//
// pnpm hard-links store files into node_modules (especially with
// `nodeLinker: hoisted`), so a naive write would also change the shared store
// copy: every later install of that dsh-pet version would come out partly
// translated. The test fakes that layout — one "store" tree, one "plugin" tree
// whose files are hard links into it — applies the catalog, and asserts that
// not a single store byte changed.
//
// Usage: node tools/test-hardlinks.mjs <path-to-pristine-dsh-pet>
// Exit codes: 0 ok, 1 regression, 2 usage problem.

import { createHash } from 'node:crypto';
import { cpSync, existsSync, linkSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const APPLY = join(HERE, 'apply.mjs');

/** Files the patcher actually rewrites (mirror of TARGET_JS plus config). */
const PATCHED = ['lib/index.js', 'lib/client.js', 'lib/chat-panel.js', 'assets/config.jsonc'];

function walk(dir, base = dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, base));
    else out.push(relative(base, full));
  }
  return out;
}

function hash(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

const source = process.argv[2];
if (!source || !existsSync(join(source, 'package.json'))) {
  console.error('usage: node tools/test-hardlinks.mjs <path-to-pristine-dsh-pet>');
  process.exit(2);
}

const root = mkdtempSync(join(tmpdir(), 'dsh-pet-ru-link-'));
const store = join(root, 'store');
const plugin = join(root, 'plugin');
cpSync(source, store, { recursive: true });
cpSync(source, plugin, { recursive: true });

const targets = [...PATCHED, ...walk(join(plugin, 'runtime')).map((rel) => join('runtime', rel))];
let linked = 0;
for (const rel of targets) {
  const storeFile = join(store, rel);
  if (!existsSync(storeFile)) continue;
  const pluginFile = join(plugin, rel);
  rmSync(pluginFile);
  try {
    linkSync(storeFile, pluginFile);
    linked += 1;
  } catch {
    // Filesystem without hard links (or a foreign device): the layout cannot
    // be simulated, so there is nothing to regress.
    console.log(`skipped: hard links unavailable (${rel})`);
    rmSync(root, { recursive: true, force: true });
    process.exit(0);
  }
}

const before = new Map(targets.map((rel) => [rel, existsSync(join(store, rel)) ? hash(join(store, rel)) : null]));
const res = spawnSync(process.execPath, [APPLY, '--plugin', plugin, '--backup-dir', join(root, 'backup')], {
  encoding: 'utf8',
});
if (res.status !== 0) {
  console.error(res.stdout || '', res.stderr || '');
  console.error('apply failed');
  rmSync(root, { recursive: true, force: true });
  process.exit(1);
}

const changed = targets.filter((rel) => before.get(rel) !== null && hash(join(store, rel)) !== before.get(rel));
const translated = /[\u0400-\u04FF]/.test(readFileSync(join(plugin, 'lib/client.js'), 'utf8'));
const restoredTarget = statSync(join(plugin, 'lib/client.js'));
rmSync(root, { recursive: true, force: true });

if (changed.length) {
  console.error(`regression: ${changed.length} store file(s) were rewritten through hard links`);
  for (const rel of changed.slice(0, 5)) console.error(`  ${rel}`);
  process.exit(1);
}
if (!translated) {
  console.error('regression: plugin bundle was not translated');
  process.exit(1);
}
console.log(`ok: ${linked} hard-linked file(s), store untouched, plugin translated (${restoredTarget.size} bytes)`);
