// Patch one JavaScript bundle: translate literal bodies from the catalog.
import {
  CJK,
  decodeBody,
  dictRanges,
  encodeBody,
  lineAt,
  lineStarts,
  literalNodes,
  normalise,
} from './scan.mjs';

const SKIP_BODY = new Set(['[动作:', '[图:', '上首软糖体']);
const SKIP_FRAGMENT = ['font-family', 'ShangshouSoftCandy'];

function skipped(body) {
  return SKIP_BODY.has(body) || SKIP_FRAGMENT.some((fragment) => body.includes(fragment));
}

function insideAny(blocked, node) {
  return blocked.some((range) => node.start >= range.start && node.end <= range.end);
}

function realLiterals(text, ranges, starts) {
  const nodes = literalNodes(text);
  const result = [];
  for (const node of nodes) {
    const line = lineAt(starts, node.start);
    if (ranges.some(([lo, hi]) => line >= lo && line <= hi)) continue;
    result.push(node);
  }
  return result;
}

/**
 * @param {string} text
 * @param {Map<string, string>} mapping raw literal body -> Russian text
 * @returns {{ text: string, replaced: number, left: number, unknown: string[] }}
 */
export function translateBundle(text, mapping) {
  const ranges = dictRanges(text);
  const starts = lineStarts(text);
  const nodes = realLiterals(text, ranges, starts);
  const unknown = [];
  const chosen = [];
  /** Chosen literals and untranslatable outer templates: skip nested nodes. */
  const blocked = [];

  for (const node of nodes) {
    if (insideAny(blocked, node)) continue;
    if (!CJK.test(node.body) || skipped(node.body)) continue;
    const ru = mapping.get(node.body);
    if (ru !== undefined) {
      chosen.push({ ...node, ru });
      blocked.push(node);
      continue;
    }
    if (node.kind === 'template') {
      // A template with CJK only inside `${...}` is not a translatable string
      // by itself: let the scanner report/translate the nested literals.
      if (CJK.test(node.staticText)) {
        unknown.push(node.body);
        blocked.push(node);
      }
      continue;
    }
    unknown.push(node.body);
    blocked.push(node);
  }

  chosen.sort((a, b) => a.start - b.start);
  let out = '';
  let last = 0;
  let replaced = 0;
  for (const node of chosen) {
    out += text.slice(last, node.start + 1) + encodeBody(normalise(decodeBody(node.ru)), node.quote);
    last = node.end - 1;
    replaced += 1;
  }
  out += text.slice(last);

  const left = countCjkLiterals(out);
  return { text: out, replaced, left, unknown };
}

/** Literal bodies that are still Chinese outside the locale dictionaries. */
export function cjkLiterals(text) {
  const ranges = dictRanges(text);
  const starts = lineStarts(text);
  const nodes = realLiterals(text, ranges, starts);
  const result = [];
  const blocked = [];
  for (const node of nodes) {
    if (insideAny(blocked, node)) continue;
    if (!CJK.test(node.body)) continue;
    if (node.kind === 'template') {
      if (CJK.test(node.staticText)) {
        result.push(node.body);
        blocked.push(node);
      }
      // Static text is clean: any Chinese left is in a nested literal.
      continue;
    }
    result.push(node.body);
    blocked.push(node);
  }
  return result;
}

function countCjkLiterals(text) {
  return cjkLiterals(text).length;
}
