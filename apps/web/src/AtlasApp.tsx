import React, { useEffect, useMemo, useRef, useState } from "react";
import "./Atlas.css";

type Message = { id: string; role: "user" | "assistant"; content: string; createdAt: number };
type Conversation = { id: string; title: string; updatedAt: number; messages: Message[] };
const STORAGE = "atlas5.conversations.v1";
const SETTINGS = "atlas5.settings.v1";
const welcome = "I'm Atlas 5.0. What are we working on today?";
const suggestions = [
  ["Build something", "Help me design and build a production-ready web application."],
  ["Understand code", "Explain this code clearly, including how its parts work together."],
  ["Solve a problem", "Help me break down a difficult problem and find a reliable solution."],
  ["Learn a concept", "Teach me a technical concept with examples and a practical exercise."]
];

function readConversations(): Conversation[] {
  try { const v = JSON.parse(localStorage.getItem(STORAGE) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
function makeId() { return crypto.randomUUID?.() || String(Date.now()) + Math.random().toString(36).slice(2); }
function titleFrom(s: string) { const t = s.trim().replace(/\s+/g, " "); return t.length > 42 ? t.slice(0, 39) + "…" : t || "New chat"; }
function renderText(text: string) {
  return text.split("```").map((part, i) => i % 2 ? <pre className="atlas-code" key={i}><code>{part.replace(/^\w+\n/, "")}</code></pre> : <span key={i}>{part}</span>);
}

export default function AtlasApp() {
  const [conversations, setConversations] = useState<Conversation[]>(readConversations);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sidebar, setSidebar] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [instructions, setInstructions] = useState(() => { try { return JSON.parse(localStorage.getItem(SETTINGS) || "{}").instructions || ""; } catch { return ""; } });
  const [dark, setDark] = useState(true);
  const [search, setSearch] = useState("");
  const [apiReady, setApiReady] = useState<boolean | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const active = conversations.find(c => c.id === activeId) || null;
  const messages = active?.messages || [];
  const visibleConversations = useMemo(() => conversations.filter(c => c.title.toLowerCase().includes(search.toLowerCase())), [conversations, search]);

  useEffect(() => { localStorage.setItem(STORAGE, JSON.stringify(conversations)); }, [conversations]);
  useEffect(() => { localStorage.setItem(SETTINGS, JSON.stringify({ instructions })); }, [instructions]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, busy]);
  useEffect(() => { fetch("/api/atlas-health").then(r => setApiReady(r.ok)).catch(() => setApiReady(false)); }, []);

  const updateConversation = (id: string, fn: (c: Conversation) => Conversation) => setConversations(prev => prev.map(c => c.id === id ? fn(c) : c));
  const newChat = () => {
    abortRef.current?.abort();
    const c: Conversation = { id: makeId(), title: "New chat", updatedAt: Date.now(), messages: [] };
    setConversations(prev => [c, ...prev]);
    setActiveId(c.id); setDraft(""); setError(""); setBusy(false);
    setTimeout(() => textareaRef.current?.focus(), 30);
  };
  const deleteChat = (id: string) => {
    setConversations(prev => prev.filter(c => c.id !== id));
    if (activeId === id) setActiveId(null);
  };
  const send = async (override?: string) => {
    const text = (override ?? draft).trim();
    if (!text || busy) return;
    let conv = active;
    if (!conv) {
      conv = { id: makeId(), title: titleFrom(text), updatedAt: Date.now(), messages: [] };
      setConversations(prev => [conv!, ...prev]); setActiveId(conv.id);
    }
    const userMessage: Message = { id: makeId(), role: "user", content: text, createdAt: Date.now() };
    const assistantMessage: Message = { id: makeId(), role: "assistant", content: "", createdAt: Date.now() };
    const nextMessages = [...conv.messages, userMessage, assistantMessage];
    updateConversation(conv.id, c => ({ ...c, title: c.messages.length ? c.title : titleFrom(text), updatedAt: Date.now(), messages: nextMessages }));
    setDraft(""); setError(""); setBusy(true);
    const controller = new AbortController(); abortRef.current = controller;
    try {
      const response = await fetch("/api/atlas-chat", {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({ messages: nextMessages.slice(0, -1).map(m => ({ role: m.role, content: m.content })), instructions }),
        signal: controller.signal
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || body.message || `Request failed (${response.status})`);
      }
      const reader = response.body?.getReader();
      if (!reader) throw new Error("Streaming is not supported by this browser.");
      const decoder = new TextDecoder(); let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n"); buffer = chunks.pop() || "";
        for (const chunk of chunks) {
          for (const line of chunk.split("\n")) {
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === "[DONE]") continue;
            try {
              const data = JSON.parse(payload);
              if (data.error) throw new Error(data.error.message || "The model returned an error.");
              const delta = data.choices?.[0]?.delta?.content;
              if (typeof delta === "string" && delta) updateConversation(conv!.id, c => ({ ...c, messages: c.messages.map(m => m.id === assistantMessage.id ? { ...m, content: m.content + delta } : m) }));
            } catch (e) { if (e instanceof Error && e.message !== "Unexpected end of JSON input") throw e; }
          }
        }
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message || "Something went wrong.");
    } finally { setBusy(false); abortRef.current = null; }
  };
  const stop = () => abortRef.current?.abort();
  const regenerate = () => {
    if (!active || busy || messages.length < 2) return;
    const prior = messages.slice(0, -1);
    updateConversation(active.id, c => ({ ...c, messages: prior }));
    setTimeout(() => {
      const lastUser = prior.filter(m => m.role === "user").at(-1);
      if (lastUser) {
        updateConversation(active.id, c => ({ ...c, messages: c.messages.filter(m => m.id !== lastUser.id) }));
        setActiveId(active.id);
        void send(lastUser.content);
      }
    }, 0);
  };
  const exportChats = () => {
    const blob = new Blob([JSON.stringify(conversations, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = "atlas-conversations.json"; a.click(); URL.revokeObjectURL(url);
  };

  return <div className={`atlas-root ${dark ? "theme-dark" : "theme-light"}`}>
    {sidebar && <aside className="atlas-sidebar">
      <div className="atlas-brand"><div className="atlas-mark">A</div><span>atlas<span className="brand-dot">.</span>ai</span><button className="icon-btn sidebar-close" onClick={() => setSidebar(false)} aria-label="Close sidebar">‹</button></div>
      <button className="new-chat" onClick={newChat}><span>＋</span> New chat <kbd>⌘ K</kbd></button>
      <div className="history-label">YOUR CHATS</div>
      <input className="history-search" placeholder="Search conversations" value={search} onChange={e => setSearch(e.target.value)} />
      <div className="history-list">
        {visibleConversations.map(c => <div className={`history-row ${activeId === c.id ? "selected" : ""}`} key={c.id}>
          <button className="history-title" onClick={() => { setActiveId(c.id); setError(""); }}>{c.title}</button>
          <button className="history-delete" title="Delete conversation" onClick={() => deleteChat(c.id)}>×</button>
        </div>)}
        {!visibleConversations.length && <p className="history-empty">{search ? "No matching chats" : "Your conversations will appear here."}</p>}
      </div>
      <div className="sidebar-bottom">
        <div className="model-chip"><span className="online-dot" /> Atlas 5.0 <span className="model-version">PREVIEW</span></div>
        <button className="settings-link" onClick={() => setSettingsOpen(true)}>⚙ Settings</button>
        <div className="free-note">Free to use · Powered by Grok</div>
      </div>
    </aside>}
    <main className="atlas-main">
      <header className="atlas-topbar">
        <div className="top-left">{!sidebar && <button className="icon-btn" onClick={() => setSidebar(true)}>☰</button>}<span className="top-title">{active?.title || "New conversation"}</span></div>
        <div className="top-actions"><span className="top-model"><i /> Atlas 5.0</span><button className="icon-btn" onClick={() => setSettingsOpen(true)} title="Settings">⚙</button></div>
      </header>
      <section className={`chat-scroll ${messages.length ? "has-messages" : ""}`}>
        {!messages.length ? <div className="welcome">
          <div className="welcome-mark">A</div>
          <p className="eyebrow">YOUR AI, REIMAGINED</p>
          <h1>What can I help<br/><em>you figure out?</em></h1>
          <p className="welcome-copy">Think it through. Build it out. Get things done.<br/>A capable assistant, ready when you are.</p>
          <div className="suggestion-grid">{suggestions.map(([title, prompt]) => <button className="suggestion" key={title} onClick={() => { void send(prompt); }}><span>{title}</span><b>↗</b><small>{prompt}</small></button>)}</div>
        </div> : <div className="message-list">
          {messages.map((m, i) => <article className={`message message-${m.role}`} key={m.id}>
            {m.role === "assistant" && <div className="assistant-avatar">A</div>}
            <div className="message-content">
              <div className="message-author">{m.role === "user" ? "You" : "Atlas 5.0"}</div>
              <div className="message-text">{renderText(m.content)}{m.role === "assistant" && busy && i === messages.length - 1 && <span className="typing-cursor" />}</div>
              {m.role === "assistant" && m.content && <div className="message-tools"><button onClick={() => navigator.clipboard.writeText(m.content)}>Copy</button>{i === messages.length - 1 && !busy && <button onClick={regenerate}>Regenerate</button>}</div>}
            </div>
          </article>)}
          <div ref={endRef}/>
        </div>}
      </section>
      <footer className="composer-wrap">
        {error && <div className="error-banner">{error}<button onClick={() => setError("")}>Dismiss</button></div>}
        <div className="composer">
          <textarea ref={textareaRef} value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }} placeholder="Message Atlas…" rows={1} />
          {busy ? <button className="send-btn stop-btn" onClick={stop}>■</button> : <button className="send-btn" disabled={!draft.trim()} onClick={() => void send()}>↑</button>}
        </div>
        <div className="composer-foot"><span>Atlas can make mistakes. Check important information.</span><span>{apiReady === false ? "API not configured" : "Atlas 5.0 · Grok-powered"}</span></div>
      </footer>
    </main>
    {settingsOpen && <div className="modal-backdrop" onMouseDown={() => setSettingsOpen(false)}><section className="settings-modal" onMouseDown={e => e.stopPropagation()}>
      <div className="modal-head"><div><span className="eyebrow">PREFERENCES</span><h2>Settings</h2></div><button className="icon-btn" onClick={() => setSettingsOpen(false)}>×</button></div>
      <label className="setting-label">Custom instructions<textarea value={instructions} onChange={e => setInstructions(e.target.value)} placeholder="Tell Atlas how you'd like it to respond…" /></label>
      <div className="setting-row"><div><b>Appearance</b><small>Choose your preferred theme.</small></div><button className="toggle-btn" onClick={() => setDark(v => !v)}>{dark ? "Dark" : "Light"}</button></div>
      <div className="setting-row"><div><b>Export conversations</b><small>Download your locally saved chat history.</small></div><button className="toggle-btn" onClick={exportChats}>Export</button></div>
      <div className="setting-row"><div><b>Clear all conversations</b><small>This permanently deletes local chat history.</small></div><button className="danger-btn" onClick={() => { if (confirm("Delete all conversations from this browser?")) { setConversations([]); setActiveId(null); } }}>Clear</button></div>
      <p className="settings-foot">Your chats are stored in this browser. No account is required. The Atlas API key is kept on the server and is never sent to this page.</p>
    </section></div>}
  </div>;
}
