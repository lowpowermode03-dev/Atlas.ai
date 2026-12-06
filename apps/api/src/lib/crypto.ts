import { createCipheriv, createDecipheriv, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

// --- Password hashing (scrypt) ---
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}
export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [scheme, salt, hash] = stored.split("$");
    if (scheme !== "scrypt") return false;
    const candidate = scryptSync(password, salt, 64);
    return timingSafeEqual(candidate, Buffer.from(hash, "hex"));
  } catch { return false; }
}

// --- AES-256-GCM encryption for stored integration credentials ---
function encKey(): Buffer {
  const raw = process.env.TOKEN_ENCRYPTION_KEY || "";
  const buf = Buffer.from(raw, "base64");
  if (buf.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes base64");
  return buf;
}
export function encryptJson(obj: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encKey(), iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(obj), "utf8"), cipher.final()]);
  return `v1.${iv.toString("base64")}.${cipher.getAuthTag().toString("base64")}.${ct.toString("base64")}`;
}
export function decryptJson<T = unknown>(payload: string): T {
  const [v, ivB, tagB, ctB] = payload.split(".");
  if (v !== "v1") throw new Error("unsupported credential envelope");
  const decipher = createDecipheriv("aes-256-gcm", encKey(), Buffer.from(ivB, "base64"));
  decipher.setAuthTag(Buffer.from(tagB, "base64"));
  const pt = Buffer.concat([decipher.update(Buffer.from(ctB, "base64")), decipher.final()]);
  return JSON.parse(pt.toString("utf8")) as T;
}
export function credentialsEncryptionReady(): boolean {
  try { return Buffer.from(process.env.TOKEN_ENCRYPTION_KEY || "", "base64").length === 32; }
  catch { return false; }
}
