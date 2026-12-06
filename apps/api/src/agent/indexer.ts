// Repository indexer: chunking, TF-IDF lexical/semantic search, dependency graph.
// This is a real, dependency-free implementation. "Semantic" here = TF-IDF cosine
// similarity over code chunks (labeled honestly; neural embeddings require the
// inference service and are an optional upgrade path).

export interface ProjectFile { path: string; content: string }
export interface Chunk { id: string; path: string; start_line: number; text: string; tokens: string[] }
export interface Index { chunks: Chunk[]; df: Map<string, number>; n: number; files: string[] }

const TOKEN_RE = /[a-zA-Z_][a-zA-Z0-9_]*/g;
export function tokenize(text: string): string[] {
  return (text.match(TOKEN_RE) || []).map((t) => t.toLowerCase());
}

export function indexProject(files: ProjectFile[]): Index {
  const chunks: Chunk[] = [];
  const df = new Map<string, number>();
  for (const f of files) {
    const lines = f.content.split("\n");
    const CHUNK = 40;
    for (let i = 0; i < lines.length; i += CHUNK) {
      const text = lines.slice(i, i + CHUNK).join("\n");
      if (!text.trim()) continue;
      const tokens = tokenize(text);
      const chunk: Chunk = { id: `${f.path}#${i}`, path: f.path, start_line: i + 1, text, tokens };
      chunks.push(chunk);
      for (const t of new Set(tokens)) df.set(t, (df.get(t) || 0) + 1);
    }
  }
  return { chunks, df, n: chunks.length, files: files.map((f) => f.path) };
}

export function searchIndex(index: Index, query: string, topK = 20) {
  const qTokens = tokenize(query);
  if (!qTokens.length || !index.n) return [];
  const idf = (t: string) => Math.log(1 + index.n / (1 + (index.df.get(t) || 0)));
  const qVec = new Map<string, number>();
  for (const t of qTokens) qVec.set(t, (qVec.get(t) || 0) + idf(t));
  const qNorm = Math.sqrt([...qVec.values()].reduce((a, v) => a + v * v, 0)) || 1;
  const scored = index.chunks.map((c) => {
    const tf = new Map<string, number>();
    for (const t of c.tokens) tf.set(t, (tf.get(t) || 0) + 1);
    let dot = 0, norm = 0;
    for (const [t, count] of tf) {
      const w = (1 + Math.log(count)) * idf(t);
      norm += w * w;
      const qw = qVec.get(t);
      if (qw) dot += qw * w;
    }
    return { path: c.path, start_line: c.start_line, score: dot / (qNorm * (Math.sqrt(norm) || 1)), snippet: c.text.slice(0, 400) };
  }).filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, topK);
  return scored;
}

// --- Dependency graph: import/require/from parsing for major ecosystems ---
const IMPORT_RES: RegExp[] = [
  /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,          // JS/TS ESM
  /require\(\s*['"]([^'"]+)['"]\s*\)/g,                                     // CJS
  /^\s*(?:from|import)\s+([a-zA-Z_][\w.]*)/gm,                             // Python
  /^\s*import\s+([a-zA-Z_][\w.]*)/gm,                                      // Go/Java-ish
  /^\s*use\s+([a-zA-Z_][\w:]*)/gm,                                         // Rust
  /^\s*#include\s*[<"]([^>"]+)[>"]/gm,                                     // C/C++
  /^\s*using\s+([A-Za-z_][\w.]*)\s*;/gm,                                    // C#
  /^\s*require\s+['"]([^'"]+)['"]/gm,                                       // Ruby/Perl
  /^\s*use\s+([A-Za-z_][\w:]*)/gm,                                         // Perl
  /^\s*import\s+([A-Za-z_][\w.]*)\s*;/gm,                                   // Swift/Kotlin
  /^\s*package\s+([A-Za-z_][\w.]*)\s*;/gm,                                  // Java/Kotlin
];

export function dependencyGraph(files: ProjectFile[]) {
  const nodes = files.map((f) => f.path);
  const edges: { from: string; to: string; specifier: string }[] = [];
  const byBasename = new Map<string, string>();
  for (const f of files) byBasename.set(f.path.split("/").pop() || f.path, f.path);
  for (const f of files) {
    for (const re of IMPORT_RES) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(f.content))) {
        const spec = m[1];
        if (!spec || spec.startsWith(".") === false && !spec.includes("/")) continue;
        const base = spec.split("/").pop() || spec;
        const target = byBasename.get(base) || byBasename.get(base + ".ts") || byBasename.get(base + ".js") ||
                       byBasename.get(base + ".py") || byBasename.get(base + ".tsx") || byBasename.get(base + ".jsx");
        if (target && target !== f.path) edges.push({ from: f.path, to: target, specifier: spec });
      }
    }
  }
  return { nodes, edges, file_count: files.length };
}
