# Atlas 5.0 — Model Card

- **Model ID:** `atlas-5.0`
- **Status:** `architecture_specified` — **weights_present: false**. This architecture is specified and computable; **no trained checkpoint exists in this repository and none is claimed.**
- **Computed parameters:** 16,559,277,440 (16.559B) — language 15,929,277,440, vision 630,000,000 (computed by `scripts/calc_params.py`, not marketing copy)
- **Context length (target):** 131,072 tokens
- **Modalities (target):** text, image
- **License:** Apache-2.0

## Intended use
Flagship Atlas foundation model: strong general intelligence, advanced reasoning, multimodal understanding, long-context processing, advanced mathematics, research and analysis, writing and creativity, complex instruction following, tool orchestration, improved reliability and stronger factual accuracy.

## Capabilities (target specification)
- Strong general intelligence
- Advanced reasoning
- Multimodal understanding
- Long-context processing
- Advanced mathematics
- Research and analysis
- Writing and creativity
- Complex instruction following
- Tool orchestration
- Improved reliability
- Stronger factual accuracy

## Limitations
- Not trained. Do not deploy as a serving model until `training/train.py` has produced a checkpoint, `training/evaluate.py` has published results in `eval_results.json`, and the checkpoint has been loaded and health-checked by `services/inference`.
- Evaluation results: **not run** (`eval_results.json` is null until a real evaluation executes).

## Training
See `training.yaml` in this directory and `training/train.py`. Target hardware listed there is a planning target, not hardware that has been used.

## Release history
- 5.0.0-spec: specified_not_trained
