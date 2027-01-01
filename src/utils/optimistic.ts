import type {
  BacklinkItem,
  DictionaryEntry,
  GraphEdge,
  GraphNode,
  GyukipediaIndex,
  SubmitEntryPayload,
} from '../types';
import { toHiragana } from './romaji';

const STORAGE_KEY = 'gyukipedia:pending-entries:v1';
const OVERLAY_TTL_MS = 15 * 60 * 1000; // 15 minutes safety expiration
const WIKILINK_RE = /\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\]/g;

export interface PendingEntryOverlay {
  slug: string;
  fileName: string;
  title: string;
  reading: string;
  aliases: string[];
  tags: string[];
  explicitRelated: string[];
  contributors: string[];
  updatedAt: string;
  definition: string;
  explanation: string;
  body: string;
  rawMarkdown: string;
  submittedAt: number;
}

const normalizeLineEndings = (s: string): string => s.replace(/\r\n/g, '\n').trim();

const sameStringArray = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

function extractWikilinks(text: string): string[] {
  const links: string[] = [];
  const seen = new Set<string>();
  if (!text) return links;
  WIKILINK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WIKILINK_RE.exec(text)) !== null) {
    const target = match[1].trim();
    if (target && !seen.has(target)) {
      seen.add(target);
      links.push(target);
    }
  }
  return links;
}

function extractSummary(definition: string, body: string): string {
  const source = definition || body;
  const lines = source
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('>') && !l.startsWith('-'));
  const first = lines[0] || '';
  return first.replace(WIKILINK_RE, (_, target: string, alias?: string) => alias || target).slice(0, 120);
}

export function createPendingOverlay(
  slug: string,
  payload: SubmitEntryPayload
): PendingEntryOverlay {
  const title = payload.title.trim();
  const definition = payload.definition.trim();
  const explanation = payload.explanation.trim();
  const reading = payload.reading.trim() || toHiragana(title);
  const aliases = payload.aliases.map((s) => s.trim()).filter(Boolean).slice(0, 10);
  const tags = payload.tags.map((s) => s.trim()).filter(Boolean).slice(0, 8);
  const explicitRelated = payload.related.map((s) => s.trim()).filter(Boolean).slice(0, 15);
  const contributors = payload.contributors.map((s) => s.trim()).filter(Boolean).slice(0, 10);
  const updatedAt = new Date().toISOString().slice(0, 10);

  const body = [
    '## 定義',
    definition,
    ...(explanation ? ['', ...(explanation.startsWith('## ') ? [] : ['## 解説']), explanation] : []),
  ]
    .join('\n')
    .trim();

  const rawMarkdown = [
    '---',
    `title: ${JSON.stringify(title)}`,
    `reading: ${JSON.stringify(reading)}`,
    ...(aliases.length ? ['aliases:', ...aliases.map((a) => `  - ${JSON.stringify(a)}`)] : []),
    ...(tags.length ? ['tags:', ...tags.map((t) => `  - ${JSON.stringify(t)}`)] : []),
    ...(explicitRelated.length
      ? ['related:', ...explicitRelated.map((r) => `  - ${JSON.stringify(`[[${r}]]`)}`)]
      : []),
    ...(contributors.length
      ? ['contributors:', ...contributors.map((c) => `  - ${JSON.stringify(c)}`)]
      : []),
    `updated_at: ${JSON.stringify(updatedAt)}`,
    '---',
    '',
    body,
    '',
  ].join('\n');

  return {
    slug,
    fileName: `${slug}.md`,
    title,
    reading,
    aliases,
    tags,
    explicitRelated,
    contributors,
    updatedAt,
    definition,
    explanation,
    body,
    rawMarkdown,
    submittedAt: Date.now(),
  };
}

export function loadPendingOverlays(): PendingEntryOverlay[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter(
      (item): item is PendingEntryOverlay =>
        Boolean(item && typeof item.slug === 'string' && typeof item.title === 'string') &&
        typeof item.submittedAt === 'number' &&
        now - item.submittedAt < OVERLAY_TTL_MS
    );
  } catch {
    return [];
  }
}

function writePendingOverlays(overlays: PendingEntryOverlay[]): void {
  try {
    if (overlays.length === 0) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(overlays));
    }
  } catch {
    // Ignore storage quota / private-mode restrictions
  }
}

export function savePendingOverlay(overlay: PendingEntryOverlay): PendingEntryOverlay[] {
  const existing = loadPendingOverlays().filter((item) => item.slug !== overlay.slug);
  const next = [...existing, overlay];
  writePendingOverlays(next);
  return next;
}

