// Minimal, dependency-free markdown + syntax highlighting renderer.
// Supports headings, lists, tables, blockquotes, hr, inline code, bold/italic,
// links, and fenced code blocks with per-language token colouring.

import React, { useMemo, useState } from "react";

const KEYWORDS: Record<string, string[]> = {
  python: ["def", "class", "return", "import", "from", "if", "elif", "else", "for", "while", "try", "except", "finally", "with", "as", "yield", "lambda", "raise", "async", "await", "pass", "None", "True", "False", "and", "or", "not", "in", "is"],
  javascript: ["function", "const", "let", "var", "return", "if", "else", "for", "while", "try", "catch", "finally", "class", "extends", "new", "await", "async", "yield", "import", "export", "from", "default", "this", "null", "undefined", "true", "false", "typeof", "instanceof", "throw"],
  typescript: ["function", "const", "let", "var", "return", "if", "else", "for", "while", "try", "catch", "finally", "class", "extends", "implements", "interface", "type", "enum", "new", "await", "async", "import", "export", "from", "default", "this", "null", "undefined", "true", "false", "as", "public", "private", "readonly", "throw"],
  java: ["public", "private", "protected", "class", "interface", "extends", "implements", "return", "if", "else", "for", "while", "try", "catch", "finally", "new", "static", "final", "void", "import", "package", "throws", "null", "true", "false"],
  go: ["func", "package", "import", "return", "if", "else", "for", "range", "type", "struct", "interface", "var", "const", "go", "defer", "chan", "select", "case", "switch", "map", "nil", "true", "false", "error"],
  rust: ["fn", "let", "mut", "return", "if", "else", "for", "while", "loop", "match", "struct", "enum", "impl", "trait", "use", "mod", "pub", "const", "static", "async", "await", "move", "ref", "self", "Self", "true", "false", "Some", "None", "Ok", "Err"],
  c: ["int", "char", "void", "return", "if", "else", "for", "while", "switch", "case", "break", "continue", "struct", "typedef", "const", "static", "sizeof", "include", "define", "NULL"],
  cpp: ["int", "char", "void", "return", "if", "else", "for", "while", "switch", "case", "break", "class", "struct", "public", "private", "protected", "namespace", "using", "template", "typename", "const", "auto", "nullptr", "true", "false", "include"],
  csharp: ["public", "private", "protected", "class", "interface", "struct", "namespace", "using", "return", "if", "else", "for", "foreach", "while", "try", "catch", "finally", "new", "static", "async", "await", "void", "string", "int", "var", "null", "true", "false"],
  sql: ["SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE", "CREATE", "TABLE", "ALTER", "DROP", "JOIN", "LEFT", "RIGHT", "INNER", "OUTER", "ON", "GROUP", "BY", "ORDER", "HAVING", "LIMIT", "RETURNING", "PRIMARY", "KEY", "FOREIGN", "REFERENCES", "NOT", "NULL", "DEFAULT", "CONSTRAINT", "INDEX", "POLICY", "ENABLE", "ROW", "LEVEL", "SECURITY"],
  bash: ["if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while", "case", "esac", "function", "export", "echo", "cd", "local", "return", "exit", "set"],
  json: ["true", "false", "null"],
  yaml: ["true", "false", "null"],
  html: ["html", "head", "body", "div", "span", "script", "link", "a", "p", "h1", "h2", "h3", "ul", "li", "table", "form", "input", "button"],
  css: ["display", "color", "background", "margin", "padding", "border", "flex", "grid", "position", "width", "height", "font-size", "font-weight", "gap"],
  ruby: ["def", "end", "class", "module", "if", "elsif", "else", "unless", "while", "do", "begin", "rescue", "ensure", "return", "nil", "true", "false", "require", "attr_accessor"],
  php: ["function", "class", "public", "private", "protected", "return", "if", "else", "elseif", "foreach", "while", "new", "echo", "use", "namespace", "null", "true", "false", "<?php"],
  swift: ["func", "let", "var", "return", "if", "else", "for", "while", "guard", "class", "struct", "enum", "protocol", "extension", "import", "self", "nil", "true", "false", "async", "await"],
  kotlin: ["fun", "val", "var", "return", "if", "else", "for", "while", "class", "object", "interface", "when", "import", "package", "null", "true", "false", "suspend"],
  dart: ["void", "var", "final", "const", "return", "if", "else", "for", "while", "class", "extends", "implements", "import", "null", "true", "false", "async", "await"],
  lua: ["function", "local", "return", "if", "then", "else", "elseif", "end", "for", "while", "do", "nil", "true", "false", "require"],
  r: ["function", "return", "if", "else", "for", "while", "library", "TRUE", "FALSE", "NULL", "in"],
  julia: ["function", "end", "return", "if", "else", "elseif", "for", "while", "struct", "mutable", "module", "using", "import", "nothing", "true", "false"],
  scala: ["def", "val", "var", "return", "if", "else", "for", "while", "class", "object", "trait", "case", "match", "import", "package", "null", "true", "false"],
  perl: ["sub", "my", "our", "return", "if", "else", "elsif", "for", "foreach", "while", "use", "package", "undef"],
  elixir: ["def", "defp", "defmodule", "do", "end", "if", "else", "case", "cond", "fn", "import", "use", "alias", "nil", "true", "false", "pipe"],
  haskell: ["data", "type", "newtype", "class", "instance", "where", "let", "in", "case", "of", "do", "module", "import", "deriving", "if", "then", "else"],
  solidity: ["pragma", "contract", "function", "public", "private", "external", "internal", "view", "pure", "returns", "mapping", "address", "uint256", "require", "emit", "modifier", "memory", "calldata"],
  zig: ["fn", "const", "var", "return", "if", "else", "for", "while", "struct", "pub", "comptime", "try", "catch", "null", "true", "false"],
  powershell: ["function", "param", "if", "else", "foreach", "while", "return", "echo", "Write-Host", "$true", "$false", "$null"],
  assembly: ["mov", "push", "pop", "call", "ret", "jmp", "add", "sub", "cmp", "jne", "je", "lea", "xor", "int"],
};

