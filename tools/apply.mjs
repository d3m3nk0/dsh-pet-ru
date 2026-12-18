#!/usr/bin/env node
// dsh-pet-ru — Russian localization for the dsh-pet DeepSeek Harness plugin.
//
// Usage:
//   node tools/apply.mjs                 # patch the installed plugin in place
//   node tools/apply.mjs --check         # only report translation coverage
//   node tools/apply.mjs --dry-run       # show what would change, write nothing
//   node tools/apply.mjs --restore       # put the latest backup back
//   node tools/apply.mjs --plugin <dir>  # patch a specific package directory
//
// Exit codes: 0 ok, 1 check failed / patch incomplete, 2 usage or environment error.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CJK } from './lib/scan.mjs';
import { cjkLiterals, translateBundle } from './lib/patch.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const TARGET_JS = ['lib/index.js', 'lib/client.js', 'lib/chat-panel.js'];
// Functional data that must stay verbatim:
//  - `[动作:`, `[图:` are protocol markers parsed by the plugin;
//  - the font name is an asset identifier;
//  - the Beaufort wind names are lookup keys: the upstream weather API returns
//    them in Chinese (`wind_power: "微风"`), and src/host/uapi.ts maps them to
//    wind speed. Translating them would break wind parsing, they are not UI.
const DATA_KEYS = new Set([
  '无风', '软风', '轻风', '微风', '和风', '清风', '强风',
  '疾风', '大风', '烈风', '狂风', '暴风', '飓风',
]);
const SKIP_UNKNOWN = new Set(['[动作:', '[图:', '上首软糖体', ...DATA_KEYS]);
function parseArgs(argv) {
  const args = { mode: 'apply', plugin: null, backupDir: null, uiLocale: null, strict: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--check') args.mode = 'check';
    else if (a === '--dry-run') args.mode = 'dry-run';
    else if (a === '--restore') args.mode = 'restore';
    else if (a === '--strict') args.strict = true;
    else if (a === '--json') args.json = true;
    else if (a === '--plugin') args.plugin = argv[++i];
    else if (a === '--backup-dir') args.backupDir = argv[++i];
    else if (a === '--ui-locale') args.uiLocale = argv[++i];
    else if (a === '--help' || a === '-h') args.mode = 'help';
    else throw new Error(`unknown argument: ${a}`);
  }
  return args;
}

function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh');
}

function findPlugins() {
  const profiles = join(dshHome(), 'profiles');
  if (!existsSync(profiles)) return [];
  const found = [];
  for (const name of readdirSync(profiles)) {
    const candidate = join(profiles, name, 'node_modules', 'dsh-pet');
    if (existsSync(join(candidate, 'package.json'))) {
      found.push({ path: candidate, profile: join(profiles, name), mtime: statSync(candidate).mtimeMs });
    }
  }
  return found.sort((a, b) => b.mtime - a.mtime);
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function loadCatalog() {
  const strings = readJson(join(REPO, 'catalog', 'strings.json'));
  const overrides = readJson(join(REPO, 'catalog', 'overrides.json'));
  const mapping = new Map();
  for (const [zh, ru] of strings.entries) mapping.set(zh, ru);
  return { baseVersion: strings.baseVersion, mapping, overrides };
}

function jsTargets(plugin) {
  const list = TARGET_JS.filter((rel) => existsSync(join(plugin, rel)));
  const runtime = join(plugin, 'runtime');
  if (existsSync(runtime)) {
    for (const rel of walk(runtime)) if (rel.endsWith('.js')) list.push(join('runtime', rel).split(sep).join('/'));
  }
  return [...new Set(list)].sort();
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full).map((rel) => join(entry.name, rel)));
    else out.push(entry.name);
  }
  return out;
}

function checkSyntax(text, label) {
  const file = join(tmpdir(), `dsh-pet-ru-${process.pid}-${Math.random().toString(16).slice(2)}.mjs`);
  writeFileSync(file, text, 'utf8');
  const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  try {
    unlinkSync(file);
  } catch {
    /* ignore */
  }
  return res.status === 0 ? null : `${label}: ${(res.stderr || '').trim().split('\n').slice(0, 3).join(' ')}`;
}

function applyOverrides(text, overrides) {
  let out = text;
  for (const [oldText, newText] of overrides.js.literalReplacements) out = out.replaceAll(oldText, newText);
  for (const [oldText, newText] of overrides.js.placeholders) out = out.replaceAll(oldText, newText);
  for (const insertion of overrides.js.insertions) {
    if (out.includes(insertion.marker)) continue;
    out = out.replace(insertion.anchor, insertion.insert);
  }
  return out;
}

/**
 * Replace a plugin file without writing through a hard link.
 *
 * pnpm (and hoisted profiles in particular) hard-links store files into
 * `node_modules`: the plugin file and the store copy share one inode. A plain
 * write would therefore also rewrite the store copy, so every later install of
 * dsh-pet from that store would silently come out half-translated, and pnpm's
 * integrity check would have to repair it. Writing a temp file and swapping it
 * in gives the package an inode of its own and leaves the store pristine.
 */
