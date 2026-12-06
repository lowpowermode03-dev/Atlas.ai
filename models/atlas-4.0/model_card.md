# Atlas 4.0 — Model Card

- **Model ID:** `atlas-4.0`
- **Status:** `architecture_specified` — **weights_present: false**. This architecture is specified and computable; **no trained checkpoint exists in this repository and none is claimed.**
- **Computed parameters:** 9,318,151,168 (9.318B) — language 8,918,151,168, vision 400,000,000 (computed by `scripts/calc_params.py`, not marketing copy)
- **Context length (target):** 65,536 tokens
- **Modalities (target):** text, image
- **License:** Apache-2.0

## Intended use
Fourth generation: advanced general intelligence capabilities, complex reasoning, advanced mathematical problem solving, research assistance, multimodal capabilities including image understanding and document analysis, improved tool usage.

## Capabilities (target specification)
- Advanced general intelligence
- Complex reasoning
- Advanced mathematics
- Research assistance
- Image understanding
- Document analysis
- Improved tool usage

## Limitations
- Not trained. Do not deploy as a serving model until `training/train.py` has produced a checkpoint, `training/evaluate.py` has published results in `eval_results.json`, and the checkpoint has been loaded and health-checked by `services/inference`.
- Evaluation results: **not run** (`eval_results.json` is null until a real evaluation executes).

## Training
See `training.yaml` in this directory and `training/train.py`. Target hardware listed there is a planning target, not hardware that has been used.

## Release history
- 4.0.0-spec: specified_not_trained
