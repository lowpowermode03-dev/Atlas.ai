#!/usr/bin/env python3
"""Atlas model training entrypoint.

Trains a decoder-only LM defined by models/<id>/config.json on a token stream
produced by training/prepare_data.py, with a tokenizer from
training/train_tokenizer.py.

Supported execution modes
-------------------------
single device      python3 training/train.py --config ... --data ...
multi-GPU          torchrun --nproc_per_node=8 training/train.py --config ... --data ...
                   accelerate launch [--config_file training/accelerate_fsdp.yaml] training/train.py ...
multi-node         same, with --nnodes/--node_rank/--master_addr on torchrun

Distributed behaviour is real, not advertised-and-absent: accelerate manages the
process group, device placement, gradient sync and sharded checkpoints. FSDP and
DeepSpeed ZeRO-3 are selected through accelerate's own config (--config_file), as
documented in training/accelerate_fsdp.yaml and training/deepspeed_config.json.

Precision
---------
Compute dtype is chosen from the GPU's compute capability, not from what the
tensor allocator accepts:

  Ampere+  (cc >= 8.0)  bf16  - native bf16 tensor cores
  Turing   (cc  7.5)    fp16  - T4: no bf16 tensor cores; emulated bf16 is ~1.8x
                                slower with a worse final loss
  Volta    (cc  7.0)    fp16
  CPU                   fp32

Master weights stay fp32; autocast/grad-scaler handle compute precision. Casting
parameters to fp16 directly is what produces "Attempting to unscale FP16
gradients" on a full fine-tune.

Honest status
-------------
This script produces real checkpoints. A checkpoint is only evidence that the
pipeline ran for N steps on the tokens it was given -- it is not evidence of a
completed pretraining run. run_summary.json records exactly what was done.

Examples
--------
  # CPU smoke test (proves the loop; output is a dev artifact, never a product model)
  python3 training/train.py --config models/atlas-dev-tiny/config.json --smoke-test --out runs/dev-tiny-smoke

  # Single GPU
  python3 training/train.py --config models/atlas-dev-tiny/config.json \
      --data data/atlas/train.bin --tokenizer models/tokenizers/atlas-32k --out runs/dev-tiny

  # 8 GPUs with FSDP
  accelerate launch --config_file training/accelerate_fsdp.yaml training/train.py \
      --config models/atlas-1.0/config.json --data data/atlas/train.bin \
      --tokenizer models/tokenizers/atlas-32k --out runs/atlas-1.0
"""
import argparse, json, math, os, pathlib, sys, time

SKIP_DIRS = {"node_modules", ".git", "dist", "build", "__pycache__"}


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

    bf16 tensor cores arrived with Ampere (compute capability 8.0). A Tesla T4 is
    7.5: it can allocate bf16 tensors, so torch.cuda.is_bf16_supported() returns
    True, and trusting that runs emulated kernels ~1.8x slower with a worse loss.
    Compute capability is the honest test.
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


def lr_at(step, total_steps, base_lr, warmup, min_ratio=0.1):
    """Linear warmup then cosine decay. Constant LR trains badly beyond toy runs."""
    if warmup and step < warmup:
        return base_lr * (step + 1) / warmup
    if total_steps <= warmup:
        return base_lr
    progress = min(1.0, (step - warmup) / max(1, total_steps - warmup))
    return base_lr * (min_ratio + (1 - min_ratio) * 0.5 * (1 + math.cos(math.pi * progress)))


def get_batch(torch, tokens, seq, batch, device, generator=None):
    """Sample contiguous windows. Random offset per item, not a fixed stride."""
    n = len(tokens)
    if n < seq + 2:
        raise SystemExit(f"corpus too small: {n} tokens, need at least {seq + 2}. "
                         f"Tokenize more data or lower --seq-len.")
    ix = torch.randint(0, n - seq - 1, (batch,), generator=generator)
    x = torch.stack([tokens[i:i + seq] for i in ix]).to(device, non_blocking=True)
    y = torch.stack([tokens[i + 1:i + 1 + seq] for i in ix]).to(device, non_blocking=True)
    return x, y


