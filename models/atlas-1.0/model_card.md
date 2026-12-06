# Atlas 1.0 — Model Card

- **Model ID:** `atlas-1.0`
- **Status:** `architecture_specified` — **weights_present: false**. This architecture is specified and computable; **no trained checkpoint exists in this repository and none is claimed.**
- **Computed parameters:** 1,244,760,064 (1.245B) — language 1,244,760,064, vision 0 (computed by `scripts/calc_params.py`, not marketing copy)
- **Context length (target):** 8,192 tokens
- **Modalities (target):** text
- **License:** Apache-2.0

## Intended use
First generation Atlas foundation model: general conversation, basic reasoning, writing and summarization, general knowledge, instruction following.

## Capabilities (target specification)
- General conversation
- Basic reasoning
- Writing and summarization
- General knowledge
- Instruction following

## Limitations
- Not trained. Do not deploy as a serving model until `training/train.py` has produced a checkpoint, `training/evaluate.py` has published results in `eval_results.json`, and the checkpoint has been loaded and health-checked by `services/inference`.
- Evaluation results: **not run** (`eval_results.json` is null until a real evaluation executes).

## Training
See `training.yaml` in this directory and `training/train.py`. Target hardware listed there is a planning target, not hardware that has been used.

## Release history
- 1.0.0-spec: specified_not_trained
