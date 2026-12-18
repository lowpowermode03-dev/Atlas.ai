# Atlas AI 5.0

Atlas 5.0 is a single-model AI chat application with a free-to-users product experience, powered by the xAI Grok API.

## Architecture

- React + TypeScript + Vite frontend.
- Vercel serverless API routes under `api/`.
- One fixed assistant identity: Atlas 5.0.
- One server-side provider credential: `XAI_API_KEY`.
- Chat history and preferences are stored locally in the user's browser.
- No account system, subscriptions, model picker, database, GPU host, or user-supplied AI keys are required for the core chat experience.

The Atlas 5.0 product identity is not a claim that Grok weights have been retrained or renamed. The model provider is xAI and the configured inference model defaults to `grok-4.7`.

## Deploy

1. Import this repository into Vercel.
2. Keep the repository root as the project root.
3. Add `XAI_API_KEY` in Vercel Project Settings → Environment Variables for Production, Preview, and Development as needed.
4. Redeploy.
5. Open the site and send a message.

Optional variables:

- `ATLAS_GROK_MODEL`: defaults to `grok-4.7`.
- `ATLAS_RATE_LIMIT`: per-serverless-instance baseline, defaults to 12 requests per IP per minute.

Do not use a `VITE_` prefix for secrets. Vite variables are exposed to browser bundles.

## Free access and operating costs

There are no user-facing paid plans or subscriptions in this app. However, Grok API calls are billed to the owner of the xAI API key. "Free to users" does not mean unlimited API inference at zero cost. Configure a spending budget and alerts in the xAI console, and use Vercel Firewall or a shared rate-limit service before opening the endpoint to unrestricted public traffic.

The in-memory rate limiter is only a lightweight per-instance guard. Serverless instances can scale independently and reset, so it is not a global quota or DDoS defense.

## Privacy

Conversation history and custom instructions are saved in browser localStorage. They are not synced between devices. Messages sent to Atlas are forwarded to xAI for inference under the configured API account. Do not send secrets or sensitive personal information unless you are comfortable with the provider's data terms.

## API

- `POST /api/atlas-chat`: streaming chat completion.
- `GET /api/atlas-health`: configuration status. Does not reveal credentials.

See [xAI inference API documentation](https://docs.x.ai/developers/rest-api-reference/inference/chat).
