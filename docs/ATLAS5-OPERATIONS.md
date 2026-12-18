# Atlas 5.0 operations

## Runtime contract

The deployed application is the Vite/React frontend plus two Vercel serverless functions:

- `GET /api/atlas-health`
- `POST /api/atlas-chat`

The old Express gateway is not routed by Vercel. The browser never receives the xAI secret.

## Inference

Atlas 5.0 uses xAI's Responses API:

- Endpoint: `https://api.grok.com/v1/responses`
- Model default: `grok-4.7`
- Streaming event: `response.output_text.delta`
- Completion event: `response.completed`

The client intentionally renders output-text deltas only; it does not display internal reasoning-summary events.

## Vercel configuration

Required:
- `XAI_API_KEY`

Optional:
- `ATLAS_GROK_MODEL`
- `ATLAS_RATE_LIMIT`

After setting or rotating the key, redeploy the relevant Vercel environment.

## Cost and abuse controls

There is no user billing UI. The owner pays xAI for all successful and billable API requests. Set a provider budget, alerts, and a hard spend cap if available. Add Vercel Firewall rules or a shared persistent rate limiter before public launch.

The local in-memory limiter is per serverless instance and is not a global enforcement mechanism. It cannot guarantee infinite usage, protect against distributed abuse, or enforce a global spend ceiling.

## User data

Conversation history and custom instructions live in local browser storage. Clearing site data or switching devices will not preserve local history. Prompts are sent to xAI for inference.