const ALIAS: Record<string, string> = {
  js: "javascript", jsx: "javascript", ts: "typescript", tsx: "typescript", py: "python",
  sh: "bash", shell: "bash", zsh: "bash", rs: "rust", golang: "go", cs: "csharp", "c++": "cpp",
  yml: "yaml", htm: "html", rb: "ruby", kt: "kotlin", ps1: "powershell", sol: "solidity",
  asm: "assembly", dockerfile: "bash", toml: "yaml", graphql: "typescript",
};

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function highlight(code: string, lang: string): string {
  const key = ALIAS[lang] || lang;
  const kws = KEYWORDS[key] || [];
  const kwRe = kws.length ? new RegExp(`\\b(${kws.map((k) => k.replace(/[$]/g, "\\$")).sort((a, b) => b.length - a.length).join("|")})\\b`, "g") : null;

  // Tokenize with a single pass so comments/strings are not double-processed.
  const out: string[] = [];
  const pattern = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|--[^\n]*|\b\d+(?:\.\d+)?\b)/g;
  let last = 0; let m: RegExpExecArray | null;
  const plain = (text: string) => {
    let html = escapeHtml(text);
    if (kwRe) html = html.replace(kwRe, (w) => `<span class="text-[#9db2ff]">${w}</span>`);
    html = html.replace(/\b([A-Za-z_$][\w$]*)(?=\s*\()/g, `<span class="text-[#7fd8c4]">$1</span>`);
    return html;
  };
  while ((m = pattern.exec(code))) {
    out.push(plain(code.slice(last, m.index)));
    const tok = m[0];
    if (tok.startsWith("//") || tok.startsWith("#") || tok.startsWith("/*") || tok.startsWith("--")) {
      out.push(`<span class="text-[#5b6672] italic">${escapeHtml(tok)}</span>`);
    } else if (/^\d/.test(tok)) {
      out.push(`<span class="text-[#d9a45b]">${escapeHtml(tok)}</span>`);
    } else {
      out.push(`<span class="text-[#8fce8f]">${escapeHtml(tok)}</span>`);
    }
    last = m.index + tok.length;
  }
  out.push(plain(code.slice(last)));
  return out.join("");
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const html = useMemo(() => highlight(code, lang), [code, lang]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard denied */ }
  };
  return (
    <div className="my-3 overflow-hidden rounded-md border border-ink-700 bg-ink-950">
      <div className="flex items-center justify-between border-b border-ink-700 bg-ink-850 px-3 py-1.5">
        <span className="font-mono text-2xs uppercase tracking-wide text-ink-400">{lang || "text"}</span>
        <button onClick={copy} className="rounded px-1.5 py-0.5 text-2xs text-ink-400 hover:bg-ink-800 hover:text-ink-100">
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[12.5px] leading-[1.6] text-ink-100"><code dangerouslySetInnerHTML={{ __html: html }} /></pre>
    </div>
  );
}

