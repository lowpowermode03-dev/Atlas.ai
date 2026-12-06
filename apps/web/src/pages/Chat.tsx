import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { del, get, patch, post, streamPost } from "../lib/api";
import { useAuth } from "../lib/useAuth";
import { useHealth } from "../lib/serviceStatus";
import { Badge, Empty, ErrorNote, Modal, Spinner, StatusDot } from "../components/ui";
import { Markdown } from "../components/Markdown";
import { MODEL_META } from "../lib/models";
import { fmtAgo } from "../lib/format";

interface Conversation { id: string; title: string; model_id: string; updated_at: string; created_at: string }
interface Message { id: string; role: "user" | "assistant" | "system"; content: string; model_id?: string | null; created_at: string; pending?: boolean; error?: string }
interface ModelRow { id: string; display_name: string; serving_now: boolean; weights_present: boolean; enabled: boolean; status: string; total_params_computed: number }

function ModelSelect({ models, value, onChange, disabled }: { models: ModelRow[]; value: string; onChange: (id: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const cur = models.find((m) => m.id === value);
  const meta = MODEL_META[value];
  return (
    <div className="relative">
      <button onClick={() => setOpen((v) => !v)} disabled={disabled}
        className="flex w-full min-w-0 items-center gap-2 rounded-md border border-ink-700 bg-ink-900 px-2.5 py-1.5 text-left text-sm hover:bg-ink-800 disabled:opacity-50">
        <StatusDot tone={cur?.serving_now ? "ok" : "neutral"} />
        <span className="truncate font-medium">{cur?.display_name || meta?.name || value}</span>
        <span className="ml-auto shrink-0 text-2xs text-ink-400">{cur && cur.total_params_computed ? `${(cur.total_params_computed / 1e9).toFixed(2)}B` : ""}</span>
        <span className="shrink-0 text-ink-400">▾</span>
      </button>
      {open ? (
        <>
          <div className="fixed inset-0 z-20" onMouseDown={() => setOpen(false)} />
          <div className="absolute left-0 right-0 z-30 mt-1 max-h-80 overflow-y-auto rounded-md border border-ink-700 bg-ink-900 py-1 shadow-2xl">
            {models.map((m) => {
              const mm = MODEL_META[m.id];
              return (
                <button key={m.id} onClick={() => { onChange(m.id); setOpen(false); }}
                  className={`flex w-full items-start gap-2 px-2.5 py-2 text-left hover:bg-ink-800 ${m.id === value ? "bg-ink-850" : ""}`}>
                  <StatusDot tone={m.serving_now ? "ok" : m.weights_present ? "warn" : "neutral"} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-sm text-ink-100">
                      {m.display_name}
                      {m.id === "atlas-codex" ? <Badge tone="accent">Codex</Badge> : null}
                      {!m.enabled ? <Badge tone="err">disabled</Badge> : null}
                    </span>
                    <span className="block truncate text-2xs text-ink-400">{mm?.tagline}</span>
                  </span>
                  <span className="shrink-0 text-2xs text-ink-500">{m.total_params_computed ? `${(m.total_params_computed / 1e9).toFixed(2)}B` : ""}</span>
                </button>
              );
            })}
          </div>
        </>
      ) : null}
    </div>
  );
}

function Composer({
  onSend, onStop, busy, serving, modelName,
}: { onSend: (text: string, files: File[]) => void; onStop: () => void; busy: boolean; serving: boolean; modelName: string }) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const ta = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const grow = () => {
    const el = ta.current; if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
  };
  useEffect(grow, [text]);

  const submit = () => {
    const t = text.trim();
    if ((!t && files.length === 0) || busy) return;
    onSend(t, files);
    setText(""); setFiles([]);
    requestAnimationFrame(grow);
  };

  return (
    <div className="border-t border-ink-700 bg-ink-950/95 p-3 backdrop-blur">
      <div className="mx-auto max-w-4xl">
        {!serving ? (
          <div className="mb-2 flex items-center gap-2 rounded border border-warn/30 bg-warn/10 px-2.5 py-1.5 text-2xs text-warn">
            <StatusDot tone="warn" />
            {modelName} is not currently serving a checkpoint. Messages will fail with an honest service error rather than being routed elsewhere.
          </div>
        ) : null}
        {files.length ? (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {files.map((f, i) => (
              <span key={i} className="chip">
                {f.name}
                <button className="text-ink-400 hover:text-err" onClick={() => setFiles((p) => p.filter((_, j) => j !== i))}>✕</button>
              </span>
            ))}
          </div>
        ) : null}
        <div className="flex items-end gap-2 rounded-lg border border-ink-700 bg-ink-900 p-2 focus-within:border-ink-500">
          <button className="btn-ghost h-8 w-8 shrink-0 p-0" title="Attach files" onClick={() => fileInput.current?.click()}>＋</button>
          <input ref={fileInput} type="file" multiple className="hidden" onChange={(e) => {
            setFiles((p) => [...p, ...Array.from(e.target.files || [])].slice(0, 6));
            if (fileInput.current) fileInput.current.value = "";
          }} />
          <textarea
            ref={ta} value={text} rows={1} placeholder={`Message ${modelName}…`}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }}
            className="max-h-80 min-h-8 flex-1 resize-none bg-transparent px-1 py-1.5 text-sm text-ink-100 placeholder:text-ink-500 focus:outline-none"
          />
          {busy ? (
            <button className="btn-outline h-8 shrink-0" onClick={onStop}>■ Stop</button>
          ) : (
            <button className="btn-primary h-8 shrink-0 px-3" onClick={submit} disabled={!text.trim() && files.length === 0}>Send</button>
          )}
        </div>
        <p className="mt-1.5 text-center text-2xs text-ink-500">
          Enter to send · Shift+Enter for newline · Atlas never uses third-party AI providers
        </p>
      </div>
    </div>
  );
}

