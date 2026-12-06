import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { db, dbConfigured } from "./db.js";

export interface AuthedRequest extends Request {
  user?: { id: string; email: string; role: string; tier: string };
}

function secret(): string {
  const s = process.env.JWT_SECRET || "";
  if (!s) throw new Error("JWT_SECRET not configured");
  return s;
}
const b64u = (b: Buffer) => b.toString("base64url");
const unb64u = (s: string) => Buffer.from(s, "base64url");

export function signToken(payload: Record<string, unknown>, expiresInSec = 7 * 24 * 3600): string {
  const header = b64u(Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64u(Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + expiresInSec })));
  const sig = createHmac("sha256", secret()).update(`${header}.${body}`).digest();
  return `${header}.${body}.${b64u(sig)}`;
}
export function verifyToken(token: string): Record<string, unknown> | null {
  try {
    const [h, b, s] = token.split(".");
    const expected = createHmac("sha256", secret()).update(`${h}.${b}`).digest();
    if (!timingSafeEqual(unb64u(s), expected)) return null;
    const payload = JSON.parse(unb64u(b).toString("utf8"));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const payload = token ? verifyToken(token) : null;
  if (!payload?.sub) { res.status(401).json({ error: "unauthorized", detail: "Missing or invalid token" }); return; }
  req.user = { id: String(payload.sub), email: String(payload.email || ""), role: String(payload.role || "user"), tier: String(payload.tier || "free") };
  // Refresh tier/role from DB so admin changes apply immediately.
  if (dbConfigured) {
    try {
      const { data } = await db().from("profiles").select("role,tier,email").eq("id", req.user.id).single();
      if (data) { req.user.role = data.role; req.user.tier = data.tier; req.user.email = data.email; }
    } catch { /* keep token claims */ }
  }
  next();
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (req.user?.role !== "admin") { res.status(403).json({ error: "forbidden", detail: "Admin role required" }); return; }
  next();
}
