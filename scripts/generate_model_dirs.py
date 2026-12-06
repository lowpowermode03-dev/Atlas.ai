#!/usr/bin/env python3
"""Inject computed_params into registry.json and generate per-model dirs:
models/<id>/{config.json,training.yaml,model_card.md,eval_results.json,README.md}
Idempotent. Run after editing registry.json."""
import json, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from calc_params import count

ROOT = pathlib.Path(__file__).resolve().parent.parent
reg_path = ROOT / "models" / "registry.json"
reg = json.loads(reg_path.read_text())

TRAIN = {
 "atlas-1.0":   dict(data="general_web_books_1x", tokens_b=60,  lr=3e-4, batch_tokens=524288,  precision="bf16", hardware="8xA100-80G (target)"),
 "atlas-2.0":   dict(data="general_web_books_2x_plus_math_code", tokens_b=140, lr=2e-4, batch_tokens=524288, precision="bf16", hardware="16xA100-80G (target)"),
 "atlas-3.0":   dict(data="general_long_context_multilingual", tokens_b=350, lr=1.5e-4, batch_tokens=1048576, precision="bf16", hardware="32xH100 (target)"),
 "atlas-4.0":   dict(data="general_multimodal_image_text_docs", tokens_b=600, lr=1.2e-4, batch_tokens=1048576, precision="bf16", hardware="64xH100 (target)"),
 "atlas-5.0":   dict(data="general_multimodal_longctx_high_quality", tokens_b=1200, lr=1e-4, batch_tokens=2097152, precision="bf16", hardware="128xH100 (target)"),
 "atlas-codex": dict(data="code_all_languages_plus_repos_docs", tokens_b=800, lr=1.2e-4, batch_tokens=1048576, precision="bf16", hardware="64xH100 (target)"),
 "atlas-dev-tiny": dict(data="tiny_text_smoke_corpus", tokens_b=0.002, lr=1e-3, batch_tokens=8192, precision="fp32", hardware="CPU (development smoke test only)"),
}

for m in reg["models"]:
    c = count(m["architecture"])
    m["computed_params"] = c
    m["total_params_computed"] = c["total_params"]
    d = ROOT / "models" / m["id"]; d.mkdir(parents=True, exist_ok=True)
    (d / "config.json").write_text(json.dumps(m["architecture"], indent=2) + "\n")
    t = TRAIN[m["id"]]
    (d / "training.yaml").write_text(
f"""# Training configuration for {m['id']} — target/specification, NOT a completed run.
# No training run has been executed for this model in this repository.
model_id: {m['id']}
architecture: models/{m['id']}/config.json
computed_params: {c['total_params']}
data:
  corpus: {t['data']}
  target_tokens_billions: {t['tokens_b']}
  note: "Corpus must be assembled from licensed/permissively-usable sources; see training/prepare_data.py"
training:
  precision: {t['precision']}
  learning_rate: {t['lr']}
  batch_tokens: {t['batch_tokens']}
  optimizer: adamw_torch_fused
  schedule: cosine_with_warmup
  gradient_checkpointing: true
  parallelism: "FSDP (PyTorch) / DeepSpeed ZeRO-3 via training/deepspeed_config.json"
  target_hardware: "{t['hardware']}"
  checkpointing: "save safetensors per epoch + on improvement; resume supported"
  seed: 1729
serving:
  runtime: "vLLM (services/inference) or Transformers fallback"
  quantization: "fp8/int8 weights-only after evaluation; never before eval"
""")
    langs = ""
    if m["id"] == "atlas-codex":
        langs = "\n**Programming languages (training corpus targets):** " + ", ".join(m["programming_languages"]) + \
                "\n\n**Frameworks/platforms:** " + ", ".join(m["frameworks_and_platforms"]) + "\n"
    (d / "model_card.md").write_text(
f"""# {m['display_name']} — Model Card

- **Model ID:** `{m['id']}`
- **Status:** `{m['status']}` — **weights_present: false**. This architecture is specified and computable; **no trained checkpoint exists in this repository and none is claimed.**
- **Computed parameters:** {c['total_params']:,} ({c['total_params']/1e9:.3f}B) — language {c['language_params']:,}, vision {c['vision_params']:,} (computed by `scripts/calc_params.py`, not marketing copy)
- **Context length (target):** {m['context_length']:,} tokens
- **Modalities (target):** {', '.join(m['modalities'])}
- **License:** Apache-2.0

## Intended use
{m['description']}

## Capabilities (target specification)
""" + "".join(f"- {s}\n" for s in m["strengths"]) + langs + f"""
## Limitations
- Not trained. Do not deploy as a serving model until `training/train.py` has produced a checkpoint, `training/evaluate.py` has published results in `eval_results.json`, and the checkpoint has been loaded and health-checked by `services/inference`.
- Evaluation results: **not run** (`eval_results.json` is null until a real evaluation executes).

## Training
See `training.yaml` in this directory and `training/train.py`. Target hardware listed there is a planning target, not hardware that has been used.

## Release history
""" + "".join(f"- {r['version']}: {r['status']}\n" for r in m["release_history"]))
    (d / "eval_results.json").write_text(json.dumps(
        {"model_id": m["id"], "status": "not_run", "results": None,
         "note": "Populated only by a real run of training/evaluate.py against a real checkpoint."}, indent=2) + "\n")
    (d / "README.md").write_text(
f"# {m['display_name']}\n\nStatus: `{m['status']}` · computed params: {c['total_params']:,} · weights: **none in repo**.\n\n"
f"- Architecture: `config.json`\n- Training config: `training.yaml`\n- Model card: `model_card.md`\n- Evaluation: `eval_results.json` (not run)\n- Checkpoints: none (listed in `../registry.json` when produced)\n")
    print(m["id"], f"{c['total_params']:,}", f"({c['total_params']/1e9:.3f}B)")

reg_path.write_text(json.dumps(reg, indent=2) + "\n")
print("registry updated:", reg_path)
