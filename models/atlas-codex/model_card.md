# Atlas Codex — Model Card

- **Model ID:** `atlas-codex`
- **Status:** `architecture_specified` — **weights_present: false**. This architecture is specified and computable; **no trained checkpoint exists in this repository and none is claimed.**
- **Computed parameters:** 9,999,843,840 (10.000B) — language 9,999,843,840, vision 0 (computed by `scripts/calc_params.py`, not marketing copy)
- **Context length (target):** 65,536 tokens
- **Modalities (target):** text
- **License:** Apache-2.0

## Intended use
Dedicated software engineering model. ONE unified decoder trained on a mixed-language corpus (not per-language chatbots), targeting 10,000,000,000 parameters. The computed count for this exact architecture is 9,999,843,840 (see scripts/calc_params.py). This is a target architecture: no 10B weights exist in this repo and none are claimed. A smaller atlas-dev-tiny configuration exists only to smoke-test the training pipeline on CPU and is never presented as Codex.

## Capabilities (target specification)
- Full application generation
- Complete website, backend, frontend, mobile, desktop and game development assistance
- Database architecture and API development
- DevOps, cloud infrastructure and cybersecurity defense
- Code optimization, debugging, refactoring and migration
- Automated testing and documentation generation
- Repository-level cross-file reasoning via the Codex agent and indexer

**Programming languages (training corpus targets):** Python, JavaScript, TypeScript, Java, C, C++, C#, Go, Rust, PHP, Ruby, Swift, Kotlin, Dart, Lua, R, Julia, Scala, Perl, Elixir, Haskell, SQL, Bash, PowerShell, Assembly, Solidity, Objective-C, Zig, HTML, CSS, WebAssembly, JSON, YAML, XML, Markdown, GraphQL, Shell scripting

**Frameworks/platforms:** React, Next.js, Vue, Angular, Svelte, Node.js, Express, FastAPI, Django, Flask, Spring Boot, Laravel, .NET, Unity, Unreal Engine, Godot, React Native, Flutter, Electron, Vite, Tailwind CSS

## Limitations
- Not trained. Do not deploy as a serving model until `training/train.py` has produced a checkpoint, `training/evaluate.py` has published results in `eval_results.json`, and the checkpoint has been loaded and health-checked by `services/inference`.
- Evaluation results: **not run** (`eval_results.json` is null until a real evaluation executes).

## Training
See `training.yaml` in this directory and `training/train.py`. Target hardware listed there is a planning target, not hardware that has been used.

## Release history
- codex-10b-spec: specified_not_trained
