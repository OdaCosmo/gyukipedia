import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronRight,
  Code2,
  Edit3,
  GitCommitHorizontal,
  Link2,
  PlusCircle,
  Sparkles,
  Tag,
  Users,
} from 'lucide-react';
import type { DictionaryEntry } from '../types';
import { buildEntryLookup, parseMarkdownBlocks, tokenizeInline } from '../utils/markdown';
import { getTagStyle } from '../utils/tags';

interface EntryViewProps {
  entry: DictionaryEntry;
  allEntries: DictionaryEntry[];
  trail: string[];
  onSelectTerm: (slug: string) => void;
  onSelectTag: (tag: string) => void;
  onEditEntry: (entry: DictionaryEntry) => void;
  onCreateGhost: (title: string) => void;
  onOpenGlobalGraph: () => void;
}

export const EntryView: React.FC<EntryViewProps> = ({
  entry,
  allEntries,
  trail,
  onSelectTerm,
  onSelectTag,
  onEditEntry,
  onCreateGhost,
  onOpenGlobalGraph,
}) => {
  const [showRaw, setShowRaw] = useState(false);
  const [previewEntry, setPreviewEntry] = useState<{
    entry: DictionaryEntry;
    x: number;
    y: number;
  } | null>(null);

  const lookup = useMemo(() => buildEntryLookup(allEntries), [allEntries]);
  const bySlug = useMemo(() => new Map(allEntries.map((e) => [e.slug, e])), [allEntries]);
  const blocks = useMemo(() => parseMarkdownBlocks(entry.body), [entry.body]);

  const renderInline = (text: string) => {
    const tokens = tokenizeInline(text);
    return tokens.map((tok, i) => {
      if (tok.type === 'bold') return <strong key={i}>{tok.content}</strong>;
      if (tok.type === 'code') return <code key={i}>{tok.content}</code>;
      if (tok.type === 'wikilink' && tok.target) {
        const targetEntry = lookup.get(tok.target.toLowerCase());
        if (targetEntry) {
          return (
            <button
              key={i}
              type="button"
              className="wikilink resolved"
              onClick={() => {
                setPreviewEntry(null);
                onSelectTerm(targetEntry.slug);
              }}
              onMouseEnter={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setPreviewEntry({
                  entry: targetEntry,
                  x: rect.left,
                  y: rect.bottom + 8,
                });
              }}
              onMouseLeave={() => setPreviewEntry(null)}
            >
              {tok.content}
            </button>
          );
        }
        return (
          <button
            key={i}
            type="button"
            className="wikilink unresolved"
            title={`「${tok.target}」は未登録です。クリックして新規作成`}
            onClick={() => onCreateGhost(tok.target!)}
          >
            {tok.content}
            <PlusCircle size={11} className="inline-icon" />
          </button>
        );
      }
      return <React.Fragment key={i}>{tok.content}</React.Fragment>;
    });
  };

  return (
    <article className="entry-article">
      {/* Exploration Trail (Breadcrumbs) */}
      {trail.length > 1 && (
        <div className="trail-bar" aria-label="探索パス">
          <span className="trail-label">探索パス:</span>
          {trail.slice(-6).map((slug, idx, arr) => {
            const item = bySlug.get(slug);
            if (!item) return null;
            const isCurrent = idx === arr.length - 1;
            return (
              <React.Fragment key={`${slug}-${idx}`}>
                <button
                  type="button"
                  className={`trail-chip ${isCurrent ? 'current' : ''}`}
                  onClick={() => !isCurrent && onSelectTerm(slug)}
                >
                  {item.title}
                </button>
                {!isCurrent && <ChevronRight size={13} className="trail-sep" />}
              </React.Fragment>
            );
          })}
        </div>
      )}

      {/* Header */}
      <header className="entry-header">
        <div className="entry-header-top">
          <div>
            {entry.reading && <div className="entry-reading">{entry.reading}</div>}
            <h1 className="entry-title">{entry.title}</h1>
            {entry.aliases.length > 0 && (
              <div className="entry-aliases">別名: {entry.aliases.join(' / ')}</div>
            )}
          </div>
          <div className="entry-actions">
            <button
              type="button"
              className="btn secondary"
              onClick={() => onEditEntry(entry)}
              title="Git不要で編集フォームを開く"
            >
              <Edit3 size={14} />
              編集提案
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => setShowRaw((v) => !v)}
              title="GitHub上のMarkdownソースを表示"
            >
              <Code2 size={14} />
              {showRaw ? '記事に戻る' : 'Markdown'}
            </button>
          </div>
        </div>

        {/* Properties Row */}
        <div className="entry-properties">
          <div className="prop-group">
            <Tag size={13} className="prop-icon" />
            {entry.tags.map((t) => {
              const st = getTagStyle(t);
              return (
                <button
                  key={t}
                  type="button"
                  className="tag-pill clickable"
                  style={{ background: st.bg, borderColor: st.border, color: st.text }}
                  onClick={() => onSelectTag(t)}
                >
                  <span className="tag-dot" style={{ background: st.dot }} />
                  {t}
                </button>
              );
            })}
          </div>
          <div className="prop-meta">
            <span>
              <Users size={13} /> {entry.contributors.join(', ')}
            </span>
            <span>
              <GitCommitHorizontal size={13} /> {entry.updatedAt}
            </span>
            <span className="mono-chip">{entry.fileName}</span>
          </div>
        </div>
      </header>

      {/* Body or Raw Markdown */}
      {showRaw ? (
        <div className="raw-markdown-panel">
          <div className="raw-header">
            <span>GitHub 正本ファイル: entries/{entry.fileName}</span>
            <span className="raw-badge">Obsidian Vault 互換</span>
          </div>
          <pre className="raw-code">{entry.rawMarkdown}</pre>
        </div>
      ) : (
        <div className="entry-body">
          {blocks.map((b, i) => {
            if (b.type === 'h2') return <h2 key={i}>{b.text}</h2>;
            if (b.type === 'h3') return <h3 key={i}>{b.text}</h3>;
            if (b.type === 'quote') return <blockquote key={i}>{renderInline(b.text || '')}</blockquote>;
            if (b.type === 'list') {
              return (
                <ul key={i}>
                  {(b.items || []).map((item, j) => (
                    <li key={j}>{renderInline(item)}</li>
                  ))}
                </ul>
              );
            }
            return <p key={i}>{renderInline(b.text || '')}</p>;
          })}
        </div>
      )}

      {/* Outgoing Related Links */}
      {(entry.resolvedLinks.length > 0 || entry.unresolvedLinks.length > 0) && (
        <section className="link-section">
          <div className="section-head">
            <h3>
              <Link2 size={15} /> 関連する単語 ({entry.resolvedLinks.length + entry.unresolvedLinks.length})
            </h3>
            <button type="button" className="text-link" onClick={onOpenGlobalGraph}>
              <Sparkles size={13} /> 全体グラフで見る
            </button>
          </div>
          <div className="link-cards">
            {entry.resolvedLinks.map((slug) => {
              const target = bySlug.get(slug);
              if (!target) return null;
              return (
                <button
                  key={slug}
                  type="button"
                  className="link-card"
                  onClick={() => onSelectTerm(slug)}
                >
                  <div className="link-card-title">{target.title}</div>
                  <div className="link-card-tags">
                    {target.tags.map((t) => {
                      const st = getTagStyle(t);
                      return (
                        <span
                          key={t}
                          className="tag-pill tiny"
                          style={{ background: st.bg, borderColor: st.border, color: st.text }}
                        >
                          {t}
                        </span>
                      );
                    })}
                  </div>
                  <p className="link-card-summary">{target.summary}</p>
                </button>
              );
            })}

            {entry.unresolvedLinks.map((ghostTitle) => (
              <button
                key={ghostTitle}
                type="button"
                className="link-card ghost-card"
                onClick={() => onCreateGhost(ghostTitle)}
              >
                <div className="link-card-title">
                  <span>{ghostTitle}</span>
                  <span className="red-badge">未登録</span>
                </div>
                <p className="link-card-summary">
                  まだ辞典に登録されていません。クリックして最初の解説を書く →
                </p>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Backlinks (Obsidian Linked Mentions) */}
      <section className="link-section">
        <div className="section-head">
          <h3>
            <ArrowLeftRight size={15} /> この語に言及している単語 / 被リンク ({entry.backlinks.length})
          </h3>
        </div>
        {entry.backlinks.length === 0 ? (
          <p className="empty-hint">まだ他の単語からリンクされていません。</p>
        ) : (
          <div className="link-cards">
            {entry.backlinks.map((b) => (
              <button
                key={b.slug}
                type="button"
                className="link-card backlink-card"
                onClick={() => onSelectTerm(b.slug)}
              >
                <div className="link-card-title">{b.title}</div>
                <div className="link-card-tags">
                  {b.tags.map((t) => {
                    const st = getTagStyle(t);
                    return (
                      <span
                        key={t}
                        className="tag-pill tiny"
                        style={{ background: st.bg, borderColor: st.border, color: st.text }}
                      >
                        {t}
                      </span>
                    );
                  })}
                </div>
                <p className="link-card-summary">{b.summary}</p>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Hover Preview Popover for Wikilinks */}
      {previewEntry && (
        <div
          className="wikilink-popover"
          style={{
            left: Math.min(window.innerWidth - 300, Math.max(12, previewEntry.x)),
            top: Math.min(window.innerHeight - 140, previewEntry.y),
          }}
        >
          <div className="popover-title">{previewEntry.entry.title}</div>
          {previewEntry.entry.reading && (
            <div className="popover-reading">{previewEntry.entry.reading}</div>
          )}
          <p className="popover-summary">{previewEntry.entry.summary}</p>
        </div>
      )}
    </article>
  );
};
