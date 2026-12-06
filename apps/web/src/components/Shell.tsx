import React, { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/useAuth";
import { HealthProvider, useHealth } from "../lib/serviceStatus";
import { Badge, Logo, Spinner, StatusDot } from "./ui";
import { tierLabel } from "../lib/format";

const NAV = [
  { to: "/", label: "Home", end: true },
  { to: "/chat", label: "Chat" },
  { to: "/models", label: "Models" },
  { to: "/codex", label: "Codex" },
  { to: "/projects", label: "Projects" },
  { to: "/repositories", label: "Repositories" },
  { to: "/integrations", label: "Integrations" },
  { to: "/deployments", label: "Deployments" },
  { to: "/settings", label: "Settings" },
  { to: "/status", label: "Status" },
];

function ServicePill() {
  const { health } = useHealth();
  const [open, setOpen] = useState(false);
  if (!health) return null;
  const inf = health.inference;
  // "No host attached" is not an outage, so it must not render in the error
  // colour or be called offline. Nothing was attempted; nothing failed.
  const tone: "ok" | "warn" | "err" = inf.native_available
    ? "ok"
    : inf.configured === false || inf.reachable
      ? "warn"
      : "err";
  const label = inf.native_available
    ? "Inference online"
    : inf.configured === false
      ? "No inference host"
      : inf.reachable
        ? "No weights loaded"
        : "Inference offline";
  return (
    <div className="relative">
      <button onClick={() => setOpen((v) => !v)} className="flex items-center gap-1.5 rounded-md border border-ink-700 px-2 py-1 text-2xs text-ink-300 hover:bg-ink-800">
        <StatusDot tone={tone} pulse={tone === "ok"} />
        <span className="hidden sm:inline">{label}</span>
      </button>
      {open ? (
        <div className="absolute right-0 z-40 mt-2 w-80 rounded-md border border-ink-700 bg-ink-900 p-3 text-xs shadow-xl">
          <p className="mb-2 text-sm font-semibold text-ink-100">Service status</p>
          <dl className="space-y-1.5">
            <div className="flex justify-between gap-3"><dt className="text-ink-400">Database</dt>
              <dd>{health.database.configured ? (health.database.reachable === false ? <Badge tone="err">unreachable</Badge> : <Badge tone="ok">configured</Badge>) : <Badge tone="err">not configured</Badge>}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-ink-400">Inference service</dt>
              <dd>{inf.configured === false
                ? <Badge tone="warn">not attached</Badge>
                : inf.reachable ? <Badge tone="ok">reachable</Badge> : <Badge tone="err">unreachable</Badge>}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-ink-400">Loaded models</dt>
              <dd className="text-right text-ink-200">{inf.models_loaded?.length ? inf.models_loaded.join(", ") : "none"}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-ink-400">Queue depth</dt>
              <dd className="text-ink-200">{inf.queue_depth ?? 0}</dd></div>
            {health.registry ? (
              <div className="flex justify-between gap-3"><dt className="text-ink-400">Models with weights</dt>
                <dd className="text-ink-200">{health.registry.with_weights} / {health.registry.models}</dd></div>
            ) : null}
          </dl>
          {inf.detail ? <p className="mt-2 border-t border-ink-700 pt-2 leading-relaxed text-ink-400">{inf.detail}</p> : null}
          <p className="mt-2 border-t border-ink-700 pt-2 leading-relaxed text-ink-400">
            Atlas serves its own models. It never falls back to a third-party AI provider; when native inference is unavailable, it says so.
          </p>
        </div>
      ) : null}
    </div>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [loc.pathname]);
  if (!user) return <Link to="/auth" className="btn-primary">Sign in</Link>;
  return (
    <div className="relative">
      <button onClick={() => setOpen((v) => !v)} className="flex items-center gap-2 rounded-md border border-ink-700 px-2 py-1 text-xs hover:bg-ink-800">
        <span className="flex h-5 w-5 items-center justify-center rounded bg-accent/20 text-2xs font-semibold text-[#9db9ff]">
          {(user.display_name || user.email || "?").slice(0, 1).toUpperCase()}
        </span>
        <span className="hidden max-w-[140px] truncate text-ink-200 md:inline">{user.email}</span>
        <Badge tone={user.tier === "free" ? "neutral" : "accent"}>{tierLabel[user.tier]}</Badge>
      </button>
      {open ? (
        <div className="absolute right-0 z-40 mt-2 w-56 rounded-md border border-ink-700 bg-ink-900 py-1 text-sm shadow-xl">
          <div className="border-b border-ink-700 px-3 py-2">
            <p className="truncate text-ink-100">{user.display_name || user.email}</p>
            <p className="text-2xs text-ink-400">{user.email}</p>
          </div>
          <button className="block w-full px-3 py-2 text-left text-ink-300 hover:bg-ink-800" onClick={() => nav("/settings")}>Account settings</button>
          {user.role === "admin" ? <button className="block w-full px-3 py-2 text-left text-ink-300 hover:bg-ink-800" onClick={() => nav("/admin")}>Admin control center</button> : null}
          <button className="block w-full px-3 py-2 text-left text-ink-300 hover:bg-ink-800" onClick={() => { logout(); nav("/auth"); }}>Sign out</button>
        </div>
      ) : null}
    </div>
  );
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-ink-700 bg-ink-900/70 px-3 backdrop-blur lg:px-5">
      <button className="rounded p-1.5 text-ink-300 hover:bg-ink-800 lg:hidden" onClick={onMenu} aria-label="Toggle navigation">☰</button>
      <Link to="/" className="flex items-center gap-2">
        <Logo size={20} />
        <span className="text-sm font-semibold tracking-tight text-ink-100">Atlas<span className="text-accent">.</span>ai</span>
      </Link>
      <div className="ml-auto flex items-center gap-2">
        <ServicePill />
        <UserMenu />
      </div>
    </header>
  );
}

