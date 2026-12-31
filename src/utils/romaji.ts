const DIGRAPHS: Record<string, string> = {
  きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo',
  ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
  しゃ: 'sha', しゅ: 'shu', しょ: 'sho',
  じゃ: 'ja', じゅ: 'ju', じょ: 'jo',
  ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho',
  ぢゃ: 'ja', ぢゅ: 'ju', ぢょ: 'jo',
  にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo',
  ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo',
  びゃ: 'bya', びゅ: 'byu', びょ: 'byo',
  ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo',
  みゃ: 'mya', みゅ: 'myu', みょ: 'myo',
  りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo',
  ふぁ: 'fa', ふぃ: 'fi', ふぇ: 'fe', ふぉ: 'fo', ふゅ: 'fyu',
  てぃ: 'ti', てゅ: 'tyu', でぃ: 'di', でゅ: 'dyu', とぅ: 'tu', どぅ: 'du',
  うぃ: 'wi', うぇ: 'we', うぉ: 'wo',
  ゔぁ: 'va', ゔぃ: 'vi', ゔぇ: 've', ゔぉ: 'vo',
  しぇ: 'she', じぇ: 'je', ちぇ: 'che',
  つぁ: 'tsa', つぃ: 'tsi', つぇ: 'tse', つぉ: 'tso',
  くぁ: 'kwa', くぃ: 'kwi', くぇ: 'kwe', くぉ: 'kwo',
};

const MONOGRAPHS: Record<string, string> = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o',
  ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o',
  か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko',
  が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so',
  ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to',
  だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
  は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
  ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
  ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo',
  や: 'ya', ゆ: 'yu', よ: 'yo',
  ゃ: 'ya', ゅ: 'yu', ょ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
  わ: 'wa', ゐ: 'wi', ゑ: 'we', を: 'wo', ん: 'n',
  ゔ: 'vu',
};

export const HAS_KANJI_RE = /[\u4e00-\u9faf\u3400-\u4dbf々〆ヶ]/;

export function hasKanji(input: string): boolean {
  return HAS_KANJI_RE.test(input);
}

export function normalizeWidth(input: string): string {
  return input
    .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ');
}

export function toHiragana(input: string): string {
  return normalizeWidth(input).replace(/[\u30a1-\u30f6]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60)
  );
}

export function kanaToRomaji(input: string): string {
  const hira = toHiragana(input.trim());
  let out = '';
  let i = 0;

  while (i < hira.length) {
    const ch = hira[i];

    // Sokuon (small tsu): double the next consonant
    if (ch === 'っ' && i + 1 < hira.length) {
      const nextTwo = hira.slice(i + 1, i + 3);
      const nextRomaji = DIGRAPHS[nextTwo] || MONOGRAPHS[hira[i + 1]] || '';
      if (nextRomaji) {
        out += nextRomaji[0];
        i += 1;
        continue;
      }
    }

    // Long vowel mark
    if (ch === 'ー') {
      i += 1;
      continue;
    }

    const two = hira.slice(i, i + 2);
    if (DIGRAPHS[two]) {
      out += DIGRAPHS[two];
      i += 2;
      continue;
    }

    if (MONOGRAPHS[ch]) {
      out += MONOGRAPHS[ch];
      i += 1;
      continue;
    }

    out += ch.toLowerCase();
    i += 1;
  }

  return out;
}

export function toRomajiReading(input: string): string {
  return kanaToRomaji(input)
    .replace(/[\s・･]+/g, '')
    .toLowerCase()
    .trim();
}

export function getRomajiSortKey(title: string, reading?: string): string {
  const t = title.trim();
  if (/^[A-Za-z0-9]/.test(t)) {
    return kanaToRomaji(t).toLowerCase();
  }
  const source = (reading && reading.trim()) || t;
  return kanaToRomaji(source).toLowerCase();
}

export function getAlphabetGroup(title: string, reading?: string): string {
  const key = getRomajiSortKey(title, reading);
  const first = key[0] || '';
  if (/^[a-z]$/.test(first)) return first.toUpperCase();
  if (/^[0-9]$/.test(first)) return '0-9';
  return '#';
}
