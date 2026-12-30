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
  reading?: string;
  aliases?: string[];
  tags?: string[];
  related?: string[];
  contributors?: string[];
  body: string;
  turnstileToken?: string;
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
    if (!payload.title?.trim() || !payload.body?.trim()) {
      return Response.json(
        { error: '単語名と解説本文は必須です。' },
        { status: 400, headers: corsHeaders }
      );
    }

    // 1. Optional Turnstile bot check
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

    // 2. Create branch -> commit entries/<slug>.md -> open PR via GitHub REST API
    // (All API calls run under OdaCosmo's GitHub App / Bot token, never a personal account.)
    const slug = payload.title
      .trim()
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

    // Get main branch SHA
    const refRes = await fetch(`${apiBase}/git/ref/heads/main`, { headers: ghHeaders });
    if (!refRes.ok) {
      return Response.json({ error: 'Failed to read main branch' }, { status: 502, headers: corsHeaders });
    }
    const refJson = (await refRes.json()) as { object: { sha: string } };
    const branchName = `entry/${slug}-${Date.now().toString(36)}`;

    // Create branch
    await fetch(`${apiBase}/git/refs`, {
      method: 'POST',
      headers: ghHeaders,
      body: JSON.stringify({ ref: `refs/heads/${branchName}`, sha: refJson.object.sha }),
    });

    const today = new Date().toISOString().slice(0, 10);
    const mdLines = [
      '---',
      `title: ${JSON.stringify(payload.title.trim())}`,
      ...(payload.reading?.trim() ? [`reading: ${JSON.stringify(payload.reading.trim())}`] : []),
      'tags:',
      ...(payload.tags?.length ? payload.tags : ['未分類']).map((t) => `  - ${JSON.stringify(t)}`),
      ...(payload.related?.length
        ? ['related:', ...payload.related.map((r) => `  - ${JSON.stringify(`[[${r}]]`)}`)]
        : []),
      'contributors:',
      ...(payload.contributors?.length ? payload.contributors : ['匿名']).map(
        (c) => `  - ${JSON.stringify(c)}`
      ),
      `updated_at: ${JSON.stringify(today)}`,
      '---',
      '',
      payload.body.trim(),
      '',
    ].join('\n');

    const contentBase64 = btoa(unescape(encodeURIComponent(mdLines)));

    // Put file on new branch
    await fetch(`${apiBase}/contents/entries/${encodeURIComponent(slug)}.md`, {
      method: 'PUT',
      headers: ghHeaders,
      body: JSON.stringify({
        message: `entry: add ${payload.title.trim()}`,
        content: contentBase64,
        branch: branchName,
      }),
    });

    // Open Pull Request
    const prRes = await fetch(`${apiBase}/pulls`, {
      method: 'POST',
      headers: ghHeaders,
      body: JSON.stringify({
        title: `新語提案: ${payload.title.trim()}`,
        head: branchName,
        base: 'main',
        body: `Gyukipedia フォームからの投稿\n- 単語: ${payload.title.trim()}\n- タグ: ${(payload.tags || []).join(', ')}\n- 投稿者: ${(payload.contributors || ['匿名']).join(', ')}`,
      }),
    });

    const prJson = (await prRes.json()) as { html_url?: string; number?: number };
    return Response.json(
      { ok: true, mode: 'github-pr', prUrl: prJson.html_url, prNumber: prJson.number, slug },
      { status: 201, headers: corsHeaders }
    );
  },
};