export default function Chat() {
  const { conversationId } = useParams();
  const nav = useNavigate();
  const { user } = useAuth();
  const { health } = useHealth();
  const [models, setModels] = useState<ModelRow[]>([]);
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [modelId, setModelId] = useState<string>("atlas-5.0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [showSearch, setShowSearch] = useState(false);
  const [instructions, setInstructions] = useState("");
  const [showInstructions, setShowInstructions] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const conv = useMemo(() => convs.find((c) => c.id === conversationId) || null, [convs, conversationId]);
  const currentModel = models.find((m) => m.id === modelId);
  const serving = Boolean(currentModel?.serving_now) && Boolean(health?.inference.reachable);

  const loadConvs = useCallback(async () => {
    try {
      const { conversations } = await get<{ conversations: Conversation[] }>("/chat/conversations");
      setConvs(conversations);
      return conversations;
    } catch (e: any) {
      if (e.status !== 401) setError(e.detail || e.message);
      return [];
    }
  }, []);

  useEffect(() => {
    get<{ models: ModelRow[] }>("/models").then((r) => setModels(r.models.filter((m) => !m.id.startsWith("atlas-dev-")))).catch(() => {});
    get<{ user: any }>("/auth/me").then((r) => setInstructions(r.user?.custom_instructions || "")).catch(() => {});
    void loadConvs();
  }, [loadConvs]);

  useEffect(() => {
    if (!conversationId) { setMessages([]); return; }
    setError(null);
    get<{ messages: Message[] }>(`/chat/conversations/${conversationId}/messages`)
      .then((r) => {
        setMessages(r.messages);
        const c = convs.find((x) => x.id === conversationId);
        if (c) setModelId(c.model_id);
      })
      .catch((e) => setError(e.detail || e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (!query.trim()) { setSearchResults([]); return; }
    const t = setTimeout(() => {
      get<{ results: any[] }>(`/chat/search?q=${encodeURIComponent(query)}`).then((r) => setSearchResults(r.results)).catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [query]);

  const createConversation = async (model: string) => {
    const { conversation } = await post<{ conversation: Conversation }>("/chat/conversations", { model_id: model, title: "New conversation" });
    setConvs((p) => [conversation, ...p]);
    return conversation;
  };

  const switchModel = async (id: string) => {
    setModelId(id);
    if (conversationId) {
      try {
        await patch(`/chat/conversations/${conversationId}`, { model_id: id });
        setConvs((p) => p.map((c) => (c.id === conversationId ? { ...c, model_id: id } : c)));
      } catch { /* keep local */ }
    }
  };

  const runTurn = async (convId: string, content: string, reuseUserTurn = false) => {
    setBusy(true); setError(null);
    const assistantId = `tmp-${Date.now()}`;
    setMessages((p) => [
      ...(reuseUserTurn ? p : content ? [...p, { id: `u-${Date.now()}`, role: "user" as const, content, created_at: new Date().toISOString() }] : p),
      { id: assistantId, role: "assistant", content: "", created_at: new Date().toISOString(), pending: true },
    ]);
    const controller = new AbortController();
    abortRef.current = controller;

    await streamPost(
      reuseUserTurn ? `/chat/conversations/${convId}/regenerate` : `/chat/conversations/${convId}/messages`,
      reuseUserTurn ? { stream: true, temperature: 0.7, max_tokens: 2048 } : { content, model_id: modelId, stream: true, temperature: 0.7, max_tokens: 2048 },
      {
        onDelta: (t) => setMessages((p) => p.map((m) => (m.id === assistantId ? { ...m, content: m.content + t } : m))),
        onDone: () => setMessages((p) => p.map((m) => (m.id === assistantId ? { ...m, pending: false } : m))),
        onError: (e) => {
          setMessages((p) => p.map((m) => (m.id === assistantId ? { ...m, pending: false, error: (e as any).detail || e.message } : m)));
        },
      },
      controller.signal,
    );
    abortRef.current = null;
    setBusy(false);
    void loadConvs();
  };

  const send = async (text: string, files: File[]) => {
    try {
      let convId = conversationId;
      if (!convId) {
        const c = await createConversation(modelId);
        convId = c.id;
        nav(`/chat/${c.id}`, { replace: true });
      }
      let content = text;
      if (files.length) {
        const uploaded: string[] = [];
        for (const f of files) {
          const fd = new FormData();
          fd.append("file", f);
          try {
            const r = await fetch("/api/uploads", { method: "POST", headers: { authorization: `Bearer ${localStorage.getItem("atlas.token") || ""}` }, body: fd });
            const j = await r.json();
            if (!r.ok) throw new Error(j.detail || j.error);
            const textContent = j.file?.content ? `\n\n<file name="${f.name}">\n${String(j.file.content).slice(0, 20000)}\n</file>` : `\n\n[attached: ${f.name}]`;
            uploaded.push(textContent);
          } catch (e: any) {
            setError(`Upload of ${f.name} failed: ${e.message}`);
            return;
          }
        }
        content = `${text || "Analyze the attached file(s)."}${uploaded.join("")}`;
      }
      await runTurn(convId!, content);
      if (text && convId) {
        const c = convs.find((x) => x.id === convId);
        if (c && (c.title === "New conversation" || !c.title)) {
          await patch(`/chat/conversations/${convId}`, { title: text.slice(0, 60) }).catch(() => {});
          void loadConvs();
        }
      }
    } catch (e: any) {
      setError(e.detail || e.message);
    }
  };

  const regenerate = async () => {
    if (!conversationId || busy) return;
    // Drop the trailing assistant message locally, then re-run.
    const trimmed = [...messages];
    while (trimmed.length && trimmed[trimmed.length - 1].role === "assistant") trimmed.pop();
    setMessages(trimmed);
    await runTurn(conversationId, "", true);
  };

  const stop = () => { abortRef.current?.abort(); setBusy(false); };

  const deleteConv = async (id: string) => {
    await del(`/chat/conversations/${id}`).catch(() => {});
    setConvs((p) => p.filter((c) => c.id !== id));
    if (id === conversationId) nav("/chat");
  };

  const saveInstructions = async () => {
    await patch("/auth/me", { custom_instructions: instructions }).catch(() => {});
    setShowInstructions(false);
  };

  return (
    <div className="flex h-full min-h-0">
      {/* Conversation list */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-ink-700 bg-ink-900/40 md:flex">
        <div className="space-y-2 border-b border-ink-700 p-2.5">
          <button className="btn-primary w-full" onClick={() => { nav("/chat"); setMessages([]); }}>+ New conversation</button>
          <div className="relative">
            <input className="field py-1.5 pl-7 text-xs" placeholder="Search messages…" value={query}
              onChange={(e) => { setQuery(e.target.value); setShowSearch(Boolean(e.target.value)); }} />
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-ink-500">⌕</span>
          </div>
        </div>
        {showSearch && query ? (
          <div className="max-h-64 overflow-y-auto border-b border-ink-700 p-1.5">
            {searchResults.length === 0 ? <p className="px-2 py-2 text-2xs text-ink-500">No matches.</p> : searchResults.map((r) => (
              <button key={r.id} className="block w-full rounded px-2 py-1.5 text-left hover:bg-ink-800"
                onClick={() => { nav(`/chat/${r.conversation_id}`); setQuery(""); setShowSearch(false); }}>
                <span className="line-clamp-2 text-2xs text-ink-300">{r.content?.slice(0, 120)}</span>
                <span className="text-2xs text-ink-500">{fmtAgo(r.created_at)}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="flex-1 overflow-y-auto p-1.5">
          {convs.length === 0 ? <p className="px-2 py-3 text-2xs text-ink-500">No conversations yet.</p> : convs.map((c) => (
            <div key={c.id} className={`group flex items-center gap-1 rounded px-2 py-1.5 ${c.id === conversationId ? "bg-ink-800" : "hover:bg-ink-850"}`}>
              <button className="min-w-0 flex-1 text-left" onClick={() => nav(`/chat/${c.id}`)}>
                <span className="block truncate text-xs text-ink-200">{c.title || "Untitled"}</span>
                <span className="block text-2xs text-ink-500">{MODEL_META[c.model_id]?.short || c.model_id} · {fmtAgo(c.updated_at)}</span>
              </button>
              <button className="hidden shrink-0 rounded px-1 text-ink-500 hover:text-err group-hover:block" onClick={() => deleteConv(c.id)} title="Delete">✕</button>
            </div>
          ))}
        </div>
        <button className="border-t border-ink-700 px-3 py-2 text-left text-2xs text-ink-400 hover:text-ink-200" onClick={() => setShowInstructions(true)}>
          Custom instructions
        </button>
      </aside>

      {/* Main thread */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-ink-700 px-3 py-2">
          <div className="w-56 max-w-[50%]">
            <ModelSelect models={models} value={modelId} onChange={switchModel} disabled={busy} />
          </div>
          <span className="hidden text-2xs text-ink-500 lg:inline">
            {currentModel ? `${(currentModel.total_params_computed / 1e9).toFixed(2)}B parameters · ${MODEL_META[modelId]?.contextLabel} context` : ""}
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            {serving ? <Badge tone="ok">serving</Badge> : <Badge tone="warn">not serving</Badge>}
            <button className="btn-ghost md:hidden" onClick={() => setShowInstructions(true)}>⋯</button>
          </div>
        </div>

        {error ? <div className="px-3 pt-2"><ErrorNote>{error}</ErrorNote></div> : null}

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-4xl px-4 py-5">
            {messages.length === 0 ? (
              <div className="pt-10">
                <Empty title={currentModel ? `Chat with ${currentModel.display_name}` : "Atlas Chat"}
                  hint="Ask a question, paste code, or attach a document. Conversations persist and you can switch models without losing context." />
                <div className="mx-auto mt-4 grid max-w-xl gap-2 sm:grid-cols-2">
                  {[
                    "Explain the tradeoffs between FSDP and tensor parallelism for training a 10B model.",
                    "Write a PostgreSQL RLS policy scheme for multi-tenant project data.",
                    "Summarize this architecture in 5 bullet points — ask me to paste it.",
                    "Create a plan for migrating an Express API to a typed Fastify server.",
                  ].map((s) => (
                    <button key={s} disabled={!user} onClick={() => user && send(s, [])}
                      className="rounded-md border border-ink-700 px-3 py-2 text-left text-xs text-ink-300 hover:border-ink-500 hover:text-ink-100 disabled:opacity-50">
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : messages.map((m) => (
              <div key={m.id} className="mb-5">
                {m.role === "user" ? (
                  <div className="flex justify-end">
                    <div className="max-w-[85%] whitespace-pre-wrap rounded-lg rounded-br-sm border border-ink-600 bg-ink-800 px-3.5 py-2.5 text-sm text-ink-100">{m.content}</div>
                  </div>
                ) : (
                  <div className="flex gap-3">
                    <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border border-ink-600 bg-ink-850 text-2xs font-semibold text-[#9db9ff]">
                      {(MODEL_META[m.model_id || modelId]?.short || "A").slice(0, 2)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex items-center gap-2 text-2xs text-ink-500">
                        {MODEL_META[m.model_id || modelId]?.name || "Atlas"}
                        {m.pending ? <span className="flex items-center gap-1 text-ink-400"><Spinner className="h-2.5 w-2.5" /> generating</span> : null}
                      </div>
                      {m.error ? (
                        <div className="rounded-md border border-err/30 bg-err/10 px-3 py-2 text-xs text-err">{m.error}</div>
                      ) : m.content ? (
                        <Markdown text={m.content} />
                      ) : m.pending ? (
                        <div className="flex items-center gap-1.5 text-xs text-ink-500"><Spinner className="h-3 w-3" /> Waiting for the model…</div>
                      ) : null}
                      {!m.pending && m.content ? (
                        <div className="mt-1 flex gap-3 text-2xs text-ink-500">
                          <button onClick={() => navigator.clipboard.writeText(m.content).catch(() => {})} className="hover:text-ink-200">Copy</button>
                          <button onClick={regenerate} disabled={busy} className="hover:text-ink-200">Regenerate</button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {user ? (
          <Composer onSend={send} onStop={stop} busy={busy} serving={serving}
            modelName={MODEL_META[modelId]?.name || "Atlas"} />
        ) : (
          <div className="border-t border-ink-700 p-4 text-center text-sm text-ink-400">
            <a href="/auth" className="text-accent underline underline-offset-2">Sign in</a> to chat with Atlas models.
          </div>
        )}
      </div>

      <Modal open={showInstructions} onClose={() => setShowInstructions(false)} title="Custom instructions">
        <p className="mb-2 text-xs text-ink-400">
          These instructions are prepended to every conversation for your account. Applied on the server when a turn is built.
        </p>
        <textarea className="field h-40 resize-y" value={instructions} onChange={(e) => setInstructions(e.target.value)}
          placeholder="e.g. You are working with a senior backend engineer. Prefer TypeScript and PostgreSQL examples." />
        <div className="mt-3 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setShowInstructions(false)}>Cancel</button>
          <button className="btn-primary" onClick={saveInstructions}>Save</button>
        </div>
      </Modal>
    </div>
  );
}
