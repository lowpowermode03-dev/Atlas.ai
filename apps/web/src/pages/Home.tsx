import React from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../lib/useAuth";
import { ApiError } from "../lib/api";
import { useHealth } from "../lib/serviceStatus";
import { useApi } from "../lib/useApi";
import { Badge, Section, Spinner, StatusDot } from "../components/ui";
import { ATLAS_MODEL_ORDER, MODEL_META } from "../lib/models";
import { fmtNum } from "../lib/format";

interface ModelRow {
  id: string; display_name: string; status: string; weights_present: boolean;
  total_params_computed: number; context_length: number; modalities: string[];
  serving_now: boolean; enabled: boolean;
}

export default function Home() {
  const { user } = useAuth();
  const { health } = useHealth();
  const { data, loading, apiError } = useApi<{ models: ModelRow[] }>("/models");
  // The gateway is the only source of truth about itself. If it cannot be
  // reached, say that plainly instead of leaving a half-empty page.
  const offline = apiError instanceof ApiError ? apiError : null;
  const models = (data?.models || []).filter((m) => m.id !== "atlas-dev-tiny");
  const inf = health?.inference;
  const serving = inf?.native_available ?? false;

  return (
    <div className="mx-auto max-w-6xl px-5 py-10 lg:px-8">
      <div className="flex flex-col gap-6 border-b border-ink-700 pb-8 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-3 flex items-center gap-2">
            <Badge tone="accent">Independent model family</Badge>
            <Badge tone={serving ? "ok" : "warn"}>{serving ? "Native inference online" : "Inference not serving"}</Badge>
          </div>
          <h1 className="max-w-2xl text-3xl font-semibold leading-tight tracking-tight text-ink-100 md:text-4xl">
            Atlas AI — an AI platform that runs on its own models.
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-300">
            Five generations of general-purpose models, plus Atlas Codex — a dedicated 10B-parameter software engineering
            intelligence. You sign in with an Atlas account; you never supply an OpenAI, Anthropic, or any other
            third-party AI key.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Link to="/chat" className="btn-primary px-4 py-2">Open chat</Link>
          <Link to="/codex" className="btn-outline px-4 py-2">Launch Codex</Link>
        </div>
      </div>

      {offline ? (
        <div className="mt-6 rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-xs leading-relaxed text-ink-200">
          <p className="font-semibold text-ink-100">The Atlas API gateway did not answer.</p>
          <p className="mt-1">
            Accounts, chat, Codex, projects, integrations and admin statistics all read from the gateway, so they are
            unavailable until it responds.{" "}
            {offline.code === "backend_not_configured"
              ? <>Nothing is simulated in its place — build the frontend with{" "}
                <span className="font-mono">VITE_API_URL</span> set to a deployed gateway if you host the two separately
                (see <span className="font-mono">docs/DEPLOYMENT.md</span>).</>
              : <span className="font-mono text-ink-300">{offline.status ? `HTTP ${offline.status} · ` : ""}{offline.detail || offline.message}</span>}
          </p>
        </div>
      ) : null}

      {inf && !inf.native_available ? (
        <div className="mt-6 rounded-md border border-warn/30 bg-warn/10 px-4 py-3 text-xs leading-relaxed text-warn">
          <span className="font-semibold">Inference status: </span>
          {inf.reachable
            ? "The Atlas inference service is reachable, but no Atlas checkpoint is loaded, so generation is disabled. This is reported honestly rather than routed to an outside provider."
            : "The Atlas inference service is unreachable. Chat and Codex generation will return a 503 until GPU infrastructure is online and a checkpoint is loaded."}
          <span className="ml-1 text-warn/80">{inf.detail}</span>
        </div>
      ) : null}

      <Section title="Model family" description="Parameter counts are computed from each architecture definition, not estimated.">
        {loading ? <div className="flex items-center gap-2 py-8 text-sm text-ink-400"><Spinner /> Loading registry…</div> : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {ATLAS_MODEL_ORDER.filter((id) => models.length === 0 || models.some((m) => m.id === id)).map((id) => {
              const meta = MODEL_META[id];
              const row = models.find((m) => m.id === id);
              return (
                <Link key={id} to={id === "atlas-codex" ? "/codex" : "/chat"} className="panel group flex flex-col p-4 transition-colors hover:border-ink-500">
                  <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 font-medium text-ink-100">
                      <StatusDot tone={row?.serving_now ? "ok" : row?.weights_present ? "warn" : "neutral"} />
                      {meta?.name || id}
                    </span>
                    <span className="text-2xs text-ink-400">{row ? fmtNum(row.total_params_computed) : "—"} params</span>
                  </div>
                  <p className="text-2xs uppercase tracking-wide text-ink-500">{meta?.tagline}</p>
                  <p className="mt-2 flex-1 text-xs leading-relaxed text-ink-400">{meta?.blurb}</p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <span className="chip">{row ? `${Math.round((row.context_length || 0) / 1024)}K ctx` : "—"}</span>
                    {(row?.modalities || []).map((m) => <span key={m} className="chip">{m}</span>)}
                    <span className="chip">{row?.serving_now ? "serving" : "not serving"}</span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </Section>

      <Section title="Platform">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[
            { title: "Atlas Chat", body: "Streaming conversations across all six models, with history, uploads, regeneration and stop control.", to: "/chat" },
            { title: "Atlas Codex IDE", body: "Monaco editor, file explorer, diffs, project-wide search, dependency analysis and a sandboxed test runner.", to: "/codex" },
            { title: "Repositories", body: "Real GitHub, GitLab and Bitbucket operations: branches, file edits, commits, pull requests, reviews and Actions.", to: "/repositories" },
            { title: "Projects", body: "Workspaces with indexed files for semantic search, dependency graphs and persistent agent sessions.", to: "/projects" },
            { title: "Integrations", body: "24 official provider APIs. Your credentials are encrypted at rest and every call is a real API request.", to: "/integrations" },
            { title: "Deployments", body: "Vercel deployments, build logs and rollback through your own connected account.", to: "/deployments" },
          ].map((c) => (
            <Link key={c.title} to={user ? c.to : "/auth"} className="panel p-4 transition-colors hover:border-ink-500">
              <p className="text-sm font-medium text-ink-100">{c.title}</p>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-400">{c.body}</p>
              <p className="mt-3 text-2xs text-accent">Open →</p>
            </Link>
          ))}
        </div>
      </Section>

      <div className="panel mt-2 p-5">
        <h3 className="text-sm font-semibold text-ink-100">How Atlas states the truth about its models</h3>
        <ul className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-ink-400">
          <li>Architectures, training configs and evaluation harnesses are specified and versioned per generation. Parameter counts are computed from those definitions.</li>
          <li>A model only appears as <span className="text-ink-200">serving</span> when a real trained checkpoint is loaded in the inference service. Until then the platform says so.</li>
          <li>Evaluation numbers are written only by real evaluation runs. Nothing in this platform fabricates benchmark results.</li>
          <li>When inference is unavailable, Atlas returns an honest service status — it never silently switches to an external AI provider.</li>
        </ul>
      </div>

      {!user ? (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-md border border-ink-700 bg-ink-900 px-4 py-3">
          <p className="text-xs text-ink-300">Create an Atlas account to use chat, Codex, projects and integrations.</p>
          <Link to="/auth" className="btn-primary">Create account</Link>
        </div>
      ) : null}
    </div>
  );
}
