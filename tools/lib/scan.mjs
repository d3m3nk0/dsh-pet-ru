// JavaScript literal scanner shared by the patcher.
// Mirrors the reference implementation used to build the catalog: strings and
// template literals are visited, comments are skipped, escape sequences are
// preserved verbatim in `body`.

export const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/u;

export function* literals(text) {
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text[i];
    if (c === '/' && text.startsWith('//', i)) {
      const j = text.indexOf('\n', i);
      i = j === -1 ? n : j + 1;
      continue;
    }
    if (c === '/' && text.startsWith('/*', i)) {
      const j = text.indexOf('*/', i + 2);
      i = j === -1 ? n : j + 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      const start = i;
      i += 1;
      let body = '';
      let closed = false;
      while (i < n) {
        const ch = text[i];
        if (ch === '\\') {
          body += ch;
          body += i + 1 < n ? text[i + 1] : '';
          i += 2;
          continue;
        }
        if (ch === quote) {
          closed = true;
          i += 1;
          break;
        }
        if (ch === '\n' && quote !== '`') break;
        body += ch;
        i += 1;
      }
      if (closed) yield { start, end: i, quote, body };
      continue;
    }
    i += 1;
  }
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
