export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({
    ok: Boolean(process.env.XAI_API_KEY),
    product: "Atlas 5.0",
    provider: "xAI",
    model: process.env.ATLAS_GROK_MODEL || "grok-4.7"
  });
}
