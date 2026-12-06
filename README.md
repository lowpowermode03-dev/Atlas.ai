# Atlas AI

An independent AI platform: a family of five general-purpose model generations,
**Atlas Codex** — a dedicated 10-billion-parameter software engineering
intelligence — and the software ecosystem around them (chat, browser IDE,
autonomous agent, integrations, deployments, accounts, admin control center).

Users sign in with an Atlas account. **No third-party AI keys are ever required.**
Atlas serves its own models through its own inference service. When that service
is unavailable, Atlas reports it honestly and never silently falls back to an
external AI provider.

---

## What is real in this repository, and what is not

This project is deliberately explicit about the difference. Read this before
evaluating anything else.

| Area | Status |
|---|---|
| Model architectures, training configs, model cards, eval harnesses | **Implemented** for all six product models |
| Parameter counts | **Computed** from each architecture by `scripts/calc_params.py` (CI-verified) |
| Trained production weights | **Not present.** No checkpoint in this repo is a trained Atlas 1.0–5.0 or Codex model |
| Training pipeline (PyTorch/FSDP/DeepSpeed/safetensors) | **Implemented and executed** — produces real checkpoints; verified here on CPU with the dev-only 56M config |
| Inference service (batching, queue, SSE, KV cache, quantization) | **Implemented and executed** — serves real Hugging Face checkpoints |
| Gateway (auth, metering, limits, streaming, tenant isolation) | **Implemented and executed** end-to-end |
| Frontend (chat, Codex IDE, projects, integrations, deployments, admin) | **Implemented and built** |
| Integrations (24 providers) | **Real official-API clients.** Nothing is simulated; invalid credentials fail validation |
| Deployments | **Real Vercel API calls** through the user's own connected account |
| Admin statistics | **Real aggregates** from `usage_events`, `profiles`, `integrations`, `deployments`, inference health |

The registry marks every model `architecture_specified` with `weights_present:
false`. A model only appears as **serving** when a real checkpoint is loaded in
the inference service. Evaluation results are written only by real evaluation
runs — no benchmark numbers are pre-filled anywhere.

### Parameter counts (computed, not claimed)

| Model | Parameters | Context | Modalities |
|---|---|---|---|
| Atlas 1.0 | 1,244,760,064 (1.245B) | 8K | text |
| Atlas 2.0 | 2,449,902,080 (2.450B) | 16K | text |
| Atlas 3.0 | 5,865,556,480 (5.866B) | 32K | text |
| Atlas 4.0 | 9,318,151,168 (9.318B) | 64K | text + image |
| Atlas 5.0 | 16,559,277,440 (16.559B) | 128K | text + image |
| Atlas Codex | **9,999,843,840 (10.000B)** | 64K | text |

Codex is 156,160 parameters from exactly 10,000,000,000 (0.002%). Each generation
has its own architecture: different width, depth, KV-head ratio, vocabulary and
positional budget. They are not one checkpoint renamed six times.

`atlas-dev-tiny` (55,976,448 params) exists **only** to exercise the
train → checkpoint → serve → gateway pipeline on hardware without GPUs. It is
never presented as a product model and is hidden unless
`ATLAS_ENABLE_DEV_MODELS=true`.

---

## Repository layout

```
apps/web/              React + TypeScript + Vite + Tailwind + Monaco frontend
apps/api/              Node + TypeScript + Express gateway (the only public path to inference)
services/inference/    Internal Atlas inference service (vLLM or Transformers, queue, SSE)
training/              PyTorch + HF training, evaluation and corpus preparation
models/registry.json   Single source of truth for model metadata
models/<id>/           config.json, training.yaml, model_card.md, eval_results.json
infra/supabase/        PostgreSQL schema, RLS policies, auth tokens, releases
scripts/               Parameter computation + model directory generation
tools/                 Development-only harnesses (never deployed)
docs/                  Deployment, training, and architecture documentation
```

## Getting started

### 1. Database

Apply the migrations in `infra/supabase/migrations/` to a Supabase project (or any
PostgreSQL 15+ instance). They create 16 tables, RLS policies for every
user-owned table, and seed the four usage tiers.

### 2. API gateway

```bash
cd apps/api
cp .env.example .env          # fill in SUPABASE_*, JWT_SECRET, TOKEN_ENCRYPTION_KEY
npm install
npm run dev                   # http://localhost:4000
```

### 3. Frontend

```bash
cd apps/web
npm install
npm run dev                   # http://localhost:5173 (proxies /api to :4000)
```

### 4. Inference (GPU host)

```bash
pip install -r services/inference/requirements.txt
ATLAS_INTERNAL_TOKEN=... python3 services/inference/server.py
```

Then, as an administrator, load a trained checkpoint from the Admin → Models tab
(or `POST /api/models/:id/load`). Until then, `/api/status` reports
`native_available: false` and chat returns an honest `503` — by design.

See `docs/DEPLOYMENT.md` and `docs/TRAINING.md` for the full runbook.

---

## The nine surfaces

- **Home** — honest service status, model family, platform entry points.
- **Chat** — streaming, multiple conversations, per-conversation model switching,
  history search, file uploads, regeneration, stop, custom instructions.
- **Models** — registry-driven specs, architectures, release history, eval state.
- **Codex** — Monaco IDE with file explorer, tabs, diffs, project search,
  dependency graph, sandboxed terminal and test runner, seven agent modes.
- **Projects** — workspaces of indexed files with semantic search and dependency
  analysis; the substrate the agent edits.
- **Repositories** — real GitHub browse/edit/branch/commit/PR/issue/review/Actions.
- **Integrations** — 24 providers, validated credentials, encrypted at rest.
- **Deployments** — live Vercel deployments, build logs, rollback.
- **Settings / Admin** — accounts, tiers, usage, and the operations dashboard.

## Security model

- The inference service is internal-only and token-authenticated. It is never
  publicly routable; the gateway is the single public entry point.
- Every API route authenticates the JWT and scopes queries to the caller's
  `user_id`. Cross-tenant access is not possible through the API.
- Integration credentials are validated against the provider, then encrypted with
  AES-256-GCM before storage, and never returned to the browser.
- RLS is enabled on every table. The `integrations` table has **no** policy, so
  PostgREST cannot read credentials; only the backend service role can.
- Usage limits and model enable/disable gates are enforced server-side.
- Destructive operations (file deletion, production deployment) pause the agent
  and require explicit confirmation.

## Tests performed in this repository

- `scripts/calc_params.py` — architecture → parameter counts (CI gate).
- API: register → verify → login → project → nested file writes → search →
  dependency graph → sandboxed terminal → conversation → streaming completion →
  usage metering → limits → admin aggregation → model disable gate → account deletion.
- Training: `--smoke-test` instantiates 55,976,448 parameters (matching the
  registry), runs real optimisation steps, writes safetensors + tokenizer.
- Training, non-smoke: a 5,377,280-parameter model trained on 282,076 real tokens
  with a real 1,788-entry BPE tokenizer, then loaded back and sampled. Adding
  bf16/fp16 selection by GPU compute capability and the missing tokenizer script
  made real runs possible; `docs/COLAB.md` covers running it on a T4.
- Inference: loads that checkpoint, serves JSON and SSE completions, reports
  `503 native_inference_unavailable` when no checkpoint is loaded.
- Integrations: credential validation rejects bad tokens with the provider's real
  error response.

## License

Apache-2.0. See `LICENSE`.