function inline(text: string, keyBase: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*]+\*)|(\[[^\]]+\]\([^)]+\))/g;
  let last = 0; let m: RegExpExecArray | null; let i = 0;
  while ((m = pattern.exec(text))) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const tok = m[0]; const k = `${keyBase}-${i++}`;
    if (tok.startsWith("`")) nodes.push(<code key={k} className="rounded bg-ink-800 px-1 py-0.5 font-mono text-[12.5px]">{tok.slice(1, -1)}</code>);
    else if (tok.startsWith("**") || tok.startsWith("__")) nodes.push(<strong key={k}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith("*")) nodes.push(<em key={k}>{tok.slice(1, -1)}</em>);
    else {
      const mm = /\[([^\]]+)\]\(([^)]+)\)/.exec(tok);
      if (mm) nodes.push(<a key={k} href={mm[2]} target="_blank" rel="noreferrer noopener">{mm[1]}</a>);
      else nodes.push(tok);
    }
    last = m.index + tok.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

export function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => {
    const lines = text.replace(/\r\n/g, "\n").split("\n");
    const out: React.ReactNode[] = [];
    let i = 0; let key = 0;
    while (i < lines.length) {
      const line = lines[i];
      const fence = /^```(\w*)\s*$/.exec(line);
      if (fence) {
        const lang = fence[1]; const buf: string[] = []; i++;
        while (i < lines.length && !/^```\s*$/.test(lines[i])) { buf.push(lines[i]); i++; }
        i++;
        out.push(<CodeBlock key={key++} lang={lang} code={buf.join("\n")} />);
        continue;
      }
      if (/^\s*$/.test(line)) { i++; continue; }
      const h = /^(#{1,4})\s+(.*)$/.exec(line);
      if (h) {
        const level = h[1].length;
        const cls = level === 1 ? "text-lg" : level === 2 ? "text-base" : "text-[15px]";
        out.push(<div key={key++} className={`mt-4 mb-1.5 font-semibold text-ink-100 ${cls}`}>{inline(h[2], `h${key}`)}</div>);
        i++; continue;
      }
      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { out.push(<hr key={key++} className="my-4 border-ink-700" />); i++; continue; }
      if (/^>\s?/.test(line)) {
        const buf: string[] = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^>\s?/, "")); i++; }
        out.push(<blockquote key={key++} className="my-3 border-l-2 border-ink-600 pl-3 text-ink-300">{inline(buf.join(" "), `q${key}`)}</blockquote>);
        continue;
      }
      if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
        const ordered = /^\s*\d+\./.test(line);
        const items: string[] = [];
        while (i < lines.length && /^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*(?:[-*+]|\d+\.)\s+/, "")); i++; }
        const Tag = ordered ? "ol" : "ul";
        out.push(
          <Tag key={key++} className={ordered ? "my-2 list-decimal pl-5" : "my-2 list-disc pl-5"}>
            {items.map((it, n) => <li key={n} className="my-1">{inline(it, `li${key}-${n}`)}</li>)}
          </Tag>,
        );
        continue;
      }
      if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
        const rows: string[][] = [];
        const header = line.trim().slice(1, -1).split("|").map((c) => c.trim());
        i += 2;
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
          rows.push(lines[i].trim().slice(1, -1).split("|").map((c) => c.trim())); i++;
        }
        out.push(
          <table key={key++} className="my-3 w-full border-collapse text-sm">
            <thead><tr>{header.map((c, n) => <th key={n} className="border border-ink-700 bg-ink-850 px-2 py-1 text-left font-semibold">{inline(c, `th${n}`)}</th>)}</tr></thead>
            <tbody>{rows.map((r, n) => <tr key={n}>{r.map((c, j) => <td key={j} className="border border-ink-700 px-2 py-1">{inline(c, `td${n}-${j}`)}</td>)}</tr>)}</tbody>
          </table>,
        );
        continue;
      }
      // paragraph
      const buf: string[] = [];
      while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^```/.test(lines[i]) && !/^#{1,4}\s/.test(lines[i])
        && !/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i]) && !/^>/.test(lines[i])) { buf.push(lines[i]); i++; }
      out.push(<p key={key++} className="my-3">{inline(buf.join(" "), `p${key}`)}</p>);
    }
    return out;
  }, [text]);

  return <div className="prose-atlas">{blocks}</div>;
}
