import React, { useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/useAuth";
import { ErrorNote, Logo, Spinner } from "../components/ui";

export default function Auth() {
  const { user, loading, login, register } = useAuth();
  const nav = useNavigate();
  const loc = useLocation() as any;
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!loading && user) return <Navigate to={loc.state?.from || "/chat"} replace />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null); setBusy(true);
    try {
      if (mode === "login") {
        await login(email, password);
        nav(loc.state?.from || "/chat", { replace: true });
      } else {
        const r = await register(email, password, name);
        if (r.devToken) {
          setNotice(`Account created. In development mode the verification token is: ${r.devToken}. Verify via POST /api/auth/verify-email.`);
        }
        nav("/chat", { replace: true });
      }
    } catch (e: any) {
      setErr(e.detail || e.message);
    } finally { setBusy(false); }
  };

  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <Link to="/" className="mb-8 flex items-center justify-center gap-2.5">
          <Logo size={28} />
          <span className="text-lg font-semibold tracking-tight">Atlas<span className="text-accent">.</span>ai</span>
        </Link>
        <div className="panel p-6">
          <div className="mb-5 flex gap-1 rounded-md border border-ink-700 p-0.5">
            {(["login", "register"] as const).map((m) => (
              <button key={m} onClick={() => { setMode(m); setErr(null); }}
                className={`flex-1 rounded px-3 py-1.5 text-sm ${mode === m ? "bg-ink-800 text-ink-100" : "text-ink-400 hover:text-ink-200"}`}>
                {m === "login" ? "Sign in" : "Create account"}
              </button>
            ))}
          </div>

          {err ? <div className="mb-3"><ErrorNote>{err}</ErrorNote></div> : null}
          {notice ? <div className="mb-3 rounded border border-ok/30 bg-ok/10 px-3 py-2 text-2xs leading-relaxed text-ok">{notice}</div> : null}

          <form onSubmit={submit} className="space-y-3">
            {mode === "register" ? (
              <div><label className="label">Display name</label>
                <input className="field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" placeholder="Optional" /></div>
            ) : null}
            <div><label className="label">Email</label>
              <input className="field" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></div>
            <div><label className="label">Password</label>
              <input className="field" type="password" required minLength={mode === "register" ? 8 : undefined} value={password}
                onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "login" ? "current-password" : "new-password"} />
              {mode === "register" ? <p className="mt-1 text-2xs text-ink-500">At least 8 characters.</p> : null}</div>
            <button className="btn-primary w-full py-2" disabled={busy}>{busy ? <Spinner /> : mode === "login" ? "Sign in" : "Create account"}</button>
          </form>

          {mode === "login" ? (
            <p className="mt-4 text-center text-2xs text-ink-500">
              Password recovery: an administrator can issue a reset token from the admin console.
            </p>
          ) : (
            <p className="mt-4 text-2xs leading-relaxed text-ink-500">
              One Atlas account is all you need. Atlas runs its own models — you are never asked for an OpenAI, Anthropic,
              or other AI provider key.
            </p>
          )}
        </div>
        <p className="mt-4 text-center text-2xs text-ink-500">
          <Link to="/" className="hover:text-ink-300">← Back to overview</Link>
        </p>
      </div>
    </div>
  );
}
