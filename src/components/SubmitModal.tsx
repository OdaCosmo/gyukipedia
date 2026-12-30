import React, { useMemo, useState } from 'react';
import { Check, Eye, GitPullRequest, Link2, Plus, Sparkles, Wand2, X } from 'lucide-react';
import type { DictionaryEntry, GyukipediaIndex, SubmitEntryPayload } from '../types';
import { detectUnlinkedMentions } from '../utils/markdown';
import { getTagStyle } from '../utils/tags';

interface SubmitModalProps {
  existingEntries: DictionaryEntry[];
  existingTags: string[];
  initialEntry?: DictionaryEntry | null;
  initialTitle?: string;
  onClose: () => void;
  onSaved: (newIndex: GyukipediaIndex, savedSlug: string, fileName: string) => void;
}

const DEFAULT_TAG_SUGGESTIONS = ['学歴', 'AI', '資格', 'キャリア', '構文', 'ネット文化'];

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
  const [reading, setReading] = useState(initialEntry?.reading || '');
  const [aliasesText, setAliasesText] = useState((initialEntry?.aliases || []).join(', '));
  const [tags, setTags] = useState<string[]>(initialEntry?.tags || []);
  const [customTag, setCustomTag] = useState('');
  const [related, setRelated] = useState<string[]>(initialEntry?.explicitRelated || []);
  const [relatedQuery, setRelatedQuery] = useState('');
  const [contributor, setContributor] = useState('');
  const [body, setBody] = useState(
    initialEntry?.body ||
      `## 定義\nここに「${initialTitle || '単語'}」の意味・ニュアンスを記入してください。\n\n## 用例\n> 「」`
  );
  const [showPreview, setShowPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const allTagOptions = useMemo(() => {
    const set = new Set([...DEFAULT_TAG_SUGGESTIONS, ...existingTags, ...tags]);
    return Array.from(set);
  }, [existingTags, tags]);

  const relatedSuggestions = useMemo(() => {
    const q = relatedQuery.trim().toLowerCase();
    return existingEntries
      .filter((e) => e.title !== title.trim() && !related.includes(e.title))
      .filter(
        (e) =>
          !q ||
          e.title.toLowerCase().includes(q) ||
          e.reading.toLowerCase().includes(q) ||
          e.aliases.some((a) => a.toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [existingEntries, relatedQuery, related, title]);

  const unlinkedMentions = useMemo(
    () => detectUnlinkedMentions(body, existingEntries, title),
    [body, existingEntries, title]
  );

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

  const insertWikilink = (termTitle: string) => {
    setBody((prev) => `${prev}${prev.endsWith(' ') || prev.endsWith('\n') ? '' : ' '}[[${termTitle}]]`);
  };

  const autoLinkMention = (termTitle: string) => {
    // Replace first plain occurrence not already wrapped in [[...]]
    const escaped = termTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<!\\[\\[)${escaped}(?!\\]\\])`);
    setBody((prev) => prev.replace(re, `[[${termTitle}]]`));
  };

  const markdownPreview = useMemo(() => {
    const aliases = aliasesText
      .split(/[,、]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const lines = [
      '---',
      `title: ${JSON.stringify(title.trim() || '(未入力)')}`,
      ...(reading.trim() ? [`reading: ${JSON.stringify(reading.trim())}`] : []),
      ...(aliases.length ? ['aliases:', ...aliases.map((a) => `  - ${JSON.stringify(a)}`)] : []),
      'tags:',
      ...(tags.length ? tags : ['未分類']).map((t) => `  - ${JSON.stringify(t)}`),
      ...(related.length ? ['related:', ...related.map((r) => `  - ${JSON.stringify(`[[${r}]]`)}`)] : []),
      'contributors:',
      `  - ${JSON.stringify(contributor.trim() || '匿名')}`,
      `updated_at: ${JSON.stringify(new Date().toISOString().slice(0, 10))}`,
      '---',
      '',
      body.trim(),
    ];
    return lines.join('\n');
  }, [title, reading, aliasesText, tags, related, contributor, body]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!title.trim() || !body.trim()) {
      setError('単語名と解説本文は必須です。');
      return;
    }

    setSubmitting(true);
    try {
      const payload: SubmitEntryPayload = {
        slug: initialEntry?.slug,
        title: title.trim(),
        reading: reading.trim(),
        aliases: aliasesText
          .split(/[,、]/)
          .map((s) => s.trim())
          .filter(Boolean),
        tags: tags.length > 0 ? tags : ['未分類'],
        related,
        contributors: Array.from(
          new Set([
            ...(initialEntry?.contributors || []),
            contributor.trim() || '匿名',
          ])
        ),
        body: body.trim(),
      };

      const res = await fetch('/api/entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '保存に失敗しました。');
      }

      onSaved(data.index, data.slug, data.fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : '送信に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>
              <GitPullRequest size={18} />
              {isEdit ? `「${initialEntry?.title}」を編集提案` : '新語を Gyukipedia に追加'}
            </h2>
            <p className="modal-sub">
              Git / GitHub アカウント不要。送信すると裏側で Markdown が生成され Graph View に即反映されます（本番時は自動で GitHub PR 化）。
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="閉じる">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-form">
          <div className="form-grid-2">
            <label className="field">
              <span>単語名 *</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例: 東大実戦模試"
                required
              />
            </label>
            <label className="field">
              <span>読みがな（A–Z 並び替え用）</span>
              <input
                type="text"
                value={reading}
                onChange={(e) => setReading(e.target.value)}
                placeholder="例: とうだいじっせんもし"
              />
            </label>
          </div>

          <div className="form-grid-2">
            <label className="field">
              <span>別名・略称（カンマ区切り）</span>
              <input
                type="text"
                value={aliasesText}
                onChange={(e) => setAliasesText(e.target.value)}
                placeholder="例: 実戦, 駿台実戦"
              />
            </label>
            <label className="field">
              <span>投稿者名（任意・空欄で匿名）</span>
              <input
                type="text"
                value={contributor}
                onChange={(e) => setContributor(e.target.value)}
                placeholder="例: 匿名クラウン"
              />
            </label>
          </div>

          {/* Tags */}
          <div className="field">
            <span>ジャンルタグ（複数選択OK）</span>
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

          {/* Related Terms Picker */}
          <div className="field">
            <span>
              <Link2 size={13} /> 関連語リンク（Graph View で線で繋がります・未登録語も追加OK）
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
              <input
                type="text"
                value={relatedQuery}
                onChange={(e) => setRelatedQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && relatedQuery.trim()) {
                    e.preventDefault();
                    addRelated(relatedQuery);
                  }
                }}
                placeholder="関連する単語を検索してクリック（未登録語はそのまま Enter で赤リンク予約）"
              />
              <div className="suggestion-row">
                {relatedSuggestions.map((e) => (
                  <button
                    key={e.slug}
                    type="button"
                    className="suggest-pill"
                    onClick={() => addRelated(e.title)}
                  >
                    <Plus size={11} /> {e.title}
                  </button>
                ))}
                {relatedQuery.trim() &&
                  !existingEntries.some(
                    (e) => e.title.toLowerCase() === relatedQuery.trim().toLowerCase()
                  ) && (
                    <button
                      type="button"
                      className="suggest-pill ghost"
                      onClick={() => addRelated(relatedQuery.trim())}
                    >
                      <Plus size={11} /> 未登録語「{relatedQuery.trim()}」を赤リンクで追加
                    </button>
                  )}
              </div>
            </div>
          </div>

          {/* Body Editor + Unlinked Mention Detector */}
          <div className="field">
            <div className="field-head-row">
              <span>解説本文 *（単語を [[単語名]] で囲むと本文中リンクになります）</span>
              <button
                type="button"
                className="text-link"
                onClick={() => setShowPreview((v) => !v)}
              >
                <Eye size={13} /> {showPreview ? '編集に戻る' : '生成Markdownを確認'}
              </button>
            </div>

            {showPreview ? (
              <pre className="raw-code preview-box">{markdownPreview}</pre>
            ) : (
              <>
                <textarea
                  rows={7}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  required
                />
                {/* Quick insert bar */}
                {unlinkedMentions.length > 0 && (
                  <div className="autolink-banner">
                    <Wand2 size={13} />
                    <span>本文中の既存単語をワンクリックでリンク化:</span>
                    {unlinkedMentions.map((m) => (
                      <button
                        key={m.slug}
                        type="button"
                        className="suggest-pill accent"
                        onClick={() => autoLinkMention(m.title)}
                      >
                        [[{m.title}]] にする
                      </button>
                    ))}
                  </div>
                )}
                {related.length > 0 && (
                  <div className="quick-insert-row">
                    <span>関連語を本文に挿入:</span>
                    {related.map((r) => (
                      <button
                        key={r}
                        type="button"
                        className="suggest-pill"
                        onClick={() => insertWikilink(r)}
                      >
                        + [[{r}]]
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          {error && <div className="error-box">{error}</div>}

          <div className="modal-footer">
            <span className="footer-note">
              <Sparkles size={13} /> MVPローカルモード: <code>entries/*.md</code> に直接保存して即反映
            </span>
            <div className="modal-footer-btns">
              <button type="button" className="btn ghost" onClick={onClose}>
                キャンセル
              </button>
              <button type="submit" className="btn primary" disabled={submitting}>
                {submitting ? '保存中...' : isEdit ? '変更を保存して反映' : '新語を追加して反映'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
