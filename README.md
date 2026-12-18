# Atlas AI 5.0

Atlas AI 5.0 is a single-model AI assistant with a free-to-users experience, powered by xAI Grok.

## Product

- One assistant: **Atlas 5.0**.
- One inference provider: xAI.
- Default provider model: `grok-4.7` (override with `ATLAS_GROK_MODEL`).
- No account creation, subscriptions, paid tiers, model selector, GPU host, or user-supplied API keys.
- Responsive chat UI with streaming, local conversation history, search, export, custom instructions, copy, regenerate, and dark/light appearance.
- Vercel deployment with a server-side API proxy.

Atlas 5.0 is the product identity and assistant configuration. The underlying inference model is Grok; this project does not claim that Grok weights have been retrained as an Atlas foundation model.

## Deploy to Vercel

1. Import `lowpowermode03-dev/Atlas.ai` into Vercel.
2. Use the repository root as the project root.
3. Add `XAI_API_KEY` under Project Settings → Environment Variables.
4. Optionally add `ATLAS_GROK_MODEL=grok-4.7`.
5. Redeploy and open the deployment.

The key must be a server-side environment variable. Never name it `VITE_XAI_API_KEY`, put it in frontend code, or commit it to Git.

## Environment variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `XAI_API_KEY` | Yes | — | Secret xAI API credential |
| `ATLAS_GROK_MODEL` | No | `grok-4.7` | xAI inference model |
| `ATLAS_RATE_LIMIT` | No | `12` | Requests per IP per minute per serverless instance |

## Local development

```bash
cd apps/web
npm install
npm run dev
```

For local API development, run the Vercel dev server from the repository root after installing the Vercel CLI and setting `XAI_API_KEY`:

```bash
vercel dev
```

## API

- `POST /api/atlas-chat` — streams a Grok chat completion using the configured model.
- `GET /api/atlas-health` — reports whether the server-side key is configured, without exposing it.

## Free access is not free inference

Atlas does not charge end users or offer paid subscriptions. xAI API requests are still billed to the owner of the API key. Set a spending budget and alerts in the xAI console. Use Vercel Firewall or a shared rate-limiting service before exposing the endpoint publicly.

The included in-memory limiter is only a lightweight per-instance safeguard. Serverless instances can scale independently and reset, so it is not a global quota, abuse-proofing system, or DDoS defense. There is no technically honest way to promise unlimited public API usage at zero operating cost while using a paid inference provider.

## Privacy

Conversations and preferences are stored in browser localStorage and are not synced across devices. Messages are sent to xAI for inference. Avoid entering credentials, secrets, or sensitive information.

## Documentation

- [xAI inference API](https://docs.grok.com/developers/model-capabilities/text/streaming)
- [Atlas 5.0 deployment notes](README-ATLAS-5.md)
