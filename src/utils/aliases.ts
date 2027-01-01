const normalizeAliasKey = (text: string): string =>
  text
    .replace(/／/g, '/')
    .replace(/[「」『』\s]/g, '')
    .toLowerCase();

/**
 * Returns aliases worth displaying next to a term title in list views.
 * Excludes aliases that merely duplicate the title or a slash-separated part
 * of the title (e.g., "予後", "予前" on "予後／予前", or "t/k/s" on "t／k／s").
 */
export function getDisplayAliases(title: string, aliases: string[]): string[] {
  if (!aliases || aliases.length === 0) return [];

  const titleTokens = new Set<string>([
    normalizeAliasKey(title),
    ...title.split(/[/／]/).map(normalizeAliasKey),
  ]);
  titleTokens.delete('');

  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of aliases) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = normalizeAliasKey(trimmed);
    if (!key || titleTokens.has(key) || seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }

  return result;
}
