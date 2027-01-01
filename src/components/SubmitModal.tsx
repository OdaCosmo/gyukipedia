import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Eye, Plus, Search, Sparkles, Wand2, X } from 'lucide-react';
import type { DictionaryEntry, GyukipediaIndex, SubmitEntryPayload } from '../types';
import { detectUnlinkedMentions } from '../utils/markdown';
import { hasKanji, toHiragana, toRomajiReading } from '../utils/romaji';
import { preloadReadingTokenizer, resolveRomajiReading } from '../utils/reading';
import { buildRelatedCorpusIndex, recommendRelatedEntries } from '../utils/recommend';
import { getTagStyle } from '../utils/tags';

interface SubmitModalProps {
  existingEntries: DictionaryEntry[];
  existingTags: string[];
  initialEntry?: DictionaryEntry | null;
  initialTitle?: string;
  onClose: () => void;
  onSaved: (
    newIndex: GyukipediaIndex | null,
    savedSlug: string,
    info: string,
    submittedPayload?: SubmitEntryPayload
  ) => void;
}

const DEFAULT_TAG_SUGGESTIONS = [
  'スラング・文化',
  '学歴・受験',
  '資格',
  'キャリア・資産',
  '恋愛・人間関係',
  '〇〇理論',
  'AI・終末論',
];

