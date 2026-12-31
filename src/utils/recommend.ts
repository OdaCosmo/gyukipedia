import type { DictionaryEntry } from '../types';

export interface RelatedRecommendation {
  entry: DictionaryEntry;
  score: number;
  reason: string;
  kind: 'mention' | 'neighbor' | 'semantic' | 'tag' | 'popular';
}

interface RecommendDraftInput {
  title: string;
  definition: string;
  explanation: string;
  tags: string[];
  selectedRelated: string[];
  existingEntries: DictionaryEntry[];
  excludeSlug?: string;
}

const STOPWORDS = new Set([
  'こと', 'もの', 'ため', 'よう', 'それ', 'これ', 'あれ', 'ここ', 'そこ', 'どこ',
  'さん', 'ちゃん', 'くん', 'する', 'いる', 'ある', 'なる', 'できる', 'られる', 'れる',
  'ない', 'たい', 'ます', 'です', 'だっ', 'あっ', 'いう', 'という', 'といった', 'など',
  'また', 'または', 'および', 'あるいは', 'ただし', 'なお', '場合', '状態', '現象',
  '意味', '言葉', '用語', '表現', '人物', '人間', '自分', '相手', '他人', '世界',
  '定義', '解説', '関連', '背景', '用例', '補足', 'クラウン', '発狂', '辞典', '造語',
  'スラング', 'ネット', '界隈', '法則', '理論',
]);

interface ExtractedTokens {
  weights: Map<string, number>;
  display: Map<string, string>;
}

function normalizeText(text: string): string {
  return String(text || '')
    .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\]/g, (_, a: string, b?: string) => ` ${a} ${b || ''} `);
}

function extractTokens(rawText: string): ExtractedTokens {
  const norm = normalizeText(rawText);
  const weights = new Map<string, number>();
  const display = new Map<string, string>();

  const add = (rawTok: string, weight: number) => {
    const clean = rawTok.trim();
    const key = clean.toLowerCase();
    if (!key || key.length < 2 || STOPWORDS.has(key)) return;
    weights.set(key, (weights.get(key) || 0) + weight);
    if (!display.has(key) || (clean !== key && display.get(key) === key)) {
      display.set(key, clean);
    }
  };

  // Kanji runs, Katakana runs, ASCII alphanumeric runs
  const runs = norm.match(/[\u4e00-\u9faf々]{2,}|[\u30a1-\u30fc]{2,}|[A-Za-z0-9]{2,}/g) || [];
  for (const run of runs) {
    const isKanjiRun = /^[\u4e00-\u9faf々]+$/.test(run);
    const isKatakanaRun = /^[\u30a1-\u30fc]+$/.test(run);

    add(run, 2.2);

    // Slice longer kanji compounds into 2-char bigrams so e.g. 灘卒理三生 matches 灘卒 / 理三 / 東大
    if (isKanjiRun && run.length >= 3) {
      for (let i = 0; i <= run.length - 2; i++) {
        add(run.slice(i, i + 2), 1.0);
      }
    }

    // For katakana verb-like slang (e.g. ギュられる, アビトられる), stem is already captured by katakana run!
    // Avoid slicing arbitrary katakana runs into noisy 2-char prefixes like アン (アンロック vs アンティーク).
    if (isKatakanaRun && run.endsWith('ー') && run.length >= 3) {
      add(run.slice(0, -1), 0.6);
    }
  }

  return { weights, display };
}

export interface RelatedCorpusIndex {
  entries: DictionaryEntry[];
  docTokens: ExtractedTokens[];
  docNorms: number[];
  idf: Map<string, number>;
  byTitleLower: Map<string, DictionaryEntry>;
  neighborsBySlug: Map<string, Set<string>>;
}

