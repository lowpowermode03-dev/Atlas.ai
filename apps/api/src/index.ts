// Standalone server entrypoint. Import of createApp() keeps the serverless
// handler (api/index.js) using the exact same application.
export { createApp } from "./app.js";
import { createApp } from "./app.js";

if (process.env.ATLAS_SERVERLESS !== "true") {
  const PORT = Number(process.env.PORT || 4000);
  createApp().listen(PORT, "0.0.0.0", () => {
    console.log(`[atlas-api] listening on :${PORT}`);
  });
}
