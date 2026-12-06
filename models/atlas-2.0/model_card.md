# Atlas 2.0 — Model Card

- **Model ID:** `atlas-2.0`
- **Status:** `architecture_specified` — **weights_present: false**. This architecture is specified and computable; **no trained checkpoint exists in this repository and none is claimed.**
- **Computed parameters:** 2,449,902,080 (2.450B) — language 2,449,902,080, vision 0 (computed by `scripts/calc_params.py`, not marketing copy)
- **Context length (target):** 16,384 tokens
- **Modalities (target):** text
- **License:** Apache-2.0

## Intended use
Second generation: improved reasoning and instruction following, stronger writing and mathematics, better conversational memory and response quality.

## Capabilities (target specification)
- Improved reasoning
- Better instruction following
- Stronger writing
- Improved mathematics
- Better conversational memory
- Improved response quality

## Limitations
- Not trained. Do not deploy as a serving model until `training/train.py` has produced a checkpoint, `training/evaluate.py` has published results in `eval_results.json`, and the checkpoint has been loaded and health-checked by `services/inference`.
- Evaluation results: **not run** (`eval_results.json` is null until a real evaluation executes).

## Training
See `training.yaml` in this directory and `training/train.py`. Target hardware listed there is a planning target, not hardware that has been used.

## Release history
- 2.0.0-spec: specified_not_trained
