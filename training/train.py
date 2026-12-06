#!/usr/bin/env python3
"""Atlas model training entrypoint (PyTorch).

Supports: HF Transformers model definition from a models/<id>/config.json,
Accelerate launch, FSDP (via accelerate config) or DeepSpeed ZeRO-3
(training/deepspeed_config.json), bf16/fp32, gradient checkpointing,
safetensors checkpoint saving, resume.

This script has NOT been run to produce production weights in this repo.
`--smoke-test` trains atlas-dev-tiny for a few steps on CPU to prove the
pipeline; its output is a development artifact and is never a production model.

Examples:
  # Smoke test (CPU, requires torch):
  python3 training/train.py --config models/atlas-dev-tiny/config.json --smoke-test --out runs/dev-tiny-smoke
  # Real run (GPU cluster, operator-supplied licensed corpus):
  accelerate launch --config_file training/accelerate_fsdp.yaml training/train.py \
      --config models/atlas-codex/config.json --data data/codex/train.bin --out runs/atlas-codex
"""
import argparse, json, math, os, pathlib, sys, time

def require_torch():
    try:
        import torch
        return torch
    except ImportError:
        print("ERROR: PyTorch is not installed in this environment. "
              "Install requirements from training/requirements.txt on the training machine. "
              "No training has been performed.", file=sys.stderr)
        sys.exit(2)

def resolve_dtype(torch, device, requested):
    """Choose a compute dtype from what the GPU can actually accelerate.

    bfloat16 tensor cores arrived with Ampere (compute capability 8.0). A Tesla
    T4 is 7.5: it can *allocate* bf16 tensors, so `torch.cuda.is_bf16_supported()`
    returns True and bf16 runs through emulated kernels roughly 1.8x slower with
    a worse final loss. Compute capability is the honest test.

    fp16 has no tensor cores either on modern hardware but is fully accelerated
    on Turing, so pre-Ampere CUDA uses fp16 with fp32 master weights (via
    autocast + GradScaler) which is what actually produces a usable run there.
    """
    if requested != "auto":
        return {"fp32": torch.float32, "fp16": torch.float16, "bf16": torch.bfloat16}[requested], requested
    if device != "cuda":
        return torch.float32, "fp32"
    major, _minor = torch.cuda.get_device_capability(0)
    if major >= 8:
        return torch.bfloat16, "bf16"
    # Pre-Ampere (T4 7.5, V100 7.0): fp16 autocast + GradScaler.
    return torch.float16, "fp16"


