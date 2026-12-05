// Patch one JavaScript bundle: translate literal bodies from the catalog.
import { CJK, decodeBody, dictRanges, encodeBody, literals, normalise } from './scan.mjs';

const SKIP_BODY = new Set(['[动作:', '[图:', '上首软糖体']);
const SKIP_FRAGMENT = ['font-family', 'ShangshouSoftCandy'];

/**
 * @param {string} text
 * @param {Map<string, string>} mapping raw literal body -> Russian text
 * @returns {{ text: string, replaced: number, left: number, unknown: string[] }}
 */
export function translateBundle(text, mapping) {
  const ranges = dictRanges(text);
  const inDict = (line) => ranges.some(([lo, hi]) => line >= lo && line <= hi);
  const unknown = [];
  let replaced = 0;
  let out = '';
  let last = 0;
  let line = 1;
  let cursor = 0;

  for (const { start, end, quote, body } of literals(text)) {
    line += countNewlines(text, cursor, start);
    cursor = start;
    if (inDict(line)) continue;
    if (SKIP_BODY.has(body) || SKIP_FRAGMENT.some((f) => body.includes(f))) continue;
    const ru = mapping.get(body);
    if (ru === undefined) {
      if (CJK.test(body)) unknown.push(body);
      continue;
    }
    out += text.slice(last, start + 1) + encodeBody(normalise(decodeBody(ru)), quote);
    last = end - 1;
    replaced += 1;
  }
  out += text.slice(last);

  const left = countCjkLiterals(out);
  return { text: out, replaced, left, unknown };
}

function countNewlines(text, from, to) {
  let n = 0;
  for (let i = from; i < to; i += 1) if (text.charCodeAt(i) === 10) n += 1;
  return n;
}

/** Literal bodies that are still Chinese outside the locale dictionaries. */
export function cjkLiterals(text) {
  const ranges = dictRanges(text);
  const result = [];
  let line = 1;
  let cursor = 0;
  for (const { start, body } of literals(text)) {
    line += countNewlines(text, cursor, start);
    cursor = start;
    const inDict = ranges.some(([lo, hi]) => line >= lo && line <= hi);
    if (!inDict && CJK.test(body)) result.push(body);
  }
  return result;
}

function countCjkLiterals(text) {
  return cjkLiterals(text).length;
}
