const PRESET_TAG_COLORS: Record<string, { dot: string; bg: string; border: string; text: string }> = {
  'スラング・文化': {
    dot: '#fb7185',
    bg: 'rgba(251, 113, 133, 0.14)',
    border: 'rgba(251, 113, 133, 0.42)',
    text: '#fda4af',
  },
  '学歴・受験': {
    dot: '#f59e0b',
    bg: 'rgba(245, 158, 11, 0.14)',
    border: 'rgba(245, 158, 11, 0.42)',
    text: '#fcd34d',
  },
  資格: {
    dot: '#34d399',
    bg: 'rgba(52, 211, 153, 0.14)',
    border: 'rgba(52, 211, 153, 0.42)',
    text: '#6ee7b7',
  },
  'キャリア・資産': {
    dot: '#a78bfa',
    bg: 'rgba(167, 139, 250, 0.15)',
    border: 'rgba(167, 139, 250, 0.44)',
    text: '#c4b5fd',
  },
  '恋愛・人間関係': {
    dot: '#f472b6',
    bg: 'rgba(244, 114, 182, 0.14)',
    border: 'rgba(244, 114, 182, 0.42)',
    text: '#f9a8d4',
  },
  '〇〇理論': {
    dot: '#60a5fa',
    bg: 'rgba(96, 165, 250, 0.14)',
    border: 'rgba(96, 165, 250, 0.42)',
    text: '#93c5fd',
  },
  'AI・終末論': {
    dot: '#22d3ee',
    bg: 'rgba(34, 211, 238, 0.14)',
    border: 'rgba(34, 211, 238, 0.42)',
    text: '#67e8f9',
  },
  処方薬: {
    dot: '#fb923c',
    bg: 'rgba(251, 146, 60, 0.14)',
    border: 'rgba(251, 146, 60, 0.42)',
    text: '#fdba74',
  },
  未登録: {
    dot: '#f43f5e',
    bg: 'rgba(244, 63, 94, 0.12)',
    border: 'rgba(244, 63, 94, 0.35)',
    text: '#fda4af',
  },
};

const FALLBACK_PALETTE = [
  { dot: '#38bdf8', bg: 'rgba(56, 189, 248, 0.14)', border: 'rgba(56, 189, 248, 0.4)', text: '#7dd3fc' },
  { dot: '#fb923c', bg: 'rgba(251, 146, 60, 0.14)', border: 'rgba(251, 146, 60, 0.4)', text: '#fdba74' },
  { dot: '#e879f9', bg: 'rgba(232, 121, 249, 0.14)', border: 'rgba(232, 121, 249, 0.4)', text: '#f0abfc' },
  { dot: '#4ade80', bg: 'rgba(74, 222, 128, 0.14)', border: 'rgba(74, 222, 128, 0.4)', text: '#86efac' },
  { dot: '#facc15', bg: 'rgba(250, 204, 21, 0.14)', border: 'rgba(250, 204, 21, 0.4)', text: '#fde047' },
];

const NEUTRAL_TAG = {
  dot: '#94a3b8',
  bg: 'rgba(148, 163, 184, 0.12)',
  border: 'rgba(148, 163, 184, 0.35)',
  text: '#cbd5e1',
};

export function getTagStyle(tag: string) {
  if (!tag) return NEUTRAL_TAG;
  if (PRESET_TAG_COLORS[tag]) return PRESET_TAG_COLORS[tag];
  let hash = 0;
  for (let i = 0; i < tag.length; i++) {
    hash = (hash * 31 + tag.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_PALETTE[hash % FALLBACK_PALETTE.length];
}
