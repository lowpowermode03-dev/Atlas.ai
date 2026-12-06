import React from "react";
import { Link } from "react-router-dom";
import { API_BASE } from "../lib/api";
import { inferenceHeadline, useHealth } from "../lib/serviceStatus";
import { Badge, Section, Spinner, StatusDot } from "../components/ui";

/**
 * Deployment status. Everything on this page is read live from GET /api/status
 * and GET /api/tiers on the gateway serving this page — no hardcoded or
 * estimated values. It exists so an operator can confirm, in one request, that
 * the frontend, the gateway, the database and the inference host are actually
 * wired together in this environment.
 */
export default function Status() {
  const { health, reload } = useHealth();
  const db = health?.database;
  const inf = health?.inference;
  const reg = health?.registry;

  const row = (label: string, value: React.ReactNode, hint?: string) => (
    <div className="flex flex-col gap-1 border-b border-ink-700 py-3 last:border-0 sm:flex-row sm:items-baseline sm:gap-4">
      <div className="w-52 shrink-0 text-xs font-medium text-ink-400">{label}</div>
      <div className="min-w-0 flex-1 text-sm text-ink-100">{value}{hint ? <p className="mt-1 text-xs leading-relaxed text-ink-400">{hint}</p> : null}</div>
    </div>
  );

  return (
    <div className="mx-auto max-w-3xl px-5 py-10 lg:px-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-ink-700 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink-100">Deployment status</h1>
          <p className="mt-1 text-sm text-ink-400">
            Live readings from the gateway serving this page. Nothing here is cached or estimated.
          </p>
        </div>
        <button onClick={reload} className="btn-outline px-3 py-1.5 text-xs">Re-check now</button>
      </div>

      {!health ? (
        <div className="flex items-center gap-2 py-6 text-sm text-ink-400"><Spinner /> Querying the gateway…</div>
      ) : (
        <>
          <Section title="Gateway">
            {row("API base", <span className="font-mono text-xs text-ink-300">{API_BASE || "same origin"}</span>,
              "Requests go to /api on this origin. A separately hosted gateway is used only when VITE_API_URL names one.")}
            {row("Response", <span className="flex items-center gap-2"><StatusDot tone={health.database.reachable === false ? "err" : "ok"} />
              {health.database.reachable === false ? "Gateway answered, but its database probe failed" : "Gateway answered"}</span>)}
            {health.error ? row("Reported error", <span className="font-mono text-xs text-err">{health.error}</span>) : null}
          </Section>

          <Section title="Database">
            {row("Configured", <Badge tone={db?.configured ? "ok" : "err"}>{db?.configured ? "yes" : "no"}</Badge>,
              db?.configured ? undefined : "SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set on the gateway. Accounts, conversations, projects and admin statistics require them.")}
            {row("Reachable", db?.reachable === null || db?.reachable === undefined
              ? <Badge tone="neutral">not probed</Badge>
              : <Badge tone={db.reachable ? "ok" : "err"}>{db.reachable ? "yes" : "no"}</Badge>,
              "A real query against the tiers table, not a ping.")}
          </Section>

          <Section title="Inference">
            {row("Inference host attached", <Badge tone={inf?.configured === false ? "warn" : "ok"}>{inf?.configured === false ? "no" : "yes"}</Badge>,
              inf?.configured === false
                ? "INFERENCE_URL is unset on this gateway. Nothing was attempted, so this is a configuration state, not a failure."
                : "Set at build time as INFERENCE_URL.")}
            {row("Service reachable", inf?.configured === false
              ? <Badge tone="neutral">not applicable</Badge>
              : <Badge tone={inf?.reachable ? "ok" : "err"}>{inf?.reachable ? "yes" : "no"}</Badge>)}
            {row("Native inference available", <Badge tone={inf?.native_available ? "ok" : "warn"}>{inf?.native_available ? "yes" : "no"}</Badge>,
              "True only when Atlas inference is online AND a trained Atlas checkpoint is loaded. Otherwise generation is refused rather than routed to an outside provider.")}
            {row("Models loaded", <span className="font-mono text-xs text-ink-300">{inf?.models_loaded?.length ? inf.models_loaded.join(", ") : "none"}</span>)}
            {row("What this means", <span className="text-xs leading-relaxed text-ink-300">{inferenceHeadline(inf)}</span>)}
          </Section>

          <Section title="Registry">
            {row("Product models", <span>{reg?.models ?? "—"}</span>, "Atlas 1.0 through 5.0 plus Atlas Codex.")}
            {row("Models with trained weights", <span>{reg?.with_weights ?? "—"}</span>,
              "Zero is the honest answer today: architectures, training configs and eval harnesses exist, but no production checkpoint has been trained.")}
            <div className="pt-3 text-xs text-ink-400">
              Per-model detail is on the <Link to="/models" className="text-accent hover:underline">models</Link> page; deployment instructions are in{" "}
              <span className="font-mono">docs/DEPLOYMENT.md</span>.
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
