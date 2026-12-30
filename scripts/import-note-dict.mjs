import fs from 'node:fs';
import path from 'node:path';
import { ENTRIES_DIR, toHiragana, writeIndexFile } from './build-index.mjs';
import { textToHiraganaReading } from './reading-helper.mjs';

const sourcePath = process.argv[2];
if (!sourcePath || !fs.existsSync(sourcePath)) {
  console.error('Usage: node scripts/import-note-dict.mjs <path-to-note-dictionary-article.md>');
  process.exit(1);
}

// Hepburn romaji converter for clean ASCII filenames
const DIGRAPHS = {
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
  ふぁ: 'fa', ふぃ: 'fi', ふぇ: 'fe', ふぉ: 'fo',
  てぃ: 'ti', でぃ: 'di', とぅ: 'tu', どぅ: 'du',
  うぃ: 'wi', うぇ: 'we', うぉ: 'wo',
  ゔぁ: 'va', ゔぃ: 'vi', ゔぇ: 've', ゔぉ: 'vo',
  しぇ: 'she', じぇ: 'je', ちぇ: 'che',
};
const MONOGRAPHS = {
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
  や: 'ya', ゆ: 'yu', よ: 'yo', ゃ: 'ya', ゅ: 'yu', ょ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
  わ: 'wa', ゐ: 'wi', ゑ: 'we', を: 'wo', ん: 'n', ゔ: 'vu',
};

