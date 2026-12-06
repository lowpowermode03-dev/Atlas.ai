# Deploying Atlas AI

Atlas has three deployment surfaces, and they are intentionally separate:

| Surface | Where | Why separate |
|---|---|---|
| Frontend SPA | Vercel | Static assets, global CDN |
| API gateway | Render / Docker / any Node host | Holds secrets, meters usage, is the only public path to inference |
| Inference service | GPU host (internal network) | Needs GPUs and must never be publicly routable |

---

## 1. Database (Supabase PostgreSQL)

1. Create a Supabase project.
2. Apply the migrations in order:
   - `infra/supabase/migrations/20261206000000_atlas_platform.sql`
   - `infra/supabase/migrations/20261206000001_atlas_auth_releases.sql`

   Either use the Supabase CLI (`supabase db push`) or paste the files into the
   SQL editor. Both files are idempotent (`create table if not exists`,
   `drop policy if exists` before `create policy`).
3. Verify:

```sql
select table_name from information_schema.tables where table_schema='public' order by 1;
-- expects 16 tables incl. profiles, app_credentials, conversations, messages,
-- usage_events, projects, project_files, agent_sessions, integrations,
-- deployments, model_settings, error_log, tiers, releases,
-- email_verification_tokens, password_reset_tokens

select id, limits from public.tiers order by id;   -- 4 tiers: free/plus/pro/enterprise
```

4. Copy the project URL and the **service role** key into the gateway's
   environment. The service role key is server-side only.

### Creating the first administrator

Registration creates `role='user'`. Promote yourself once, directly in SQL:

```sql
update public.profiles set role='admin' where email='you@example.com';
```

The API re-reads `role`/`tier` from the database on every request, so no
re-login is required.

---

## 2. API gateway

### Render (render.yaml is included)

Point Render at the repository with `render.yaml`, or create a Web Service
manually with root directory `apps/api`, build `npm install && npm run build`,
start `node dist/index.js`, health check `/api/health`.

### Docker

```bash
docker build -t atlas-api .
docker run --env-file apps/api/.env -p 4000:4000 atlas-api
```

### Required environment variables

| Variable | Purpose |
|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Database access (service role, server-side only) |
| `JWT_SECRET` | Session token signing — `openssl rand -hex 48` |
| `TOKEN_ENCRYPTION_KEY` | AES-256-GCM key for integration credentials — `openssl rand -base64 32` |
| `INFERENCE_URL` | Internal inference service URL (private network address) |
| `ATLAS_INTERNAL_TOKEN` | Shared secret for the inference service |
| `FRONTEND_URL` | Comma-separated allowed browser origins |

Optional: `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` (OAuth flow),
`COST_PER_1M_INPUT_TOKENS` / `COST_PER_1M_OUTPUT_TOKENS` (admin cost reporting),
`SMTP_URL` / `SMTP_FROM` (email delivery), `ATLAS_ENABLE_DEV_MODELS`,
`ATLAS_ADMIN_BOOTSTRAP_TOKEN`, `ATLAS_SERVERLESS`.

### First administrator

A freshly migrated database has no administrator, and a public "grant me admin"
endpoint would be an account takeover. Atlas therefore gates promotion on three
conditions that must all hold: no admin exists yet, `ATLAS_ADMIN_BOOTSTRAP_TOKEN`
is set on the gateway, and the caller presents that token.

1. Set `ATLAS_ADMIN_BOOTSTRAP_TOKEN` to a long random string on the gateway.
2. Register the account that should own the deployment.
3. The registration response reports `bootstrap.available`, and the sign-up form
   offers a one-time "claim administrator role" step.
4. `POST /api/auth/claim-admin` with `{"token": "<bootstrap token>"}` promotes the
   caller and returns a fresh JWT carrying the new role.

Once any administrator exists the path closes permanently, so rotate or unset the
token afterwards.

### Email delivery

If `SMTP_URL` is unset, no mail is sent. Registration still succeeds, the account
works, and both the API response and the UI say plainly that verification mail was
not delivered. Password reset tokens can still be issued from the admin console.

> If `TOKEN_ENCRYPTION_KEY` is missing, `/api/integrations/connect` returns
> `503 encryption_not_configured` rather than storing credentials in the clear.

---