export function buildRelatedCorpusIndex(entries: DictionaryEntry[]): RelatedCorpusIndex {
  const docTokens = entries.map((e) =>
    extractTokens([e.title, e.title, ...e.aliases, e.definition, e.explanation].join(' '))
  );

  const df = new Map<string, number>();
  for (const dt of docTokens) {
    for (const k of dt.weights.keys()) {
      df.set(k, (df.get(k) || 0) + 1);
    }
  }

  const N = Math.max(1, entries.length);
  const idf = new Map<string, number>();
  for (const [k, count] of df.entries()) {
    idf.set(k, Math.log((N + 1) / (count + 1)) + 0.5);
  }

  const docNorms = docTokens.map((dt) => {
    let sumSq = 0;
    for (const [k, w] of dt.weights.entries()) {
      const val = w * (idf.get(k) ?? 1);
      sumSq += val * val;
    }
    return Math.sqrt(sumSq) || 1;
  });

  const byTitleLower = new Map<string, DictionaryEntry>();
  const neighborsBySlug = new Map<string, Set<string>>();
  for (const e of entries) {
    byTitleLower.set(e.title.toLowerCase(), e);
    for (const alias of e.aliases) {
      if (!byTitleLower.has(alias.toLowerCase())) {
        byTitleLower.set(alias.toLowerCase(), e);
      }
    }
    const set = new Set<string>(e.resolvedLinks);
    for (const b of e.backlinks) {
      set.add(b.slug);
    }
    neighborsBySlug.set(e.slug, set);
  }

  return { entries, docTokens, docNorms, idf, byTitleLower, neighborsBySlug };
}

function getSlangKatakanaStem(title: string): string | null {
  const m = title.match(/^([\u30a1-\u30fc]{2,})(?:られる|れる|る|する|化|系|界隈|理論)$/);
  return m ? m[1] : null;
}

/**
 * Recommends related existing dictionary entries based on:
 * 1. Direct mentions (draft mentions entry title/alias/stem, or entry mentions draft title)
 * 2. 2-hop graph proximity to already-selected related terms
 * 3. TF-IDF lexical similarity across title + definition + explanation
 * 4. Shared tags (and title-pattern hint like 〇〇理論)
 */
