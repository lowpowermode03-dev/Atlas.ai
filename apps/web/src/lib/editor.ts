// Monaco setup: theme + language inference. Monaco is loaded through
// @monaco-editor/react which pulls the editor from a CDN at runtime.

export const ATLAS_THEME = {
  base: "vs-dark" as const,
  inherit: true,
  rules: [
    { token: "comment", foreground: "5b6672", fontStyle: "italic" },
    { token: "keyword", foreground: "9db2ff" },
    { token: "string", foreground: "8fce8f" },
    { token: "number", foreground: "d9a45b" },
    { token: "type", foreground: "7fd8c4" },
    { token: "function", foreground: "7fd8c4" },
  ],
  colors: {
    "editor.background": "#08090b",
    "editor.foreground": "#e3e8ee",
    "editorLineNumber.foreground": "#3d4650",
    "editorLineNumber.activeForeground": "#8b97a5",
    "editor.selectionBackground": "#1e3a6b",
    "editor.lineHighlightBackground": "#0f1216",
    "editorCursor.foreground": "#4f8cff",
    "editorIndentGuide.background": "#1c2128",
    "editorWidget.background": "#0f1216",
    "editorWidget.border": "#2a313a",
    "editorSuggestWidget.background": "#0f1216",
    "editorSuggestWidget.selectedBackground": "#1c2128",
    "scrollbarSlider.background": "#2a313a66",
    "scrollbarSlider.hoverBackground": "#3d465099",
  },
};

const EXT_LANG: Record<string, string> = {
  ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  py: "python", rb: "ruby", go: "go", rs: "rust", java: "java", kt: "kotlin", kts: "kotlin", swift: "swift",
  c: "c", h: "c", cpp: "cpp", cc: "cpp", hpp: "cpp", cs: "csharp", php: "php", dart: "dart", lua: "lua",
  r: "r", jl: "julia", scala: "scala", pl: "perl", ex: "elixir", exs: "elixir", hs: "haskell", sol: "solidity",
  zig: "zig", m: "objective-c", sql: "sql", sh: "shell", bash: "shell", zsh: "shell", ps1: "powershell",
  asm: "asm", s: "asm", html: "html", htm: "html", css: "css", scss: "scss", less: "less", json: "json",
  yaml: "yaml", yml: "yaml", xml: "xml", md: "markdown", markdown: "markdown", graphql: "graphql", gql: "graphql",
  vue: "html", svelte: "html", toml: "ini", ini: "ini", env: "ini", dockerfile: "dockerfile", wasm: "text",
  tex: "latex", proto: "proto", gradle: "groovy", tf: "hcl", nix: "nix",
};

export function langFor(path: string): string {
  const base = path.split("/").pop() || path;
  if (/^Dockerfile$/i.test(base)) return "dockerfile";
  if (/^Makefile$/i.test(base)) return "makefile";
  const ext = (base.split(".").pop() || "").toLowerCase();
  return EXT_LANG[ext] || "plaintext";
}

export const isImagePath = (p: string) => /\.(png|jpe?g|gif|webp|svg|ico|bmp)$/i.test(p);
