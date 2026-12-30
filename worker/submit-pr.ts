/**
 * Production template for Cloudflare Workers (Free Tier).
 * Receives form submissions from Gyukipedia (no GitHub login needed for contributors),
 * verifies Cloudflare Turnstile, and opens a Pull Request on OdaCosmo/gyukipedia
 * using an OdaCosmo-owned GitHub App or fine-grained token.
 */

export interface Env {
  GITHUB_TOKEN: string; // Fine-grained PAT or GitHub App installation token owned by OdaCosmo
  GITHUB_OWNER: string; // "OdaCosmo"
  GITHUB_REPO: string;  // "gyukipedia"
  TURNSTILE_SECRET?: string;
  ALLOWED_ORIGIN?: string;
}

interface SubmissionBody {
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

function toHiragana(str: string): string {
  return str.replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const corsHeaders = {
      'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
    }

    const payload = (await request.json()) as SubmissionBody;
    const title = payload.title?.trim() || '';
    const definition = payload.definition?.trim() || '';
    const explanation = payload.explanation?.trim() || '';

    if (!title || !definition) {
      return Response.json(
        { error: '単語名と定義は必須です。' },
        { status: 400, headers: corsHeaders }
      );
    }

    if (env.TURNSTILE_SECRET && payload.turnstileToken) {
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
        return Response.json({ error: 'Bot verification failed' }, { status: 403, headers: corsHeaders });
      }
    }

    const slug =
      title
        .toLowerCase()
        .replace(/[\s/\\:?#[\]@!$&'()*+,;=]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '') || `term-${Date.now()}`;

    const ghHeaders = {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'gyukipedia-worker',
      'Content-Type': 'application/json',
    };
    const apiBase = `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}`;

    const refRes = await fetch(`${apiBase}/git/ref/heads/main`, { headers: ghHeaders });
    if (!refRes.ok) {
      return Response.json({ error: 'Failed to read main branch' }, { status: 502, headers: corsHeaders });
    }
    const refJson = (await refRes.json()) as { object: { sha: string } };
    const branchName = `entry/${slug}-${Date.now().toString(36)}`;

    await fetch(`${apiBase}/git/refs`, {
      method: 'POST',
      headers: ghHeaders,
      body: JSON.stringify({ ref: `refs/heads/${branchName}`, sha: refJson.object.sha }),
    });

    const today = new Date().toISOString().slice(0, 10);
    const reading = payload.reading?.trim() || toHiragana(title);
    const aliases = (payload.aliases || []).map((s) => s.trim()).filter(Boolean);
    const tags = (payload.tags || []).map((s) => s.trim()).filter(Boolean);
    const related = (payload.related || []).map((s) => s.trim()).filter(Boolean);
    const contributors = (payload.contributors || []).map((s) => s.trim()).filter(Boolean);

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

    const contentBase64 = btoa(unescape(encodeURIComponent(mdLines)));

    await fetch(`${apiBase}/contents/entries/${encodeURIComponent(slug)}.md`, {
      method: 'PUT',
      headers: ghHeaders,
      body: JSON.stringify({
        message: `entry: add ${title}`,
        content: contentBase64,
        branch: branchName,
      }),
    });

    const prRes = await fetch(`${apiBase}/pulls`, {
      method: 'POST',
      headers: ghHeaders,
      body: JSON.stringify({
        title: `新語提案: ${title}`,
        head: branchName,
        base: 'main',
        body: `Gyukipedia フォームからの投稿\n- 単語: ${title}\n${tags.length ? `- タグ: ${tags.join(', ')}\n` : ''}${contributors.length ? `- 投稿者: ${contributors.join(', ')}\n` : ''}`,
      }),
    });

    const prJson = (await prRes.json()) as { html_url?: string; number?: number };
    return Response.json(
      { ok: true, mode: 'github-pr', prUrl: prJson.html_url, prNumber: prJson.number, slug },
      { status: 201, headers: corsHeaders }
    );
  },
};