function writeDetached(target, text) {
  const tmp = `${target}.dsh-pet-ru-${process.pid}.tmp`;
  writeFileSync(tmp, text, 'utf8');
  try {
    unlinkSync(target);
  } catch {
    /* target already gone: rename below still works */
  }
  renameSync(tmp, target);
}

function patchJsFile(rel, text, catalog, report) {
  const { text: translated, replaced, unknown } = translateBundle(text, catalog.mapping);
  const out = applyOverrides(translated, catalog.overrides);
  const left = cjkLiterals(out).filter((body) => !SKIP_UNKNOWN.has(body));
  const real = unknown.filter((body) => !SKIP_UNKNOWN.has(body));
  report.push({ file: rel, replaced, left, unknown: real });
  return out;
}

function patchConfig(text, overrides, report) {
  const out = { text, missing: [], memes: 0 };
  for (const [oldText, newText] of overrides.config.replacements) {
    if (!text.includes(oldText)) {
      out.missing.push(oldText.slice(0, 48));
      continue;
    }
    out.text = out.text.replaceAll(oldText, newText);
  }
  for (const [zh, ru] of Object.entries(overrides.config.memes)) {
    const pattern = new RegExp(`("${escapeRe(zh)}"\\s*:\\s*")[^"]*(")`);
    if (pattern.test(out.text)) {
      out.text = out.text.replace(pattern, (_, a, b) => a + ru + b);
      out.memes += 1;
    }
  }
  report.push({ file: 'assets/config.jsonc', replaced: out.memes, left: cjkLiteralsInText(out.text), unknown: [] });
  return out;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// config.jsonc is not JavaScript; count remaining CJK characters in values only.
function cjkLiteralsInText(text) {
  const values = text.match(/"[^"\n]*[\u3400-\u4dbf\u4e00-\u9fff][^"\n]*"/gu) || [];
  return values.filter((v) => !v.includes('ShangshouSoftCandy'));
}

function patchPackage(text, overrides) {
  const pkg = JSON.parse(text);
  pkg.description = overrides.packageDescription;
  return JSON.stringify(pkg, null, 2) + '\n';
}

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.mode === 'help') return printHelp();

  const plugin = args.plugin ? resolve(expandHome(args.plugin)) : findPlugins()[0]?.path;
  if (!plugin) {
    console.error('dsh-pet not found. Install it first (plugin manager) or pass --plugin <path>.');
    return 2;
  }
  if (!existsSync(join(plugin, 'package.json'))) {
    console.error(`not a dsh-pet package: ${plugin}`);
    return 2;
  }
  const pkg = readJson(join(plugin, 'package.json'));
  const catalog = loadCatalog();

  if (args.mode === 'restore') return restore(args, plugin);

  const files = jsTargets(plugin);
  if (!files.length) {
    console.error(`no JavaScript bundles found in ${plugin}`);
    return 2;
  }

  const report = [];
  const outputs = new Map();
  for (const rel of files) {
    const text = readFileSync(join(plugin, rel), 'utf8');
    outputs.set(rel, patchJsFile(rel, text, catalog, report));
  }
  const configPath = join(plugin, 'assets', 'config.jsonc');
  let config = null;
  if (existsSync(configPath)) {
    config = patchConfig(readFileSync(configPath, 'utf8'), catalog.overrides, report);
    outputs.set('assets/config.jsonc', config.text);
  }
  const pkgPath = join(plugin, 'package.json');
  outputs.set('package.json', patchPackage(readFileSync(pkgPath, 'utf8'), catalog.overrides));

  const totalReplaced = report.reduce((n, r) => n + r.replaced, 0);
  const totalLeft = report.reduce((n, r) => n + r.left.length, 0);
  const unknowns = report.flatMap((r) => r.unknown.map((u) => ({ file: r.file, body: u })));

  if (args.json) {
    console.log(JSON.stringify({ plugin, version: pkg.version, baseVersion: catalog.baseVersion, totalReplaced, totalLeft, unknowns }, null, 2));
    return args.mode === 'check' && unknowns.length ? 1 : 0;
  }

  console.log(`plugin:   ${plugin}`);
  console.log(`version:  dsh-pet ${pkg.version} (catalog built for ${catalog.baseVersion})`);
  for (const r of report) {
    const suffix = r.unknown.length ? `, ${r.unknown.length} untranslated` : '';
    console.log(`  ${String(r.replaced).padStart(4)} replaced  ${String(r.left.length).padStart(3)} chinese left${suffix}  ${r.file}`);
  }

  if (args.mode === 'check') {
    if (unknowns.length) {
      console.log(`\n${unknowns.length} string(s) have no Russian translation yet — this version is newer than the catalog.`);
      for (const u of unknowns.slice(0, 12)) console.log(`  ${u.file}: ${truncate(u.body, 90)}`);
      return 1;
    }
    return 0;
  }

  if (args.mode === 'apply') {
    const problems = [];
    for (const [rel, text] of outputs) {
      if (rel.endsWith('.js')) {
        const problem = checkSyntax(text, rel);
        if (problem) problems.push(problem);
      }
    }
    if (config?.missing.length) console.log(`\nnote: ${config.missing.length} config anchor(s) not found (new config layout?)`);
    if (problems.length) {
      for (const p of problems) console.error(p);
      return 1;
    }
    const backup = args.backupDir
      ? resolve(expandHome(args.backupDir))
      : join(homedir(), '.dsh', 'dsh-pet-ru', 'backups', timestamp());
    let changed = 0;
    for (const [rel, text] of outputs) {
      const target = join(plugin, rel);
      const current = readFileSync(target, 'utf8');
      if (current === text) continue;
      const saved = join(backup, rel);
      mkdirSync(dirname(saved), { recursive: true });
      copyFileSync(target, saved);
      writeDetached(target, text);
      changed += 1;
    }
    mkdirSync(backup, { recursive: true });
    writeFileSync(
      join(backup, 'manifest.json'),
      JSON.stringify({ plugin, version: pkg.version, files: [...outputs.keys()], at: new Date().toISOString() }, null, 2),
    );
    console.log(`\n${changed ? `${changed} file(s) patched` : 'already up to date'} — total ${totalReplaced} strings translated`);
    console.log(`backup: ${backup}`);

    if (args.uiLocale) {
      const profile = dirname(dirname(plugin));
      const result = switchLocale(profile, args.uiLocale, backup);
      console.log(result);
    }
    console.log('\nRestart DSH (or toggle the dsh-pet plugin off/on) to apply the translation.');
    return 0;
  }

  console.log(`\n(dry run) ${totalReplaced} strings would be translated, ${totalLeft} left in Chinese.`);
  return 0;
}

