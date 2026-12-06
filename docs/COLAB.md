# Training Atlas on a Google Colab T4

This is a measured guide, not a hopeful one. Everything below was derived by
running the repo's own scripts, and it states plainly what a T4 can and cannot
produce.

---

## Read this first: the T4 arithmetic

A free Colab GPU is a **Tesla T4: 16 GB VRAM, compute capability 7.5**.

Full fine-tuning with AdamW in mixed precision needs roughly **16 bytes per
parameter** before you count activations — fp16 weights (2), fp16 gradients (2),
fp32 Adam moments (8), and an fp32 master copy (4). Adapters/QLoRA change this
(drastically); full fine-tuning does not.

| Model | Params | Optimizer state alone | On a 16 GB T4 |
|---|---:|---:|---|
| Dev-small | 6.5M | 0.1 GiB | fits |
| Dev-tiny | 56.0M | 0.8 GiB | fits |
| Atlas 1.0 | 1.244B | 18.5 GiB | **does not fit** |
| Atlas 2.0 | 2.450B | 36.5 GiB | **does not fit** |
| Atlas 3.0 | 5.866B | 87.4 GiB | **does not fit** |
| Atlas 4.0 | 9.318B | 138.8 GiB | **does not fit** |
| Atlas Codex | 10.000B | 149.0 GiB | **does not fit** |
| Atlas 5.0 | 16.559B | 246.7 GiB | **does not fit** |

Atlas 1.0 alone needs 18.5 GiB of optimizer state on a 16 GiB card. **No amount
of tuning gets a production Atlas architecture onto one T4.** Reproduce these
numbers yourself:

```bash
python3 training/colab_run.py --plan
```

### The second T4 gotcha: bfloat16

