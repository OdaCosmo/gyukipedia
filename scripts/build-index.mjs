import fs from 'node:fs';
import path from 'node:path';
import matter from 'gray-matter';

export const ROOT_DIR = path.resolve(import.meta.dirname, '..');
export const ENTRIES_DIR = path.join(ROOT_DIR, 'entries');
export const OUTPUT_FILE = path.join(ROOT_DIR, 'public', 'data', 'index.json');

const WIKILINK_RE = /\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\]/g;

export function toHiragana(input) {
  return String(input || '').replace(/[\u30a1-\u30f6]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60)
  );
}

export function autoFillReading(title, reading) {
  const r = String(reading || '').trim();
  if (r) return r;
  return toHiragana(String(title || '').trim());
}

export function slugify(input) {
  const cleaned = String(input || '')
    .trim()
    .toLowerCase()
    .replace(/[\s/\\:?#[\]@!$&'()*+,;=]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (cleaned) return cleaned;
  return `term-${Date.now()}`;
}

export function extractWikilinks(text) {
  const links = [];
  const seen = new Set();
  if (!text) return links;
  WIKILINK_RE.lastIndex = 0;
  let match;
  while ((match = WIKILINK_RE.exec(text)) !== null) {
    const target = match[1].trim();
    if (target && !seen.has(target)) {
      seen.add(target);
      links.push(target);
    }
  }
  return links;
}

function stripWikilinkSyntax(raw) {
  const str = String(raw || '').trim();
  const m = str.match(/^\[\[([^\]|]+?)(?:\|[^\]]+?)?\]\]$/);
  return m ? m[1].trim() : str;
}

export function splitDefinitionAndExplanation(body) {
  const text = String(body || '').trim();
  if (!text) return { definition: '', explanation: '' };

  const lines = text.split(/\r?\n/);
  const defLines = [];
  const expLines = [];
  let section = 'preamble';

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '## 定義') {
      section = 'definition';
      continue;
    }
    if (trimmed === '## 解説' && section === 'definition') {
      section = 'explanation';
      continue;
    }
    if (trimmed.startsWith('## ') && section === 'definition') {
      section = 'explanation';
      expLines.push(line);
      continue;
    }
    if (section === 'definition') {
      defLines.push(line);
    } else if (section === 'explanation') {
      expLines.push(line);
    } else {
      defLines.push(line);
    }
  }

  return {
    definition: defLines.join('\n').trim(),
    explanation: expLines.join('\n').trim(),
  };
}

function extractSummary(definition, body) {
  const source = definition || body;
  const lines = source
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('>') && !l.startsWith('-'));
  const first = lines[0] || '';
  return first.replace(WIKILINK_RE, (_, target, alias) => alias || target).slice(0, 120);
}

