// Real HTTP client for provider APIs. Builds auth headers per provider,
// performs validation calls, and proxies arbitrary official-API requests.
// AWS SigV4 signing is implemented with node:crypto (no SDK dependency).

import { createHmac, createHash } from "node:crypto";
import type { ProviderDef } from "./types.js";

export type Credentials = Record<string, string>;

function sha256(s: string) { return createHash("sha256").update(s).digest("hex"); }
function hmac(key: Buffer, s: string) { return createHmac("sha256", key).update(s).digest(); }

async function awsSigV4(creds: Credentials, method: string, urlStr: string, body: string): Promise<Record<string, string>> {
  const url = new URL(urlStr);
  const region = creds.region || "us-east-1";
  const service = "sts";
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256(body || "");
  const headers: Record<string, string> = {
    host: url.host, "x-amz-date": amzDate, "x-amz-content-sha256": payloadHash,
    "content-type": "application/x-www-form-urlencoded; charset=utf-8",
  };
  const canonicalHeaders = Object.keys(headers).sort().map((k) => `${k}:${headers[k].trim()}\n`).join("");
  const signedHeaders = Object.keys(headers).sort().join(";");
  const canonicalRequest = [method, url.pathname || "/", url.searchParams.toString(), canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonicalRequest)].join("\n");
  let key = hmac(Buffer.from(`AWS4${creds.secret_access_key}`), dateStamp);
  key = hmac(key, region); key = hmac(key, service); key = hmac(key, "aws4_request");
  const signature = createHmac("sha256", key).update(stringToSign).digest("hex");
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${creds.access_key_id}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return headers;
}

export function baseUrlFor(def: ProviderDef, creds: Credentials): string {
  if (def.id === "kubernetes") return String(creds.server || "").replace(/\/$/, "");
  if (def.id === "redis") return String(creds.endpoint || "").replace(/\/$/, "");
  if (def.id === "jira") return `https://${creds.domain || ""}`;
  return def.baseUrl;
}

export async function providerFetch(def: ProviderDef, creds: Credentials, method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown; text: string }> {
  const base = baseUrlFor(def, creds);
  if (!base) return { status: 400, body: { error: "missing_base_url" }, text: "Missing base URL in credentials" };
  const url = base + (path.startsWith("/") ? path : `/${path}`);
  const headers: Record<string, string> = { accept: "application/json" };
  let payload: string | undefined;
  if (body !== undefined) {
    payload = typeof body === "string" ? body : JSON.stringify(body);
    headers["content-type"] = typeof body === "string" ? "application/x-www-form-urlencoded" : "application/json";
  }
  switch (def.auth) {
    case "bearer": headers.authorization = `Bearer ${creds.access_token || ""}`; break;
    case "private_token": headers["private-token"] = creds.access_token || ""; break;
    case "basic": headers.authorization = `Basic ${Buffer.from(`${creds.username || creds.public_key || creds.email || ""}:${creds.app_password || creds.private_key || creds.api_token || ""}`).toString("base64")}`; break;
    case "custom": if (def.id === "kubernetes") headers.authorization = `Bearer ${creds.token || ""}`; break;
    case "sigv4": Object.assign(headers, await awsSigV4(creds, method, url, payload || "")); break;
  }
  if (def.id === "github") headers["x-github-api-version"] = "2022-11-28";
  const r = await fetch(url, { method, headers, body: payload, signal: AbortSignal.timeout(30000) });
  const text = await r.text();
  let parsed: unknown = text;
  try { parsed = JSON.parse(text); } catch { /* keep text */ }
  return { status: r.status, body: parsed, text };
}

export async function validateCredentials(def: ProviderDef, creds: Credentials): Promise<{ ok: boolean; status: number; detail: string }> {
  try {
    const path = def.validate.path
      .replace("{project_id}", creds.project_id || "")
      .replace("{username}", creds.username || "");
    const out = await providerFetch(def, creds, def.validate.method, path, def.validate.body);
    const ok = out.status >= 200 && out.status < 300;
    return { ok, status: out.status, detail: ok ? "Credentials validated against the provider's official API." : `Provider API returned ${out.status}: ${out.text.slice(0, 300)}` };
  } catch (e) {
    return { ok: false, status: 0, detail: `Validation request failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}