export function recommendRelatedEntries(
  corpus: RelatedCorpusIndex,
  input: RecommendDraftInput,
  limit = 12
): RelatedRecommendation[] {
  const cleanTitle = input.title.trim();
  const titleLower = cleanTitle.toLowerCase();
  const fullDraftText = `${cleanTitle}\n${input.definition}\n${input.explanation}`.trim();
  const fullDraftLower = normalizeText(fullDraftText).toLowerCase();

  const selectedLower = new Set(input.selectedRelated.map((r) => r.trim().toLowerCase()));
  const selectedEntries: DictionaryEntry[] = [];
  for (const r of input.selectedRelated) {
    const found = corpus.byTitleLower.get(r.trim().toLowerCase());
    if (found) selectedEntries.push(found);
  }

  const hasDraftSignal =
    fullDraftText.length > 0 || input.tags.length > 0 || selectedEntries.length > 0;

  if (!hasDraftSignal) {
    // Fallback before user types anything: suggest well-connected hub entries (by link degree)
    return corpus.entries
      .filter((e) => e.slug !== input.excludeSlug && e.title.toLowerCase() !== titleLower && !selectedLower.has(e.title.toLowerCase()))
      .slice()
      .sort((a, b) => b.degree - a.degree || a.title.localeCompare(b.title, 'ja'))
      .slice(0, limit)
      .map((entry) => ({
        entry,
        score: entry.degree,
        reason: entry.degree > 0 ? `ハブ語・関連${entry.degree}件` : '登録語',
        kind: 'popular',
      }));
  }

  // Query TF-IDF vector (title weighted twice)
  const qTokens = extractTokens(`${cleanTitle} ${cleanTitle} ${input.definition} ${input.explanation}`);
  const N = Math.max(1, corpus.entries.length);
  const getIdf = (k: string) => corpus.idf.get(k) ?? Math.log(N + 1) + 0.5;

  let qNormSq = 0;
  for (const [k, w] of qTokens.weights.entries()) {
    const val = w * getIdf(k);
    qNormSq += val * val;
  }
  const qNorm = Math.sqrt(qNormSq) || 1;

  // Infer subtle tag hint if title ends with 理論
  const inferredTheoryHint = cleanTitle.endsWith('理論') && !input.tags.includes('〇〇理論');

  const scored: RelatedRecommendation[] = [];

  for (let i = 0; i < corpus.entries.length; i++) {
    const e = corpus.entries[i];
    if (e.slug === input.excludeSlug) continue;
    if (titleLower && e.title.toLowerCase() === titleLower) continue;
    if (selectedLower.has(e.title.toLowerCase())) continue;

    let score = 0;
    let primaryKind: RelatedRecommendation['kind'] = 'semantic';
    let primaryReason = '';

    // 1. Direct mention in draft text OR reverse mention in existing entry
    const matchedAlias = [e.title, ...e.aliases].find(
      (name) => name.length >= 2 && fullDraftLower.includes(name.toLowerCase())
    );
    const stem = !matchedAlias ? getSlangKatakanaStem(e.title) : null;
    const matchedStem = stem && fullDraftText.includes(stem) ? stem : null;
    const reverseMention =
      cleanTitle.length >= 2 &&
      (e.body.toLowerCase().includes(titleLower) ||
        e.unresolvedLinks.some((u) => u.toLowerCase() === titleLower));

    if (reverseMention) {
      score += 6.0;
      primaryKind = 'mention';
      primaryReason = 'この語に言及あり';
    } else if (matchedAlias) {
      score += 5.2;
      primaryKind = 'mention';
      primaryReason = `本文に「${matchedAlias}」`;
    } else if (matchedStem) {
      score += 4.3;
      primaryKind = 'mention';
      primaryReason = `本文に「${matchedStem}」`;
    }

    // 2. 2-hop graph neighbor of already-selected related terms
    const connectedVia: string[] = [];
    for (const sel of selectedEntries) {
      if (corpus.neighborsBySlug.get(sel.slug)?.has(e.slug)) {
        connectedVia.push(sel.title);
      }
    }
    if (connectedVia.length > 0) {
      score += 2.6 + (connectedVia.length - 1) * 1.4;
      if (!primaryReason) {
        primaryKind = 'neighbor';
        primaryReason = `「${connectedVia[0]}」と関連`;
      }
    }

    // 3. TF-IDF cosine similarity
    const dt = corpus.docTokens[i];
    let dot = 0;
    const shared: { key: string; label: string; contrib: number }[] = [];
    for (const [k, qv] of qTokens.weights.entries()) {
      const dv = dt.weights.get(k);
      if (!dv) continue;
      const w = getIdf(k);
      const contrib = qv * dv * w * w;
      dot += contrib;
      shared.push({
        key: k,
        label: qTokens.display.get(k) || dt.display.get(k) || k,
        contrib,
      });
    }
    const cos = dot / (qNorm * corpus.docNorms[i]);
    if (cos > 0.018) {
      score += cos * 12;
      shared.sort((a, b) => b.contrib - a.contrib);
      const topLabels: string[] = [];
      for (const s of shared) {
        if (topLabels.some((lbl) => lbl.toLowerCase().includes(s.key) || s.key.includes(lbl.toLowerCase()))) {
          continue;
        }
        topLabels.push(s.label);
        if (topLabels.length >= 2) break;
      }
      if (!primaryReason && topLabels.length > 0) {
        primaryKind = 'semantic';
        primaryReason = `「${topLabels.join('・')}」が共通`;
      }
    }

    // 4. Shared tags
    const sharedTags = input.tags.filter((t) => e.tags.includes(t));
    if (sharedTags.length > 0) {
      score += sharedTags.length * 1.15;
      if (!primaryReason) {
        primaryKind = 'tag';
        primaryReason = `同タグ: ${sharedTags[0]}`;
      }
    } else if (inferredTheoryHint && e.tags.includes('〇〇理論')) {
      score += 0.35;
      if (!primaryReason) {
        primaryKind = 'tag';
        primaryReason = '同じ〇〇理論';
      }
    }

    if (score >= 0.35) {
      // Gentle tie-breaker favoring well-connected hub entries
      const finalScore = score + Math.min(0.28, e.degree * 0.035);
      scored.push({
        entry: e,
        score: finalScore,
        reason: primaryReason || '内容が近い',
        kind: primaryKind,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || b.entry.degree - a.entry.degree);
  return scored.slice(0, limit);
}