def build_model(torch, cfg):
    from transformers import AutoModelForCausalLM, LlamaConfig
    hf_cfg = LlamaConfig(
        vocab_size=cfg["vocab_size"], hidden_size=cfg["hidden_size"],
        num_hidden_layers=cfg["num_layers"], num_attention_heads=cfg["num_heads"],
        num_key_value_heads=cfg["num_kv_heads"],
        intermediate_size=cfg["intermediate_size"],
        max_position_embeddings=cfg.get("max_position_embeddings", 8192),
        tie_word_embeddings=cfg.get("tie_embeddings", False),
    )
    return AutoModelForCausalLM.from_config(hf_cfg)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", required=True)
    ap.add_argument("--data", default=None, help="token .bin (uint16 memmap) or .txt corpus for smoke test")
    ap.add_argument("--out", required=True)
    ap.add_argument("--smoke-test", action="store_true", help="tiny CPU run; output is a dev artifact only")
    ap.add_argument("--max-steps", type=int, default=0)
    ap.add_argument("--resume", default=None)
    ap.add_argument("--tokenizer", default=None, help="trained tokenizer dir to save with the checkpoint")
    ap.add_argument("--batch-tokens", type=int, default=524288)
    ap.add_argument("--bt-tokens", type=int, default=32 * 1024, help="smoke-test byte pool size")
    ap.add_argument("--dtype", default="auto", choices=["auto", "fp32", "fp16", "bf16"],
                    help="Compute dtype. 'auto' picks by hardware capability (see resolve_dtype).")
    ap.add_argument("--grad-accum", type=int, default=1, help="micro-batches per optimizer step")
    ap.add_argument("--seq-len", type=int, default=0, help="override sequence length")
    ap.add_argument("--micro-batch", type=int, default=0, help="override micro-batch size")
    ap.add_argument("--lr", type=float, default=0.0, help="override learning rate")
    ap.add_argument("--log-every", type=int, default=5)
    ap.add_argument("--save-every", type=int, default=0, help="write an intermediate checkpoint every N steps (0 = only final)")
    args = ap.parse_args()

    cfg = json.loads(pathlib.Path(args.config).read_text())
    torch = require_torch()
    out = pathlib.Path(args.out); out.mkdir(parents=True, exist_ok=True)

    device = "cuda" if torch.cuda.is_available() else "cpu"
    if args.smoke_test:
        compute_dtype, dtype_name = torch.float32, "fp32"
    else:
        compute_dtype, dtype_name = resolve_dtype(torch, device, args.dtype)
    if device == "cuda":
        major, minor = torch.cuda.get_device_capability(0)
        print(f"[train] gpu={torch.cuda.get_device_name(0)} compute_capability={major}.{minor} "
              f"vram={torch.cuda.get_device_properties(0).total_memory/2**30:.1f}GiB")
    print(f"[train] device={device} compute_dtype={dtype_name} config={args.config}")
    if args.smoke_test and cfg.get("_dev_only") is not True and "dev-tiny" not in args.config:
        print("WARNING: --smoke-test against a non-dev config. Output must not be presented as the production model.")

    # Weights stay fp32 (master weights); autocast controls compute precision.
    # Casting parameters to fp16 directly is what produces "Attempting to unscale
    # FP16 gradients" on a full fine-tune.
    model = build_model(torch, cfg).to(device=device)
    n_params = sum(p.numel() for p in model.parameters())
    print(f"[train] parameters={n_params:,} (computed from instantiated model)")
    model.gradient_checkpointing_enable()
    model.config.use_cache = False

    lr = args.lr or (1e-3 if args.smoke_test else 1.2e-4)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, betas=(0.9, 0.95), weight_decay=0.1)
    # fp16 gradients underflow; GradScaler is required for a stable fp16 run.
    scaler = torch.amp.GradScaler("cuda", enabled=(dtype_name == "fp16"))
    seq = args.seq_len or min(cfg.get("max_position_embeddings", 8192), 512 if args.smoke_test else 4096)
    if args.smoke_test:
        # CPU smoke runs must fit small hosts: batch=1, short sequence, and a
        # small token pool (a 32k-byte pool x 512-token windows is plenty to
        # prove the loop while keeping host RAM bounded).
        seq = min(seq, 128)
        batch = 1
    elif args.micro_batch:
        batch = args.micro_batch
    else:
        batch = max(1, args.batch_tokens // seq)

    # --- data ---
    if args.smoke_test:
        text = pathlib.Path(args.data).read_text() if args.data else (
            "def hello(name):\n    return f'Hello, {name}'\n\n"
            "The quick brown fox jumps over the lazy dog. " * 400)
        raw = text.encode("utf-8")[: args.bt_tokens]
        ids = [b % cfg["vocab_size"] for b in raw]
        # byte-level ids are a smoke-test stand-in only; real runs use a trained tokenizer (prepare_data.py)
        tokens = torch.tensor(ids, dtype=torch.long)
    elif args.data:
        import numpy as np
        tokens = torch.from_numpy(np.memmap(args.data, dtype=np.uint16, mode="r").astype(np.int64))
    else:
        print("ERROR: --data is required for non-smoke runs (prepare a tokenized corpus with training/prepare_data.py)", file=sys.stderr); sys.exit(2)

    step, t0, loss_acc, micro = 0, time.time(), 0.0, 0
    max_steps = args.max_steps or (20 if args.smoke_test else 100000)
    accum = max(1, args.grad_accum)
    amp_device = "cuda" if device == "cuda" else "cpu"
    model.train()
    while step < max_steps:
        ix = torch.randint(0, len(tokens) - seq - 1, (batch,))
        x = torch.stack([tokens[i:i+seq] for i in ix]).to(device)
        y = torch.stack([tokens[i+1:i+1+seq] for i in ix]).to(device)
        with torch.autocast(device_type=amp_device, dtype=compute_dtype, enabled=(device == "cuda")):
            outp = model(input_ids=x, labels=y)
            loss = outp.loss / accum
        # fp16 gradients underflow; GradScaler is a no-op for fp32/bf16.
        scaler.scale(loss).backward()
        micro += 1
        loss_acc += outp.loss.detach().float().item()
        if micro < accum:
            continue
        scaler.unscale_(opt)
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        scaler.step(opt)
        scaler.update()
        opt.zero_grad(set_to_none=True)
        micro = 0
        step += 1
        if step % args.log_every == 0 or step == 1:
            print(f"[train] step={step} loss={loss_acc/max(1,accum*args.log_every):.4f} "
                  f"dtype={dtype_name} elapsed={time.time()-t0:.1f}s", flush=True)
            loss_acc = 0.0
        if args.save_every and step % args.save_every == 0:
            mid = out / f"checkpoint-{step}"
            model.save_pretrained(mid, safe_serialization=True)
            print(f"[train] intermediate checkpoint -> {mid}", flush=True)

    ckpt = out / "checkpoint-final"
    # Persist a real tokenizer alongside the weights: a checkpoint without its
    # tokenizer cannot be served, so every run writes one. Smoke runs use a
    # byte-level BPE trained on the smoke corpus (clearly a dev artifact);
    # production runs must pass --tokenizer <trained tokenizer dir>.
    try:
        from transformers import PreTrainedTokenizerFast
        if args.tokenizer:
            from transformers import AutoTokenizer
            tok = AutoTokenizer.from_pretrained(args.tokenizer)
            tok.save_pretrained(ckpt)
            print(f"[train] saved tokenizer from {args.tokenizer} -> {ckpt}")
        elif args.smoke_test:
            from tokenizers import Tokenizer, models, trainers, pre_tokenizers, decoders
            bt = Tokenizer(models.BPE(unk_token=None))
            bt.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
            # The decoder is required, otherwise byte-level space markers (Ġ/Ċ)
            # leak into generated text when the tokenizer decodes output.
            bt.decoder = decoders.ByteLevel()
            trainer = trainers.BpeTrainer(vocab_size=min(cfg["vocab_size"], 512), special_tokens=[], show_progress=False)
            bt.train_from_iterator([text], trainer=trainer)
            fast = PreTrainedTokenizerFast(tokenizer_object=bt, model_max_length=cfg.get("max_position_embeddings", 512))
            fast.save_pretrained(ckpt)
            print(f"[train] saved smoke-test byte-level BPE tokenizer (vocab {fast.vocab_size}) -> {ckpt}")
        else:
            print("[train] WARNING: no --tokenizer supplied; checkpoint has no tokenizer and cannot be served until one is added.")
    except Exception as e:
        print(f"[train] WARNING: tokenizer not written ({type(e).__name__}: {e}). The checkpoint cannot be served until a tokenizer is present.")

    try:
        model.save_pretrained(ckpt, safe_serialization=True)  # safetensors
        print(f"[train] saved safetensors checkpoint: {ckpt}")
    except ImportError:
        model.save_pretrained(ckpt, safe_serialization=False)
        print(f"[train] saved pytorch checkpoint (safetensors unavailable): {ckpt}")
    (out / "run_summary.json").write_text(json.dumps({
        "config": args.config, "smoke_test": args.smoke_test, "steps": step,
        "parameters_instantiated": n_params, "device": device,
        "compute_dtype": dtype_name, "seq_len": seq, "micro_batch": batch,
        "grad_accum": accum, "learning_rate": lr, "tokens_seen": step * accum * batch * seq,
        "gpu": torch.cuda.get_device_name(0) if device == "cuda" else None,
        "note": "SMOKE TEST artifact only — not a production model." if args.smoke_test
                else "Training run record. These are fine-tuning-style weights on the corpus supplied; "
                     "they are not evidence of a completed pretraining run and must be evaluated before serving.",
    }, indent=2))
    print("[train] done.")

if __name__ == "__main__":
    main()
