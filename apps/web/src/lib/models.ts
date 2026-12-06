// Presentation metadata only. Model facts (params, status, weights) always come
// from the backend registry — nothing here claims a model is available.

export interface ModelMeta {
  id: string;
  name: string;
  short: string;
  family: "atlas" | "codex";
  tagline: string;
  blurb: string;
  strengths: string[];
  contextLabel: string;
  multimodal: boolean;
}

export const MODEL_META: Record<string, ModelMeta> = {
  "atlas-1.0": {
    id: "atlas-1.0", name: "Atlas 1.0", short: "1.0", family: "atlas",
    tagline: "First-generation foundation model",
    blurb: "General conversation, basic reasoning, writing and summarization, broad general knowledge, and reliable instruction following.",
    strengths: ["Conversation", "Summarization", "General knowledge", "Instruction following"],
    contextLabel: "8K", multimodal: false,
  },
  "atlas-2.0": {
    id: "atlas-2.0", name: "Atlas 2.0", short: "2.0", family: "atlas",
    tagline: "Improved reasoning and writing",
    blurb: "Sharper reasoning, stronger writing, improved mathematics, better conversational memory, and higher overall response quality.",
    strengths: ["Reasoning", "Mathematics", "Writing", "Memory"],
    contextLabel: "16K", multimodal: false,
  },
  "atlas-3.0": {
    id: "atlas-3.0", name: "Atlas 3.0", short: "3.0", family: "atlas",
    tagline: "Advanced reasoning, long context, multilingual",
    blurb: "Advanced reasoning and problem solving, more accurate analysis, long-context processing, and improved multilingual support.",
    strengths: ["Analysis", "Long context", "Multilingual", "Problem solving"],
    contextLabel: "32K", multimodal: false,
  },
  "atlas-4.0": {
    id: "atlas-4.0", name: "Atlas 4.0", short: "4.0", family: "atlas",
    tagline: "Multimodal general intelligence",
    blurb: "Complex reasoning and advanced mathematics with image understanding, document analysis, and improved tool usage.",
    strengths: ["Complex reasoning", "Document analysis", "Image understanding", "Tool use"],
    contextLabel: "64K", multimodal: true,
  },
  "atlas-5.0": {
    id: "atlas-5.0", name: "Atlas 5.0", short: "5.0", family: "atlas",
    tagline: "Flagship Atlas foundation model",
    blurb: "The flagship: strong general intelligence, advanced reasoning and mathematics, multimodality, long context, research-grade analysis, and tool orchestration.",
    strengths: ["Flagship reasoning", "Mathematics", "Multimodal", "Tool orchestration", "Factual accuracy"],
    contextLabel: "128K", multimodal: true,
  },
  "atlas-codex": {
    id: "atlas-codex", name: "Atlas Codex", short: "Codex", family: "codex",
    tagline: "Software engineering intelligence — 10B target",
    blurb: "One unified coding intelligence across every major language and stack, tuned for repositories, architecture, and autonomous engineering work.",
    strengths: ["Repository-scale reasoning", "Multi-language", "Architecture", "Autonomous agent"],
    contextLabel: "64K", multimodal: false,
  },
};

export const ATLAS_MODEL_ORDER = ["atlas-1.0", "atlas-2.0", "atlas-3.0", "atlas-4.0", "atlas-5.0", "atlas-codex"];
