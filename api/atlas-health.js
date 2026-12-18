export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const configured = Boolean(process.env.XAI_API_KEY);
  res.status(configured ? 200 : 503).json({
    ok: configured,
    product: "Atlas 5.0",
    provider: "xAI",
    model: process.env.ATLAS_GROK_MODEL || "grok-4.7"
  });
}
