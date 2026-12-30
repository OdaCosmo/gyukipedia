/**
 * Cloudflare Worker (Free Tier) for Gyukipedia no-Git submissions.
 * Receives new-term & edit proposals from https://odacosmo.github.io/gyukipedia/
 * and opens a Pull Request (or direct commit if SUBMIT_MODE="direct") on OdaCosmo/gyukipedia.
 */

export interface Env {
  GITHUB_TOKEN: string;   // Fine-grained PAT scoped ONLY to OdaCosmo/gyukipedia (Contents + Pull requests R/W)
  GITHUB_OWNER: string;   // "OdaCosmo"
  GITHUB_REPO: string;    // "gyukipedia"
  ALLOWED_ORIGIN?: string; // "https://odacosmo.github.io"
  SUBMIT_MODE?: 'pr' | 'direct';
  TURNSTILE_SECRET?: string;
}

interface SubmissionBody {
  slug?: string;
  title: string;
  definition: string;
  explanation?: string;
  reading?: string;
  aliases?: string[];
  tags?: string[];
  related?: string[];
  contributors?: string[];
  turnstileToken?: string;
}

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
  ふぁ: 'fa', ふぃ: 'fi', ふぇ: 'fe', ふぉ: 'fo',
  てぃ: 'ti', でぃ: 'di', とぅ: 'tu', どぅ: 'du',
  うぃ: 'wi', うぇ: 'we', うぉ: 'wo',
  ゔぁ: 'va', ゔぃ: 'vi', ゔぇ: 've', ゔぉ: 'vo',
  しぇ: 'she', じぇ: 'je', ちぇ: 'che',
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
  や: 'ya', ゆ: 'yu', よ: 'yo', ゃ: 'ya', ゅ: 'yu', ょ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
  わ: 'wa', ゐ: 'wi', ゑ: 'we', を: 'wo', ん: 'n', ゔ: 'vu',
};

