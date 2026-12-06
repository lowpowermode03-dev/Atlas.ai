import { Router } from "express";
import { loadRegistry, getModel, selectableModels } from "../lib/registry.js";
import { db, dbConfigured } from "../lib/db.js";
import { inferenceHealth, inferenceConfigured, inferenceLoad, inferenceUnload } from "../lib/inference.js";
import { requireAuth, requireAdmin, type AuthedRequest } from "../lib/auth.js";

const r = Router();

async function enabledMap(): Promise<Record<string, boolean>> {
  const map: Record<string, boolean> = {};
  if (dbConfigured) {
    try {
      const { data } = await db().from("model_settings").select("model_id,enabled");
      for (const row of data || []) map[row.model_id] = row.enabled;
    } catch { /* defaults */ }
  }
  return map;
}

r.get("/", async (_req, res) => {
  const reg = loadRegistry();
  const enabled = await enabledMap();
  const health = await inferenceHealth();
  const loaded = new Set(health.models_loaded || []);
  res.json({
    registry_version: reg.version,
    native_inference_available: health.native_inference_available,
    inference_configured: inferenceConfigured,
    inference_note: health.note || null,
    models: selectableModels().map((m) => ({
      id: m.id, display_name: m.display_name, generation: m.generation, kind: m.kind,
      status: m.status, weights_present: m.weights_present,
      description: m.description, strengths: m.strengths, modalities: m.modalities,
      context_length: m.context_length, total_params_computed: m.total_params_computed,
      target_params: m.target_params || null,
      architecture: m.architecture, eval_results: m.eval_results,
      release_history: m.release_history, license: m.license,
      programming_languages: m.programming_languages || null,
      enabled: enabled[m.id] !== false,
      serving_now: loaded.has(m.id),
    })),
  });
});

r.get("/:id", async (req, res) => {
  const m = getModel(req.params.id);
  if (!m) return res.status(404).json({ error: "not_found" });
  res.json({ model: m });
});

// --- Admin: enable/disable + load/unload ---
r.post("/:id/enable", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  if (!dbConfigured) return res.status(503).json({ error: "database_unavailable" });
  const m = getModel(req.params.id);
  if (!m) return res.status(404).json({ error: "not_found" });
  const { enabled } = req.body || {};
  await db().from("model_settings").upsert({ model_id: m.id, enabled: Boolean(enabled), updated_at: new Date().toISOString() });
  res.json({ ok: true, model_id: m.id, enabled: Boolean(enabled) });
});

r.post("/:id/load", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const m = getModel(req.params.id);
  if (!m) return res.status(404).json({ error: "not_found" });
  const { checkpoint_path, quantization } = req.body || {};
  if (!checkpoint_path) return res.status(400).json({ error: "invalid_input", detail: "checkpoint_path (on the inference host) is required." });
  const out = await inferenceLoad(m.id, String(checkpoint_path), quantization ? String(quantization) : undefined);
  res.status(out.status).json(out.body);
});

r.post("/:id/unload", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const out = await inferenceUnload(req.params.id);
  res.status(out.status).json(out.body);
});

export default r;
