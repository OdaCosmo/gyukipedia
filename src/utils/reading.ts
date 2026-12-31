import { hasKanji, toRomajiReading } from './romaji';

interface KuromojiToken {
  surface_form: string;
  reading?: string;
}

interface KuromojiTokenizer {
  tokenize(text: string): KuromojiToken[];
}

interface KuromojiGlobal {
  builder(options: { dicPath: string }): {
    build(callback: (err: unknown, tokenizer: KuromojiTokenizer) => void): void;
  };
}

declare global {
  interface Window {
    kuromoji?: KuromojiGlobal;
  }
}

let scriptLoadPromise: Promise<KuromojiGlobal> | null = null;
let tokenizerPromise: Promise<KuromojiTokenizer> | null = null;

function resolveAssetUrl(relativePath: string): string {
  return new URL(relativePath, document.baseURI).toString();
}

function loadKuromojiScript(): Promise<KuromojiGlobal> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Browser environment required'));
  }
  if (window.kuromoji) {
    return Promise.resolve(window.kuromoji);
  }
  if (!scriptLoadPromise) {
    scriptLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = resolveAssetUrl('kuromoji/kuromoji.js');
      script.async = true;
      script.onload = () => {
        if (window.kuromoji) {
          resolve(window.kuromoji);
        } else {
          scriptLoadPromise = null;
          reject(new Error('kuromoji global missing after script load'));
        }
      };
      script.onerror = () => {
        scriptLoadPromise = null;
        reject(new Error('Failed to load kuromoji.js'));
      };
      document.head.appendChild(script);
    });
  }
  return scriptLoadPromise;
}

function getBrowserTokenizer(): Promise<KuromojiTokenizer> {
  if (!tokenizerPromise) {
    tokenizerPromise = loadKuromojiScript()
      .then(
        (kuromoji) =>
          new Promise<KuromojiTokenizer>((resolve, reject) => {
            const dicPath = new URL('kuromoji/dict/', document.baseURI).pathname;
            kuromoji.builder({ dicPath }).build((err, tokenizer) => {
              if (err || !tokenizer) {
                reject(err || new Error('Failed to build kuromoji tokenizer'));
              } else {
                resolve(tokenizer);
              }
            });
          })
      )
      .catch((err) => {
        tokenizerPromise = null;
        throw err;
      });
  }
  return tokenizerPromise;
}

/**
 * Starts loading browser kuromoji lazily (e.g. when SubmitModal opens)
 * so kanji-to-romaji conversion is instant in production (GitHub Pages).
 */
export function preloadReadingTokenizer(): void {
  if (typeof window === 'undefined' || import.meta.env.DEV) return;
  void getBrowserTokenizer().catch(() => {
    // Retry lazily if the user actually triggers conversion later
  });
}

/**
 * Converts a Japanese term title (kanji/kana/alphanumeric) into a lowercase
 * romaji reading (e.g. "渋谷駅理論" -> "shibuyaekiriron").
 * Never returns raw kanji; returns "" if kanji cannot be converted.
 */
export async function resolveRomajiReading(
  text: string,
  signal?: AbortSignal
): Promise<string> {
  const clean = text.trim();
  if (!clean) return '';

  // Fast path: no kanji at all
  if (!hasKanji(clean)) {
    return toRomajiReading(clean);
  }

  // In local dev server, use the fast Node kuromoji endpoint first
  if (import.meta.env.DEV) {
    try {
      const res = await fetch(`/api/reading?text=${encodeURIComponent(clean)}`, { signal });
      if (res.ok) {
        const json = (await res.json()) as { reading?: string };
        if (typeof json.reading === 'string' && json.reading.trim()) {
          const romaji = toRomajiReading(json.reading);
          if (romaji && !hasKanji(romaji)) {
            return romaji;
          }
        }
      }
    } catch {
      if (signal?.aborted) return '';
    }
  }

  if (signal?.aborted) return '';

  // Production (GitHub Pages) & fallback: browser kuromoji
  try {
    const tokenizer = await getBrowserTokenizer();
    if (signal?.aborted) return '';
    const tokens = tokenizer.tokenize(clean);
    const kana = tokens
      .map((t) => (t.reading && t.reading !== '*' ? t.reading : t.surface_form))
      .join('');
    const romaji = toRomajiReading(kana);
    return hasKanji(romaji) ? '' : romaji;
  } catch {
    return '';
  }
}
