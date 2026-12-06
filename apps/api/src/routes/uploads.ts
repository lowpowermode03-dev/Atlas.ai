import { Router } from "express";
import multer from "multer";
import { db, dbConfigured, recordUsage } from "../lib/db.js";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { checkLimits } from "../lib/limits.js";

const r = Router();
r.use(requireAuth);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

const TEXT_EXT = new Set(["txt","md","markdown","json","yaml","yml","csv","xml","html","css","js","ts","tsx","jsx","py","java","c","h","cpp","go","rs","rb","php","swift","kt","sql","sh","log","ini","toml"]);
const IMAGE_EXT = new Set(["png","jpg","jpeg","webp","gif"]);

// Uploads are stored as project_files under an auto-created per-user "uploads" project,
// so they count against the tier storage limit and are tenant-isolated.
async function uploadsProject(userId: string): Promise<string> {
  const { data: existing } = await db().from("projects").select("id").eq("user_id", userId).eq("name", "uploads").limit(1).single();
  if (existing) return existing.id;
  const { data } = await db().from("projects").insert({ user_id: userId, name: "uploads", description: "Chat attachments" }).select("id").single();
  if (!data) throw new Error("Could not create the attachments project");
  return data.id;
}

r.post("/", upload.single("file"), async (req: AuthedRequest, res) => {
  if (!dbConfigured) return res.status(503).json({ error: "database_unavailable" });
  const file = (req as any).file;
  if (!file) return res.status(400).json({ error: "invalid_input", detail: "multipart field 'file' is required." });
  const ext = String(file.originalname.split(".").pop() || "").toLowerCase();
  const limit = await checkLimits(req.user!.id, req.user!.tier, "storage", file.size);
  if (!limit.allowed) return res.status(429).json({ error: "usage_limit", detail: limit.reason });

  let content: string; let kind: string;
  if (TEXT_EXT.has(ext)) { content = file.buffer.toString("utf8"); kind = "text"; }
  else if (IMAGE_EXT.has(ext)) { content = `data:${file.mimetype};base64,${file.buffer.toString("base64")}`; kind = "image"; }
  else return res.status(415).json({ error: "unsupported_type", detail: `File type '.${ext}' is not accepted. Supported: text/code documents and images (png/jpg/webp/gif). PDF/Office extraction requires the document pipeline (docs/DEPLOYMENT.md).` });

  const projectId = await uploadsProject(req.user!.id);
  const path = `uploads/${Date.now()}-${String(file.originalname).replace(/[^\w.-]/g, "_")}`;
  const { data, error } = await db().from("project_files")
    .upsert({ project_id: projectId, user_id: req.user!.id, path, content, updated_at: new Date().toISOString() }, { onConflict: "project_id,path" })
    .select().single();
  if (error) return res.status(500).json({ error: "upload_failed", detail: error.message });
  await recordUsage({ userId: req.user!.id, kind: "upload", storageBytes: file.size });
  res.status(201).json({ file: { id: data.id, path, kind, size: file.size, name: file.originalname },
    note: kind === "image" ? "Image stored; attach its path in your message for multimodal models (Atlas 4.0/5.0)." : "Document stored; reference its path in your message for analysis." });
});

r.get("/", async (req: AuthedRequest, res) => {
  if (!dbConfigured) return res.status(503).json({ error: "database_unavailable" });
  const projectId = await uploadsProject(req.user!.id);
  const { data } = await db().from("project_files").select("id,path,updated_at").eq("project_id", projectId).order("updated_at", { ascending: false });
  res.json({ files: data || [] });
});

export default r;
