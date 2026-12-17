import { Router } from "express";
import { db, dbConfigured } from "../lib/db.js";
import { inferenceHealth, inferenceConfigured } from "../lib/inference.js";
import { loadRegistry } from "../lib/registry.js";
import { getTierLimits } from "../lib/limits.js";

const r = Router();

r.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "atlas-api", database_configured: dbConfigured, uptime_s: Math.round(process.uptime()) });
});

let lastDbCheck: { at: number; reachable: boolean } = { at: 0, reachable: false };

// Public status: honest and real-time. Everything here is measured, not assumed.
r.get("/status", async (_req, res) => {
  const health = await inferenceHealth();
  const reg = loadRegistry();
  // Development artifacts are not product models. Key off `kind` so adding a new
  // dev config cannot accidentally appear in public status counts.
  const product = reg.models.filter((m) => m.kind !== "development" && m.kind !== "development-smoke-test");

  // Probe the database at most once every 20s.
  let dbReachable: boolean | null = null;
  if (dbConfigured) {
    if (Date.now() - lastDbCheck.at > 20_000) {
      try {
        const { error } = await db().from("tiers").select("id").limit(1);
        lastDbCheck = { at: Date.now(), reachable: !error };
      } catch { lastDbCheck = { at: Date.now(), reachable: false }; }
    }
    dbReachable = lastDbCheck.reachable;
  }

  const loaded = (health.models_loaded || []).filter((m) => product.some((p) => p.id === m));
  const nativeAvailable = Boolean(health.native_inference_available) && loaded.length > 0;

  res.json({
    ok: dbConfigured && dbReachable !== false && nativeAvailable,
    database: { configured: dbConfigured, reachable: dbReachable },
    inference: {
      configured: inferenceConfigured,
      status: health.status,
      reachable: health.status === "ok",
      models_loaded: health.models_loaded || [],
      queue_depth: health.queue_depth ?? 0,
      inflight: health.inflight ?? 0,
      requests_total: health.requests_total ?? 0,
      errors_total: health.errors_total ?? 0,
      gpu: health.gpu ?? null,
      native_available: nativeAvailable,
      detail: health.note || (nativeAvailable
        ? "Atlas native inference is online and serving loaded checkpoints."
        : "Atlas inference service is online, but no Atlas checkpoint is loaded. Load a trained checkpoint to enable generation."),
    },
    registry: { models: product.length, with_weights: product.filter((m) => m.weights_present).length },
    models: product.map((m) => ({ id: m.id, display_name: m.display_name, status: m.status, weights_present: m.weights_present, serving: loaded.includes(m.id) })),
    checked_at: new Date().toISOString(),
  });
});

// Public tier catalog: the limits that are actually enforced for each tier.
r.get("/tiers", async (_req, res) => {
  const ids = ["free", "plus", "pro", "enterprise"];
  const out = [] as unknown[];
  for (const id of ids) out.push({ id, limits: await getTierLimits(id) });
  res.json({ tiers: out });
});

export default r;
