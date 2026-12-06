# Atlas Dev Tiny (development only) — Model Card

- **Model ID:** `atlas-dev-tiny`
- **Status:** `development_only` — **weights_present: false**. This architecture is specified and computable; **no trained checkpoint exists in this repository and none is claimed.**
- **Computed parameters:** 55,976,448 (0.056B) — language 55,976,448, vision 0 (computed by `scripts/calc_params.py`, not marketing copy)
- **Context length (target):** 512 tokens
- **Modalities (target):** text
- **License:** Apache-2.0

## Intended use
Tiny CPU-trainable configuration used ONLY to smoke-test the training/inference pipeline end-to-end. It is not Atlas 1.0-5.0 and it is not Codex. Never exposed as a production model in the selector.

## Capabilities (target specification)
- Pipeline smoke testing on CPU

## Limitations
- Not trained. Do not deploy as a serving model until `training/train.py` has produced a checkpoint, `training/evaluate.py` has published results in `eval_results.json`, and the checkpoint has been loaded and health-checked by `services/inference`.
- Evaluation results: **not run** (`eval_results.json` is null until a real evaluation executes).

## Training
See `training.yaml` in this directory and `training/train.py`. Target hardware listed there is a planning target, not hardware that has been used.

## Release history
- dev-tiny-spec: development_only