Turing has **no bf16 tensor cores**; bf16 tensor cores arrived with Ampere (8.0).
A T4 can *allocate* a bf16 tensor, so `torch.cuda.is_bf16_supported()` returns
True and code that trusts it will run bf16 through emulated kernels — roughly
**1.8× slower with a worse final loss** ([axolotl#4304](https://github.com/axolotl-ai-cloud/axolotl/issues/4304)).

`training/train.py` therefore tests compute capability, not tensor support:

```python
major, _ = torch.cuda.get_device_capability(0)
dtype, name = (torch.bfloat16, "bf16") if major >= 8 else (torch.float16, "fp16")
```

On a T4 it runs **fp16 autocast + GradScaler with fp32 master weights**. Weights
stay fp32; only compute is fp16. Casting parameters to fp16 directly is what
produces `Attempting to unscale FP16 gradients` on a full fine-tune.

---

## What a T4 can actually give you

Two honest paths.

### A. Pretrain Atlas 1.0 from random init, partially

Uses the **real** Atlas 1.0 architecture, a real tokenizer trained on your corpus,
and the real data pipeline. What you get is a genuine mid-training checkpoint.

You do **not** get a usable model. Pretraining a 1.24B model takes trillions of
tokens; a T4 session sees millions. Expect output that is locally coherent at
best. This repo will record the checkpoint and its token counts and will **not**
present it as a finished Atlas release.

### B. Train the dev architectures properly

`dev-small` (6.5M) and `dev-tiny` (56M) exist precisely for this. On a T4 they
train fast enough to actually converge, and they exercise every part of the real
pipeline: tokenizer, memmap token stream, autocast, GradScaler, gradient
accumulation, safetensors export, and — critically — loading into the inference
service and serving through the gateway.

That is how you get an end-to-end working Atlas deployment. The weights are
small; the pipeline is real.

### C. Fine-tune the real Atlas 1.0 with LoRA (this one fits on a T4)

This is the answer to "can I train the 1B on a T4?" — **you cannot fully
fine-tune it, but you can LoRA fine-tune it**, and LoRA is the only way to get
gradients into the actual 1.24B weights on a 16 GB card.

The arithmetic, per parameter:

| Strategy | Memory per param | 1.24B total | Fits a 16 GB T4? |
|---|---|---|---|
| Full FT, fp32 master + AdamW | 16 B | 18.55 GiB | no |
| Full FT, 8-bit AdamW | 8 B | 9.27 GiB | no (optimizer alone) |
| **LoRA, frozen fp16 base** | 2 B base + 1.14% trainable | **~2.4 GiB** | **yes** |
| QLoRA, nf4 base | ~0.5 B | 0.64 GiB | yes, needs `bitsandbytes` |

With LoRA the base weights are frozen and only small low-rank matrices train, so
the optimizer state is proportional to the adapters, not to the 1.24B params.

```bash
pip install peft            # already in the training stack
# QLoRA only (4-bit base) additionally needs: pip install bitsandbytes

# 1) point at a real base checkpoint (your earlier run's model.safetensors)
# 2) attach adapters and train — this is the 1B-on-T4 command
python training/train.py \
    --config models/atlas-1.0/config.json \
    --init-from /content/atlas-base/checkpoint-final \
    --data /content/data/atlas.bin --tokenizer /content/tokenizer/atlas-bpe.json \
    --out /content/atlas-lora \
    --lora --lora-r 16 --lora-alpha 32 \
    --grad-checkpointing on \
    --seq-len 512 --micro-batch 1 --grad-accum 16 \
    --max-steps 2000 --lr 2e-4 --save-every 250
```

What the trainer prints, and what it means:

```
[train] init_from=/content/atlas-base/checkpoint-final (missing=0, unexpected=0)
[train] LoRA r=16 alpha=32: trainable=14,204,928 (1.14% of 1,244,760,064) -> ~0.11 GiB of optimizer state
[train] gradient checkpointing: on
[train] optimizer will update 14,204,928 parameters
```

`missing=0, unexpected=0` is the check that the base weights really loaded — if
the base architecture key names ever drift, this line catches it instead of you
silently training on random weights. `--grad-checkpointing on` is not optional at
this size; without it the activations, not the weights, are what blow the card.

**The checkpoint is adapters only.** `train.py` writes
`adapter_model.safetensors` (~28 MB at r=16 on 1.0, not a 2.3 GiB base copy)
plus `ATLAS_LORA.txt` stating exactly that. To serve it, load the base model and then
`PeftModel.from_pretrained(base, adapter_dir)` — the base weights are still
required. A LoRA checkpoint on its own is not a model and the repo will not
let it be registered as one.

LoRA changes what the model can learn: it is parameter-efficient *fine-tuning*,
so it adapts a base toward your data. It does not replace pretraining, and a
1B fine-tuned for 2,000 steps on a small corpus is still a lightly-adapted
1B — not an Atlas 1.0 release.

**Do not relabel either result as Atlas 1.0–5.0 or Codex.** The registry enforces
this: `weights_present` is only true when a checkpoint exists, and the product
models stay marked `architecture_specified` until real production runs happen.

---

## The notebook (fastest path)

`notebooks/train_atlas_colab.ipynb` contains this entire guide as 12 runnable
cells: hardware check, install, architecture selection, corpus build, tokenizer,
tokenisation, training, resume, verification, evaluation, Drive persistence, and
serving. Every command in it was executed before it was committed.

```python
# in Colab
!git clone -q https://github.com/lowpowermode03-dev/Atlas.ai.git
%cd Atlas.ai
!pip install -q -r training/requirements.txt
```
Then open `notebooks/train_atlas_colab.ipynb` and **Runtime → Run all**.

The prose below explains each cell and why it exists.

## Step-by-step on Colab

### 1. Select the GPU

`Runtime → Change runtime type → T4 GPU`. Then confirm — don't assume:

```python
!nvidia-smi
```

```python
import torch
print(torch.__version__, torch.cuda.get_device_name(0), torch.cuda.get_device_capability(0))
# expect something like: 2.x Tesla T4 (7, 5)
```

### 2. Get the repo and the training stack

```python
!git clone https://github.com/lowpowermode03-dev/Atlas.ai.git
%cd Atlas.ai
```

```python
!pip install -q -r training/requirements.txt
```

`requirements.txt` deliberately does **not** pin CUDA wheels, so Colab's
preinstalled torch is kept. Do not `pip install torch` here — you will replace a
working CUDA build with a CPU one.

### 3. Let the repo tell you what this machine can do

```python
!python3 training/colab_run.py --inspect
!python3 training/colab_run.py --plan
```

On a T4 the second command prints the table above with `fp16` selected. If it
says `fp32` and `No CUDA device`, you skipped step 1.

### 4. Train a tokenizer

Nothing could train one before; `prepare_data.py` required a tokenizer that no
script produced. This is that script:

```python
!python3 training/train_tokenizer.py \
    --input-dirs training docs apps \
    --out models/tokenizers/atlas-32k \
    --vocab-size 32000
```

It prints a round-trip check and fails loudly if byte-level markers (`Ġ`, `Ċ`)
leak through the decoder.

**Watch the reported vocab size.** If your corpus is small, BPE will produce fewer
than 32 000 merges — training the tokenizer on `training/` alone yielded 1 788,
and on the whole repo only a few thousand. The model config's `vocab_size` must
match it exactly or training crashes on an embedding shape mismatch.

`train_tokenizer.py` prints the real number and warns you when it undershoots.
Set the config to match before continuing:

```python
import json
cfg = json.load(open("models/atlas-dev-tiny/config.json"))
cfg["vocab_size"] = 1788          # whatever the tokenizer actually produced
json.dump(cfg, open("models/atlas-dev-tiny/config.json", "w"), indent=2)
```

For anything approaching a real vocabulary you need a corpus of millions of
characters. A few thousand documents of your own code trains the pipeline, not
a language model.

### 5. Tokenize the corpus

```python
!python3 training/prepare_data.py \
    --input-dirs training docs apps \
    --out data/atlas/train.bin \
    --tokenizer models/tokenizers/atlas-32k \
    --stats-out data/atlas/stats.json
```

You will see a `Token indices sequence length is longer than the specified
maximum sequence length` warning from `transformers`. It is harmless here —
`prepare_data.py` concatenates documents and slices fixed windows — but it means
the tokenizer's `model_max_length` is a placeholder.

`prepare_data.py` skips `node_modules`, `.git`, `dist`, `build`, `__pycache__`
and other vendored output, and refuses to write a zero-byte token file. That
guard exists because this guide initially produced a 1-byte file: scanning the
repo from the root swept in 6 207 files under `node_modules` and took 36 seconds
to produce garbage. Pointing it at source directories is still faster and gives
better data.

### 6. Train

Dev-small, which converges on a T4 (about 15 minutes to a clearly decreasing loss):

```python
!python3 training/train.py \
    --config models/atlas-dev-tiny/config.json \
    --data data/atlas/train.bin \
    --out runs/colab-dev \
    --tokenizer models/tokenizers/atlas-32k \
    --seq-len 256 --micro-batch 4 --grad-accum 4 \
    --max-steps 3000 --save-every 500 --log-every 25
```

Atlas 1.0 from random init, if you want to see real architecture on real tokens
(this will be slow and will not converge in one session):

```python
!python3 training/train.py \
    --config models/atlas-1.0/config.json \
    --data data/atlas/train.bin \
    --out runs/colab-atlas-1.0-partial \
    --tokenizer models/tokenizers/atlas-32k \
    --seq-len 256 --micro-batch 1 --grad-accum 8 \
    --max-steps 500 --save-every 100
```

If it OOMs, halve `--seq-len` first; sequence length drives activation memory
quadratically.

### 7. Verify it is real before you trust it

```python
from transformers import AutoModelForCausalLM, AutoTokenizer
p = "runs/colab-dev/checkpoint-final"
tok = AutoTokenizer.from_pretrained(p)
m = AutoModelForCausalLM.from_pretrained(p)
print(sum(x.numel() for x in m.parameters()))
print(tok.decode(m.generate(**tok("def add(a, b):", return_tensors="pt"),
                             max_new_tokens=40, do_sample=True)[0]))
```

This is exactly how it was verified in this repo: a 5.38M-parameter checkpoint
loaded, matched its tokenizer's vocab, and generated. The text was gibberish —
60 steps on 167k tokens — which is the correct outcome and the point. The
pipeline works; the training budget is what it is.

### 8. Keep the checkpoint

```python
from google.colab import drive
drive.mount('/content/drive')
!mkdir -p /content/drive/MyDrive/atlas && cp -r runs/colab-dev/checkpoint-final /content/drive/MyDrive/atlas/
```

Colab wipes the VM on disconnect. Nothing in `runs/` survives.

---

## Serving what you trained

The inference service loads a checkpoint directory containing `config.json`,
`model.safetensors`, and the tokenizer files. `train.py` writes all of these
together — a checkpoint without its tokenizer cannot be served.

```bash
# on the inference host
export ATLAS_INTERNAL_TOKEN=<long-random-string>
python3 services/inference/server.py

curl -X POST http://HOST:8000/admin/load \
  -H "X-Atlas-Internal-Token: $ATLAS_INTERNAL_TOKEN" \
  -H 'content-type: application/json' \
  -d '{"model_id":"atlas-dev-tiny","checkpoint_path":"/srv/atlas/checkpoint-final"}'
```

Then point the gateway at it (`INFERENCE_URL`) and load the same model from the
admin console. Atlas reports a model as serving **only** while it is loaded, and
`/status` always reflects what the host actually reports.

---

## What a T4 genuinely cannot do

- **Produce Atlas 2.0–5.0 or Codex.** 36.5–246.7 GiB of optimizer state. Not a
  tuning problem.
- **Fully fine-tune Atlas 1.0.** 18.55 GiB of fp32 master weights and AdamW
  state. A T4 has 16 GB total and needs the weights too. LoRA gets you gradients
  into the real 1.24B weights (path C above); full-parameter fine-tuning needs a
  40 GB A100 at minimum, and pretraining needs a cluster.
- **Pretrain Atlas 1.0 to a useful model on one card.** The architecture runs on
  a T4 — you can start from random init and it will train. The wall is tokens,
  not VRAM: 1.24B wants trillions, a Colab session sees millions.
- **Pretrain to a useful model.** Token budget is the wall, not VRAM.

The minimum sensible cluster for Atlas 2.0 and above is DeepSpeed ZeRO-3 across
8×48 GB. See `docs/DEPLOYMENT.md` for the VRAM table and
`training/deepspeed_config.json` / `training/accelerate_fsdp.yaml` for the
configs to run there.

## Cost note

Colab Pro is about $10/month for priority T4s; an A100 is roughly $1.50/hour
from Colab's units. Eight A100s (the realistic minimum for Atlas 2.0) runs on the
order of $10–25/hour on a cloud provider. A credible pretraining attempt for
Atlas 1.0 is a five-figure spend in GPU time. That is the real answer to "how do
I train this", and it is better said now than discovered later.

## Multi-GPU (when you have a real cluster)

`train.py` uses `accelerate`, so FSDP and DeepSpeed are selected through its
config, not through flags this script invents:

```bash
# 8 GPUs, FSDP
accelerate launch --config_file training/accelerate_fsdp.yaml training/train.py \
    --config models/atlas-1.0/config.json \
    --data data/atlas/train.bin \
    --tokenizer models/tokenizers/atlas-32k \
    --out runs/atlas-1.0 --seq-len 4096 --micro-batch 1 --grad-accum 8

# or plain torchrun
torchrun --nproc_per_node=8 training/train.py ...
```

Resume with `--resume auto`; intermediate checkpoints rotate via
`--save-every` / `--keep-last`.

**Verified:** two-process distributed training was executed here and reported
`DistributedType.MULTI_CPU` with an effective batch that correctly reflects both
ranks. That required one non-obvious fix — accelerate only selects a distributed
backend for CPU when `Accelerator(cpu=True)` is passed explicitly. Without it a
`torchrun`-launched job reports 1 process and silently trains N independent
copies of the model, which looks like success until the gradients never sync.

## Reproducibility

Every run writes `run_summary.json` next to the checkpoint with the parameters
instantiated, compute dtype, sequence length, micro-batch, gradient accumulation,
learning rate, tokens seen, and GPU name. If a checkpoint has no matching
`run_summary.json`, assume it was not produced by this pipeline.
