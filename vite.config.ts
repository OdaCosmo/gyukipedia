import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { ENTRIES_DIR, slugify, writeIndexFile } from './scripts/build-index.mjs';

function escapeYaml(str: string): string {
  return JSON.stringify(str);
}

function buildEntryMarkdown(payload: {
  title: string;
  reading?: string;
  aliases?: string[];
  tags?: string[];
  related?: string[];
  contributors?: string[];
  body: string;
}): string {
  const today = new Date().toISOString().slice(0, 10);
  const lines: string[] = ['---'];
  lines.push(`title: ${escapeYaml(payload.title.trim())}`);
  if (payload.reading?.trim()) {
    lines.push(`reading: ${escapeYaml(payload.reading.trim())}`);
  }
  const aliases = (payload.aliases || []).map((s) => s.trim()).filter(Boolean);
  if (aliases.length > 0) {
    lines.push('aliases:');
    for (const a of aliases) lines.push(`  - ${escapeYaml(a)}`);
  }
  const tags = (payload.tags || []).map((s) => s.trim()).filter(Boolean);
  lines.push('tags:');
  for (const t of tags.length > 0 ? tags : ['未分類']) {
    lines.push(`  - ${escapeYaml(t)}`);
  }
  const related = (payload.related || []).map((s) => s.trim()).filter(Boolean);
  if (related.length > 0) {
    lines.push('related:');
    for (const r of related) {
      const normalized = r.startsWith('[[') && r.endsWith(']]') ? r : `[[${r}]]`;
      lines.push(`  - ${escapeYaml(normalized)}`);
    }
  }
  const contributors = (payload.contributors || []).map((s) => s.trim()).filter(Boolean);
  lines.push('contributors:');
  for (const c of contributors.length > 0 ? contributors : ['匿名']) {
    lines.push(`  - ${escapeYaml(c)}`);
  }
  lines.push(`updated_at: ${escapeYaml(today)}`);
  lines.push('---');
  lines.push('');
  lines.push(payload.body.trim());
  lines.push('');
  return lines.join('\n');
}

function gyukipediaLocalApiPlugin(): Plugin {
  return {
    name: 'gyukipedia-local-api',
    configureServer(server) {
      server.middlewares.use('/api/entries', async (req, res, next) => {
        if (req.method !== 'POST') {
          next();
          return;
        }
        try {
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          const bodyText = Buffer.concat(chunks).toString('utf-8');
          const payload = JSON.parse(bodyText);

          const title = String(payload.title || '').trim();
          const body = String(payload.body || '').trim();
          if (!title || !body) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: '単語名と解説本文は必須です。' }));
            return;
          }

          const requestedSlug = payload.slug ? String(payload.slug).trim() : '';
          const safeSlug = requestedSlug
            ? path.basename(requestedSlug).replace(/[^a-zA-Z0-9_\-\u3040-\u30ff\u4e00-\u9faf]/g, '')
            : slugify(title);
          const slug = safeSlug || `term-${Date.now()}`;
          const filePath = path.join(ENTRIES_DIR, `${slug}.md`);
          const isEdit = fs.existsSync(filePath);

          const markdown = buildEntryMarkdown({
            title,
            reading: payload.reading,
            aliases: payload.aliases,
            tags: payload.tags,
            related: payload.related,
            contributors: payload.contributors,
            body,
          });

          fs.mkdirSync(ENTRIES_DIR, { recursive: true });
          fs.writeFileSync(filePath, markdown, 'utf-8');

          const indexData = writeIndexFile();

          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              ok: true,
              mode: 'local-file',
              isEdit,
              slug,
              fileName: `entries/${slug}.md`,
              markdown,
              index: indexData,
            })
          );
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : '保存中にエラーが発生しました。',
            })
          );
        }
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), gyukipediaLocalApiPlugin()],
  server: {
    port: 5173,
    strictPort: false,
  },
});