function switchLocale(profileDir, locale, backup) {
  const file = join(profileDir, 'cordis.patch.yml');
  if (!existsSync(file)) return `locale: ${file} not found, skipped`;
  const text = readFileSync(file, 'utf8');
  const wanted = `preference: ${locale}`;
  if (text.includes(wanted)) return `locale: already ${locale}`;
  const next = text.replace(/preference:\s*\w+/, wanted);
  if (next === text) return 'locale: preference line not found, set it manually';
  mkdirSync(backup, { recursive: true });
  copyFileSync(file, join(backup, 'cordis.patch.yml'));
  writeFileSync(file, next, 'utf8');
  return `locale: switched to ${locale}`;
}

function restore(args, plugin) {
  const root = args.backupDir
    ? resolve(expandHome(args.backupDir))
    : join(homedir(), '.dsh', 'dsh-pet-ru', 'backups');
  if (!existsSync(root)) {
    console.error(`no backups in ${root}`);
    return 2;
  }
  const latest = pickBackup(root);
  if (!latest) {
    console.error(`no backups in ${root}`);
    return 2;
  }
  let restored = 0;
  for (const rel of walk(latest)) {
    if (rel === 'manifest.json') continue;
    const target = join(plugin, rel);
    writeDetached(target, readFileSync(join(latest, rel), 'utf8'));
    restored += 1;
  }
  console.log(`restored ${restored} file(s) from ${latest}`);
  console.log('Restart DSH (or toggle the dsh-pet plugin off/on) to apply.');
  return 0;
}

/** Newest backup: either the directory itself or its newest timestamped child. */
function pickBackup(root) {
  if (existsSync(join(root, 'manifest.json'))) return root;
  const dirs = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const candidates = dirs.filter((d) => existsSync(join(root, d, 'manifest.json')));
  const name = (candidates.length ? candidates : dirs).pop();
  return name ? join(root, name) : null;
}

function truncate(text, n) {
  return text.length > n ? `${text.slice(0, n)}…` : text;
}

function expandHome(p) {
  return p.startsWith('~') ? join(homedir(), p.slice(1)) : p;
}

function printHelp() {
  console.log(`dsh-pet-ru — Russian localization for dsh-pet

  node tools/apply.mjs               patch the installed plugin in place
  node tools/apply.mjs --check       report translation coverage (exit 1 on new strings)
  node tools/apply.mjs --dry-run     show the summary, write nothing
  node tools/apply.mjs --restore     restore the newest backup

Options:
  --plugin <dir>      package directory (default: auto-detect in ${join(dshHome(), 'profiles')})
  --backup-dir <dir>  where backups go (default: ~/.dsh/dsh-pet-ru/backups/<timestamp>)
  --ui-locale <code>  also switch the DSH interface language (e.g. ru)
  --json              machine-readable summary
`);
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(`error: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 2;
}
