# Atlas 3.0 — Model Card

- **Model ID:** `atlas-3.0`
- **Status:** `architecture_specified` — **weights_present: false**. This architecture is specified and computable; **no trained checkpoint exists in this repository and none is claimed.**
- **Computed parameters:** 5,865,556,480 (5.866B) — language 5,865,556,480, vision 0 (computed by `scripts/calc_params.py`, not marketing copy)
- **Context length (target):** 32,768 tokens
- **Modalities (target):** text
- **License:** Apache-2.0

## Intended use
Third generation: advanced reasoning, stronger problem solving and analysis, more accurate answers, long-context capabilities, improved multilingual support.

## Capabilities (target specification)
- Advanced reasoning
- Stronger problem solving
- Better analysis
- More accurate answers
- Long-context capabilities
- Improved multilingual support

## Limitations
- Not trained. Do not deploy as a serving model until `training/train.py` has produced a checkpoint, `training/evaluate.py` has published results in `eval_results.json`, and the checkpoint has been loaded and health-checked by `services/inference`.
- Evaluation results: **not run** (`eval_results.json` is null until a real evaluation executes).

## Training
See `training.yaml` in this directory and `training/train.py`. Target hardware listed there is a planning target, not hardware that has been used.

## Release history
- 3.0.0-spec: specified_not_trained
