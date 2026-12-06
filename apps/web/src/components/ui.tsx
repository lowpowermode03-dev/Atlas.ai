import React from "react";

export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.5" className="opacity-20" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export function StatusDot({ tone = "neutral", pulse }: { tone?: "ok" | "warn" | "err" | "neutral" | "accent"; pulse?: boolean }) {
  const color = tone === "ok" ? "bg-ok" : tone === "warn" ? "bg-warn" : tone === "err" ? "bg-err" : tone === "accent" ? "bg-accent" : "bg-ink-500";
  return <span className={`inline-block h-1.5 w-1.5 rounded-full ${color} ${pulse ? "animate-pulse" : ""}`} />;
}

export function Badge({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "ok" | "warn" | "err" | "neutral" | "accent" }) {
  const map: Record<string, string> = {
    ok: "border-ok/30 bg-ok/10 text-ok",
    warn: "border-warn/30 bg-warn/10 text-warn",
    err: "border-err/30 bg-err/10 text-err",
    accent: "border-accent/30 bg-accent/10 text-[#9db9ff]",
    neutral: "border-ink-600 bg-ink-800 text-ink-300",
  };
  return <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-2xs font-medium ${map[tone]}`}>{children}</span>;
}

export function Empty({ title, hint, icon }: { title: string; hint?: string; icon?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      {icon ? <div className="text-ink-500">{icon}</div> : null}
      <p className="text-sm font-medium text-ink-200">{title}</p>
      {hint ? <p className="max-w-md text-xs leading-relaxed text-ink-400">{hint}</p> : null}
    </div>
  );
}

export function Section({ title, actions, children, description }: { title: string; actions?: React.ReactNode; children: React.ReactNode; description?: string }) {
  return (
    <section className="mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-ink-100">{title}</h2>
          {description ? <p className="mt-0.5 text-xs text-ink-400">{description}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 pt-[8vh]" onMouseDown={onClose}>
      <div className={`panel w-full ${wide ? "max-w-3xl" : "max-w-lg"} shadow-2xl`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-ink-700 px-4 py-3">
          <h3 className="text-sm font-semibold">{title}</h3>
          <button className="rounded p-1 text-ink-400 hover:bg-ink-800 hover:text-ink-100" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

export function ErrorNote({ children, onRetry }: { children: React.ReactNode; onRetry?: () => void }) {
  if (!children) return null;
  return (
    <div className="flex items-start gap-2 rounded-md border border-err/30 bg-err/10 px-3 py-2 text-xs text-err">
      <span className="mt-0.5 shrink-0">●</span>
      <div className="flex-1 leading-relaxed">{children}</div>
      {onRetry ? <button onClick={onRetry} className="shrink-0 underline underline-offset-2 hover:text-white">Retry</button> : null}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { id: T; label: string; count?: number }[] }) {
  return (
    <div className="flex gap-1 overflow-x-auto border-b border-ink-700">
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={`relative shrink-0 px-3 py-2 text-sm transition-colors ${value === t.id ? "text-ink-100" : "text-ink-400 hover:text-ink-200"}`}
        >
          {t.label}
          {t.count !== undefined ? <span className="ml-1.5 text-2xs text-ink-500">{t.count}</span> : null}
          {value === t.id ? <span className="absolute inset-x-2 -bottom-px h-0.5 rounded bg-accent" /> : null}
        </button>
      ))}
    </div>
  );
}

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
      <path d="M16 2.5 29 27.5H3L16 2.5Z" stroke="#4f8cff" strokeWidth="2" strokeLinejoin="round" />
      <path d="M16 11.5 22.5 24h-13L16 11.5Z" fill="#4f8cff" fillOpacity="0.18" stroke="#4f8cff" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx="16" cy="19.5" r="1.8" fill="#4f8cff" />
    </svg>
  );
}
