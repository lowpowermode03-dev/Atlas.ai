import express from "express";
import cors from "cors";
import healthRoutes from "./routes/health.js";
import authRoutes from "./routes/auth.js";
import modelRoutes from "./routes/models.js";
import chatRoutes from "./routes/chat.js";
import uploadRoutes from "./routes/uploads.js";
import projectRoutes from "./routes/projects.js";
import agentRoutes from "./routes/agent.js";
import integrationRoutes from "./routes/integrations.js";
import deploymentRoutes from "./routes/deployments.js";
import adminRoutes from "./routes/admin.js";
import { dbConfigured, logError } from "./lib/db.js";

const app = express();
const PORT = Number(process.env.PORT || 4000);
const FRONTEND = (process.env.FRONTEND_URL || "http://localhost:5173").split(",").map((s) => s.trim());

app.use(cors({ origin: FRONTEND, credentials: true }));
app.use(express.json({ limit: "10mb" }));

app.use("/api", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/models", modelRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/uploads", uploadRoutes);
app.use("/api/projects", projectRoutes);
app.use("/api/agent", agentRoutes);
app.use("/api/integrations", integrationRoutes);
app.use("/api/deployments", deploymentRoutes);
app.use("/api/admin", adminRoutes);

app.use((err: any, req: any, res: any, _next: any) => {
  console.error("[api] unhandled:", err);
  logError(`${req.method} ${req.path}`, err?.message || String(err));
  res.status(500).json({ error: "internal_error", detail: "An internal error occurred. It has been logged." });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`[atlas-api] listening on :${PORT} db=${dbConfigured ? "configured" : "NOT CONFIGURED"} inference=${process.env.INFERENCE_URL || "http://localhost:8000"}`);
});