function kanaToRomaji(input) {
  const hira = toHiragana(input.trim());
  let out = '';
  let i = 0;
  while (i < hira.length) {
    const ch = hira[i];
    if (ch === 'っ' && i + 1 < hira.length) {
      const next = DIGRAPHS[hira.slice(i + 1, i + 3)] || MONOGRAPHS[hira[i + 1]] || '';
      if (next) {
        out += next[0];
        i += 1;
        continue;
      }
    }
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

function makeAsciiSlug(title, reading, usedSlugs) {
  const base = kanaToRomaji(reading || title)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  let candidate = base || 'term';
  let idx = 2;
  while (usedSlugs.has(candidate)) {
    candidate = `${base || 'term'}-${idx++}`;
  }
  usedSlugs.add(candidate);
  return candidate;
}

// Explicit accurate readings for ateji, abbreviations, and domain slang
const READING_OVERRIDES = {
  '無キャ': 'むきゃ',
  '〇〇ヤマト': 'まるまるやまと',
  '予後／予前': 'よご',
  'acmenate': 'acmenate',
  '牛年会／シン年会': 'ぎゅうねんかい',
  '公遺症': 'こういしょう',
  '内申美人／内申醜女': 'ないしんびじん',
  't／k／s': 'tks',
  'sョーンk': 'shoonk',
  '地頭限界': 'じあたまでんかい',
  '中受発狂界隈': 'ちゅうじゅはっきょうかいわい',
  '種類物男子校': 'しゅるいぶつだんしこう',
  '御三卿': 'ごさんきょう',
  '所詮地方大': 'しょせんちほうだい',
  '鴨川芸': 'かもがわげい',
  'Ⓡ大': 'あーるだい',
  'ヴォル大': 'ゔぉるだい',
  '日金麻巣': 'にっきんます',
  '茗荷谷': 'みょうがだに',
  '絶命館': 'ぜつめいかん',
  '低学校': 'ていがっこう',
  '覇王学部': 'はおうがくぶ',
  '海鮮弁': 'かいせんべん',
  'ガンダム弁': 'がんだむべん',
  'ムシームシ／ユシーユシ': 'むしーむし',
  '発音の階級検問': 'はつおんのかいきゅうけんもん',
  '第二関西速度': 'だいにかんさいそくど',
  '旧家族': 'きゅうかぞく',
  'た東バ引': 'たとうばひき',
  '上の世界': 'うえのせかい',
  '都心四区': 'としんよんく',
  '階級上昇負荷': 'かいきゅうじょうしょうふか',
  '見てるか中学生の俺': 'みてるかちゅうがくせいのおれ',
  '神の騎士団': 'かみのきしだん',
  '発達特性の鼠返し': 'はったつとくせいのねずみがえし',
  '僻地でラジオ体操': 'へきちでらじおたいそう',
  '2年目毒親': 'にねんめどくおや',
  '偽装趣味': 'ぎそうしゅみ',
  '魂の格': 'たましいのかく',
  '血尿ドリンクバー': 'けつにょうどりんくばー',
  '実家塹壕戦': 'じっかざんごうせん',
  '死の舞踏': 'しのぶとう',
  '無キャング＋': 'むきゃんぐぷらす',
  '給料と資産の二重心中': 'きゅうりょうとしさんのにじゅうしんじゅう',
  '幻資痛': 'げんしつう',
  '億っている': 'おくっている',
  '親金ブースト': 'おやきんぶーすと',
  'こどもNISA格差': 'こどもにーさかくさ',
  '資本集約型JTC': 'しほんしゅうやくがたじぇーてぃーしー',
  '飲み会の鳥刺し禁止令': 'のみかいのとりさしきんしれい',
  'TQ': 'tq',
  '無キャップル': 'むきゃっぷる',
  'ゼクシィ持ってイキ告': 'ぜくしぃもっていきこく',
  '同伴者学歴決済': 'どうはんしゃがくれきけっさい',
  '末代サンバ': 'まつだいさんば',
  '嫉妬「させられる」理論／嫉妬「できない」': 'しっとさせられるりろん',
  '鍼灸理論': 'しんきゅうりろん',
  '北岳理論': 'きただけりろん',
  '岩倉具視理論': 'いわくらともみりろん',
  '対数理論': 'たいすうりろん',
  '眞子さま理論': 'まこさまりろん',
  '孔雀理論': 'くじゃくりろん',
  '三菱商事托卵赤ポスダンクシュート理論': 'みつびししょうじたくらんあかぽすだんくしゅーとりろん',
  '肉じゃが作りすぎちゃった理論': 'にくじゃがつくりすぎちゃったりろん',
  'ギュ鳴らし／ギュ後': 'ぎゅならし',
  'AI伝書鳩': 'aiでんしょばと',
  '若年AI老害': 'じゃくねんえーあいろうがい',
  '星律者': 'せいりつしゃ',
  'ヌクモ倫理': 'ぬくもりんり',
  '自由意志大政奉還': 'じゆういしたいせいほうかん',
  'シン平時': 'しんへいじ',
  'ウルトラデフレ／デジタル封建制': 'うるとらでふれ',
  '脳汁至上主義／魂路振り分け': 'のうじるしじょうしゅぎ',
  '魂の沙汰': 'たましいのさた',
  '種付け理論': 'たねつけりろん',
};

// Fix typo in reading override above
READING_OVERRIDES['地頭限界'] = 'じあたまでんかい'.replace('でんかい', 'げんかい');

// Dual headings where the second side is a pure alias / emoji rather than a compound title
const SPLIT_TO_ALIAS_TITLES = new Set([
  'ピエロ／🤡',
  '無キャ／🫥',
  'ポワイ／ポーポワイ',
  '尾根害死魔巣／汚根害死魔巣',
  '地頭限界／ジアゲン',
  'ピエロンナ／🤡🎀',
  '顔面テンソル理論／テンソル整い',
  '星律者／コスモリン',
]);

function parseHeading(rawHeading) {
  let text = rawHeading.replace(/とは\s*$/, '').trim();
  const aliases = [];
  let explicitReading = '';

  // Extract trailing parenthetical （...）
  const parenMatch = text.match(/^(.*?)（([^）]+)）$/);
  if (parenMatch) {
    const main = parenMatch[1].trim();
    const inner = parenMatch[2].trim();
    text = main;
    // Check if inner is a pure reading (hiragana/katakana/middle-dot/long vowel)
    if (/^[\u3040-\u30ffー・\s]+$/.test(inner) && !['タマカク', '魂振り'].includes(inner)) {
      explicitReading = toHiragana(inner.replace(/・/g, ''));
    } else {
      aliases.push(inner);
    }
  }

  let title = text;
  if (SPLIT_TO_ALIAS_TITLES.has(text)) {
    const parts = text.split('／').map((s) => s.trim()).filter(Boolean);
    title = parts[0];
    for (const p of parts.slice(1)) aliases.push(p);
  } else if (text.includes('／')) {
    const parts = text.split('／').map((s) => s.trim()).filter(Boolean);
    for (const p of parts) {
      if (p.length >= 2) aliases.push(p);
    }
  }

  // Helpful extra aliases for common references
  if (title === 't／k／s') aliases.push('t/k/s', 't出身', 't出身k');
  if (title === 'ピエメーター') aliases.push('ピエメ');
  if (title === 'アビトられる') aliases.push('ABTR');
  if (title === '魂の格') aliases.push('タマカク');
  if (title === 'コスモオーダー') aliases.push('星律');
  if (title === '脳汁至上主義／魂路振り分け') aliases.push('魂振り');
  if (title === '嫉妬「させられる」理論／嫉妬「できない」') {
    aliases.push('嫉妬「させられる」理論', '嫉妬「できない」', '嫉妬できない');
  }
  if (title === '和歌李真下') aliases.push('和歌李魔閃');
  if (title === '湯茶駄目四') aliases.push('夜茶駄目四');

  return {
    title,
    aliases: Array.from(new Set(aliases.filter((a) => a && a !== title))),
    explicitReading,
  };
}

function assignTags(chapterNum, title, text) {
  const tags = new Set();

  if (chapterNum === 1) {
    tags.add('スラング・文化');
  } else if (chapterNum === 2) {
    tags.add('学歴・受験');
    if (/(資格|司法試験|予備試験|弁護士|会計士|予備校|伊藤塾|加藤ゼミナール|ムシームシ|海鮮弁|ガンダム弁)/.test(title + text)) {
      tags.add('資格');
    }
  } else if (chapterNum === 3) {
    tags.add('キャリア・資産');
    if (/(学歴|受験|中学|高校|東大|京大)/.test(text) && /(学歴|中学生|旧家族|第二関西速度)/.test(title + text)) {
      tags.add('学歴・受験');
    }
  } else if (chapterNum === 4) {
    tags.add('恋愛・人間関係');
  } else if (chapterNum === 5) {
    tags.add('〇〇理論');
    if (/(AI|ギュ|シンギュラリティ|対数|りなっくん|Linux)/.test(title + text)) {
      tags.add('AI・終末論');
    }
    if (/(受験|入試|模試|東大|京大|試験|北岳|武蔵|プリクラ|論述)/.test(title + text)) {
      tags.add('学歴・受験');
    }
    if (/(就活|就職|資産|NISA|勤務地|給料|出世|ピチュー|ジオアービトラージ|生前贈与)/.test(title + text)) {
      tags.add('キャリア・資産');
    }
    if (/(恋愛|モテ|異性|女性|恋人|失恋|孔雀|眞子さま|チャージスポット|アンティーク|メタプラ|肉じゃが|顔面テンソル)/.test(title + text)) {
      tags.add('恋愛・人間関係');
    }
  } else if (chapterNum === 6) {
    if (['ストラテラ', '魂の沙汰', 'イソトレチノイン'].includes(title)) {
      tags.add('処方薬');
    } else if (title === '原義') {
      tags.add('スラング・文化');
    } else if (title === '種付け理論') {
      tags.add('〇〇理論');
      tags.add('恋愛・人間関係');
    } else {
      tags.add('AI・終末論');
    }
  }

  return Array.from(tags);
}

/**
 * Split a paragraph into definition (first sentence) and explanation (rest).
 */
function splitFirstSentence(paragraph) {
  const clean = paragraph.replace(/\s+/g, ' ').trim();
  // Find first Japanese period '。' not inside 「」/『』/（）
  let depth = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if ('「『（('.includes(ch)) depth++;
    else if ('」』）)'.includes(ch)) depth = Math.max(0, depth - 1);
    else if (ch === '。' && depth === 0) {
      const def = clean.slice(0, i + 1).trim();
      const rest = clean.slice(i + 1).trim();
      return { definition: def, explanation: rest };
    }
  }
  return { definition: clean, explanation: '' };
}

// Curated thematic & conceptual clusters from the dictionary itself
const SEMANTIC_CLUSTERS = [
  ['ピエロ', 'ゲチ', 'どうなんだ', 'たまらない', 'おれおま', '露悪', '敵一覧表', '思想捻転', 'ユダ', 'シャオ'],
  ['和歌李真下', '尾根害死魔巣', '湯茶駄目四', '鷲谷内海', 'ポワイ', 'ゾォ', '〇〇ヤマト', '話終わる', 'なんでもありか‼️'],
  ['エッジ', 'タマカクエッジ逆数理論', '魂の格', 'acmenate', '鍼灸理論'],
  ['原義', 'ギュられる', '血尿ドリンクバー', 'ガンダム弁'],
  ['無キャ', '無キャング＋', '無キャップル', '偽装趣味', 'あらすじ理論', '発狂郊外', 'キョハ'],
  ['コウリッチュー', 'アポカリプス', '公遺症', '内申美人／内申醜女', 'あっくん', '波動'],
  ['種類物男子校', '御三卿', 'メイモン', '足湯', '中受発狂界隈', 'セルフ男子校'],
  ['地頭限界', 'ジアゲンタウン', '運ガキ', '発音の階級検問', '日本史虐待'],
  ['貫通', '所詮地方大', '鴨川芸', 'Ⓡ大', 'ヴォル大', '日金麻巣', '茗荷谷', '絶命館', '低学校', '覇王学部', '本質', 'シャマゲーター'],
  ['イクーイク', '漫画', '海鮮弁', 'ガンダム弁', 'ムシームシ／ユシーユシ', 'まんまる'],
  ['t／k／s', 'sョーンk', '第二関西速度', '旧家族', 'た東バ引', '上の世界', '都心四区', '階級上昇負荷', '見てるか中学生の俺'],
  ['神の騎士団', 'カイカンチュア', '進撃の巨人', 'ソルーソル', 'エリサラ馬力', 'ピチュー理論'],
  ['発達特性の鼠返し', 'シャカチカ', '僻地でラジオ体操', '2年目毒親', '飲み会の鳥刺し禁止令'],
  ['血尿ドリンクバー', 'ガショリン', '幻資痛', '独房', 'アマンレジデンス', 'ホワイトカラー密集マンション'],
  ['実家塹壕戦', '死の舞踏', '給料と資産の二重心中', 'セルフ生前贈与理論'],
  ['億っている', '親金ブースト', 'こどもNISA格差', '運ガキ'],
  ['資本集約型JTC', 'ジオアービトラージ理論', 'アビトられる'],
  ['ピエロンナ', 'ゲチモンナ', 'キャワ', 'サピオンナ', 'オンイモ', 'ペアロンナ', 'ゼクシィ持ってイキ告'],
  ['ピエメーター', 'ピエメーターホモバトル', 'TQ', '竹馬', '砂異射精留', '同伴者学歴決済', '末代サンバ'],
  ['武蔵理論', 'シン武蔵理論', 'まんまる', '試行回数理論', 'プリクラ理論'],
  ['地獄理論', 'ヤジロベー理論', '嫉妬「させられる」理論／嫉妬「できない」', '気圧理論', '大義名分理論', '神経衰弱理論'],
  ['世界ランク理論', '北岳理論', 'カニカマ理論', 'アンロック理論', 'ライオンキング理論', '糸電話理論', 'シラスウナギ理論', '盆栽理論', '岩倉具視理論'],
  ['顔面テンソル理論', '眞子さま理論', '孔雀理論', 'アンティーク理論', 'メタプラ理論', 'チャージスポット理論', '肉じゃが作りすぎちゃった理論', '三菱商事托卵赤ポスダンクシュート理論', '種付け理論'],
  ['ギュられる', 'ギュ鳴らし／ギュ後', '牛羅李真下', '牛年会／シン年会', 'シン平時', '対数理論', 'りなっくん理論'],
  ['AI伝書鳩', 'ミートプロキシ', '承認エンターキーの楽園', '若年AI老害', 'チャッピー', 'トークン'],
  ['ヌクモリン', 'ヌクモ倫理', '星律者', 'コスモオーダー', 'メタバース靖国神社', '自由意志大政奉還', '文化祭チケット', 'ウルトラデフレ／デジタル封建制', '脳汁至上主義／魂路振り分け'],
  ['ストラテラ', '魂の沙汰', 'イソトレチノイン'],
  ['オタクネット学級委員会', '露悪', '波動'],
  ['予後／予前', 'セルフ男子校', '内申美人／内申醜女'],
];

// Build pair map from semantic clusters (connect adjacent items + hub item [0] in each cluster)
function buildSemanticRelatedMap(validTitles) {
  const map = new Map();
  const addPair = (a, b) => {
    if (a === b || !validTitles.has(a) || !validTitles.has(b)) return;
    if (!map.has(a)) map.set(a, new Set());
    if (!map.has(b)) map.set(b, new Set());
    map.get(a).add(b);
    map.get(b).add(a);
  };

  for (const cluster of SEMANTIC_CLUSTERS) {
    const valid = cluster.filter((t) => validTitles.has(t));
    if (valid.length < 2) continue;
    const hub = valid[0];
    for (let i = 1; i < valid.length; i++) {
      addPair(hub, valid[i]);
      if (i > 1 && i < 4) {
        addPair(valid[i - 1], valid[i]);
      }
    }
  }
  return map;
}

// Generic words that shouldn't auto-link unless explicitly quoted or >=3 chars
const AMBIGUOUS_SHORT_TERMS = new Set([
  '漫画',
  '本質',
  '波動',
  '貫通',
  '足湯',
  '独房',
  '竹馬',
  '原義',
  '予後',
  '予前',
  'キャワ',
  'ゲチ',
  'ゾォ',
  'ユダ',
  '露悪',
  'シャオ',
  'キョハ',
]);

function autoInsertWikilinks(text, selfTitle, matchCandidates, alreadyLinkedTitles) {
  if (!text) return text;
  let result = text;

  for (const cand of matchCandidates) {
    if (cand.title === selfTitle) continue;
    if (alreadyLinkedTitles.has(cand.title)) continue;
    const term = cand.matchText;

    // Avoid linking inside existing [[...]]
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let regex;
    if (AMBIGUOUS_SHORT_TERMS.has(term)) {
      // Match only when explicitly quoted like 『本質』 or 「原義」
      regex = new RegExp(`([「『])${escaped}([」』])`);
      const m = result.match(regex);
      if (m) {
        const replacement =
          term === cand.title
            ? `${m[1]}[[${cand.title}]]${m[2]}`
            : `${m[1]}[[${cand.title}|${term}]]${m[2]}`;
        result = result.replace(regex, replacement);
        alreadyLinkedTitles.add(cand.title);
      }
      continue;
    }

    // Standard match outside existing [[...]]
    // Split on [[...]] tokens so we never nest wikilinks
    const segments = result.split(/(\[\[[^\]]+\]\])/g);
    let replaced = false;
    for (let i = 0; i < segments.length; i++) {
      if (segments[i].startsWith('[[') && segments[i].endsWith(']]')) continue;
      const idx = segments[i].indexOf(term);
      if (idx !== -1) {
        // For ASCII terms, ensure word boundaries so 'TQ' doesn't match inside another word
        if (/^[A-Za-z0-9]+$/.test(term)) {
          const before = idx > 0 ? segments[i][idx - 1] : '';
          const after = segments[i][idx + term.length] || '';
          if (/[A-Za-z0-9]/.test(before) || /[A-Za-z0-9]/.test(after)) continue;
        }
        const linkToken = term === cand.title ? `[[${cand.title}]]` : `[[${cand.title}|${term}]]`;
        segments[i] = segments[i].slice(0, idx) + linkToken + segments[i].slice(idx + term.length);
        replaced = true;
        break;
      }
    }
    if (replaced) {
      result = segments.join('');
      alreadyLinkedTitles.add(cand.title);
    }
  }

  return result;
}