function toHiragana(str: string): string {
  return str.replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

function kanaToRomaji(input: string): string {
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

function makeSafeSlug(requestedSlug: string | undefined, title: string, reading: string): string {
  if (requestedSlug?.trim()) {
    const clean = requestedSlug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    if (clean) return clean.slice(0, 64);
  }
  const romaji = kanaToRomaji(reading || title)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return romaji || `term-${Date.now().toString(36)}`;
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function buildCorsHeaders(request: Request, env: Env): Record<string, string> {
  const reqOrigin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGIN || 'https://odacosmo.github.io').trim();
  const isAllowed =
    reqOrigin === allowed ||
    reqOrigin.startsWith('http://127.0.0.1:') ||
    reqOrigin.startsWith('http://localhost:');

  return {
    'Access-Control-Allow-Origin': isAllowed ? reqOrigin : allowed,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const corsHeaders = buildCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }
    if (request.method !== 'POST') {
      return Response.json({ error: 'Method Not Allowed' }, { status: 405, headers: corsHeaders });
    }

    if (!env.GITHUB_TOKEN) {
      return Response.json(
        { error: 'Server token is not configured yet.' },
        { status: 500, headers: corsHeaders }
      );
    }

    let payload: SubmissionBody;
    try {
      payload = (await request.json()) as SubmissionBody;
    } catch {
      return Response.json({ error: 'Invalid JSON body' }, { status: 400, headers: corsHeaders });
    }

    const title = String(payload.title || '').trim();
    const definition = String(payload.definition || '').trim();
    const explanation = String(payload.explanation || '').trim();

    if (!title || !definition) {
      return Response.json(
        { error: '単語名と定義は必須です。' },
        { status: 400, headers: corsHeaders }
      );
    }
    if (title.length > 80 || definition.length > 1200 || explanation.length > 6000) {
      return Response.json(
        { error: '文字数が上限を超えています。' },
        { status: 400, headers: corsHeaders }
      );
    }

    // Optional Cloudflare Turnstile bot check
    if (env.TURNSTILE_SECRET) {
      if (!payload.turnstileToken) {
        return Response.json(
          { error: 'Bot verification required.' },
          { status: 403, headers: corsHeaders }
        );
      }
      const verify = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          secret: env.TURNSTILE_SECRET,
          response: payload.turnstileToken,
        }),
      });
      const verifyJson = (await verify.json()) as { success: boolean };
      if (!verifyJson.success) {
        return Response.json(
          { error: 'Bot verification failed.' },
          { status: 403, headers: corsHeaders }
        );
      }
    }

    const reading = String(payload.reading || '').trim() || toHiragana(title);
    const aliases = (payload.aliases || []).map((s) => String(s).trim()).filter(Boolean).slice(0, 10);
    const tags = (payload.tags || []).map((s) => String(s).trim()).filter(Boolean).slice(0, 8);
    const related = (payload.related || []).map((s) => String(s).trim()).filter(Boolean).slice(0, 15);
    const contributors = (payload.contributors || [])
      .map((s) => String(s).trim())
      .filter(Boolean)
      .slice(0, 10);

    const isExplicitEdit = Boolean(payload.slug?.trim());
    let slug = makeSafeSlug(payload.slug, title, reading);
    let filePath = `entries/${slug}.md`;

    const owner = env.GITHUB_OWNER || 'OdaCosmo';
    const repo = env.GITHUB_REPO || 'gyukipedia';
    const apiBase = `https://api.github.com/repos/${owner}/${repo}`;
    const ghHeaders = {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'gyukipedia-worker',
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    const commitIdentity = {
      name: 'OdaCosmo',
      email: '338553127+OdaCosmo@users.noreply.github.com',
    };

    // 1. Check main branch head SHA
    const refRes = await fetch(`${apiBase}/git/ref/heads/main`, { headers: ghHeaders });
    if (!refRes.ok) {
      return Response.json(
        { error: 'GitHub リポジトリの参照に失敗しました。' },
        { status: 502, headers: corsHeaders }
      );
    }
    const refJson = (await refRes.json()) as { object: { sha: string } };

    // 2. Check if entry file already exists (edit vs new)
    let existingSha: string | undefined;
    const existingRes = await fetch(`${apiBase}/contents/${encodeURIComponent(filePath)}?ref=main`, {
      headers: ghHeaders,
    });
    if (existingRes.ok) {
      const existingJson = (await existingRes.json()) as { sha?: string };
      if (isExplicitEdit) {
        existingSha = existingJson.sha;
      } else {
        // Avoid accidentally overwriting an existing entry on slug collision for a new term
        slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
        filePath = `entries/${slug}.md`;
      }
    }
    const isEdit = Boolean(existingSha);

    // 3. Format Markdown (exact match with Gyukipedia schema)
    const today = new Date().toISOString().slice(0, 10);
    const mdLines = [
      '---',
      `title: ${JSON.stringify(title)}`,
      `reading: ${JSON.stringify(reading)}`,
      ...(aliases.length ? ['aliases:', ...aliases.map((a) => `  - ${JSON.stringify(a)}`)] : []),
      ...(tags.length ? ['tags:', ...tags.map((t) => `  - ${JSON.stringify(t)}`)] : []),
      ...(related.length ? ['related:', ...related.map((r) => `  - ${JSON.stringify(`[[${r}]]`)}`)] : []),
      ...(contributors.length
        ? ['contributors:', ...contributors.map((c) => `  - ${JSON.stringify(c)}`)]
        : []),
      `updated_at: ${JSON.stringify(today)}`,
      '---',
      '',
      '## 定義',
      definition,
      ...(explanation ? ['', ...(explanation.startsWith('## ') ? [] : ['## 解説']), explanation] : []),
      '',
    ].join('\n');

    const contentBase64 = utf8ToBase64(mdLines);
    const submitMode = env.SUBMIT_MODE === 'direct' ? 'direct' : 'pr';

    if (submitMode === 'direct') {
      const putRes = await fetch(`${apiBase}/contents/${encodeURIComponent(filePath)}`, {
        method: 'PUT',
        headers: ghHeaders,
        body: JSON.stringify({
          message: isEdit ? `entry: update ${title}` : `entry: add ${title}`,
          content: contentBase64,
          branch: 'main',
          author: commitIdentity,
          committer: commitIdentity,
          ...(existingSha ? { sha: existingSha } : {}),
        }),
      });
      if (!putRes.ok) {
        const errText = await putRes.text();
        return Response.json(
          { error: `GitHub への保存に失敗しました (${putRes.status}): ${errText.slice(0, 140)}` },
          { status: 502, headers: corsHeaders }
        );
      }
      return Response.json(
        { ok: true, mode: 'github-direct', isEdit, slug, filePath },
        { status: 200, headers: corsHeaders }
      );
    }

    // PR mode (default — safe moderation)
    const branchName = `entry/${slug}-${Date.now().toString(36)}`;
    const branchRes = await fetch(`${apiBase}/git/refs`, {
      method: 'POST',
      headers: ghHeaders,
      body: JSON.stringify({ ref: `refs/heads/${branchName}`, sha: refJson.object.sha }),
    });
    if (!branchRes.ok) {
      return Response.json(
        { error: '提案用ブランチの作成に失敗しました。' },
        { status: 502, headers: corsHeaders }
      );
    }

    const putRes = await fetch(`${apiBase}/contents/${encodeURIComponent(filePath)}`, {
      method: 'PUT',
      headers: ghHeaders,
      body: JSON.stringify({
        message: isEdit ? `entry: update ${title}` : `entry: add ${title}`,
        content: contentBase64,
        branch: branchName,
        author: commitIdentity,
        committer: commitIdentity,
        ...(existingSha ? { sha: existingSha } : {}),
      }),
    });
    if (!putRes.ok) {
      return Response.json(
        { error: 'Markdown ファイルの保存に失敗しました。' },
        { status: 502, headers: corsHeaders }
      );
    }

    const prBody = [
      'Gyukipedia フォームからの投稿（GitHub アカウント不要窓口）',
      '',
      `- **種別**: ${isEdit ? '編集提案' : '新語追加'}`,
      `- **単語**: ${title}`,
      `- **読み**: ${reading}`,
      ...(tags.length ? [`- **タグ**: ${tags.join(', ')}`] : []),
      ...(contributors.length ? [`- **投稿者**: ${contributors.join(', ')}`] : []),
      '',
      '### 定義',
      definition,
      ...(explanation ? ['', '### 解説', explanation] : []),
    ].join('\n');

    const prRes = await fetch(`${apiBase}/pulls`, {
      method: 'POST',
      headers: ghHeaders,
      body: JSON.stringify({
        title: `${isEdit ? '編集提案' : '新語提案'}: ${title}`,
        head: branchName,
        base: 'main',
        body: prBody,
      }),
    });
    if (!prRes.ok) {
      return Response.json(
        { error: 'Pull Request の作成に失敗しました。' },
        { status: 502, headers: corsHeaders }
      );
    }

    const prJson = (await prRes.json()) as { html_url?: string; number?: number };
    return Response.json(
      {
        ok: true,
        mode: 'github-pr',
        isEdit,
        prUrl: prJson.html_url,
        prNumber: prJson.number,
        slug,
      },
      { status: 201, headers: corsHeaders }
    );
  },
};
