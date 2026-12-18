#!/usr/bin/env node
// Regression test for the patched output of a real dsh-pet package.
//
// Why this exists: the first hand-written scanner treated `/regex/` and
// comments as strings, lost sync after a regex containing a backtick, and
// silently skipped ~100 lines of the new notes panel — `--check` reported
// success while the whole panel stayed Chinese. This test parses the patched
// bundles with the real parser and fails on ANY remaining Chinese string
// literal except the explicitly allowed functional data.
//
// Usage: node tools/test-translation.mjs <path-to-patched-dsh-pet>
// Exit codes: 0 ok, 1 regression, 2 usage problem.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CJK, dictRanges, lineAt, lineStarts, literalNodes } from './lib/scan.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Functional values that must stay in Chinese (see apply.mjs DATA_KEYS). */
const WIND_KEYS = [
  '无风', '软风', '轻风', '微风', '和风', '清风', '强风',
  '疾风', '大风', '烈风', '狂风', '暴风', '飓风',
];

/** UI strings that the old scanner missed and that must be Russian now. */
const EXPECTED = {
  'lib/client.js': [
    'Заметок пока нет',
    'Нажми ＋ в правом верхнем углу и запиши первую',
    'Нет подходящих заметок',
    'Попробуй другой запрос или верни фильтр «Все»',
    'В архиве пока нет заметок',
    'Сюда попадают архивные заметки',
    'Из задачи: ',
    'Задача без названия',
    'Открепить',
    'Закрепить',
    'Вернуть из архива',
    'В архив',
    'Просмотр',
    'Редактировать',
    '(Пока нет текста)',
    'Удалить?',
    'Нажми ещё раз, чтобы удалить',
    'Не привязывать',
    'Жирный',
    'Курсив',
    'Заголовок',
    'Список',
    'Цитата',
    'Код',
    'Ссылка',
    'Без задачи',
    'Инструмент «${toolName}»',
    'Список сервисов',
  ],
  'runtime/electron-helper/shared-core.js': [
    'Заметок пока нет',
    'Открепить',
    'Удалить?',
    'Инструмент «${toolName}»',
  ],
  'lib/index.js': [
    'Версия файла заметок ${version} выше, чем поддерживает эта версия (${NOTE_FILE_VERSION})',
    '[dsh-pet] Не удалось прочитать файл заметок, продолжаю с пустым списком: ${messageOf(error)}',
    'title должен быть строкой не длиннее ${NOTE_TITLE_MAX} символов',
    'todoId указывает на несуществующую задачу',
    'Такой заметки нет',
    'dsh-pet: не удалось прочитать или записать заметки',
  ],
  'runtime/electron-helper/main/tray.js': ['Локальная конфигурация'],
  'runtime/electron-helper/sprite/bubble.js': ['Заметки'],
  'runtime/electron-helper/sprite/menu.js': ['[dsh-pet] ошибка при открытии контекстного меню'],
};

const RUSSIAN_CHAT_PANEL = 'lib/chat-panel.js';

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

/** Chinese literals that are identifiers or protocol markers, never UI text. */
function allowed(raw) {
  if (WIND_KEYS.includes(raw)) return true;
  if (raw === '[动作:' || raw === '[图:') return true;
  if (raw.includes('[动作')) return true; // prompt text around the protocol marker
  if (raw.includes('ShangshouSoftCandy')) return true; // font family / @font-face
  if (raw.includes('font-family')) return true;
  if (raw.includes('幼圆')) return true; // YouYuan fallback in CSS font stacks
  if (raw.includes('上首软糖体')) return true; // bundled font asset file name
  return false;
}

const root = process.argv[2];
if (!root || !existsSync(join(root, 'package.json'))) {
  console.error('usage: node tools/test-translation.mjs <path-to-patched-dsh-pet>');
  process.exit(2);
}

const failures = [];

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const [major, minor, patch] = String(pkg.version).split('.').map(Number);
/** Notes panel, note store and the Beaufort lookup table arrived in 0.4.14. */
const hasNotesAndWind = major > 0 || minor > 4 || (minor === 4 && patch >= 14);

for (const rel of hasNotesAndWind ? Object.keys(EXPECTED) : []) {
  const file = join(root, rel);
  if (!existsSync(file)) {
    failures.push(`${rel}: file is missing`);
    continue;
  }
  const text = readFileSync(file, 'utf8');
  for (const wanted of EXPECTED[rel]) {
    if (!text.includes(wanted)) failures.push(`${rel}: expected Russian string not found: ${wanted}`);
  }
}

for (const rel of ['lib/index.js', ...(existsSync(join(root, RUSSIAN_CHAT_PANEL)) ? [RUSSIAN_CHAT_PANEL] : [])]) {
  const text = readFileSync(join(root, rel), 'utf8');
  for (const wanted of ['ShangshouSoftCandy']) {
    if (!text.includes(wanted)) failures.push(`${rel}: font identifier ${wanted} was damaged`);
  }
}

// Every remaining Chinese literal in the patched bundles must be allowed data.
const jsFiles = [
  'lib/index.js',
  'lib/client.js',
  'lib/chat-panel.js',
  ...walk(join(root, 'runtime')).map((file) => relative(root, file).split(sep).join('/')),
].filter((rel) => rel.endsWith('.js') && existsSync(join(root, rel)));

for (const rel of jsFiles) {
  const text = readFileSync(join(root, rel), 'utf8');
  const ranges = dictRanges(text);
  const starts = lineStarts(text);
  for (const node of literalNodes(text)) {
    const line = lineAt(starts, node.start);
    if (ranges.some(([lo, hi]) => line >= lo && line <= hi)) continue; // built-in locale dictionaries
    if (!CJK.test(node.body)) continue;
    if (allowed(node.body)) continue;
    const preview = node.body.length > 120 ? `${node.body.slice(0, 117)}...` : node.body;
    failures.push(`${rel}: untranslated Chinese literal remains: ${JSON.stringify(preview)}`);
  }
}

// The Beaufort wind names are lookup keys for the upstream weather API.
const index = readFileSync(join(root, 'lib/index.js'), 'utf8');
if (hasNotesAndWind) {
  if (!index.includes('WIND_LEVEL_BY_NAME')) failures.push('lib/index.js: WIND_LEVEL_BY_NAME lookup disappeared');
  for (const key of WIND_KEYS) {
    if (!new RegExp(`\\["${key}", \\d+\\]`).test(index)) failures.push(`lib/index.js: wind lookup key ${key} was translated or removed`);
  }
}

// The Russian voice list and config values are applied too.
for (const voice of ['ru-RU-SvetlanaNeural', 'ru-RU-DmitryNeural']) {
  if (!index.includes(voice)) failures.push(`lib/index.js: Russian voice ${voice} was not inserted`);
}
if (!pkg.description || !pkg.description.startsWith('Синяя толстая рыбка')) failures.push('package.json: description is not Russian');
const config = readFileSync(join(root, 'assets', 'config.jsonc'), 'utf8');
if (!config.includes('ru-RU-SvetlanaNeural')) failures.push('assets/config.jsonc: default voice is not Russian');
if (!config.includes('Ты — чиби-горничная')) failures.push('assets/config.jsonc: whisper prompt is not Russian');

if (failures.length) {
  console.error(`FAILED (${failures.length}):`);
  for (const failure of failures.slice(0, 40)) console.error(`  ${failure}`);
  if (failures.length > 40) console.error(`  ... and ${failures.length - 40} more`);
  process.exit(1);
}
console.log(`ok: ${jsFiles.length} bundles checked, Russian UI in place, only intentional Chinese data left`);
