// JavaScript literal scanner shared by the patcher.
//
// The bundles are real programs, not plain text: they contain regex literals
// with quotes and backticks inside, template literals with nested templates,
// and comments full of CJK examples. A hand-written character scanner
// mis-reads those as string literals and silently desynchronises for the rest
// of the file (that is how the whole notes panel stayed Chinese). We therefore
// parse the bundle with Acorn (vendored, MIT, see ./vendor/LICENSE.acorn) and
// walk the AST: only actual string and template literal nodes are returned,
// with their exact source positions.

import { parse } from './vendor/acorn.mjs';

export const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/u;

/**
 * Parse a bundle. ESM bundles use `module`; runtime helper files are CommonJS
 * and occasionally need `script` syntax. Returns the AST or throws.
 */
function parseProgram(text) {
  let lastError;
  for (const sourceType of ['module', 'script']) {
    try {
      return parse(text, {
        ecmaVersion: 'latest',
        sourceType,
        allowHashBang: true,
        allowAwaitOutsideFunction: true,
        allowReturnOutsideFunction: true,
      });
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`cannot parse bundle: ${lastError instanceof Error ? lastError.message : lastError}`);
}

/**
 * Every actual string / template literal in source order, outermost first.
 *
 * Each node: { start, end, kind: 'string' | 'template', quote, body, staticText? }
 *   - `body` is the raw source between the delimiters, exactly as written.
 *     For templates it includes nested `${...}` expressions and any nested
 *     templates verbatim.
 *   - `staticText` (templates only) is the concatenation of the quasi chunks
 *     (the text outside `${...}`), used to tell real translatable text from
 *     templates that only contain CJK inside a nested expression.
 */
export function literalNodes(text) {
  const ast = parseProgram(text);
  const nodes = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'Literal') {
      if (typeof node.value === 'string') {
        const quote = text[node.start];
        nodes.push({
          start: node.start,
          end: node.end,
          kind: 'string',
          quote,
          body: text.slice(node.start + 1, node.end - 1),
        });
      }
      return;
    }
    if (node.type === 'TemplateLiteral') {
      nodes.push({
        start: node.start,
        end: node.end,
        kind: 'template',
        quote: '`',
        body: text.slice(node.start + 1, node.end - 1),
        staticText: node.quasis.map((quasi) => quasi.value.raw).join(''),
      });
      for (const expression of node.expressions) walk(expression);
      return;
    }
    for (const key of Object.keys(node)) {
      if (key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
      const value = node[key];
      if (Array.isArray(value)) {
        for (const child of value) if (child && typeof child.type === 'string') walk(child);
      } else if (value && typeof value.type === 'string') {
        walk(value);
      }
    }
  };
  walk(ast);
  nodes.sort((a, b) => a.start - b.start || b.end - a.end);
  return nodes;
}

/** Compatibility helper: yields every literal node in source order. */
export function* literals(text) {
  yield* literalNodes(text);
}

/** 1-based inclusive line ranges of the built-in locale dictionaries. */
export function dictRanges(text) {
  const lines = text.split('\n');
  const start = /^const (zh|en|ja|es|fr|de|pt|ru)\$?\d* = \{$/;
  const ranges = [];
  let i = 0;
  while (i < lines.length) {
    if (!start.test(lines[i])) {
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < lines.length && lines[j] !== '};') j += 1;
    ranges.push([i + 1, j + 1]);
    i = j + 1;
  }
  return ranges;
}

/** Char offsets at which each line of `text` starts. */
export function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

/** 1-based line number of a char offset. */
export function lineAt(starts, pos) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

const ESCAPES = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' };

/** Decode a JS string body (the text between the quotes) to real characters. */
export function decodeBody(raw) {
  let out = '';
  let i = 0;
  const n = raw.length;
  while (i < n) {
    const ch = raw[i];
    if (ch !== '\\' || i + 1 >= n) {
      out += ch;
      i += 1;
      continue;
    }
    const next = raw[i + 1];
    if (Object.prototype.hasOwnProperty.call(ESCAPES, next)) {
      out += ESCAPES[next];
      i += 2;
    } else if (next === 'u' && i + 5 < n) {
      out += String.fromCharCode(parseInt(raw.slice(i + 2, i + 6), 16));
      i += 6;
    } else if (next === 'x' && i + 3 < n) {
      out += String.fromCharCode(parseInt(raw.slice(i + 2, i + 4), 16));
      i += 4;
    } else if (next === "'" || next === '"' || next === '`' || next === '\\') {
      out += next;
      i += 2;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

/** Encode real text as a JS string body for the given quote character. */
export function encodeBody(text, quote) {
  let out = text.replaceAll('\\', '\\\\');
  out = out.replaceAll('\n', '\\n').replaceAll('\r', '\\r').replaceAll('\t', '\\t');
  if (quote === '`') return out.replaceAll('`', '\\`');
  return out.replaceAll(quote, '\\' + quote);
}

/** Text replacements applied to every Russian string before encoding. */
export function normalise(text) {
  return text
    .replaceAll('～', '~')
    .replaceAll('【', '[')
    .replaceAll('】', ']')
    .replaceAll('(空)', '(пусто)');
}