function SideNav({ mobile, onClose }: { mobile?: boolean; onClose?: () => void }) {
  const { user } = useAuth();
  return (
    <nav className={`${mobile ? "w-64" : "hidden w-56 shrink-0 lg:flex"} flex-col border-r border-ink-700 bg-ink-900/40`}>
      <div className="flex-1 overflow-y-auto px-2 py-3">
        <p className="px-2.5 pb-1.5 text-2xs font-semibold uppercase tracking-wider text-ink-500">Platform</p>
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} onClick={onClose}
            className={({ isActive }) => `nav-item ${isActive ? "nav-item-active" : ""}`}>
            {n.label}
          </NavLink>
        ))}
        {user?.role === "admin" ? (
          <>
            <p className="mt-4 px-2.5 pb-1.5 text-2xs font-semibold uppercase tracking-wider text-ink-500">Operations</p>
            <NavLink to="/admin" onClick={onClose} className={({ isActive }) => `nav-item ${isActive ? "nav-item-active" : ""}`}>Admin</NavLink>
          </>
        ) : null}
      </div>
      <div className="border-t border-ink-700 px-3 py-2.5">
        <p className="text-2xs leading-relaxed text-ink-500">
          Atlas-hosted inference. No third-party AI keys required.
        </p>
      </div>
    </nav>
  );
}

export function Shell() {
  const [mobileNav, setMobileNav] = useState(false);
  const loc = useLocation();
  const { loading } = useAuth();
  useEffect(() => { setMobileNav(false); }, [loc.pathname]);
  return (
    <HealthProvider>
      <div className="flex h-full flex-col bg-ink-950">
        <TopBar onMenu={() => setMobileNav((v) => !v)} />
        <div className="flex min-h-0 flex-1">
          <SideNav />
          {mobileNav ? (
            <div className="fixed inset-0 z-40 flex lg:hidden" onMouseDown={() => setMobileNav(false)}>
              <div className="absolute inset-0 bg-black/60" />
              <div className="relative z-10" onMouseDown={(e) => e.stopPropagation()}><SideNav mobile onClose={() => setMobileNav(false)} /></div>
            </div>
          ) : null}
          <main className="min-w-0 flex-1 overflow-y-auto">
            {loading ? <div className="flex h-full items-center justify-center"><Spinner /></div> : <Outlet />}
          </main>
        </div>
      </div>
    </HealthProvider>
  );
}