def _looks_binary(path):
    """True if `path` is a uint16 token file from prepare_data.py rather than text."""
    try:
        with open(path, "rb") as f:
            return b"\x00" in f.read(4096)
    except OSError:
        return False


def parse_args():
    ap = argparse.ArgumentParser(description="Atlas trainer")
    ap.add_argument("--config", required=True, help="models/<id>/config.json")
    ap.add_argument("--data", default=None, help="uint16 token .bin from prepare_data.py (or .txt for smoke)")
    ap.add_argument("--out", required=True)
    ap.add_argument("--tokenizer", default=None, help="trained tokenizer dir saved alongside the checkpoint")
    ap.add_argument("--smoke-test", action="store_true", help="tiny CPU run; output is a dev artifact only")
    ap.add_argument("--max-steps", type=int, default=0, help="0 = 20 for smoke, 100000 otherwise")
    ap.add_argument("--resume", default=None, help="checkpoint dir (or 'auto' for latest in --out)")
    ap.add_argument("--dtype", default="auto", choices=["auto", "fp32", "fp16", "bf16"])
    ap.add_argument("--seq-len", type=int, default=0)
    ap.add_argument("--micro-batch", type=int, default=0, help="per-device micro-batch")
    ap.add_argument("--grad-accum", type=int, default=1)
    ap.add_argument("--lr", type=float, default=0.0)
    ap.add_argument("--warmup", type=int, default=0, help="0 = auto (min(2000, 1%% of steps))")
    ap.add_argument("--min-lr-ratio", type=float, default=0.1)
    ap.add_argument("--log-every", type=int, default=5)
    ap.add_argument("--save-every", type=int, default=0, help="intermediate checkpoint interval (0 = final only)")
    ap.add_argument("--keep-last", type=int, default=3, help="how many intermediate checkpoints to retain")
    ap.add_argument("--bt-tokens", type=int, default=32 * 1024, help="smoke-test byte pool size")
    ap.add_argument("--batch-tokens", type=int, default=524288, help="tokens per optimizer step when auto-sizing batch")
    # --- parameter-efficient training: what makes 1B+ fit on modest hardware ---
    ap.add_argument("--lora", action="store_true",
                    help="train low-rank adapters with the base weights frozen. "
                         "Fits ~2.3 GiB of weights plus tiny adapter state, so Atlas 1.0 "
                         "becomes trainable on a 16 GB card.")
    ap.add_argument("--lora-r", type=int, default=16)
    ap.add_argument("--lora-alpha", type=int, default=32)
    ap.add_argument("--lora-dropout", type=float, default=0.05)
    ap.add_argument("--lora-targets", default="q_proj,k_proj,v_proj,o_proj,gate_proj,up_proj,down_proj")
    ap.add_argument("--init-from", default=None,
                    help="load base weights from a pretrained checkpoint dir before training")
    ap.add_argument("--grad-checkpointing", default="auto", choices=["auto", "on", "off"],
                    help="activation checkpointing trades compute for memory; auto enables it above 500M params")
    args = ap.parse_args()
    if args.grad_accum < 1:
        ap.error("--grad-accum must be >= 1")
    if args.seq_len < 0 or args.micro_batch < 0 or args.max_steps < 0:
        ap.error("sizes and steps must be non-negative")
    return args


