import path from 'node:path';
import kuromoji from 'kuromoji';
import { toHiragana } from './build-index.mjs';

const DIC_PATH = path.resolve(import.meta.dirname, '..', 'node_modules', 'kuromoji', 'dict');

let tokenizerPromise = null;

function getTokenizer() {
  if (!tokenizerPromise) {
    tokenizerPromise = new Promise((resolve, reject) => {
      kuromoji.builder({ dicPath: DIC_PATH }).build((err, tokenizer) => {
        if (err) reject(err);
        else resolve(tokenizer);
      });
    });
  }
  return tokenizerPromise;
}

const HAS_KANJI_RE = /[\u4e00-\u9faf\u3400-\u4dbf々]/;

export async function textToHiraganaReading(text) {
  const clean = String(text || '').trim();
  if (!clean) return '';

  // Fast path: no kanji, just normalize katakana to hiragana
  if (!HAS_KANJI_RE.test(clean)) {
    return toHiragana(clean);
  }

  try {
    const tokenizer = await getTokenizer();
    const tokens = tokenizer.tokenize(clean);
    const katakana = tokens
      .map((t) => (t.reading && t.reading !== '*' ? t.reading : t.surface_form))
      .join('');
    return toHiragana(katakana);
  } catch {
    return toHiragana(clean);
  }
}
