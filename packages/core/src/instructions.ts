// Limited markdown subset for recipe instructions: paragraphs with single
// line breaks, **bold**, *italic*, ***bold italic***, [label](url) links,
// bare http(s):// and www. URLs, bulleted lists and numbered lists. Everything
// else renders literally; nothing is HTML. Links are limited to http/https.

export type InstructionInline =
  | { kind: 'text'; text: string }
  | { kind: 'lineBreak' }
  | { kind: 'link'; url: string; children: InstructionInline[] }
  | { kind: 'bold' | 'italic' | 'boldItalic'; children: InstructionInline[] };

export type InstructionBlock =
  | { kind: 'paragraph'; children: InstructionInline[] }
  | { kind: 'bulletList'; items: InstructionInline[][] }
  | { kind: 'numberedList'; items: InstructionInline[][] };

export const INSTRUCTIONS_MAX_CHARS = 8000;
export const INSTRUCTIONS_MAX_BYTES = 12000;
export const INSTRUCTIONS_COUNTER_AT = 7000;

const BLOCK_SPLIT = /\n[ \t]*\n+/;
const BULLET_MARKER = /^[-*] /;
const NUMBERED_MARKER = /^\d+\. /;
const LINE_ESCAPE = /^\\(?:[*\-]|\d+\.)/;
const CONTROL_CHARS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const LINK_MAX_LENGTH = 2048;
const BARE_URL_PATTERN = /^(https?:\/\/[^\s<>"'`*]+|www\.[^\s<>"'`*]+)/i;
const TRAILING_URL_PUNCTUATION = /[.,;:!?'"`]+$/;

export function normalizeInstructions(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function bulletContent(line: string): string | undefined {
  return BULLET_MARKER.test(line) ? line.slice(2) : undefined;
}

function numberedContent(line: string): string | undefined {
  return NUMBERED_MARKER.test(line) ? line.replace(NUMBERED_MARKER, '') : undefined;
}

function starRunLength(text: string, index: number): number {
  let length = 0;
  while (text[index + length] === '*') length += 1;
  return length;
}

/** Index of the next run of exactly `marker.length` stars, or -1. */
function findClosingMarker(text: string, from: number, marker: string): number {
  let index = from;
  while (index < text.length) {
    if (text[index] === '*') {
      const run = starRunLength(text, index);
      if (run === marker.length) return index;
      index += run;
      continue;
    }
    index += 1;
  }
  return -1;
}

/** Normalizes a link target to an absolute http(s) URL, or undefined when unsafe/invalid. */
function normalizeLinkUrl(raw: string): string | undefined {
  const url = raw.trim();
  if (!url || url.length > LINK_MAX_LENGTH || /[\s<>"'`]/.test(url)) return undefined;
  if (/^https?:\/\//i.test(url)) return url;
  if (/^www\./i.test(url)) return `https://${url}`;
  return undefined;
}

/** Strips sentence punctuation and unbalanced closing brackets from a bare URL match. */
function trimBareUrl(match: string): string {
  let url = match.replace(TRAILING_URL_PUNCTUATION, '');
  const unbalanced = (open: string, close: string) =>
    (url.split(close).length - 1) > (url.split(open).length - 1);
  while (url.endsWith(')') && unbalanced('(', ')')) url = url.slice(0, -1);
  while (url.endsWith(']') && unbalanced('[', ']')) url = url.slice(0, -1);
  while (url.endsWith('}') && unbalanced('{', '}')) url = url.slice(0, -1);
  return url;
}

/** Parses `[label](url)` starting at `start` (which must be '['). */
function parseLinkSyntax(text: string, start: number): { node: InstructionInline; end: number } | undefined {
  const labelEnd = text.indexOf('](', start + 1);
  if (labelEnd === -1) return undefined;
  const urlStart = labelEnd + 2;
  const urlEnd = text.indexOf(')', urlStart);
  if (urlEnd === -1) return undefined;
  const label = text.slice(start + 1, labelEnd);
  if (!label.trim()) return undefined;
  const url = normalizeLinkUrl(text.slice(urlStart, urlEnd));
  if (!url) return undefined;
  return {
    node: { kind: 'link', url, children: parseInline(label, false) },
    end: urlEnd + 1
  };
}

/** Matches a bare http(s):// or www. URL at `index`, respecting a word boundary. */
function matchBareUrlAt(text: string, index: number): { text: string; url: string } | undefined {
  if (index > 0 && /[A-Za-z0-9@]/.test(text[index - 1])) return undefined;
  const match = BARE_URL_PATTERN.exec(text.slice(index));
  if (!match) return undefined;
  const display = trimBareUrl(match[0]);
  const url = display ? normalizeLinkUrl(display) : undefined;
  return url ? { text: display, url } : undefined;
}

function parseInline(text: string, allowLinks = true): InstructionInline[] {
  const nodes: InstructionInline[] = [];
  let buffer = '';
  const flush = () => {
    if (buffer) {
      nodes.push({ kind: 'text', text: buffer });
      buffer = '';
    }
  };
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === '\\' && index + 1 < text.length && (text[index + 1] === '*' || text[index + 1] === '-')) {
      buffer += text[index + 1];
      index += 2;
      continue;
    }
    if (char === '\n') {
      flush();
      nodes.push({ kind: 'lineBreak' });
      index += 1;
      continue;
    }
    if (allowLinks && char === '[') {
      const link = parseLinkSyntax(text, index);
      if (link) {
        flush();
        nodes.push(link.node);
        index = link.end;
        continue;
      }
    }
    if (allowLinks && (char === 'h' || char === 'H' || char === 'w' || char === 'W')) {
      const bare = matchBareUrlAt(text, index);
      if (bare) {
        flush();
        nodes.push({ kind: 'link', url: bare.url, children: [{ kind: 'text', text: bare.text }] });
        index += bare.text.length;
        continue;
      }
    }
    if (char === '*') {
      const run = starRunLength(text, index);
      if (run >= 1 && run <= 3) {
        const marker = '*'.repeat(run);
        const close = findClosingMarker(text, index + run, marker);
        if (close !== -1) {
          flush();
          nodes.push({
            kind: run === 3 ? 'boldItalic' : run === 2 ? 'bold' : 'italic',
            children: parseInline(text.slice(index + run, close))
          });
          index = close + run;
          continue;
        }
      }
      buffer += '*'.repeat(run);
      index += run;
      continue;
    }
    buffer += char;
    index += 1;
  }
  flush();
  return nodes;
}

export function parseInstructions(source: string): InstructionBlock[] {
  const text = normalizeInstructions(source ?? '');
  if (!text.trim()) return [];
  const blocks: InstructionBlock[] = [];
  for (const chunk of text.split(BLOCK_SPLIT)) {
    const lines = chunk.split('\n');
    let index = 0;
    while (index < lines.length) {
      const line = lines[index];
      if (!line.trim()) {
        index += 1;
        continue;
      }
      const isBullet = bulletContent(line) !== undefined;
      const isNumbered = !isBullet && numberedContent(line) !== undefined;
      if (isBullet || isNumbered) {
        const kind = isBullet ? 'bulletList' as const : 'numberedList' as const;
        const items: InstructionInline[][] = [];
        const isItem = (candidate: string) =>
          kind === 'bulletList' ? bulletContent(candidate) !== undefined : numberedContent(candidate) !== undefined;
        while (index < lines.length && isItem(lines[index])) {
          const content = kind === 'bulletList' ? bulletContent(lines[index])! : numberedContent(lines[index])!;
          items.push(parseInline(content));
          index += 1;
        }
        blocks.push({ kind, items });
        continue;
      }
      const paragraphLines: string[] = [];
      while (
        index < lines.length
        && lines[index].trim()
        && bulletContent(lines[index]) === undefined
        && numberedContent(lines[index]) === undefined
      ) {
        paragraphLines.push(LINE_ESCAPE.test(lines[index]) ? lines[index].slice(1) : lines[index]);
        index += 1;
      }
      blocks.push({ kind: 'paragraph', children: parseInline(paragraphLines.join('\n')) });
    }
  }
  return blocks;
}

/** Returns an error message when instructions violate the size or character rules. */
export function instructionsError(source: string): string | undefined {
  const text = normalizeInstructions(source);
  if (CONTROL_CHARS.test(text)) {
    return 'Instructions contain unsupported control characters.';
  }
  const chars = Array.from(text).length;
  if (chars > INSTRUCTIONS_MAX_CHARS) {
    return `Instructions must be at most ${INSTRUCTIONS_MAX_CHARS.toLocaleString('en-US')} characters.`;
  }
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > INSTRUCTIONS_MAX_BYTES) {
    return `Instructions must be at most ${INSTRUCTIONS_MAX_BYTES.toLocaleString('en-US')} bytes.`;
  }
  return undefined;
}

export interface InstructionTextEdit {
  text: string;
  selectionStart: number;
  selectionEnd: number;
}

function clampSelection(text: string, start: number, end: number): [number, number] {
  const s = Math.max(0, Math.min(start, text.length));
  const e = Math.max(s, Math.min(end, text.length));
  return [s, e];
}

/** Wrap, unwrap, or insert bold/italic markers around the selection. */
export function toggleInlineMarker(
  source: string,
  selectionStart: number,
  selectionEnd: number,
  marker: '**' | '*'
): InstructionTextEdit {
  const text = normalizeInstructions(source);
  const [start, end] = clampSelection(text, selectionStart, selectionEnd);
  const size = marker.length;
  if (start === end) {
    const insert = marker + marker;
    const caret = start + size;
    return {
      text: text.slice(0, start) + insert + text.slice(end),
      selectionStart: caret,
      selectionEnd: caret
    };
  }
  const runBefore = /\*+$/.exec(text.slice(0, start))?.[0].length ?? 0;
  const runAfter = /^\*+/.exec(text.slice(end))?.[0].length ?? 0;
  const wrapped = size === 1
    ? runBefore === 1 && runAfter === 1
    : runBefore >= size && runAfter >= size;
  if (wrapped) {
    const nextStart = start - size;
    return {
      text: text.slice(0, nextStart) + text.slice(start, end) + text.slice(end + size),
      selectionStart: nextStart,
      selectionEnd: nextStart + (end - start)
    };
  }
  return {
    text: text.slice(0, start) + marker + text.slice(start, end) + marker + text.slice(end),
    selectionStart: start + size,
    selectionEnd: end + size
  };
}

const EDITOR_BULLET = /^[-*] /;
const EDITOR_NUMBERED = /^\d+\. /;

function lineStartAt(text: string, position: number): number {
  return text.lastIndexOf('\n', Math.max(0, position - 1)) + 1;
}

function lineEndAt(text: string, position: number): number {
  const index = text.indexOf('\n', position);
  return index === -1 ? text.length : index;
}

interface LineMap {
  oldStart: number;
  oldEnd: number;
  newStart: number;
  newEnd: number;
}

function mapPosition(position: number, maps: LineMap[], regionOldEnd: number, delta: number): number {
  if (position >= regionOldEnd) return position + delta;
  for (const map of maps) {
    if (position <= map.oldEnd) {
      return map.newStart + Math.min(position - map.oldStart, map.newEnd - map.newStart);
    }
  }
  return position + delta;
}

/**
 * Add, remove, or switch list markers on every line touched by the selection.
 * Numbered lists are renumbered from 1. Blank lines are left untouched.
 */
export function toggleListMarker(
  source: string,
  selectionStart: number,
  selectionEnd: number,
  kind: 'bullet' | 'numbered'
): InstructionTextEdit {
  const text = normalizeInstructions(source);
  const [start, end] = clampSelection(text, selectionStart, selectionEnd);
  const effectiveEnd = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const regionStart = lineStartAt(text, start);
  const regionEnd = lineEndAt(text, effectiveEnd);
  const lines = text.slice(regionStart, regionEnd).split('\n');
  const contentOf = (line: string): string =>
    line.replace(EDITOR_BULLET, '').replace(EDITOR_NUMBERED, '');
  const hasMarker = (line: string, target: 'bullet' | 'numbered'): boolean =>
    target === 'bullet' ? EDITOR_BULLET.test(line) : EDITOR_NUMBERED.test(line);
  const active = lines.filter((line) => line.trim() !== '');
  const remove = active.length > 0 && active.every((line) => hasMarker(line, kind));

  const newLines: string[] = [];
  const maps: LineMap[] = [];
  let number = 1;
  let oldOffset = regionStart;
  let newOffset = regionStart;
  for (const line of lines) {
    const oldLength = line.length;
    let next: string;
    if (line.trim() === '') {
      next = line;
    } else if (remove) {
      next = contentOf(line);
    } else {
      const content = contentOf(line);
      next = kind === 'bullet' ? `- ${content}` : `${number}. ${content}`;
      number += 1;
    }
    newLines.push(next);
    maps.push({
      oldStart: oldOffset,
      oldEnd: oldOffset + oldLength,
      newStart: newOffset,
      newEnd: newOffset + next.length
    });
    oldOffset += oldLength + 1;
    newOffset += next.length + 1;
  }

  const oldRegion = text.slice(regionStart, regionEnd);
  const newRegion = newLines.join('\n');
  const delta = newRegion.length - oldRegion.length;
  const nextText = text.slice(0, regionStart) + newRegion + text.slice(regionEnd);
  return {
    text: nextText,
    selectionStart: Math.min(mapPosition(start, maps, regionEnd, delta), nextText.length),
    selectionEnd: Math.min(mapPosition(end, maps, regionEnd, delta), nextText.length)
  };
}

/**
 * Enter key behavior inside the instructions editor. Returns the edit to apply,
 * or undefined when the caret is not on a list line (default newline).
 * On a non-empty list line it continues the list; on an empty list item it
 * removes the marker and ends the list.
 */
export function instructionsEnter(source: string, caretPosition: number): InstructionTextEdit | undefined {
  const text = normalizeInstructions(source);
  const caret = Math.max(0, Math.min(caretPosition, text.length));
  const start = lineStartAt(text, caret);
  const end = lineEndAt(text, caret);
  const line = text.slice(start, end);
  const match = /^([-*] |\d+\. )(.*)$/.exec(line);
  if (!match) return undefined;
  const marker = match[1];
  const content = match[2];
  if (!content.trim()) {
    return {
      text: text.slice(0, start) + text.slice(end),
      selectionStart: start,
      selectionEnd: start
    };
  }
  const nextMarker = /^\d/.test(marker) ? `${Number.parseInt(marker, 10) + 1}. ` : marker;
  const insertion = `\n${nextMarker}`;
  const nextCaret = caret + insertion.length;
  return {
    text: text.slice(0, caret) + insertion + text.slice(caret),
    selectionStart: nextCaret,
    selectionEnd: nextCaret
  };
}