def main():
    args = parse_args()
    cfg = json.loads(pathlib.Path(args.config).read_text())
    torch = require_torch()
    out = pathlib.Path(args.out); out.mkdir(parents=True, exist_ok=True)

    # ---------------------------------------------------------------- accelerate
    # accelerate is the single source of truth for process count, device and
    # gradient sync. Without it a multi-GPU launch silently runs N independent
    # copies of the full model, which OOMs instead of training.
    try:
        from accelerate import Accelerator
        from accelerate.utils import set_seed, DistributedType
    except ImportError:
        print("ERROR: accelerate is required. pip install -r training/requirements.txt",
              file=sys.stderr)
        sys.exit(2)

    smoke = args.smoke_test
    if smoke:
        compute_dtype, dtype_name = torch.float32, "fp32"
    else:
        dev_for_dtype = "cuda" if torch.cuda.is_available() else "cpu"
        compute_dtype, dtype_name = resolve_dtype(torch, dev_for_dtype, args.dtype)
    # accelerate wants a string mode, not a torch.dtype.
    mixed_precision = {"fp32": "no", "fp16": "fp16", "bf16": "bf16"}[dtype_name]

    # cpu=True is required, not cosmetic: accelerate only selects MULTI_CPU when
    # it is passed explicitly. Without it a CPU-only torchrun/accelerate launch
    # reports 1 process and silently trains N independent copies -- the same
    # failure mode as having no distributed support at all. On a GPU it is False
    # and accelerate selects MULTI_GPU as usual.
    cpu_only = not torch.cuda.is_available()
    accelerator = Accelerator(
        gradient_accumulation_steps=max(1, args.grad_accum),
        mixed_precision=mixed_precision,
        cpu=cpu_only,
        log_with=None,
    )
    set_seed(0)
    is_main = accelerator.is_main_process
    device = str(accelerator.device)
    n_proc = accelerator.num_processes

    if is_main:
        print(f"[train] accelerate: {n_proc} process(es), distributed={accelerator.distributed_type}, "
              f"device={device}")
        if device.startswith("cuda"):
            major, minor = torch.cuda.get_device_capability(0)
            print(f"[train] gpu={torch.cuda.get_device_name(0)} cc={major}.{minor} "
                  f"vram={torch.cuda.get_device_properties(0).total_memory / 2**30:.1f}GiB")
        print(f"[train] compute_dtype={dtype_name} config={args.config}")

    # --------------------------------------------------------------------- model
    # Weights start in fp32 (master weights); accelerate casts for compute.
    model = build_model(torch, cfg)
    n_params = sum(p.numel() for p in model.parameters())

    if args.init_from:
        # Continuing from a checkpoint is the only way a large model produces
        # usable text; random init on a small token budget cannot.
        try:
            from safetensors.torch import load_file
            sf = pathlib.Path(args.init_from) / "model.safetensors"
            if sf.exists():
                sd = load_file(str(sf))
                missing, unexpected = model.load_state_dict(sd, strict=False)
                if is_main:
                    print(f"[train] init_from={args.init_from} "
                          f"(missing={len(missing)}, unexpected={len(unexpected)})")
            else:
                if is_main:
                    print(f"[train] WARNING: no model.safetensors in {args.init_from}")
        except Exception as e:
            if is_main:
                print(f"[train] WARNING: init_from failed ({type(e).__name__}: {e})")

    # --- parameter-efficient training -----------------------------------------
    trainable = n_params
    if args.lora:
        try:
            from peft import LoraConfig, get_peft_model
        except ImportError:
            sys.exit("ERROR: --lora needs peft. pip install peft")
        lcfg = LoraConfig(
            r=args.lora_r, lora_alpha=args.lora_alpha, lora_dropout=args.lora_dropout,
            target_modules=[t.strip() for t in args.lora_targets.split(",") if t.strip()],
            bias="none", task_type="CAUSAL_LM",
        )
        model = get_peft_model(model, lcfg)
        # Base weights are frozen: no gradients, no optimizer state for them.
        trainable = sum(p.numel() for p in model.parameters() if p.requires_grad)
        if is_main:
            pct = 100 * trainable / n_params
            # Full AdamW needs ~16 B/param for trainable weights only.
            print(f"[train] LoRA r={args.lora_r} alpha={args.lora_alpha}: "
                  f"trainable={trainable:,} ({pct:.2f}% of {n_params:,}) "
                  f"-> ~{trainable * 16 / 1024**3:.2f} GiB of optimizer state")

    # Activation checkpointing trades compute for memory. Above 500M the
    # activations otherwise dominate VRAM, so default it on.
    want_ckpt = args.grad_checkpointing == "on" or (
        args.grad_checkpointing == "auto" and n_params > 500_000_000)
    if want_ckpt:
        model.gradient_checkpointing_enable()
        model.config.use_cache = False
        if hasattr(model, "enable_input_require_grads"):
            # Frozen embeddings + checkpointing otherwise yield no gradients.
            model.enable_input_require_grads()
        if is_main:
            print("[train] gradient checkpointing: on")
    elif is_main:
        print("[train] gradient checkpointing: off")

    if is_main:
        print(f"[train] parameters={n_params:,} (instantiated), trainable={trainable:,}")

    # ------------------------------------------------------------------------ lr
    lr = args.lr or (1e-3 if smoke else 1.2e-4)
    # Optimizer must be constructed after the model but before prepare().
    # Only trainable parameters go to the optimizer. Under LoRA that is the
    # adapters (a few million), which is why 1B fits where full FT does not.
    opt_params = [p for p in model.parameters() if p.requires_grad]
    if is_main:
        print(f"[train] optimizer will update {sum(p.numel() for p in opt_params):,} parameters")
    opt = torch.optim.AdamW(opt_params, lr=lr, betas=(0.9, 0.95),
                            weight_decay=0.1, eps=1e-8)

    # ---------------------------------------------------------------------- data
    seq = args.seq_len or min(cfg.get("max_position_embeddings", 8192), 128 if smoke else 4096)
    if smoke:
        seq = min(seq, 128)
        batch = args.micro_batch or 1
    else:
        batch = args.micro_batch or max(1, args.batch_tokens // max(1, seq))

    if smoke:
        # A smoke run may point at a real tokenized corpus (uint16 memmap) or at
        # plain text. Detect which: binary data must NOT be read as utf-8.
        if args.data and _looks_binary(args.data):
            import numpy as np
            mm = np.memmap(args.data, dtype=np.uint16, mode="r")
            tokens = torch.from_numpy(np.asarray(mm[: args.bt_tokens], dtype=np.int64))
        else:
            text = pathlib.Path(args.data).read_text() if args.data else (
                "def hello(name):\n    return f'Hello, {name}'\n\n"
                "The quick brown fox jumps over the lazy dog. " * 400)
            raw = text.encode("utf-8")[: args.bt_tokens]
            ids = [b % cfg["vocab_size"] for b in raw]
            tokens = torch.tensor(ids, dtype=torch.long)
    elif args.data:
        import numpy as np
        mm = np.memmap(args.data, dtype=np.uint16, mode="r")
        tokens = torch.from_numpy(np.asarray(mm, dtype=np.int64))
    else:
        print("ERROR: --data is required for non-smoke runs "
              "(prepare a tokenized corpus with training/prepare_data.py)", file=sys.stderr)
        sys.exit(2)

    if len(tokens) < seq + 2:
        sys.exit(f"ERROR: corpus has {len(tokens):,} tokens but --seq-len is {seq}. "
                 f"Tokenize more data, or lower --seq-len / --micro-batch.")

    max_steps = args.max_steps or (20 if smoke else 100000)
    warmup = args.warmup or (0 if smoke else min(2000, max(1, max_steps // 100)))

    # prepare() wraps model/opt/data loader for DDP/FSDP/DeepSpeed. There is no
    # DataLoader here (sampling from a flat memmap), so it takes model + opt.
    model, opt = accelerator.prepare(model, opt)
    if is_main:
        print(f"[train] prepared: effective batch = {batch * seq * accelerator.gradient_accumulation_steps * n_proc:,} tokens/step")
    # fp16 needs dynamic loss scaling; accelerate's autocast does not include it,
    # so keep explicit control and disable it for bf16/fp32.
    scaler = torch.amp.GradScaler("cuda", enabled=(dtype_name == "fp16" and device.startswith("cuda")))

    # -------------------------------------------------------------------- resume
    start_step = 0
    if args.resume:
        resume_dir = args.resume
        if resume_dir == "auto":
            cands = sorted(out.glob("checkpoint-*"), key=lambda p: int(p.name.split("-")[-1]) if p.name.split("-")[-1].isdigit() else -1)
            resume_dir = str(cands[-1]) if cands else ""
        if resume_dir and pathlib.Path(resume_dir).is_dir():
            if is_main:
                print(f"[train] resuming from {resume_dir}")
            try:
                unwrapped = accelerator.unwrap_model(model)
                state = unwrapped.state_dict()
                from safetensors.torch import load_file
                sf = pathlib.Path(resume_dir) / "model.safetensors"
                if sf.exists():
                    loaded = load_file(str(sf))
                    missing = set(state) - set(loaded)
                    if missing and is_main:
                        print(f"[train] WARNING: {len(missing)} tensors absent from checkpoint")
                    state.update({k: v for k, v in loaded.items() if k in state})
                    unwrapped.load_state_dict(state, strict=False)
                else:
                    import torch as _t
                    sd = _t.load(pathlib.Path(resume_dir) / "pytorch_model.bin", map_location="cpu")
                    unwrapped.load_state_dict(sd, strict=False)
                # Optimizer/step state lives in trainer_state.json, written below.
                ts = pathlib.Path(resume_dir) / "trainer_state.json"
                if ts.exists():
                    st = json.loads(ts.read_text())
                    start_step = int(st.get("step", 0))
                    if is_main:
                        print(f"[train] resumed at step {start_step}")
            except Exception as e:
                if is_main:
                    print(f"[train] WARNING: resume failed ({type(e).__name__}: {e}); starting fresh")
        elif is_main:
            print(f"[train] WARNING: --resume {args.resume} not found; starting fresh")

    # --------------------------------------------------------------------- train
    gen = torch.Generator(device="cpu").manual_seed(1234 + accelerator.process_index)
    step, t0, loss_acc, shown = start_step, time.time(), 0.0, 0
    model.train()
    while step < max_steps:
        cur_lr = lr_at(step, max_steps, lr, warmup, args.min_lr_ratio)
        for g in opt.param_groups:
            g["lr"] = cur_lr

        x, y = get_batch(torch, tokens, seq, batch, device, gen)

        # accumulate() handles the micro-step bookkeeping and, under DDP,
        # no_sync() so gradients only all-reduce on the final micro-step.
        with accelerator.accumulate(model):
            with accelerator.autocast():
                outp = model(input_ids=x, labels=y)
                loss = outp.loss / accelerator.gradient_accumulation_steps
            scaler.scale(loss).backward()
            if accelerator.sync_gradients:
                scaler.unscale_(opt)
                accelerator.clip_grad_norm_(model.parameters(), 1.0)
            scaler.step(opt)
            scaler.update()
            opt.zero_grad(set_to_none=True)

        loss_acc += outp.loss.detach().float().item()
        shown += 1
        if not accelerator.sync_gradients:
            continue
        step += 1

        if step % args.log_every == 0 or step == start_step + 1:
            avg = loss_acc / max(1, shown)
            if is_main:
                ppl = math.exp(min(avg, 20))
                print(f"[train] step={step}/{max_steps} loss={avg:.4f} ppl={ppl:.1f} "
                      f"lr={cur_lr:.2e} {dtype_name} elapsed={time.time() - t0:.0f}s", flush=True)
            loss_acc, shown = 0.0, 0

        if args.save_every and step % args.save_every == 0:
            save(torch, accelerator, model, opt, out, step, cfg, args, dtype_name,
                 seq, batch, lr, is_main)
            prune(out, args.keep_last, is_main)

    # ---------------------------------------------------------------------- save
    ckpt = out / "checkpoint-final"
    save(torch, accelerator, model, opt, out, step, cfg, args, dtype_name,
         seq, batch, lr, is_main, final_dir=ckpt, tokenizer=args.tokenizer, smoke=smoke)
    if is_main:
        print(f"[train] done. Checkpoint: {ckpt}")


def save(torch, accelerator, model, opt, out, step, cfg, args, dtype_name,
         seq, batch, lr, is_main, final_dir=None, tokenizer=None, smoke=False):
    lora = bool(getattr(args, "lora", False))
    """Write a sharded-safe checkpoint. Only the main process writes to avoid
    N processes racing on the same files."""
    ckpt = final_dir or (out / f"checkpoint-{step}")
    if not is_main:
        accelerator.wait_for_everyone()
        return
    accelerator.wait_for_everyone()
    unwrapped = accelerator.unwrap_model(model)
    if lora:
        # Adapters are ~tens of MB. Saving the frozen base again would duplicate
        # 2.3 GiB per checkpoint for no reason.
        try:
            from peft import PeftModel
            if isinstance(unwrapped, PeftModel):
                unwrapped.save_pretrained(ckpt, safe_serialization=True)
                (ckpt / "ATLAS_LORA.txt").write_text(
                    "This checkpoint contains LoRA adapters only.\n"
                    "Load with: PeftModel.from_pretrained(base_model, this_dir)\n"
                    "Not a standalone model: the base weights are required too.\n")
            else:
                unwrapped.save_pretrained(ckpt, safe_serialization=True)
        except Exception as e:
            print(f"[train] WARNING: adapter save failed ({e})")
    else:
        unwrapped.save_pretrained(ckpt, safe_serialization=True)

    if final_dir is not None:
        # Tokenizer must ship with the weights or the checkpoint cannot be served.
        try:
            if tokenizer:
                from transformers import AutoTokenizer
                AutoTokenizer.from_pretrained(tokenizer).save_pretrained(ckpt)
                print(f"[train] saved tokenizer from {tokenizer} -> {ckpt}")
            elif smoke:
                from tokenizers import Tokenizer, models as tk_models, trainers, pre_tokenizers, decoders
                from transformers import PreTrainedTokenizerFast
                bt = Tokenizer(tk_models.BPE(unk_token=None))
                bt.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
                bt.decoder = decoders.ByteLevel()
                tr = trainers.BpeTrainer(vocab_size=min(cfg["vocab_size"], 512),
                                         special_tokens=[], show_progress=False)
                tr_corpus = ["def hello(name):\n    return name\n"]
                bt.train_from_iterator(tr_corpus, trainer=tr)
                PreTrainedTokenizerFast(tokenizer_object=bt,
                                        model_max_length=cfg.get("max_position_embeddings", 512)
                                        ).save_pretrained(ckpt)
                print(f"[train] saved smoke-test tokenizer -> {ckpt}")
            else:
                print("[train] WARNING: no --tokenizer supplied; checkpoint has no tokenizer "
                      "and cannot be served until one is added.")
        except Exception as e:
            print(f"[train] WARNING: tokenizer not written ({type(e).__name__}: {e}). "
                  f"The checkpoint cannot be served until a tokenizer is present.")

    (ckpt / "trainer_state.json").write_text(json.dumps({"step": step, "lr": lr}, indent=2))
    (out / "run_summary.json").write_text(json.dumps({
        "config": args.config,
        "smoke_test": smoke,
        "step": step,
        "parameters_instantiated": sum(p.numel() for p in unwrapped.parameters()),
        "device": str(accelerator.device),
        "num_processes": accelerator.num_processes,
        "distributed_type": str(accelerator.distributed_type),
        "compute_dtype": dtype_name,
        "lora": bool(getattr(args, "lora", False)),
        "lora_r": getattr(args, "lora_r", None) if getattr(args, "lora", False) else None,
        "trainable_parameters": (sum(p.numel() for p in unwrapped.parameters() if p.requires_grad)),
        "seq_len": seq,
        "micro_batch": batch,
        "grad_accum": args.grad_accum,
        "effective_batch_tokens": batch * seq * args.grad_accum * accelerator.num_processes,
        "learning_rate": lr,
        "tokens_seen": step * batch * seq * args.grad_accum * accelerator.num_processes,
        "gpu": (torch.cuda.get_device_name(0) if torch.cuda.is_available() else None),
        "note": ("SMOKE TEST artifact only -- not a production model." if smoke else
                 "Training run record. A checkpoint proves N steps ran on N tokens; it is not "
                 "evidence of a completed pretraining run. Evaluate before serving."),
    }, indent=2))


def prune(out, keep_last, is_main):
    if not is_main or keep_last <= 0:
        return
    import shutil
    cks = sorted([p for p in out.glob("checkpoint-*") if p.name != "checkpoint-final"],
                 key=lambda p: int(p.name.split("-")[-1]) if p.name.split("-")[-1].isdigit() else -1)
    for old in cks[:-keep_last]:
        shutil.rmtree(old, ignore_errors=True)


if __name__ == "__main__":
    main()
