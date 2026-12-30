export interface BacklinkItem {
  slug: string;
  title: string;
  tags: string[];
  summary: string;
  kind: 'related' | 'wikilink';
}

export interface DictionaryEntry {
  slug: string;
  fileName: string;
  title: string;
  reading: string;
  aliases: string[];
  tags: string[];
  explicitRelated: string[];
  resolvedLinks: string[];
  unresolvedLinks: string[];
  backlinks: BacklinkItem[];
  degree: number;
  contributors: string[];
  updatedAt: string;
  definition: string;
  explanation: string;
  summary: string;
  body: string;
  rawMarkdown: string;
}

export interface GraphNode {
  id: string;
  label: string;
  reading: string;
  type: 'term' | 'ghost' | 'tag';
  tags: string[];
  primaryTag: string;
  summary: string;
  degree: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  kind: 'related' | 'wikilink' | 'unresolved' | 'tag';
}

export interface TagCount {
  name: string;
  count: number;
}

export interface GyukipediaIndex {
  generatedAt: string;
  stats: {
    totalEntries: number;
    totalLinks: number;
    totalGhosts: number;
    totalTags: number;
  };
  tags: TagCount[];
  entries: DictionaryEntry[];
  graph: {
    nodes: GraphNode[];
    edges: GraphEdge[];
  };
}

export interface SubmitEntryPayload {
  slug?: string;
  title: string;
  definition: string;
  explanation: string;
  reading: string;
  aliases: string[];
  tags: string[];
  related: string[];
  contributors: string[];
}