export const SubmitModal: React.FC<SubmitModalProps> = ({
  existingEntries,
  existingTags,
  initialEntry,
  initialTitle = '',
  onClose,
  onSaved,
}) => {
  const isEdit = Boolean(initialEntry);

  const [title, setTitle] = useState(initialEntry?.title || initialTitle);
  const [definition, setDefinition] = useState(initialEntry?.definition || '');
  const [explanation, setExplanation] = useState(initialEntry?.explanation || '');
  const [reading, setReading] = useState(
    initialEntry
      ? initialEntry.reading
      : initialTitle && !hasKanji(initialTitle)
        ? toRomajiReading(initialTitle)
        : ''
  );
  const [convertingReading, setConvertingReading] = useState(false);
  const readingManuallyEditedRef = useRef(Boolean(initialEntry?.reading));
  const imeReadingRef = useRef('');
  const imeTitleSnapshotRef = useRef('');
  const lastCompKanaRef = useRef('');
  const [aliasesText, setAliasesText] = useState((initialEntry?.aliases || []).join(', '));
  const [tags, setTags] = useState<string[]>(initialEntry?.tags || []);
  const [customTag, setCustomTag] = useState('');
  const [related, setRelated] = useState<string[]>(initialEntry?.explicitRelated || []);
  const [relatedQuery, setRelatedQuery] = useState('');
  const [browseTag, setBrowseTag] = useState<string | null>(null);
  const [showAllRecs, setShowAllRecs] = useState(false);
  const [showAllBrowse, setShowAllBrowse] = useState(false);
  const [contributor, setContributor] = useState('');

  // Keep optional fields collapsed on new entry to minimize cognitive load
  const [showOptional, setShowOptional] = useState(isEdit);
  const [showPreview, setShowPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const allTagOptions = useMemo(() => {
    const set = new Set([...DEFAULT_TAG_SUGGESTIONS, ...existingTags, ...tags]);
    return Array.from(set);
  }, [existingTags, tags]);

  const relatedCorpus = useMemo(
    () => buildRelatedCorpusIndex(existingEntries),
    [existingEntries]
  );

  const hasDraftSignalForRelated = Boolean(
    title.trim() || definition.trim() || explanation.trim() || tags.length > 0 || related.length > 0
  );

  const recommendedRelated = useMemo(
    () =>
      recommendRelatedEntries(
        relatedCorpus,
        {
          title,
          definition,
          explanation,
          tags,
          selectedRelated: related,
          existingEntries,
          excludeSlug: initialEntry?.slug,
        },
        12
      ),
    [relatedCorpus, title, definition, explanation, tags, related, existingEntries, initialEntry?.slug]
  );

  const filteredBrowseEntries = useMemo(() => {
    const q = relatedQuery.trim().toLowerCase();
    const romajiQ = q ? toRomajiReading(q) : '';
    if (!q && !browseTag) return [];

    const selectedLower = new Set(related.map((r) => r.trim().toLowerCase()));
    const selfLower = title.trim().toLowerCase();

    const matched = existingEntries.filter((e) => {
      if (initialEntry?.slug && e.slug === initialEntry.slug) return false;
      if (selfLower && e.title.toLowerCase() === selfLower) return false;
      if (selectedLower.has(e.title.toLowerCase())) return false;
      if (browseTag && !e.tags.includes(browseTag)) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        e.reading.toLowerCase().includes(q) ||
        (romajiQ.length > 0 && toRomajiReading(e.reading || e.title).includes(romajiQ)) ||
        e.aliases.some((a) => a.toLowerCase().includes(q)) ||
        e.tags.some((t) => t.toLowerCase().includes(q)) ||
        e.definition.toLowerCase().includes(q) ||
        e.summary.toLowerCase().includes(q)
      );
    });

    return matched.sort((a, b) => {
      if (q) {
        const aTitle = a.title.toLowerCase().includes(q) ? 1 : 0;
        const bTitle = b.title.toLowerCase().includes(q) ? 1 : 0;
        if (aTitle !== bTitle) return bTitle - aTitle;
      }
      return b.degree - a.degree || a.title.localeCompare(b.title, 'ja');
    });
  }, [existingEntries, relatedQuery, browseTag, related, title, initialEntry?.slug]);

  const unlinkedInDefinition = useMemo(
    () => detectUnlinkedMentions(definition, existingEntries, title),
    [definition, existingEntries, title]
  );

  const unlinkedInExplanation = useMemo(
    () => detectUnlinkedMentions(explanation, existingEntries, title),
    [explanation, existingEntries, title]
  );

  // Preload browser kuromoji dictionary in production when modal opens
  useEffect(() => {
    preloadReadingTokenizer();
  }, []);

  // Automatically fill reading input as romaji (e.g. "shibuyaekiriron") when title changes
  // (unless the user manually edited the reading field)
  useEffect(() => {
    const clean = title.trim();
    if (!clean) {
      imeReadingRef.current = '';
      imeTitleSnapshotRef.current = '';
      setConvertingReading(false);
      if (!readingManuallyEditedRef.current) {
        setReading('');
      }
      return;
    }

    if (readingManuallyEditedRef.current) {
      setConvertingReading(false);
      return;
    }

    // If user typed via IME and title matches the exact IME-captured text, convert IME kana to romaji
    if (imeReadingRef.current && imeTitleSnapshotRef.current === clean) {
      setConvertingReading(false);
      setReading(toRomajiReading(imeReadingRef.current));
      return;
    }

    if (!hasKanji(clean)) {
      setConvertingReading(false);
      setReading(toRomajiReading(clean));
      return;
    }

    const controller = new AbortController();
    setConvertingReading(true);
    const timer = setTimeout(() => {
      resolveRomajiReading(clean, controller.signal)
        .then((romaji) => {
          if (controller.signal.aborted || readingManuallyEditedRef.current) return;
          setReading(romaji);
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setConvertingReading(false);
          }
        });
    }, 150);

    return () => {
      clearTimeout(timer);
      controller.abort();
      setConvertingReading(false);
    };
  }, [title]);

  const handleTitleCompositionStart = () => {
    lastCompKanaRef.current = '';
  };

  const handleTitleCompositionUpdate = (e: React.CompositionEvent<HTMLInputElement>) => {
    const data = e.data || '';
    if (/^[\u3040-\u30ffーa-zA-Z0-9\s]+$/.test(data)) {
      lastCompKanaRef.current = toHiragana(data);
    }
  };

  const handleTitleCompositionEnd = (e: React.CompositionEvent<HTMLInputElement>) => {
    const nextTitle = (e.currentTarget.value || '').trim();
    const committed = (e.data || '').trim();
    const captured = lastCompKanaRef.current;
    if (captured && nextTitle && committed) {
      const prevTitle = imeTitleSnapshotRef.current;
      if (prevTitle && nextTitle === `${prevTitle}${committed}`) {
        imeReadingRef.current = imeReadingRef.current + captured;
        imeTitleSnapshotRef.current = nextTitle;
      } else if (nextTitle === committed) {
        imeReadingRef.current = captured;
        imeTitleSnapshotRef.current = nextTitle;
      } else {
        imeReadingRef.current = '';
        imeTitleSnapshotRef.current = '';
      }
      if (imeReadingRef.current && imeTitleSnapshotRef.current === nextTitle && !readingManuallyEditedRef.current) {
        setReading(toRomajiReading(imeReadingRef.current));
      }
    } else {
      imeReadingRef.current = '';
      imeTitleSnapshotRef.current = '';
    }
    lastCompKanaRef.current = '';
  };

  const filledOptionalCount = useMemo(() => {
    let n = 0;
    if (explanation.trim()) n++;
    if (readingManuallyEditedRef.current && reading.trim()) n++;
    if (tags.length > 0) n++;
    if (related.length > 0) n++;
    if (aliasesText.trim()) n++;
    if (contributor.trim()) n++;
    return n;
  }, [explanation, reading, tags, related, aliasesText, contributor]);

  const toggleTag = (tag: string) => {
    setTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

  const addCustomTag = () => {
    const t = customTag.trim().replace(/^#/, '');
    if (!t) return;
    if (!tags.includes(t)) setTags((prev) => [...prev, t]);
    setCustomTag('');
  };

  const addRelated = (termTitle: string) => {
    const clean = termTitle.trim();
    if (!clean || related.includes(clean)) return;
    setRelated((prev) => [...prev, clean]);
    setRelatedQuery('');
  };

  const removeRelated = (termTitle: string) => {
    setRelated((prev) => prev.filter((r) => r !== termTitle));
  };

  const autoLinkInText = (
    setter: React.Dispatch<React.SetStateAction<string>>,
    termTitle: string
  ) => {
    const escaped = termTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<!\\[\\[)${escaped}(?!\\]\\])`);
    setter((prev) => prev.replace(re, `[[${termTitle}]]`));
  };

  const markdownPreview = useMemo(() => {
    const cleanTitle = title.trim() || '(未入力)';
    const finalReading =
      reading.trim() || (!hasKanji(cleanTitle) ? toRomajiReading(cleanTitle) : '');
    const aliases = aliasesText
      .split(/[,、]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const contribList = Array.from(
      new Set([...(initialEntry?.contributors || []), ...(contributor.trim() ? [contributor.trim()] : [])])
    );

    const lines = [
      '---',
      `title: ${JSON.stringify(cleanTitle)}`,
      ...(finalReading ? [`reading: ${JSON.stringify(finalReading)}`] : []),
      ...(aliases.length ? ['aliases:', ...aliases.map((a) => `  - ${JSON.stringify(a)}`)] : []),
      ...(tags.length ? ['tags:', ...tags.map((t) => `  - ${JSON.stringify(t)}`)] : []),
      ...(related.length ? ['related:', ...related.map((r) => `  - ${JSON.stringify(`[[${r}]]`)}`)] : []),
      ...(contribList.length
        ? ['contributors:', ...contribList.map((c) => `  - ${JSON.stringify(c)}`)]
        : []),
      `updated_at: ${JSON.stringify(new Date().toISOString().slice(0, 10))}`,
      '---',
      '',
      '## 定義',
      definition.trim(),
      ...(explanation.trim()
        ? ['', ...(explanation.trim().startsWith('## ') ? [] : ['## 解説']), explanation.trim()]
        : []),
    ];
    return lines.join('\n');
  }, [
    title,
    reading,
    aliasesText,
    tags,
    related,
    contributor,
    definition,
    explanation,
    initialEntry,
  ]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!title.trim() || !definition.trim()) {
      setError('単語名と定義は必須です。');
      return;
    }

    setSubmitting(true);
    try {
      const contributors = Array.from(
        new Set([
          ...(initialEntry?.contributors || []),
          ...(contributor.trim() ? [contributor.trim()] : []),
        ])
      );

      let resolvedReading = reading.trim();
      if (!resolvedReading && title.trim()) {
        resolvedReading = await resolveRomajiReading(title.trim());
      }

      const payload: SubmitEntryPayload = {
        slug: initialEntry?.slug,
        title: title.trim(),
        definition: definition.trim(),
        explanation: explanation.trim(),
        reading: resolvedReading,
        aliases: aliasesText
          .split(/[,、]/)
          .map((s) => s.trim())
          .filter(Boolean),
        tags,
        related,
        contributors,
      };

      const apiUrl =
        (import.meta.env.VITE_SUBMIT_API_URL as string | undefined)?.trim() ||
        (import.meta.env.DEV ? '/api/entries' : '');

      if (!apiUrl) {
        const ghTitle = encodeURIComponent(
          isEdit ? `編集提案: ${title.trim()}` : `新語追加: ${title.trim()}`
        );
        const ghBody = encodeURIComponent(
          `以下の内容で Gyukipedia への追加・更新を提案します。\n\n\`\`\`markdown\n${markdownPreview}\n\`\`\``
        );
        window.open(
          `https://github.com/OdaCosmo/gyukipedia/issues/new?title=${ghTitle}&body=${ghBody}`,
          '_blank',
          'noopener,noreferrer'
        );
        onClose();
        return;
      }

      const res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '保存に失敗しました。');
      }

      if (data.mode === 'github-pr') {
        onSaved(null, data.slug, `PR #${data.prNumber}（承認後に自動反映）`);
      } else if (data.mode === 'github-direct') {
        onSaved(null, data.slug, 'サイト全体へ反映中（約30秒）', payload);
      } else {
        onSaved(data.index, data.slug, data.fileName);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '送信に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog compact" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>{isEdit ? `「${initialEntry?.title}」を編集` : '新語を追加'}</h2>
            <p className="modal-sub">
              <strong>単語名</strong>と<strong>定義</strong>だけで追加できます（その他はすべて空欄OK）
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="閉じる">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-form-shell">
          <div className="modal-form single-col">
          {/* Required Field 1: Term Title */}
          <label className="field field-required">
            <span className="field-label-row">
              <span>単語名</span>
              <span className="required-badge">必須</span>
            </span>
            <input
              type="text"
              value={title}
              onChange={(e) => {
                const v = e.target.value;
                setTitle(v);
                if (!v.trim()) {
                  imeReadingRef.current = '';
                  imeTitleSnapshotRef.current = '';
                }
              }}
              onCompositionStart={handleTitleCompositionStart}
              onCompositionUpdate={handleTitleCompositionUpdate}
              onCompositionEnd={handleTitleCompositionEnd}
              placeholder="例: 東大実戦模試"
              required
              autoFocus={!initialTitle}
            />
          </label>

          {/* Required Field 2: Definition */}
          <div className="field field-required">
            <label className="field-label-row" htmlFor="gyuki-definition">
              <span>定義</span>
              <span className="required-badge">必須</span>
            </label>
            <textarea
              id="gyuki-definition"
              rows={3}
              value={definition}
              onChange={(e) => setDefinition(e.target.value)}
              placeholder="この単語の意味を一言〜数行で入力"
              required
              autoFocus={Boolean(initialTitle)}
            />
            {unlinkedInDefinition.length > 0 && (
              <div className="autolink-banner">
                <Wand2 size={12} />
                <span>既存語をリンク化:</span>
                {unlinkedInDefinition.map((m) => (
                  <button
                    key={m.slug}
                    type="button"
                    className="suggest-pill accent"
                    onClick={() => autoLinkInText(setDefinition, m.title)}
                  >
                    [[{m.title}]]
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Optional Fields Accordion */}
          <div className="optional-block">
            <button
              type="button"
              className="optional-toggle"
              onClick={() => setShowOptional((v) => !v)}
              aria-expanded={showOptional}
            >
              <span className="optional-toggle-left">
                {showOptional ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                <span>任意項目を入力する</span>
                {filledOptionalCount > 0 && (
                  <span className="optional-count">{filledOptionalCount}件入力済み</span>
                )}
              </span>
              <span className="optional-hint">解説・タグ・リンク・読みなど</span>
            </button>

            {showOptional && (
              <div className="optional-fields">
                {/* Optional: Explanation */}
                <div className="field field-optional">
                  <label className="field-label-row" htmlFor="gyuki-explanation">
                    <span>解説</span>
                    <span className="optional-badge">任意</span>
                  </label>
                  <textarea
                    id="gyuki-explanation"
                    rows={4}
                    value={explanation}
                    onChange={(e) => setExplanation(e.target.value)}
                    placeholder="背景・用例・補足など（空欄のままでもOK）"
                  />
                  {unlinkedInExplanation.length > 0 && (
                    <div className="autolink-banner">
                      <Wand2 size={12} />
                      <span>既存語をリンク化:</span>
                      {unlinkedInExplanation.map((m) => (
                        <button
                          key={m.slug}
                          type="button"
                          className="suggest-pill accent"
                          onClick={() => autoLinkInText(setExplanation, m.title)}
                        >
                          [[{m.title}]]
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Optional: Reading */}
                <label className="field field-optional">
                  <span className="field-label-row">
                    <span>読み方</span>
                    <span className="optional-badge">
                      {convertingReading ? '自動補完中...' : '任意・自動補完'}
                    </span>
                  </span>
                  <input
                    type="text"
                    value={reading}
                    onChange={(e) => {
                      const val = e.target.value;
                      readingManuallyEditedRef.current = val.trim().length > 0;
                      setReading(val);
                    }}
                    placeholder="例: toudaijissenmoshi"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </label>

                {/* Optional: Tags */}
                <div className="field field-optional">
                  <span className="field-label-row">
                    <span>タグ</span>
                    <span className="optional-badge">任意</span>
                  </span>
                  <div className="chip-selector">
                    {allTagOptions.map((t) => {
                      const active = tags.includes(t);
                      const st = getTagStyle(t);
                      return (
                        <button
                          key={t}
                          type="button"
                          className={`tag-pill selectable ${active ? 'active' : ''}`}
                          style={
                            active
                              ? { background: st.bg, borderColor: st.dot, color: st.text }
                              : undefined
                          }
                          onClick={() => toggleTag(t)}
                        >
                          {active && <Check size={11} />}
                          {t}
                        </button>
                      );
                    })}
                    <div className="inline-add">
                      <input
                        type="text"
                        value={customTag}
                        onChange={(e) => setCustomTag(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addCustomTag();
                          }
                        }}
                        placeholder="+ 新規タグ"
                      />
                      <button type="button" className="btn small ghost" onClick={addCustomTag}>
                        追加
                      </button>
                    </div>
                  </div>
                </div>

                {/* Optional: Related Links */}
                <div className="field field-optional">
                  <span className="field-label-row">
                    <span>関連語リンク</span>
                    <span className="optional-badge">任意・自動提案</span>
                  </span>

                  {related.length > 0 && (
                    <div className="selected-related">
                      {related.map((r) => (
                        <span key={r} className="related-chip">
                          [[{r}]]
                          <button type="button" onClick={() => removeRelated(r)} aria-label="削除">
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="related-picker">
                    {/* Auto-recommended related terms based on draft content, tags & graph */}
                    {!relatedQuery.trim() && !browseTag && recommendedRelated.length > 0 && (
                      <div className="related-rec-panel">
                        <div className="related-rec-head">
                          <span className="related-rec-title">
                            <Sparkles size={12} />
                            {hasDraftSignalForRelated
                              ? '入力内容からのおすすめ関連語'
                              : 'よく参照される定番語'}
                          </span>
                          {recommendedRelated.length > 5 && (
                            <button
                              type="button"
                              className="text-link tiny"
                              onClick={() => setShowAllRecs((v) => !v)}
                            >
                              {showAllRecs
                                ? '折りたたむ'
                                : `他 ${recommendedRelated.length - 5}件を見る`}
                            </button>
                          )}
                        </div>
                        <div className="related-rec-list">
                          {(showAllRecs ? recommendedRelated : recommendedRelated.slice(0, 5)).map(
                            ({ entry, reason, kind }) => (
                              <button
                                key={entry.slug}
                                type="button"
                                className="related-rec-card"
                                onClick={() => addRelated(entry.title)}
                              >
                                <div className="related-rec-top">
                                  <span className="related-rec-name">
                                    <Plus size={12} />
                                    {entry.title}
                                  </span>
                                  <span className={`rec-reason ${kind}`}>{reason}</span>
                                </div>
                                {entry.summary && (
                                  <span className="rec-summary">{entry.summary}</span>
                                )}
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    )}

                    {/* Search by keyword / meaning / tag */}
                    <div className="related-search-wrap">
                      <Search size={13} className="related-search-icon" />
                      <input
                        type="text"
                        value={relatedQuery}
                        onChange={(e) => {
                          setRelatedQuery(e.target.value);
                          setShowAllBrowse(false);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && relatedQuery.trim()) {
                            e.preventDefault();
                            addRelated(relatedQuery);
                          }
                        }}
                        placeholder="単語名・意味・タグで検索（未登録語も Enter 可）"
                      />
                      {relatedQuery && (
                        <button
                          type="button"
                          className="clear-btn"
                          onClick={() => setRelatedQuery('')}
                          aria-label="検索をクリア"
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>

                    {/* Browse existing terms by tag without memorizing names */}
                    {existingTags.length > 0 && (
                      <div className="browse-tag-row" aria-label="タグから関連語を探す">
                        <span className="browse-tag-label">タグから探す:</span>
                        {existingTags.map((t) => {
                          const active = browseTag === t;
                          const st = getTagStyle(t);
                          return (
                            <button
                              key={t}
                              type="button"
                              className={`browse-tag-chip ${active ? 'active' : ''}`}
                              style={
                                active
                                  ? { background: st.bg, borderColor: st.dot, color: st.text }
                                  : undefined
                              }
                              onClick={() => {
                                setBrowseTag((cur) => (cur === t ? null : t));
                                setShowAllBrowse(false);
                              }}
                            >
                              {t}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Search / Tag browse results */}
                    {(relatedQuery.trim() || browseTag) && (
                      <div className="related-browse-panel">
                        <div className="related-rec-head">
                          <span className="related-rec-title">
                            {browseTag && !relatedQuery.trim()
                              ? `「${browseTag}」の単語 (${filteredBrowseEntries.length}件)`
                              : `検索結果 (${filteredBrowseEntries.length}件)`}
                          </span>
                          <div className="related-browse-actions">
                            {filteredBrowseEntries.length > 6 && (
                              <button
                                type="button"
                                className="text-link tiny"
                                onClick={() => setShowAllBrowse((v) => !v)}
                              >
                                {showAllBrowse
                                  ? '折りたたむ'
                                  : `すべて表示 (${filteredBrowseEntries.length}件)`}
                              </button>
                            )}
                            {browseTag && (
                              <button
                                type="button"
                                className="text-link tiny"
                                onClick={() => setBrowseTag(null)}
                              >
                                絞込解除
                              </button>
                            )}
                          </div>
                        </div>

                        {filteredBrowseEntries.length > 0 ? (
                          <div className="related-rec-list">
                            {(showAllBrowse
                              ? filteredBrowseEntries
                              : filteredBrowseEntries.slice(0, 6)
                            ).map((e) => (
                              <button
                                key={e.slug}
                                type="button"
                                className="related-rec-card"
                                onClick={() => addRelated(e.title)}
                              >
                                <div className="related-rec-top">
                                  <span className="related-rec-name">
                                    <Plus size={12} />
                                    {e.title}
                                  </span>
                                  {e.tags[0] && (
                                    <span className="rec-reason tag">{e.tags[0]}</span>
                                  )}
                                </div>
                                {e.summary && <span className="rec-summary">{e.summary}</span>}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="related-empty-note">該当する登録語はありません</div>
                        )}

                        {relatedQuery.trim() &&
                          !existingEntries.some(
                            (e) => e.title.toLowerCase() === relatedQuery.trim().toLowerCase()
                          ) && (
                            <button
                              type="button"
                              className="suggest-pill ghost"
                              onClick={() => addRelated(relatedQuery.trim())}
                            >
                              <Plus size={11} /> 未登録「{relatedQuery.trim()}」を追加
                            </button>
                          )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Optional: Aliases */}
                <label className="field field-optional">
                  <span className="field-label-row">
                    <span>別名・略称</span>
                    <span className="optional-badge">任意</span>
                  </span>
                  <input
                    type="text"
                    value={aliasesText}
                    onChange={(e) => setAliasesText(e.target.value)}
                    placeholder="カンマ区切り（例: 実戦, 駿台実戦）"
                  />
                </label>

                {/* Optional: Contributor */}
                <label className="field field-optional">
                  <span className="field-label-row">
                    <span>投稿者名</span>
                    <span className="optional-badge">任意</span>
                  </span>
                  <input
                    type="text"
                    value={contributor}
                    onChange={(e) => setContributor(e.target.value)}
                    placeholder="空欄のままでもOK"
                  />
                </label>

                {/* Markdown Preview Toggle */}
                <div>
                  <button
                    type="button"
                    className="text-link tiny"
                    onClick={() => setShowPreview((v) => !v)}
                  >
                    <Eye size={12} /> {showPreview ? '生成Markdownを隠す' : '生成されるMarkdownを確認'}
                  </button>
                  {showPreview && <pre className="raw-code preview-box">{markdownPreview}</pre>}
                </div>
              </div>
            )}
          </div>

          {error && <div className="error-box">{error}</div>}
          </div>

          <div className="modal-footer compact">
            <button type="button" className="btn ghost" onClick={onClose}>
              キャンセル
            </button>
            <button type="submit" className="btn primary" disabled={submitting}>
              {submitting ? '保存中...' : isEdit ? '変更を保存' : '単語を追加'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
