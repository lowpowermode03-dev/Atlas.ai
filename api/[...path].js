// Serverless (Vercel) entrypoint for the Atlas API gateway.
//
// This is the exact Express application that apps/api/src/index.ts serves on a
// long-lived host (Render/Docker). It is imported from the compiled output so
// there is one application, not a fork.
//
// Routing note: Vercel file-system routing maps /api/<anything> to this file, so
// the original URL arrives intact and Express sees the same /api/... paths it
// serves standalone.
//
// Serverless differences, surfaced honestly to clients:
//  - Agent sessions needing a confirmation gate (file delete, production
//    deploy) cannot pause mid-invocation; the runner reports that instead of
//    hanging. Ask/plan/architect modes work.
//  - Response streaming is bounded by maxDuration (60s).
// GPU-bound inference always belongs on its own host behind this gateway.
import { createApp } from "../apps/api/dist/app.js";

process.env.ATLAS_SERVERLESS = "true";

const app = createApp();

export default function handler(req, res) {
  return app(req, res);
}