async function main() {
  const raw = fs.readFileSync(sourcePath, 'utf-8');
  const lines = raw.split(/\r?\n/);

  let currentChapter = 0;
  let currentHeading = null;
  let currentBodyLines = [];
  const parsedEntries = [];

  const flush = () => {
    if (!currentHeading) return;
    const text = currentBodyLines.join('\n').trim();
    if (text && currentChapter >= 1 && currentChapter <= 6) {
      parsedEntries.push({
        chapter: currentChapter,
        rawHeading: currentHeading,
        text,
      });
    }
    currentHeading = null;
    currentBodyLines = [];
  };

  for (const line of lines) {
    const h2 = line.match(/^##\s+第(\d)章：/);
    if (h2) {
      flush();
      currentChapter = Number(h2[1]);
      continue;
    }
    if (/^##\s+/.test(line)) {
      flush();
      currentChapter = 0;
      continue;
    }
    const h3 = line.match(/^###\s+(.+)$/);
    if (h3 && currentChapter >= 1 && currentChapter <= 6) {
      flush();
      currentHeading = h3[1].trim();
      continue;
    }
    if (currentHeading) {
      currentBodyLines.push(line);
    }
  }
  flush();

  console.log(`[import] Parsed ${parsedEntries.length} entries from source`);

  const usedSlugs = new Set();
  const entries = [];

  for (const item of parsedEntries) {
    const { title, aliases, explicitReading } = parseHeading(item.rawHeading);
    let reading = READING_OVERRIDES[title] || explicitReading || '';
    if (!reading) {
      reading = await textToHiraganaReading(title);
    }
    const slug = makeAsciiSlug(title, reading, usedSlugs);
    const tags = assignTags(item.chapter, title, item.text);
    const { definition, explanation } = splitFirstSentence(item.text);

    entries.push({
      slug,
      title,
      reading,
      aliases,
      tags,
      definition,
      explanation,
    });
  }

  // Build sorted candidate list (longest match text first) for cross-linking
  const matchCandidates = [];
  const seenCand = new Set();
  for (const e of entries) {
    const forms = [e.title, ...e.aliases];
    for (const f of forms) {
      const clean = f.trim();
      if (clean.length < 2) continue;
      if (/^[\p{Emoji_Presentation}\p{Extended_Pictographic}]+$/u.test(clean)) continue;
      if (clean === '〇〇ヤマト' || clean === 't/k/s' || clean === 't／k／s') continue;
      const key = `${e.title}::${clean}`;
      if (!seenCand.has(key)) {
        seenCand.add(key);
        matchCandidates.push({ title: e.title, matchText: clean });
      }
    }
  }
  matchCandidates.sort((a, b) => b.matchText.length - a.matchText.length);

  // Clear old sample entries and write all 172 real Markdown files
  if (fs.existsSync(ENTRIES_DIR)) {
    for (const f of fs.readdirSync(ENTRIES_DIR)) {
      if (f.endsWith('.md')) fs.unlinkSync(path.join(ENTRIES_DIR, f));
    }
  } else {
    fs.mkdirSync(ENTRIES_DIR, { recursive: true });
  }

  const validTitles = new Set(entries.map((e) => e.title));
  const semanticRelatedMap = buildSemanticRelatedMap(validTitles);

  const today = '2026-12-30';
  for (const e of entries) {
    const linked = new Set();
    const defLinked = autoInsertWikilinks(e.definition, e.title, matchCandidates, linked);
    const expLinked = autoInsertWikilinks(e.explanation, e.title, matchCandidates, linked);

    // Add curated semantic related links (excluding ones already linked inline, max 4)
    const extraRelated = Array.from(semanticRelatedMap.get(e.title) || [])
      .filter((t) => !linked.has(t))
      .slice(0, 4);

    const mdLines = [
      '---',
      `title: ${JSON.stringify(e.title)}`,
      `reading: ${JSON.stringify(e.reading)}`,
      ...(e.aliases.length ? ['aliases:', ...e.aliases.map((a) => `  - ${JSON.stringify(a)}`)] : []),
      ...(e.tags.length ? ['tags:', ...e.tags.map((t) => `  - ${JSON.stringify(t)}`)] : []),
      ...(extraRelated.length
        ? ['related:', ...extraRelated.map((r) => `  - ${JSON.stringify(`[[${r}]]`)}`)]
        : []),
      `updated_at: ${JSON.stringify(today)}`,
      '---',
      '',
      '## 定義',
      defLinked,
      ...(expLinked ? ['', '## 解説', expLinked] : []),
      '',
    ];

    fs.writeFileSync(path.join(ENTRIES_DIR, `${e.slug}.md`), mdLines.join('\n'), 'utf-8');
  }

  const indexData = writeIndexFile();
  console.log(
    `[import] Done! ${indexData.stats.totalEntries} entries, ${indexData.stats.totalLinks} links, ${indexData.stats.totalTags} tags`
  );
  console.log('[import] Tags:', indexData.tags.map((t) => `${t.name}(${t.count})`).join(', '));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
