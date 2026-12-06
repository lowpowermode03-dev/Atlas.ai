import React, { useState } from "react";
import { Link } from "react-router-dom";
import { useApi } from "../lib/useApi";
import { useHealth } from "../lib/serviceStatus";
import { Badge, Empty, ErrorNote, Modal, Section, Spinner, StatusDot } from "../components/ui";
import { MODEL_META } from "../lib/models";
import { fmtNum } from "../lib/format";

interface ModelRow {
  id: string; display_name: string; generation: number; kind: string; status: string; weights_present: boolean;
  description: string; strengths: string[]; modalities: string[]; context_length: number; total_params_computed: number;
  target_params?: number | null; architecture: Record<string, unknown>; eval_results: any; release_history: any[];
  license: string; programming_languages?: string[] | null; enabled: boolean; serving_now: boolean;
}

export default function Models() {
  const { data, error, loading, reload } = useApi<{ models: ModelRow[]; inference_note: string | null; inference_configured?: boolean; native_inference_available?: boolean }>("/models");
  const { health } = useHealth();
  const [detail, setDetail] = useState<ModelRow | null>(null);
  const models = (data?.models || []).filter((m) => !String(m.id).startsWith("atlas-dev-"));

  return (
    <div className="mx-auto max-w-6xl px-5 py-8 lg:px-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Models</h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-400">
            Six production model definitions. Parameter counts are computed from each architecture's own fields — no two
            generations share a checkpoint, vocabulary, or layer configuration.
          </p>
        </div>
        <Badge tone={health?.inference.native_available ? "ok" : "warn"}>
          {health?.inference.native_available
            ? "native inference online"
            : health?.inference.configured === false
              ? "no inference host attached"
              : "no checkpoint serving"}
        </Badge>
      </div>

      {error ? <div className="mb-4"><ErrorNote onRetry={reload}>{error}</ErrorNote></div> : null}
      {loading ? <div className="flex items-center gap-2 py-10 text-sm text-ink-400"><Spinner /> Loading registry…</div> : null}

      <div className="overflow-hidden rounded-lg border border-ink-700">
        <table className="w-full border-collapse">
          <thead className="bg-ink-850">
            <tr>
              <th className="th">Model</th><th className="th">Parameters</th><th className="th hidden md:table-cell">Context</th>
              <th className="th hidden lg:table-cell">Modalities</th><th className="th">Serving</th><th className="th hidden sm:table-cell">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-700">
            {models.map((m) => (
              <tr key={m.id} className="cursor-pointer hover:bg-ink-900" onClick={() => setDetail(m)}>
                <td className="td">
                  <div className="flex items-center gap-2">
                    <StatusDot tone={m.serving_now ? "ok" : "neutral"} />
                    <span className="font-medium text-ink-100">{m.display_name}</span>
                    {m.kind === "code" ? <Badge tone="accent">Codex</Badge> : null}
                    {!m.enabled ? <Badge tone="err">disabled</Badge> : null}
                  </div>
                  <p className="mt-0.5 pl-3.5 text-2xs text-ink-500">{MODEL_META[m.id]?.tagline}</p>
                </td>
                <td className="td font-mono text-xs">
                  {fmtNum(m.total_params_computed)}
                  <span className="ml-1 text-ink-500">({(m.total_params_computed / 1e9).toFixed(2)}B)</span>
                </td>
                <td className="td hidden md:table-cell">{Math.round(m.context_length / 1024)}K</td>
                <td className="td hidden lg:table-cell">{m.modalities.join(", ")}</td>
                <td className="td">{m.serving_now ? <Badge tone="ok">serving</Badge> : <span className="text-2xs text-ink-500">not loaded</span>}</td>
                <td className="td hidden sm:table-cell"><span className="text-2xs text-ink-400">{m.weights_present ? "weights present" : "no weights"}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {data?.inference_note && !data.native_inference_available ? (
        <p className="mt-3 rounded border border-ink-700 bg-ink-900 px-3 py-2 text-2xs leading-relaxed text-ink-400">
          {data.inference_configured === false
            ? "No GPU inference host is attached to this deployment, so no checkpoint is being served. The model definitions below are real registry data; weights appear here only once a trained checkpoint exists."
            : data.inference_note}
        </p>
      ) : null}

      <Section title="Comparisons across generations" description="Each generation targets a distinct capability tier with its own architecture.">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {models.map((m) => (
            <div key={m.id} className="panel p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">{m.display_name}</span>
                <span className="font-mono text-2xs text-ink-400">{(m.total_params_computed / 1e9).toFixed(3)}B</span>
              </div>
              <ul className="mt-2 space-y-1">
                {(m.strengths || []).slice(0, 5).map((s) => (
                  <li key={s} className="flex items-start gap-1.5 text-2xs text-ink-300"><span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-ink-500" />{s}</li>
                ))}
              </ul>
              <button className="mt-3 text-2xs text-accent hover:underline" onClick={() => setDetail(m)}>Architecture details →</button>
            </div>
          ))}
        </div>
      </Section>

      <Modal open={Boolean(detail)} onClose={() => setDetail(null)} title={detail?.display_name || ""} wide>
        {detail ? (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-ink-300">{detail.description}</p>
            <div>
              <p className="label">Architecture</p>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 rounded border border-ink-700 bg-ink-850 p-2.5 font-mono text-2xs sm:grid-cols-3">
                {Object.entries(detail.architecture || {}).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2"><span className="text-ink-500">{k}</span><span className="text-ink-200">{String(v)}</span></div>
                ))}
                <div className="flex justify-between gap-2"><span className="text-ink-500">computed_params</span><span className="text-ink-200">{fmtNum(detail.total_params_computed)}</span></div>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <p className="label">Release history</p>
                <ul className="space-y-1 text-2xs">
                  {(detail.release_history || []).length === 0 ? <li className="text-ink-500">No releases.</li> :
                    detail.release_history.map((r, i) => (
                      <li key={i} className="flex justify-between gap-2 border-b border-ink-700 pb-1">
                        <span className="font-mono text-ink-200">{r.version}</span>
                        <span className="text-ink-400">{r.status}{r.date ? ` · ${r.date}` : ""}</span>
                      </li>
                    ))}
                </ul>
              </div>
              <div>
                <p className="label">Evaluation</p>
                {detail.eval_results ? (
                  <pre className="max-h-40 overflow-auto rounded border border-ink-700 bg-ink-850 p-2 text-2xs text-ink-300">{JSON.stringify(detail.eval_results, null, 2)}</pre>
                ) : (
                  <p className="text-2xs leading-relaxed text-ink-400">
                    No evaluation has been run for this configuration yet. Atlas records evaluation results only from real
                    runs — no benchmark numbers are pre-filled.
                  </p>
                )}
              </div>
            </div>
            {detail.programming_languages ? (
              <div>
                <p className="label">Programming languages ({detail.programming_languages.length})</p>
                <div className="flex flex-wrap gap-1">
                  {detail.programming_languages.map((l) => <span key={l} className="chip">{l}</span>)}
                </div>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-700 pt-3">
              <span className="text-2xs text-ink-500">License: {detail.license} · weights {detail.weights_present ? "present" : "not yet produced"}</span>
              <Link className="btn-primary" to={detail.kind === "code" ? "/codex" : "/chat"}>Use in {detail.kind === "code" ? "Codex" : "Chat"}</Link>
            </div>
          </div>
        ) : <Empty title="No model selected" />}
      </Modal>
    </div>
  );
}
