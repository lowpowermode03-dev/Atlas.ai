# Atlas AI — architecture

## Request path

```
Browser (React SPA on Vercel)
   │  HTTPS, Authorization: Bearer <JWT>
   ▼
API gateway (apps/api, Node/Express)          ← the ONLY public entry point
   │  auth ─► tier/role refresh ─► usage limit ─► model enable gate
   │
   ├──► PostgreSQL (Supabase)     profiles, conversations, messages, projects,
   │                              files, usage_events, integrations, deployments
   │
   ├──► Inference service (services/inference, GPU host, private network)
   │      X-Atlas-Internal-Token; queue + concurrency limit + SSE + KV cache
   │
   └──► Provider APIs (GitHub, GitLab, Vercel, Supabase, Cloudflare, AWS, …)
          user-authorized credentials, decrypted per request, never echoed
```

The browser never talks to the inference service or to a model provider. It only
talks to the gateway, and the gateway only forwards to Atlas-hosted inference for
completion. There is no code path that substitutes an external AI provider.

## Data model (16 tables)

| Table | Purpose | RLS |
|---|---|---|
| `profiles` | Account, role (`user`/`admin`), tier, custom instructions | owner |
| `app_credentials` | Password hashes (scrypt), backend-only | none (service role only) |
| `conversations`, `messages` | Chat history, model per conversation/turn | owner |
| `usage_events` | Every metered request: tokens, latency, agent seconds, repo ops, status | owner read |
| `projects`, `project_files` | Workspaces the Codex IDE and agent operate on | owner |
| `agent_sessions` | Agent mode, status, full event log | owner |
| `integrations` | Provider credentials (AES-256-GCM), metadata | **none** — backend only |
| `deployments` | Deployment records with provider IDs | owner |
| `model_settings` | Admin enable/disable per model | public read |
| `tiers` | Configurable limits per tier | public read |
| `error_log` | Route, message, user for operational debugging | none |
| `releases` | Published model/platform releases | public read |
| `email_verification_tokens`, `password_reset_tokens` | Single-use token hashes | none |

## Authentication

- Registration hashes the password with scrypt and stores a single-use,
  SHA-256-hashed verification token.
- Sessions are HS256 JWTs (`JWT_SECRET`), verified with a constant-time compare.
- `requireAuth` re-reads `role` and `tier` from the database on every request, so
  an administrator's tier or permission change takes effect immediately and a
  revoked account stops working without waiting for token expiry.
- Password recovery uses single-use reset tokens; the endpoint responds
  identically whether or not the email exists (no account enumeration).

## Metering and limits

Every completion, agent run, repository operation and terminal command writes a
`usage_events` row. `GET /api/status` and the admin dashboard aggregate those
rows — there are no synthesized numbers. `checkLimits()` enforces, per tier:

messages/day, input tokens/day, output tokens/day, agent minutes/day,
repository ops/day, storage bytes, concurrent tasks.

## Codex agent

```
POST /api/agent/sessions  ── SSE ──►  browser
   inspect      index files, build dependency graph
   understand   model summarizes architecture + relevant context
   plan         model emits ordered steps with target files
   edit         model emits full-file edits; each write is logged with before/after
   confirm      destructive ops (delete, production deploy) PAUSE for approval
   review       model reviews its own diff
   summarize    final summary + deployment preparation
```

Seven modes: `ask`, `plan`, `edit`, `agent`, `debug`, `review`, `architect`.
`Editor`-facing diffs come from the recorded `before`/`after` on each
`file_written` event — the IDE shows what actually changed, not a rendered guess.

Repository indexing (`apps/api/src/agent/indexer.ts`) does lexical + identifier
scoring over files and builds an import edge graph; the agent receives the
highest-scoring snippets as context rather than the whole repository.

## Inference service

- Stdlib HTTP server; generation uses vLLM (continuous batching + prefix KV
  cache) or Transformers.
- Bounded concurrency (`INFERENCE_MAX_CONCURRENCY`) with a semaphore; excess
  requests queue and report `queue_depth`, or time out with `429`.
- Quantization is applied at load time only (`fp8`/`int8` weights-only).
- Streaming is SSE with incremental deltas.
- Failed loads leave the service healthy with zero models and record
  `last_error`, rather than crashing (automatic recovery).
- GPU/VRAM telemetry is reported when torch reports a CUDA device; the stdlib
  runtime states plainly when utilization sampling is unavailable.
- `503 native_inference_unavailable` when the requested model has no loaded
  checkpoint. No fallback path exists anywhere in the codebase.

## Integrations

`apps/api/src/lib/integrations/` contains one provider catalog (24 entries) and
a real HTTP client that builds each provider's authentication:

bearer, private-token, basic, SigV4 (AWS, hand-rolled with `node:crypto`),
Kubernetes service-account tokens, and custom base URLs (Jira, Redis REST).

`POST /api/integrations/:provider/proxy` relays arbitrary calls to the official
API with the user's decrypted credentials. GitHub additionally has typed actions
for branches, file writes, commits, PRs, reviews, issues, Actions and analysis.

Validation happens before storage: the provider's own identity endpoint decides
whether the credential is accepted. An invalid token produces the provider's
error — Atlas does not fabricate a success.

## Frontend

React 18 + TypeScript + Vite, Tailwind with a dark-first design system, and
Monaco for the IDE. Routes are code-split. The markdown renderer is custom
(~10 kB) rather than a heavyweight dependency, and includes a small per-language
syntax highlighter for fenced code.

State is deliberately shallow: `AuthProvider` for identity, a `HealthProvider`
polling `/api/status` every 30s, and per-page fetch hooks. No global store is
needed at this scale and it keeps the streaming paths simple.
