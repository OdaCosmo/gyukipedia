import type { DictionaryEntry } from '../types';

export interface InlineToken {
  type: 'text' | 'wikilink' | 'bold' | 'code';
  content: string;
  target?: string;
}

export interface MarkdownBlock {
  type: 'h2' | 'h3' | 'quote' | 'list' | 'paragraph';
  text?: string;
  items?: string[];
}

export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.split(/\r?\n/);
  const blocks: MarkdownBlock[] = [];
  let paragraphBuf: string[] = [];
  let listBuf: string[] = [];
  let quoteBuf: string[] = [];

  const flushParagraph = () => {
    if (paragraphBuf.length > 0) {
      blocks.push({ type: 'paragraph', text: paragraphBuf.join('\n') });
      paragraphBuf = [];
    }
  };
  const flushList = () => {
    if (listBuf.length > 0) {
      blocks.push({ type: 'list', items: [...listBuf] });
      listBuf = [];
    }
  };
  const flushQuote = () => {
    if (quoteBuf.length > 0) {
      blocks.push({ type: 'quote', text: quoteBuf.join('\n') });
      quoteBuf = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();

    if (!trimmed) {
      flushParagraph();
      flushList();
      flushQuote();
      continue;
    }

    if (trimmed.startsWith('### ')) {
      flushParagraph();
      flushList();
      flushQuote();
      blocks.push({ type: 'h3', text: trimmed.slice(4).trim() });
    } else if (trimmed.startsWith('## ')) {
      flushParagraph();
      flushList();
      flushQuote();
      blocks.push({ type: 'h2', text: trimmed.slice(3).trim() });
    } else if (trimmed.startsWith('> ')) {
      flushParagraph();
      flushList();
      quoteBuf.push(trimmed.slice(2).trim());
    } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      flushParagraph();
      flushQuote();
      listBuf.push(trimmed.slice(2).trim());
    } else {
      flushList();
      flushQuote();
      paragraphBuf.push(trimmed);
    }
  }

  flushParagraph();
  flushList();
  flushQuote();

  return blocks;
}

const INLINE_RE = /(\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\]|\*\*([^*]+?)\*\*|`([^`]+?)`)/g;

export function tokenizeInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  INLINE_RE.lastIndex = 0;
  while ((match = INLINE_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', content: text.slice(lastIndex, match.index) });
    }
    if (match[2]) {
      tokens.push({
        type: 'wikilink',
        target: match[2].trim(),
        content: (match[3] || match[2]).trim(),
      });
    } else if (match[4]) {
      tokens.push({ type: 'bold', content: match[4] });
    } else if (match[5]) {
      tokens.push({ type: 'code', content: match[5] });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: 'text', content: text.slice(lastIndex) });
  }
  return tokens;
}

export function buildEntryLookup(entries: DictionaryEntry[]): Map<string, DictionaryEntry> {
  const map = new Map<string, DictionaryEntry>();
  for (const e of entries) {
    map.set(e.slug.toLowerCase(), e);
    map.set(e.title.toLowerCase(), e);
    for (const alias of e.aliases) {
      map.set(alias.toLowerCase(), e);
    }
  }
  return map;
}

/**
 * Detect existing dictionary terms mentioned in plain text (not yet wrapped in [[...]])
 */
export function detectUnlinkedMentions(
  body: string,
  entries: DictionaryEntry[],
  selfTitle?: string
): DictionaryEntry[] {
  if (!body.trim()) return [];
  const stripped = body.replace(/\[\[[^\]]+\]\]/g, ' ');
  const found: DictionaryEntry[] = [];
  const seen = new Set<string>();
  const selfLower = (selfTitle || '').trim().toLowerCase();

  for (const entry of entries) {
    if (entry.title.toLowerCase() === selfLower) continue;
    if (entry.title.length < 2) continue;
    if (stripped.includes(entry.title) && !seen.has(entry.slug)) {
      seen.add(entry.slug);
      found.push(entry);
    }
  }
  return found;
}
