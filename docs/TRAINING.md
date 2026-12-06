# Training Atlas models

No Atlas 1.0–5.0 or Codex weights exist in this repository. This document is the
runbook for producing them; it does not claim any run has happened.

## Pipeline

```
corpus ──► prepare_data.py ──► .bin tokens + tokenizer
                                    │
                                    ▼
                              train.py (FSDP / DeepSpeed ZeRO-3)
                                    │  safetensors + tokenizer
                                    ▼
                              evaluate.py ──► eval_results.json
                                    │
                                    ▼
                        inference service /admin/load ──► serving
```

## 1. Prepare data

```bash
python3 training/prepare_data.py \
  --input-dirs /data/code /data/docs \
  --tokenizer /models/tokenizers/atlas-32k \
  --out /data/atlas/train.bin \
  --stats-out /data/atlas/stats.json
```

The script deduplicates by content hash, keeps only code/text extensions, and
writes `uint16` tokens. You must supply corpora you have the rights to use
(permissive open-source code, licensed text, or synthetic data). It does not
download datasets and does not fabricate data.

Train a tokenizer first (`training/train_tokenizer.py`). Nothing produced one
before, which made these instructions unusable. A 32k byte-level BPE is the
reasonable starting vocabulary across the 37 languages Codex targets).

## 2. Train

Single node, 8×H100, Atlas Codex (10B):

```bash
accelerate launch \
  --config_file training/accelerate_fsdp.yaml \
  --num_processes 8 \
  training/train.py \
  --config models/atlas-codex/config.json \
  --data /data/atlas/train.bin \
  --tokenizer /models/tokenizers/atlas-32k \
  --out runs/atlas-codex-$(date +%Y%m%d) \
  --batch-tokens 524288
```

DeepSpeed ZeRO-3 alternative:

```bash
accelerate launch --config_file training/accelerate_fsdp.yaml \
  --use_deepspeed --deepspeed_config_file training/deepspeed_config.json \
  training/train.py --config models/atlas-codex/config.json --data ... --out ...
```

`training/deepspeed_config.json` uses ZeRO stage 3 with parameter/optimizer/
gradient partitioning, bf16, and activation checkpointing — the configuration
that makes a 10B model trainable across 8×80GB devices.

### Hardware reality

| Model | Params | bf16 weights | AdamW states | ZeRO-3 shards across 8 GPUs | Minimum sensible cluster |
|---|---|---|---|---|---|
| Atlas 1.0 | 1.25B | 2.5 GB | 20 GB | 2.5 GB/GPU | 4× 24 GB |
| Atlas 3.0 | 5.87B | 11.7 GB | 94 GB | 11.7 GB/GPU | 8× 40 GB |
| Atlas Codex | 10.0B | 20.0 GB | 160 GB | 20 GB/GPU | 8× 80 GB |
| Atlas 5.0 | 16.56B | 33.1 GB | 265 GB | 33 GB/GPU | 16× 80 GB |

Full pretraining is a multi-week, multi-million-dollar operation per generation.
The pipeline here is what such a run would use; the GPUs are not included.

### CPU smoke test (what was verified here)

```bash
python3 training/train.py \
  --config models/atlas-dev-tiny/config.json \
  --smoke-test --max-steps 12 --out /tmp/runs/dev-tiny-smoke
```

Observed output in this repository:

```
[train] parameters=55,976,448 (computed from instantiated model)
[train] step=1  loss=10.5881
[train] step=5  loss=5.9377
[train] step=10 loss=4.4786
[train] saved smoke-test byte-level BPE tokenizer (vocab 95)
[train] saved safetensors checkpoint
```

The instantiated parameter count matches `models/registry.json`
(`55,976,448`), which is the strongest available check that the config →
transformers mapping is faithful. The resulting model is an undertrained
development artifact and is never presented as a product model.

`--smoke-test` forces `batch=1` and `seq≤128` so the loop fits small CPU hosts.
A full-RAM batch on a 4 GB box will be OOM-killed — that is the host, not the
pipeline.

## 3. Evaluate

```bash
python3 training/evaluate.py \
  --checkpoint runs/atlas-codex-20261206/checkpoint-final \
  --tasks training/eval_tasks \
  --out models/atlas-codex/eval_results.json
```

`evaluate.py` writes results only from a real run: perplexity from the
checkpoint, plus pass/fail against `general.jsonl`, `code.jsonl` and
`multilingual.jsonl`. It never inserts placeholder benchmark numbers. Until you
run it, `models/*/eval_results.json` stays `{"status": "not_run"}`.

## 4. Promote a checkpoint to serving

1. Copy the checkpoint directory (weights + tokenizer) to the inference host.
2. `POST /admin/load` on the inference service (or Admin → Models → Load).
3. Verify `/api/status` shows the model in `models_loaded` and
   `native_available: true`.
4. Update `models/registry.json`: `weights_present: true`, `status:
   "trained"`, append to `release_history`, and record the evaluation file.
5. Publish a release note in Admin → Releases.

Steps 4–5 are manual on purpose: nothing should mark a model as trained by
accident, and the repository's registry is the audit trail for that claim.

## Guidance from hardware limits

If your hardware cannot hold a generation, **train the smaller configuration and
say so**. `atlas-dev-tiny` exists precisely for this. Do not describe a 56M
model as Codex, and do not describe an exploratory 1B run as Atlas 3.0 — the
registry, model cards, and admin dashboard are all keyed off the same honest
metadata.