## 3. Frontend (Vercel)

The repository root contains `vercel.json` that builds `apps/web` and serves the
SPA with history fallback.

```bash
vercel --prod
```

Then set the API location. Two supported patterns:

**A. Same-origin (recommended).** Add a Vercel rewrite from `/api/*` to the
gateway, so the browser never needs `VITE_API_URL`:

```json
{ "rewrites": [
    { "source": "/api/(.*)", "destination": "https://atlas-api.onrender.com/api/$1" },
    { "source": "/((?!api/).*)", "destination": "/index.html" }
] }
```

**B. Cross-origin.** Build the frontend with `VITE_API_URL=https://atlas-api...`
and add the frontend origin to the gateway's `FRONTEND_URL`.

`FRONTEND_URL` must include the exact production origin, otherwise the browser
receives a CORS error by design.

---

## 4. Inference service (GPU host)

```bash
pip install -r services/inference/requirements.txt   # torch, transformers, vllm
export ATLAS_INTERNAL_TOKEN="$(openssl rand -hex 32)"   # same value as the gateway
export INFERENCE_RUNTIME=vllm                            # or: transformers
export INFERENCE_MAX_CONCURRENCY=4
python3 services/inference/server.py
```

- Bind it to a private interface (or use a security group) — never expose it to
  the internet. It authenticates with `X-Atlas-Internal-Token`.
- Load a checkpoint as an administrator: **Admin → Models → Load**, or

```bash
curl -X POST "$INFERENCE_URL/admin/load" \
  -H "X-Atlas-Internal-Token: $ATLAS_INTERNAL_TOKEN" \
  -H "content-type: application/json" \
  -d '{"model_id":"atlas-codex","checkpoint_path":"/models/atlas-codex","quantization":"fp8"}'
```

Until a checkpoint is loaded, `/api/status` reports
`inference.native_available: false` and chat returns `503
native_inference_unavailable`. **Atlas never substitutes an external provider.**

### GPU sizing guidance

Rough fp16/bf16 VRAM for weights alone; add 20–40% for KV cache at the model's
context length, more under load:

| Model | Params | bf16 weights | int8 | fp8 | Practical minimum |
|---|---|---|---|---|---|
| Atlas 1.0 | 1.25B | ~2.5 GB | ~1.3 GB | ~1.3 GB | 1× 16 GB |
| Atlas 2.0 | 2.45B | ~4.9 GB | ~2.5 GB | ~2.5 GB | 1× 24 GB |
| Atlas 3.0 | 5.87B | ~11.7 GB | ~5.9 GB | ~5.9 GB | 1× 40 GB |
| Atlas 4.0 | 9.32B | ~18.6 GB | ~9.3 GB | ~9.3 GB | 1× 48 GB |
| Atlas 5.0 | 16.56B | ~33.1 GB | ~16.6 GB | ~16.6 GB | 2× 48 GB or 1× 80 GB |
| Atlas Codex | 10.00B | ~20.0 GB | ~10.0 GB | ~10.0 GB | 1× 48 GB (fp8) / 2× 48 GB |

Training, not inference, is the expensive side. `docs/TRAINING.md` covers the
FSDP/DeepSpeed configurations and what infrastructure each entry actually needs.

---

## 5. Post-deployment checklist

```bash
curl -s https://your-api/api/health    # {"status":"ok",...}
curl -s https://your-api/api/status    # database + inference + registry truth
```

1. `/api/health` returns ok.
2. `/api/status` shows `database.reachable: true`.
3. `registry.with_weights` is 0 until you train — this is correct, not a bug.
4. Register an account, promote it to admin, publish a release, connect an
   integration with a real token, and confirm `/api/admin/stats` shows the
   resulting usage rows.

### Troubleshooting

| Symptom | Cause |
|---|---|
| `database_unavailable` | Wrong/absent `SUPABASE_SERVICE_ROLE_KEY`, or the project is paused |
| CORS error in browser | Production origin missing from `FRONTEND_URL` |
| `encryption_not_configured` | `TOKEN_ENCRYPTION_KEY` is not 32 base64-encoded bytes |
| `native_inference_unavailable` | No checkpoint loaded, or `INFERENCE_URL`/token mismatch |
| Integrations always fail validation | Outbound network blocked on the API host |
