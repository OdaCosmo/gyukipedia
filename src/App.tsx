import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  Dice5,
  Filter,
  GitBranch,
  List,
  Network,
  Plus,
  Search,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import type { DictionaryEntry, GyukipediaIndex } from './types';
import { GraphView } from './components/GraphView';
import { EntryView } from './components/EntryView';
import { SubmitModal } from './components/SubmitModal';
import { getTagStyle } from './utils/tags';
import { getAlphabetGroup, getRomajiSortKey, toRomajiReading } from './utils/romaji';
import { getDisplayAliases } from './utils/aliases';
import {
  applyOverlaysToIndex,
  createPendingOverlay,
  pruneDeployedOverlays,
  savePendingOverlay,
} from './utils/optimistic';

type ViewMode = 'dictionary' | 'graph';
type SortMode = 'alpha' | 'degree' | 'updated';
type MobilePane = 'list' | 'article';

export const App: React.FC = () => {
  const [data, setData] = useState<GyukipediaIndex | null>(null);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>('dictionary');
  const [activeSlug, setActiveSlug] = useState<string | null>(null);
  const [trail, setTrail] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [sortMode, setSortMode] = useState<SortMode>('alpha');

  // Mobile-only navigation state (ignored on desktop > 768px)
  const [mobilePane, setMobilePane] = useState<MobilePane>('article');
  const [graphDrawerOpen, setGraphDrawerOpen] = useState(false);
  const centerPaneRef = useRef<HTMLElement | null>(null);

  // Graph View toggles (Obsidian-style)
  const [showTagNodes, setShowTagNodes] = useState(false);
  const [showGhostNodes, setShowGhostNodes] = useState(true);
  const [localDepth, setLocalDepth] = useState<1 | 2>(1);

  // Submit / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<DictionaryEntry | null>(null);
  const [prefillTitle, setPrefillTitle] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const baseIndexRef = useRef<GyukipediaIndex | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const fetchLatestIndex = async (): Promise<GyukipediaIndex> => {
    const res = await fetch(`./data/index.json?t=${Date.now()}`, {
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch index: ${res.status}`);
    }
    return (await res.json()) as GyukipediaIndex;
  };

  const pollUntilPendingSynced = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }

    let attempts = 0;
    const maxAttempts = 30; // up to ~3 minutes (every 6s)

    pollTimerRef.current = window.setInterval(async () => {
      attempts += 1;
      try {
        const fresh = await fetchLatestIndex();
        const prevGeneratedAt = baseIndexRef.current?.generatedAt;
        if (fresh.generatedAt !== prevGeneratedAt) {
          baseIndexRef.current = fresh;
          const remaining = pruneDeployedOverlays(fresh);
          setData(applyOverlaysToIndex(fresh, remaining));

          if (remaining.length === 0) {
            if (pollTimerRef.current !== null) {
              window.clearInterval(pollTimerRef.current);
              pollTimerRef.current = null;
            }
            return;
          }
        }
      } catch {
        // Ignore transient network errors while polling
      }

      if (attempts >= maxAttempts && pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    }, 6000);
  };

  useEffect(() => {
    fetchLatestIndex()
      .then((json) => {
        baseIndexRef.current = json;
        const remaining = pruneDeployedOverlays(json);
        const merged = applyOverlaysToIndex(json, remaining);
        setData(merged);
        if (merged.entries.length > 0) {
          const initial =
            merged.entries.find((e) => e.slug === 'gyurareru') ||
            merged.entries.find((e) => e.slug === 'piero') ||
            merged.entries[0];
          setActiveSlug(initial.slug);
          setTrail([initial.slug]);
        }
        if (remaining.length > 0) {
          pollUntilPendingSynced();
        }
      })
      .finally(() => setLoading(false));

    return () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
      }
    };
  }, []);

  const showToastMessage = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 4000);
  };

  const selectTerm = (slug: string) => {
    setActiveSlug(slug);
    setViewMode('dictionary');
    setMobilePane('article');
    setGraphDrawerOpen(false);
    setTrail((prev) => (prev[prev.length - 1] === slug ? prev : [...prev, slug]));
  };

  useEffect(() => {
    if (centerPaneRef.current) {
      centerPaneRef.current.scrollTo({ top: 0 });
    }
  }, [activeSlug]);

  const toggleTagFilter = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const openNewTermModal = (title = '') => {
    setEditingEntry(null);
    setPrefillTitle(title);
    setModalOpen(true);
  };

  const openEditModal = (entry: DictionaryEntry) => {
    setEditingEntry(entry);
    setPrefillTitle('');
    setModalOpen(true);
  };

  const pickRandomTerm = () => {
    if (!data || data.entries.length === 0) return;
    const pool =
      data.entries.length > 1
        ? data.entries.filter((e) => e.slug !== activeSlug)
        : data.entries;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    selectTerm(picked.slug);
  };

  const filteredEntries = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    const list = data.entries.filter((e) => {
      if (selectedTags.length > 0 && !e.tags.some((t) => selectedTags.includes(t))) {
        return false;
      }
      if (!q) return true;
      const romajiQ = toRomajiReading(q);
      return (
        e.title.toLowerCase().includes(q) ||
        e.reading.toLowerCase().includes(q) ||
        (romajiQ.length > 0 && getRomajiSortKey(e.title, e.reading).includes(romajiQ)) ||
        e.aliases.some((a) => a.toLowerCase().includes(q)) ||
        e.tags.some((t) => t.toLowerCase().includes(q)) ||
        e.body.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortMode === 'alpha') {
        return getRomajiSortKey(a.title, a.reading).localeCompare(
          getRomajiSortKey(b.title, b.reading),
          'en'
        );
      }
      if (sortMode === 'degree') return b.degree - a.degree || a.title.localeCompare(b.title, 'ja');
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [data, searchQuery, selectedTags, sortMode]);

  const groupedEntries = useMemo(() => {
    if (sortMode !== 'alpha') {
      return [{ group: null as string | null, items: filteredEntries }];
    }
    const groups: { group: string; items: DictionaryEntry[] }[] = [];
    for (const item of filteredEntries) {
      const g = getAlphabetGroup(item.title, item.reading);
      const last = groups[groups.length - 1];
      if (last && last.group === g) {
        last.items.push(item);
      } else {
        groups.push({ group: g, items: [item] });
      }
    }
    return groups;
  }, [filteredEntries, sortMode]);

  const activeEntry = useMemo(() => {
    if (!data || !activeSlug) return null;
    return data.entries.find((e) => e.slug === activeSlug) || data.entries[0] || null;
  }, [data, activeSlug]);

  if (loading || !data) {
    return (
      <div className="loading-screen">
        <Sparkles size={22} />
        <span>Gyukipedia を読み込み中...</span>
      </div>
    );
  }

  return (
    <div className="app-shell">
      {/* Top Navigation Bar */}
      <header className="topbar">
        <div className="brand" onClick={() => setViewMode('dictionary')}>
          <div className="brand-mark">G</div>
          <div>
            <div className="brand-name">Gyukipedia</div>
            <div className="brand-sub">クラウン発狂辞典 Interactive MVP</div>
          </div>
        </div>

        <nav className="mode-tabs" aria-label="表示モード">
          <button
            type="button"
            className={`mode-tab ${viewMode === 'dictionary' ? 'active' : ''}`}
            onClick={() => setViewMode('dictionary')}
          >
            <BookOpen size={15} />
            辞典ビュー
          </button>
          <button
            type="button"
            className={`mode-tab ${viewMode === 'graph' ? 'active' : ''}`}
            onClick={() => setViewMode('graph')}
          >
            <Network size={15} />
            全体グラフ
            <span className="tab-badge">{data.stats.totalEntries}</span>
          </button>
        </nav>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn ghost"
            onClick={pickRandomTerm}
            title="ランダムに1語ひく"
          >
            <Dice5 size={15} />
            <span className="hide-sm">ランダム</span>
          </button>
          <button type="button" className="btn primary" onClick={() => openNewTermModal()}>
            <Plus size={15} />
            <span>
              <span className="hide-sm">新語を</span>追加
            </span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      {viewMode === 'graph' ? (
        <main className="global-graph-layout">
          <aside className={`graph-sidebar ${graphDrawerOpen ? 'mobile-drawer-open' : ''}`}>
            <div className="mobile-drawer-header">
              <span className="sidebar-label">
                <Filter size={13} /> グラフ絞り込み・設定
              </span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setGraphDrawerOpen(false)}
                aria-label="閉じる"
              >
                <X size={16} />
              </button>
            </div>
            <div className="sidebar-section">
              <div className="search-box">
                <Search size={14} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="グラフ内の単語をハイライト..."
                />
                {searchQuery && (
                  <button type="button" className="clear-btn" onClick={() => setSearchQuery('')}>
                    <X size={13} />
                  </button>
                )}
              </div>
            </div>

            <div className="sidebar-section">
              <div className="sidebar-label">
                <Filter size={13} /> 表示オプション（Obsidian風）
              </div>
              <label className="toggle-row">
                <input
                  type="checkbox"
                  checked={showTagNodes}
                  onChange={(e) => setShowTagNodes(e.target.checked)}
                />
                <span>タグをハブノードとして表示</span>
              </label>
              <label className="toggle-row">
                <input
                  type="checkbox"
                  checked={showGhostNodes}
                  onChange={(e) => setShowGhostNodes(e.target.checked)}
                />
                <span>未登録語（赤リンク）を表示</span>
              </label>
            </div>

            <div className="sidebar-section">
              <div className="sidebar-label-row">
                <span className="sidebar-label">
                  <Tag size={13} /> タグ絞り込み
                </span>
                {selectedTags.length > 0 && (
                  <button
                    type="button"
                    className="text-link tiny"
                    onClick={() => setSelectedTags([])}
                  >
                    解除
                  </button>
                )}
              </div>
              <div className="tag-list-wrap">
                {data.tags.map((t) => {
                  const st = getTagStyle(t.name);
                  const active = selectedTags.includes(t.name);
                  return (
                    <button
                      key={t.name}
                      type="button"
                      className={`tag-pill clickable ${active ? 'active-ring' : ''}`}
                      style={{ background: st.bg, borderColor: active ? st.dot : st.border, color: st.text }}
                      onClick={() => toggleTagFilter(t.name)}
                    >
                      <span className="tag-dot" style={{ background: st.dot }} />
                      {t.name}
                      <span className="tag-count">{t.count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="sidebar-section stats-box">
              <div>
                <span>登録語</span>
                <strong>{data.stats.totalEntries}</strong>
              </div>
              <div>
                <span>関連リンク</span>
                <strong>{data.stats.totalLinks}</strong>
              </div>
              <div>
                <span>未登録(赤)</span>
                <strong className="accent-red">{data.stats.totalGhosts}</strong>
              </div>
            </div>

            <div className="graph-legend">
              <div className="legend-item">
                <span className="legend-dot solid" /> 登録済み単語（大きさ＝リンク数）
              </div>
              <div className="legend-item">
                <span className="legend-dot ghost" /> 未登録語（クリックで新規登録）
              </div>
              <div className="legend-item">
                <span className="legend-dot diamond" /> タグノード（ON時表示）
              </div>
            </div>
          </aside>

          <section className="global-graph-stage">
            <button
              type="button"
              className="mobile-graph-filter-btn"
              onClick={() => setGraphDrawerOpen(true)}
            >
              <Filter size={14} />
              <span>絞り込み・設定</span>
              {(selectedTags.length > 0 || searchQuery.trim()) && (
                <span className="mobile-filter-badge">
                  {selectedTags.length + (searchQuery.trim() ? 1 : 0)}
                </span>
              )}
            </button>
            <GraphView
              nodes={data.graph.nodes}
              edges={data.graph.edges}
              mode="global"
              activeSlug={activeSlug}
              selectedTags={selectedTags}
              showTagNodes={showTagNodes}
              showGhostNodes={showGhostNodes}
              searchQuery={searchQuery}
              onSelectTerm={selectTerm}
              onSelectTag={toggleTagFilter}
              onCreateGhost={(ghostTitle) => openNewTermModal(ghostTitle)}
            />
          </section>
        </main>
      ) : (
        <main className="dictionary-layout">
          {/* Left Pane: Search, Tags, Term List */}
          <aside
            className={`left-sidebar ${mobilePane !== 'list' ? 'mobile-pane-hidden' : ''}`}
          >
            <div className="sidebar-section">
              <div className="search-box">
                <Search size={14} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="単語・読み・本文を検索..."
                />
                {searchQuery && (
                  <button type="button" className="clear-btn" onClick={() => setSearchQuery('')}>
                    <X size={13} />
                  </button>
                )}
              </div>
            </div>

            {selectedTags.length > 0 && (
              <div className="active-filter-bar">
                <span className="active-filter-label">
                  <Tag size={12} /> 絞り込み: {selectedTags.join(', ')}
                </span>
                <button
                  type="button"
                  className="text-link tiny"
                  onClick={() => setSelectedTags([])}
                >
                  解除
                </button>
              </div>
            )}

            <div className="list-toolbar">
              <span>{filteredEntries.length} 語</span>
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                aria-label="並び替え"
              >
                <option value="alpha">A–Z 順（ローマ字）</option>
                <option value="degree">関連が多い順</option>
                <option value="updated">更新が新しい順</option>
              </select>
            </div>

            <div className="entry-list">
              {groupedEntries.map(({ group, items }) => (
                <div key={group ?? 'all'} className="entry-group">
                  {group && <div className="entry-group-header">{group}</div>}
                  {items.map((item) => {
                    const isActive = activeEntry?.slug === item.slug;
                    const displayAliases = getDisplayAliases(item.title, item.aliases);
                    return (
                      <button
                        key={item.slug}
                        type="button"
                        className={`entry-list-item ${isActive ? 'active' : ''}`}
                        onClick={() => selectTerm(item.slug)}
                      >
                        <div className="entry-list-top">
                          <span className="entry-list-title">
                            <strong>{item.title}</strong>
                            {displayAliases.length > 0 && (
                              <span
                                className="entry-list-alias"
                                title={`別名: ${displayAliases.join(', ')}`}
                              >
                                <span className="entry-list-alias-paren">(</span>
                                {displayAliases.join(', ')}
                                <span className="entry-list-alias-paren">)</span>
                              </span>
                            )}
                          </span>
                          <span className="degree-badge" title="関連リンク数">
                            {item.degree}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ))}

              {filteredEntries.length === 0 && (
                <div className="empty-list">
                  <p>該当する単語がありません</p>
                  {searchQuery.trim() && (
                    <button
                      type="button"
                      className="btn secondary small"
                      onClick={() => openNewTermModal(searchQuery.trim())}
                    >
                      <Plus size={13} /> 「{searchQuery.trim()}」を新規登録
                    </button>
                  )}
                </div>
              )}
            </div>
          </aside>

          {/* Center Pane: Dictionary Article */}
          <section
            ref={centerPaneRef}
            className={`center-pane ${mobilePane !== 'article' ? 'mobile-pane-hidden' : ''}`}
          >
            <div className="mobile-article-bar">
              <button
                type="button"
                className="mobile-back-btn"
                onClick={() => setMobilePane('list')}
              >
                <ChevronLeft size={16} />
                <span>単語一覧・検索 ({filteredEntries.length})</span>
              </button>
            </div>
            {activeEntry && (
              <EntryView
                entry={activeEntry}
                allEntries={data.entries}
                trail={trail}
                onSelectTerm={selectTerm}
                onSelectTag={(tag) => {
                  setSelectedTags([tag]);
                  setMobilePane('list');
                }}
                onEditEntry={openEditModal}
                onCreateGhost={(ghostTitle) => openNewTermModal(ghostTitle)}
                onOpenGlobalGraph={() => setViewMode('graph')}
              />
            )}
          </section>

          {/* Right Pane: Obsidian-style Local Graph */}
          <aside className="right-sidebar">
            <div className="local-graph-header">
              <div className="local-graph-title">
                <GitBranch size={14} />
                <span>ローカルグラフ</span>
              </div>
              <div className="depth-switch" title="探索の深さ">
                <button
                  type="button"
                  className={localDepth === 1 ? 'active' : ''}
                  onClick={() => setLocalDepth(1)}
                >
                  1ホップ
                </button>
                <button
                  type="button"
                  className={localDepth === 2 ? 'active' : ''}
                  onClick={() => setLocalDepth(2)}
                >
                  2ホップ
                </button>
              </div>
            </div>

            <div className="local-graph-stage">
              <GraphView
                nodes={data.graph.nodes}
                edges={data.graph.edges}
                mode="local"
                activeSlug={activeEntry?.slug}
                localDepth={localDepth}
                showTagNodes={false}
                showGhostNodes={true}
                onSelectTerm={selectTerm}
                onCreateGhost={(ghostTitle) => openNewTermModal(ghostTitle)}
              />
            </div>

            <div className="local-graph-footer">
              <span>ノードをクリックすると中心を切り替えて追跡できます</span>
              <button
                type="button"
                className="text-link"
                onClick={() => setViewMode('graph')}
              >
                全体グラフを開く →
              </button>
            </div>
          </aside>
        </main>
      )}

      {/* Mobile Bottom Navigation (hidden on desktop > 768px) */}
      <nav className="mobile-bottom-nav" aria-label="モバイルナビゲーション">
        <button
          type="button"
          className={`mobile-nav-btn ${
            viewMode === 'dictionary' && mobilePane === 'list' ? 'active' : ''
          }`}
          onClick={() => {
            setViewMode('dictionary');
            setMobilePane('list');
          }}
        >
          <List size={18} />
          <span>単語一覧</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${
            viewMode === 'dictionary' && mobilePane === 'article' ? 'active' : ''
          }`}
          onClick={() => {
            setViewMode('dictionary');
            setMobilePane('article');
          }}
        >
          <BookOpen size={18} />
          <span>辞典記事</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${viewMode === 'graph' ? 'active' : ''}`}
          onClick={() => {
            setViewMode('graph');
            setGraphDrawerOpen(false);
          }}
        >
          <Network size={18} />
          <span>全体グラフ</span>
        </button>
      </nav>

      {/* Submit / Edit Modal */}
      {modalOpen && (
        <SubmitModal
          existingEntries={data.entries}
          existingTags={data.tags.map((t) => t.name)}
          initialEntry={editingEntry}
          initialTitle={prefillTitle}
          onClose={() => setModalOpen(false)}
          onSaved={(newIndex, savedSlug, info, submittedPayload) => {
            setModalOpen(false);
            if (newIndex) {
              baseIndexRef.current = newIndex;
              setData(newIndex);
              selectTerm(savedSlug);
              showToastMessage(`保存完了: ${info} を更新し、グラフを再構築しました！`);
            } else if (submittedPayload) {
              const overlay = createPendingOverlay(savedSlug, submittedPayload);
              const overlays = savePendingOverlay(overlay);
              const base = baseIndexRef.current || data;
              setData(applyOverlaysToIndex(base, overlays));
              selectTerm(savedSlug);
              showToastMessage(`「${submittedPayload.title}」を反映しました！（${info}）`);
              pollUntilPendingSynced();
            } else {
              showToastMessage(`送信完了: ${info}`);
            }
          }}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};

export default App;
