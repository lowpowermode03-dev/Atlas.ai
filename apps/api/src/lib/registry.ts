import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface RegistryModel {
  id: string; display_name: string; generation: number | null; kind: string;
  status: string; weights_present: boolean; serving_available: boolean;
  description: string; strengths: string[]; modalities: string[];
  context_length: number; architecture: Record<string, unknown>;
  total_params_computed?: number; computed_params?: Record<string, number>;
  training_config: string; eval_results: unknown; checkpoints: unknown[];
  release_history: { version: string; status: string; date: string | null }[];
  license: string; target_params?: number;
  programming_languages?: string[]; frameworks_and_platforms?: string[];
}

function registryPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, "../../../../models/registry.json"),   // src/lib -> repo root
    join(process.cwd(), "models/registry.json"),
    join(here, "../../models/registry.json"),
  ];
  for (const c of candidates) if (existsSync(c)) return c;
  throw new Error("models/registry.json not found");
}

let cache: { models: RegistryModel[]; version: string } | null = null;
export function loadRegistry() {
  if (!cache) {
    const raw = JSON.parse(readFileSync(registryPath(), "utf8"));
    cache = { models: raw.models, version: raw.registry_version || "1.0.0" };
  }
  return cache;
}
export function getModel(id: string): RegistryModel | undefined {
  return loadRegistry().models.find((m) => m.id === id);
}
/**
 * Models a user may select in the product UI.
 *
 * The six product models are always here. Development configurations
 * (`atlas-dev-tiny`, `atlas-dev-small`) exist only to exercise the training and
 * inference pipeline and are exposed ONLY when ATLAS_ENABLE_DEV_MODELS=true.
 * Even then they are labelled development_only everywhere and can never
 * masquerade as a product generation.
 */
const DEV_MODEL_IDS = new Set(["atlas-dev-tiny", "atlas-dev-small"]);

export function selectableModels(): RegistryModel[] {
  const devEnabled = process.env.ATLAS_ENABLE_DEV_MODELS === "true";
  return loadRegistry().models.filter((m) => !DEV_MODEL_IDS.has(m.id) || devEnabled);
}
