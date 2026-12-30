import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { autoFillReading, ENTRIES_DIR, slugify, writeIndexFile } from './scripts/build-index.mjs';
import { textToHiraganaReading } from './scripts/reading-helper.mjs';

function escapeYaml(str: string): string {
  return JSON.stringify(str);
}

function buildEntryMarkdown(payload: {
  title: string;
  definition: string;
  explanation?: string;
  reading?: string;
  aliases?: string[];
  tags?: string[];
  related?: string[];
  contributors?: string[];
}): string {
  const today = new Date().toISOString().slice(0, 10);
  const title = payload.title.trim();
  const reading = autoFillReading(title, payload.reading);
  const aliases = (payload.aliases || []).map((s) => s.trim()).filter(Boolean);
  const tags = (payload.tags || []).map((s) => s.trim()).filter(Boolean);
  const related = (payload.related || []).map((s) => s.trim()).filter(Boolean);
  const contributors = (payload.contributors || []).map((s) => s.trim()).filter(Boolean);
  const definition = payload.definition.trim();
  const explanation = (payload.explanation || '').trim();

  const lines: string[] = ['---'];
  lines.push(`title: ${escapeYaml(title)}`);
  if (reading) {
    lines.push(`reading: ${escapeYaml(reading)}`);
  }
  if (aliases.length > 0) {
    lines.push('aliases:');
    for (const a of aliases) lines.push(`  - ${escapeYaml(a)}`);
  }
  if (tags.length > 0) {
    lines.push('tags:');
    for (const t of tags) lines.push(`  - ${escapeYaml(t)}`);
  }
  if (related.length > 0) {
    lines.push('related:');
    for (const r of related) {
      const normalized = r.startsWith('[[') && r.endsWith(']]') ? r : `[[${r}]]`;
      lines.push(`  - ${escapeYaml(normalized)}`);
    }
  }
  if (contributors.length > 0) {
    lines.push('contributors:');
    for (const c of contributors) lines.push(`  - ${escapeYaml(c)}`);
  }
  lines.push(`updated_at: ${escapeYaml(today)}`);
  lines.push('---');
  lines.push('');
  lines.push('## 定義');
  lines.push(definition);
  if (explanation) {
    lines.push('');
    if (!explanation.startsWith('## ')) {
      lines.push('## 解説');
    }
    lines.push(explanation);
  }
  lines.push('');
  return lines.join('\n');
}

function gyukipediaLocalApiPlugin(): Plugin {
  return {
    name: 'gyukipedia-local-api',
    configureServer(server) {
      server.middlewares.use('/api/reading', async (req, res, next) => {
        if (req.method !== 'GET') {
          next();
          return;
        }
        try {
          const url = new URL(req.url || '/', 'http://localhost');
          const text = url.searchParams.get('text') || '';
          const reading = await textToHiraganaReading(text);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ reading }));
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: String(err) }));
        }
      });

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
          const definition = String(payload.definition || '').trim();
          if (!title || !definition) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: '単語名と定義は必須です。' }));
            return;
          }

          const requestedSlug = payload.slug ? String(payload.slug).trim() : '';
          const safeSlug = requestedSlug
            ? path.basename(requestedSlug).replace(/[^a-zA-Z0-9_\-\u3040-\u30ff\u4e00-\u9faf]/g, '')
            : slugify(title);
          const slug = safeSlug || `term-${Date.now()}`;
          const filePath = path.join(ENTRIES_DIR, `${slug}.md`);
          const isEdit = fs.existsSync(filePath);

          const resolvedReading =
            String(payload.reading || '').trim() || (await textToHiraganaReading(title));

          const markdown = buildEntryMarkdown({
            title,
            definition,
            explanation: payload.explanation,
            reading: resolvedReading,
            aliases: payload.aliases,
            tags: payload.tags,
            related: payload.related,
            contributors: payload.contributors,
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