export function isOverlayReflectedInIndex(
  overlay: PendingEntryOverlay,
  index: GyukipediaIndex
): boolean {
  const found = index.entries.find((e) => e.slug === overlay.slug);
  if (!found) return false;
  return (
    found.title === overlay.title &&
    found.reading === overlay.reading &&
    normalizeLineEndings(found.body) === normalizeLineEndings(overlay.body) &&
    sameStringArray(found.aliases, overlay.aliases) &&
    sameStringArray(found.tags, overlay.tags) &&
    sameStringArray(found.explicitRelated, overlay.explicitRelated)
  );
}

export function pruneDeployedOverlays(index: GyukipediaIndex): PendingEntryOverlay[] {
  const current = loadPendingOverlays();
  if (current.length === 0) return [];
  const remaining = current.filter((overlay) => !isOverlayReflectedInIndex(overlay, index));
  if (remaining.length !== current.length) {
    writePendingOverlays(remaining);
  }
  return remaining;
}

/**
 * Merges pending client-side submissions into a GyukipediaIndex and rebuilds
 * wikilinks, backlinks, tag counts, and graph nodes/edges identically to build-index.mjs.
 */
export function applyOverlaysToIndex(
  baseIndex: GyukipediaIndex,
  overlays: PendingEntryOverlay[]
): GyukipediaIndex {
  if (overlays.length === 0) return baseIndex;

  const overlayBySlug = new Map(overlays.map((o) => [o.slug, o]));
  const rawList: Array<{
    slug: string;
    fileName: string;
    title: string;
    reading: string;
    aliases: string[];
    tags: string[];
    explicitRelated: string[];
    inlineLinks: string[];
    contributors: string[];
    updatedAt: string;
    definition: string;
    explanation: string;
    summary: string;
    body: string;
    rawMarkdown: string;
  }> = [];

  for (const e of baseIndex.entries) {
    const ov = overlayBySlug.get(e.slug);
    if (ov) {
      rawList.push({
        slug: ov.slug,
        fileName: ov.fileName,
        title: ov.title,
        reading: ov.reading,
        aliases: ov.aliases,
        tags: ov.tags,
        explicitRelated: ov.explicitRelated,
        inlineLinks: extractWikilinks(ov.body),
        contributors: ov.contributors,
        updatedAt: ov.updatedAt,
        definition: ov.definition,
        explanation: ov.explanation,
        summary: extractSummary(ov.definition, ov.body),
        body: ov.body,
        rawMarkdown: ov.rawMarkdown,
      });
      overlayBySlug.delete(e.slug);
    } else {
      rawList.push({
        slug: e.slug,
        fileName: e.fileName,
        title: e.title,
        reading: e.reading,
        aliases: e.aliases,
        tags: e.tags,
        explicitRelated: e.explicitRelated,
        inlineLinks: extractWikilinks(e.body),
        contributors: e.contributors,
        updatedAt: e.updatedAt,
        definition: e.definition,
        explanation: e.explanation,
        summary: e.summary,
        body: e.body,
        rawMarkdown: e.rawMarkdown,
      });
    }
  }

  for (const ov of overlayBySlug.values()) {
    rawList.push({
      slug: ov.slug,
      fileName: ov.fileName,
      title: ov.title,
      reading: ov.reading,
      aliases: ov.aliases,
      tags: ov.tags,
      explicitRelated: ov.explicitRelated,
      inlineLinks: extractWikilinks(ov.body),
      contributors: ov.contributors,
      updatedAt: ov.updatedAt,
      definition: ov.definition,
      explanation: ov.explanation,
      summary: extractSummary(ov.definition, ov.body),
      body: ov.body,
      rawMarkdown: ov.rawMarkdown,
    });
  }

  rawList.sort((a, b) => a.fileName.localeCompare(b.fileName));

  const lookup = new Map<string, string>();
  for (const e of rawList) {
    lookup.set(e.slug.toLowerCase(), e.slug);
    lookup.set(e.title.toLowerCase(), e.slug);
    for (const a of e.aliases) {
      lookup.set(a.toLowerCase(), e.slug);
    }
  }

  const bySlug = new Map(rawList.map((e) => [e.slug, e]));
  const backlinksMap = new Map<string, BacklinkItem[]>(rawList.map((e) => [e.slug, []]));
  const ghostMap = new Map<string, { id: string; title: string; referencedBy: Set<string> }>();
  const edges: GraphEdge[] = [];
  const edgeDedup = new Set<string>();
  const tagCounts = new Map<string, number>();

  const resolvedMap = new Map<string, string[]>();
  const unresolvedMap = new Map<string, string[]>();

  for (const entry of rawList) {
    for (const tag of entry.tags) {
      tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    }

    const resolvedLinks: string[] = [];
    const unresolvedLinks: string[] = [];
    const seenTargets = new Set<string>();

    const combined: Array<{ target: string; kind: 'related' | 'wikilink' }> = [
      ...entry.explicitRelated.map((t) => ({ target: t, kind: 'related' as const })),
      ...entry.inlineLinks.map((t) => ({ target: t, kind: 'wikilink' as const })),
    ];

    for (const item of combined) {
      const targetSlug = lookup.get(item.target.toLowerCase());
      if (targetSlug && targetSlug !== entry.slug) {
        if (!seenTargets.has(targetSlug)) {
          seenTargets.add(targetSlug);
          resolvedLinks.push(targetSlug);
          if (bySlug.has(targetSlug)) {
            backlinksMap.get(targetSlug)!.push({
              slug: entry.slug,
              title: entry.title,
              tags: entry.tags,
              summary: entry.summary,
              kind: item.kind,
            });
          }
        }
        const pairKey = [entry.slug, targetSlug].sort().join('::');
        if (!edgeDedup.has(pairKey)) {
          edgeDedup.add(pairKey);
          edges.push({
            source: entry.slug,
            target: targetSlug,
            kind: item.kind,
          });
        }
      } else if (!targetSlug) {
        const ghostId = `ghost:${item.target}`;
        if (!unresolvedLinks.includes(item.target)) {
          unresolvedLinks.push(item.target);
        }
        if (!ghostMap.has(ghostId)) {
          ghostMap.set(ghostId, {
            id: ghostId,
            title: item.target,
            referencedBy: new Set(),
          });
        }
        ghostMap.get(ghostId)!.referencedBy.add(entry.slug);

        const pairKey = `${entry.slug}::${ghostId}`;
        if (!edgeDedup.has(pairKey)) {
          edgeDedup.add(pairKey);
          edges.push({
            source: entry.slug,
            target: ghostId,
            kind: 'unresolved',
          });
        }
      }
    }

    resolvedMap.set(entry.slug, resolvedLinks);
    unresolvedMap.set(entry.slug, unresolvedLinks);
  }

  const entries: DictionaryEntry[] = rawList.map((e) => {
    const resolvedLinks = resolvedMap.get(e.slug) || [];
    const unresolvedLinks = unresolvedMap.get(e.slug) || [];
    const backlinks = backlinksMap.get(e.slug) || [];
    const degree = new Set([
      ...resolvedLinks,
      ...unresolvedLinks.map((t) => `ghost:${t}`),
      ...backlinks.map((b) => b.slug),
    ]).size;

    return {
      slug: e.slug,
      fileName: e.fileName,
      title: e.title,
      reading: e.reading,
      aliases: e.aliases,
      tags: e.tags,
      explicitRelated: e.explicitRelated,
      resolvedLinks,
      unresolvedLinks,
      backlinks,
      degree,
      contributors: e.contributors,
      updatedAt: e.updatedAt,
      definition: e.definition,
      explanation: e.explanation,
      summary: e.summary,
      body: e.body,
      rawMarkdown: e.rawMarkdown,
    };
  });

  const termNodes: GraphNode[] = entries.map((e) => ({
    id: e.slug,
    label: e.title,
    reading: e.reading,
    type: 'term',
    tags: e.tags,
    primaryTag: e.tags[0] || '',
    summary: e.summary,
    degree: e.degree,
  }));

  const ghostNodes: GraphNode[] = Array.from(ghostMap.values()).map((g) => ({
    id: g.id,
    label: g.title,
    reading: '',
    type: 'ghost',
    tags: [],
    primaryTag: '未登録',
    summary: `${g.referencedBy.size}件の単語から参照されています（クリックして新規登録）`,
    degree: g.referencedBy.size,
  }));

  const tagNodes: GraphNode[] = Array.from(tagCounts.entries()).map(([tag, count]) => ({
    id: `tag:${tag}`,
    label: `#${tag}`,
    reading: '',
    type: 'tag',
    tags: [tag],
    primaryTag: tag,
    summary: `タグ「${tag}」が付いた単語：${count}件`,
    degree: count,
  }));

  const tagEdges: GraphEdge[] = [];
  for (const e of entries) {
    for (const tag of e.tags) {
      tagEdges.push({
        source: e.slug,
        target: `tag:${tag}`,
        kind: 'tag',
      });
    }
  }

  const tags = Array.from(tagCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ja'));

  return {
    generatedAt: baseIndex.generatedAt,
    stats: {
      totalEntries: entries.length,
      totalLinks: edges.filter((e) => e.kind !== 'unresolved').length,
      totalGhosts: ghostNodes.length,
      totalTags: tags.length,
    },
    tags,
    entries,
    graph: {
      nodes: [...termNodes, ...ghostNodes, ...tagNodes],
      edges: [...edges, ...tagEdges],
    },
  };
}
