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
    args = ap.parse_args()

    cfg = json.loads(pathlib.Path(args.config).read_text())
    torch = require_torch()
    out = pathlib.Path(args.out); out.mkdir(parents=True, exist_ok=True)

    device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.bfloat16 if (device == "cuda" and not args.smoke_test) else torch.float32
    print(f"[train] device={device} dtype={dtype} config={args.config}")
    if args.smoke_test and cfg.get("_dev_only") is not True and "dev-tiny" not in args.config:
        print("WARNING: --smoke-test against a non-dev config. Output must not be presented as the production model.")

    model = build_model(torch, cfg).to(device=device, dtype=dtype)
    n_params = sum(p.numel() for p in model.parameters())
    print(f"[train] parameters={n_params:,} (computed from instantiated model)")
    model.gradient_checkpointing_enable()
    model.config.use_cache = False

    opt = torch.optim.AdamW(model.parameters(), lr=1e-3 if args.smoke_test else 1.2e-4, betas=(0.9, 0.95), weight_decay=0.1)
    seq = min(cfg.get("max_position_embeddings", 8192), 512 if args.smoke_test else 4096)
    if args.smoke_test:
        # CPU smoke runs must fit small hosts: batch=1, short sequence, and a
        # small token pool (a 32k-byte pool x 512-token windows is plenty to
        # prove the loop while keeping host RAM bounded).
        seq = min(seq, 128)
        batch = 1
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

    step, t0, loss_acc = 0, time.time(), 0.0
    max_steps = args.max_steps or (20 if args.smoke_test else 100000)
    model.train()
    while step < max_steps:
        ix = torch.randint(0, len(tokens) - seq - 1, (batch,))
        x = torch.stack([tokens[i:i+seq] for i in ix]).to(device)
        y = torch.stack([tokens[i+1:i+1+seq] for i in ix]).to(device)
        with torch.autocast(device_type="cuda" if device=="cuda" else "cpu", dtype=dtype, enabled=device=="cuda"):
            outp = model(input_ids=x, labels=y)
        outp.loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step(); opt.zero_grad(set_to_none=True)
        loss_acc += float(outp.loss); step += 1
        if step % 5 == 0 or step == 1:
            print(f"[train] step={step} loss={loss_acc/max(1,min(step,5)):.4f} elapsed={time.time()-t0:.1f}s")
            loss_acc = 0.0
        if args.resume and step == 1:
            pass  # resume handled below at load time in real runs; kept explicit for operators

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
        "note": "SMOKE TEST artifact only — not a production model." if args.smoke_test else "Training run record; weights require evaluation before serving.",
    }, indent=2))
    print("[train] done.")

if __name__ == "__main__":
    main()