export function buildIndexData() {
  if (!fs.existsSync(ENTRIES_DIR)) {
    fs.mkdirSync(ENTRIES_DIR, { recursive: true });
  }

  const files = fs
    .readdirSync(ENTRIES_DIR)
    .filter((f) => f.endsWith('.md'))
    .sort();

  const rawEntries = files.map((file) => {
    const fullPath = path.join(ENTRIES_DIR, file);
    const raw = fs.readFileSync(fullPath, 'utf-8');
    const parsed = matter(raw);
    const data = parsed.data || {};
    const slug = path.basename(file, '.md');
    const title = String(data.title || slug).trim();
    const reading = autoFillReading(title, data.reading);
    const aliases = Array.isArray(data.aliases)
      ? data.aliases.map((a) => String(a).trim()).filter(Boolean)
      : [];
    const tags = Array.isArray(data.tags)
      ? data.tags.map((t) => String(t).trim()).filter(Boolean)
      : [];
    const explicitRelated = Array.isArray(data.related)
      ? data.related.map(stripWikilinkSyntax).filter(Boolean)
      : [];
    const contributors = Array.isArray(data.contributors)
      ? data.contributors.map((c) => String(c).trim()).filter(Boolean)
      : [];
    const updatedAt = data.updated_at ? String(data.updated_at) : '2026-12-30';
    const body = parsed.content.trim();
    const { definition, explanation } = splitDefinitionAndExplanation(body);
    const inlineLinks = extractWikilinks(body);

    return {
      slug,
      fileName: file,
      title,
      reading,
      aliases,
      tags,
      explicitRelated,
      inlineLinks,
      contributors,
      updatedAt,
      definition,
      explanation,
      summary: extractSummary(definition, body),
      body,
      rawMarkdown: raw,
    };
  });

  // Lookup map: title / alias / slug (case-insensitive) -> entry slug
  const lookup = new Map();
  for (const e of rawEntries) {
    lookup.set(e.slug.toLowerCase(), e.slug);
    lookup.set(e.title.toLowerCase(), e.slug);
    for (const a of e.aliases) {
      lookup.set(a.toLowerCase(), e.slug);
    }
  }

  const bySlug = new Map(rawEntries.map((e) => [e.slug, e]));
  const backlinksMap = new Map(rawEntries.map((e) => [e.slug, []]));
  const ghostMap = new Map();
  const edges = [];
  const edgeDedup = new Set();
  const tagCounts = new Map();

  for (const entry of rawEntries) {
    for (const tag of entry.tags) {
      tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    }

    const resolvedLinks = [];
    const unresolvedLinks = [];
    const seenTargets = new Set();

    const combined = [
      ...entry.explicitRelated.map((t) => ({ target: t, kind: 'related' })),
      ...entry.inlineLinks.map((t) => ({ target: t, kind: 'wikilink' })),
    ];

    for (const item of combined) {
      const targetSlug = lookup.get(item.target.toLowerCase());
      if (targetSlug && targetSlug !== entry.slug) {
        if (!seenTargets.has(targetSlug)) {
          seenTargets.add(targetSlug);
          resolvedLinks.push(targetSlug);
          const targetEntry = bySlug.get(targetSlug);
          if (targetEntry) {
            backlinksMap.get(targetSlug).push({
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
        ghostMap.get(ghostId).referencedBy.add(entry.slug);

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

    entry.resolvedLinks = resolvedLinks;
    entry.unresolvedLinks = unresolvedLinks;
  }

  const entries = rawEntries.map((e) => {
    const backlinks = backlinksMap.get(e.slug) || [];
    const degree = new Set([
      ...e.resolvedLinks,
      ...e.unresolvedLinks.map((t) => `ghost:${t}`),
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
      resolvedLinks: e.resolvedLinks,
      unresolvedLinks: e.unresolvedLinks,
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

  const termNodes = entries.map((e) => ({
    id: e.slug,
    label: e.title,
    reading: e.reading,
    type: 'term',
    tags: e.tags,
    primaryTag: e.tags[0] || '',
    summary: e.summary,
    degree: e.degree,
  }));

  const ghostNodes = Array.from(ghostMap.values()).map((g) => ({
    id: g.id,
    label: g.title,
    reading: '',
    type: 'ghost',
    tags: [],
    primaryTag: '未登録',
    summary: `${g.referencedBy.size}件の単語から参照されています（クリックして新規登録）`,
    degree: g.referencedBy.size,
  }));

  const tagNodes = Array.from(tagCounts.entries()).map(([tag, count]) => ({
    id: `tag:${tag}`,
    label: `#${tag}`,
    reading: '',
    type: 'tag',
    tags: [tag],
    primaryTag: tag,
    summary: `タグ「${tag}」が付いた単語：${count}件`,
    degree: count,
  }));

  const tagEdges = [];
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
    generatedAt: new Date().toISOString(),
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

export function writeIndexFile() {
  const data = buildIndexData();
  fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(data, null, 2), 'utf-8');
  return data;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const data = writeIndexFile();
  console.log(
    `[gyukipedia] Built index: ${data.stats.totalEntries} entries, ${data.stats.totalLinks} links, ${data.stats.totalGhosts} unresolved, ${data.stats.totalTags} tags`
  );
}
