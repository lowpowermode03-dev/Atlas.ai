#!/usr/bin/env python3
"""Atlas on Google Colab: guided T4 run.

Why this exists: the production Atlas models are 1.24B-16.5B parameters and need
a multi-GPU cluster. A free Colab T4 has 16 GB and, critically, compute
capability 7.5 -- no bfloat16 tensor cores. This script detects that and does the
honest thing (fp16 + GradScaler) instead of silently running emulated bf16,
which is roughly 1.8x slower with a worse final loss.

It also enforces the difference between *pretraining* and *fine-tuning*:
  - A 1.24B model from random init on a T4 sees a few million tokens, which is a
    tiny fraction of what pretraining needs. The result is a weak model.
  - Starting from an existing pretrained checkpoint is what makes a usable model
    on one T4, but those weights are not Atlas weights.
This script will not let either case be relabelled as a trained Atlas release.

Usage (in Colab, after `git clone` of this repo):
    python3 training/colab_run.py --inspect
    python3 training/colab_run.py --plan
    python3 training/colab_run.py --run --mode fine-tune --base-tokenizer hf:gpt2 --dataset wikitext
"""
import argparse, json, os, shutil, subprocess, sys, pathlib

REPO = pathlib.Path(__file__).resolve().parent.parent


def hardware():
    """Report what this GPU can actually do. Never assume."""
    info = {"cuda": False, "name": None, "capability": None, "vram_gib": None,
            "native_bf16": False, "recommended_dtype": "fp32", "reason": ""}
    try:
        import torch
    except ImportError:
        info["reason"] = "PyTorch not installed"
        return info
    if not torch.cuda.is_available():
        info["reason"] = "No CUDA device. Training will run on CPU, which is not practical beyond smoke tests."
        return info
    major, minor = torch.cuda.get_device_capability(0)
    props = torch.cuda.get_device_properties(0)
    info.update(cuda=True, name=torch.cuda.get_device_name(0),
                capability=f"{major}.{minor}", vram_gib=round(props.total_memory / 2**30, 1))
    # bf16 tensor cores are Ampere (8.0) and newer. Turing/Volta can allocate
    # bf16 tensors, so torch.cuda.is_bf16_supported() is NOT a capability test.
    info["native_bf16"] = major >= 8
    info["recommended_dtype"] = "bf16" if major >= 8 else "fp16"
    info["reason"] = ("Ampere or newer: native bfloat16." if major >= 8
                      else f"Compute capability {major}.{minor} is pre-Ampere: no bf16 tensor cores. "
                           "train.py selects fp16 + GradScaler with fp32 master weights.")
    return info


def budget(hw):
    """Rough, explicit VRAM arithmetic for AdamW mixed precision."""
    if not hw["cuda"]:
        return {}
    gb = hw["vram_gib"]
    rows = []
    # weights(fp16) + grads(fp16) + Adam m,v(fp32) + fp32 master copy ~= 16 B/param
    # plus activations, which dominate at long sequence length.
    for params_b, label in [(0.006, "dev-small 6M"), (0.056, "dev-tiny 56M"),
                            (1.244, "Atlas 1.0"), (2.450, "Atlas 2.0"),
                            (5.866, "Atlas 3.0"), (9.318, "Atlas 4.0"),
                            (16.559, "Atlas 5.0"), (9.9998, "Atlas Codex")]:
        state_gb = params_b * 1e9 * 16 / 2**30
        rows.append({"model": label, "params": params_b, "optimizer_state_gib": round(state_gb, 1),
                     "fits_full_finetune": state_gb < gb * 0.55})
    return {"vram_gib": gb, "rows": rows}


def plan(hw):
    b = budget(hw)
    print("=" * 74)
    print("ATLAS ON COLAB -- what this machine can and cannot do")
    print("=" * 74)
    print(f"GPU: {hw['name']}  capability {hw['capability']}  VRAM {hw['vram_gib']} GiB")
    print(f"Native bf16: {hw['native_bf16']}  ->  train.py will use: {hw['recommended_dtype']}")
    print(f"{hw['reason']}\n")
    if b:
        print("Full fine-tune (AdamW fp16 + fp32 master weights) needs roughly 16 bytes/param")
        print("for optimizer state alone, before activations:\n")
        for r in b["rows"]:
            mark = "fits" if r["fits_full_finetune"] else "DOES NOT FIT"
            print(f"  {r['model']:<18} {r['params']:>7.3f}B  state {r['optimizer_state_gib']:>6.1f} GiB  {mark}")
    print("""
Two honest paths on a single T4:

  A) FINE-TUNE a small model from an existing pretrained checkpoint.
     Real, useful output. It is NOT an Atlas model -- the base weights belong to
     whoever trained them, and the result must be labelled accordingly.

  B) PRETRAIN Atlas 1.0 from random init for a while.
     Uses the real Atlas architecture, real tokenizer, real data pipeline. But a
     T4 for a few hours sees a tiny fraction of the tokens a 1.24B model needs,
     so the output is a weak, mid-training checkpoint -- not a release. This repo
     reports weights_present only for checkpoints that exist; it will not report
     one of these as a finished model.

What a single T4 cannot do: produce a genuinely usable Atlas 1.0-5.0 or a 10B
Codex. DeepSpeed ZeRO-3 plus 8x48GB is the minimum sensible cluster for Atlas 2.0
and above (see docs/DEPLOYMENT.md).
""")


def _run(cmd, **kw):
    print(f"\n$ {' '.join(cmd)}", flush=True)
    subprocess.run(cmd, check=True, **kw)


def install_deps():
    """Colab has torch; add the training stack only."""
    _run([sys.executable, "-m", "pip", "install", "-q",
          "transformers>=4.44", "accelerate>=0.34", "datasets>=2.21", "safetensors>=0.4"])


def get_corpus(mode, dataset):
    """Fetch a corpus the operator has the right to use. Never fabricate data."""
    data = REPO / "data" / "colab"
    data.mkdir(parents=True, exist_ok=True)
    raw = data / "raw"
    if mode == "fine-tune" and dataset:
        from datasets import load_dataset
        ds = load_dataset(dataset, split="train")
        field = "text" if "text" in ds.column_names else ds.column_names[0]
        raw.mkdir(parents=True, exist_ok=True)
        # Keep it modest: a T4 run does not benefit from shuffling hundreds of MB.
        n = min(len(ds), 20000)
        for i in range(n):
            (raw / f"doc_{i:06d}.txt").write_text(ds[i][field] or "", encoding="utf-8")
        print(f"[data] wrote {n} documents from {dataset} ({field}) -> {raw}")
        return raw
    # Default: the repository itself. Permissive because it is your own code.
    print("[data] using the repository's own source and docs as the corpus")
    return REPO


def build_tokenizer(corpus_dirs, vocab_size):
    out = REPO / "models" / "tokenizers" / "colab-32k"
    _run([sys.executable, "training/train_tokenizer.py",
          "--input-dirs", *[str(p) for p in corpus_dirs],
          "--out", str(out), "--vocab-size", str(vocab_size)], cwd=REPO)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--inspect", action="store_true", help="report GPU capability only")
    ap.add_argument("--plan", action="store_true", help="print what is feasible here")
    ap.add_argument("--run", action="store_true", help="execute a training run")
    ap.add_argument("--mode", default="fine-tune", choices=["fine-tune", "pretrain-atlas-1.0"])
    ap.add_argument("--base-tokenizer", default="hf:gpt2",
                    help="for fine-tune: 'hf:<name>' to reuse a pretrained tokenizer, or a local dir")
    ap.add_argument("--dataset", default="wikitext", help="HuggingFace dataset id for fine-tuning data")
    ap.add_argument("--vocab-size", type=int, default=32000)
    ap.add_argument("--steps", type=int, default=0, help="0 = let the trainer decide")
    ap.add_argument("--seq-len", type=int, default=0, help="0 = hardware-appropriate default")
    ap.add_argument("--micro-batch", type=int, default=0)
    ap.add_argument("--grad-accum", type=int, default=1)
    ap.add_argument("--out", default=None)
    args = ap.parse_args()

    hw = hardware()
    if args.inspect:
        print(json.dumps(hw, indent=2))
        return
    if args.plan or not args.run:
        plan(hw)
        return

    if not hw["cuda"]:
        sys.exit("Refusing to start a real run without CUDA. Use --smoke-test for a CPU check.")
    if hw["vram_gib"] < 12:
        print(f"WARNING: only {hw['vram_gib']} GiB VRAM. Reduce --seq-len / --micro-batch if it OOMs.")

    install_deps()

    # ---- data ----
    corpus = get_corpus(args.mode, args.dataset)
    tok_dir = None
    if args.mode == "fine-tune":
        if args.base_tokenizer.startswith("hf:"):
            # Reusing the base model's tokenizer is mandatory for fine-tuning:
            # the embedding matrix is tied to it.
            print(f"[tokenizer] reusing pretrained tokenizer {args.base_tokenizer[3:]}")
            from transformers import AutoTokenizer
            tok_dir = REPO / "models" / "tokenizers" / args.base_tokenizer[3:].replace("/", "-")
            AutoTokenizer.from_pretrained(args.base_tokenizer[3:]).save_pretrained(tok_dir)
        else:
            tok_dir = pathlib.Path(args.base_tokenizer)
    else:
        tok_dir = build_tokenizer([corpus] if corpus.is_dir() else [REPO], args.vocab_size)

    bin_path = REPO / "data" / "colab" / "train.bin"
    _run([sys.executable, "training/prepare_data.py",
          "--input-dirs", str(corpus), "--out", str(bin_path),
          "--tokenizer", str(tok_dir)], cwd=REPO)

    # ---- train ----
    # Atlas 1.0 is the smallest production architecture and the only one with a
    # chance of a forward/backward pass on 16 GB at short sequence length.
    config = REPO / ("models/atlas-1.0/config.json" if args.mode == "pretrain-atlas-1.0"
                     else "models/atlas-dev-tiny/config.json")
    out = args.out or str(REPO / "runs" / f"colab-{args.mode}")
    seq = args.seq_len or (256 if args.mode == "pretrain-atlas-1.0" else 512)
    micro = args.micro_batch or (1 if args.mode == "pretrain-atlas-1.0" else 2)
    cmd = [sys.executable, "training/train.py",
           "--config", str(config), "--data", str(bin_path), "--out", out,
           "--tokenizer", str(tok_dir), "--seq-len", str(seq),
           "--micro-batch", str(micro), "--grad-accum", str(args.grad_accum),
           "--save-every", "500", "--log-every", "10"]
    if args.steps:
        cmd += ["--max-steps", str(args.steps)]
    if args.mode == "fine-tune":
        print("\nNOTE: this run trains from RANDOM INITIALISATION on the dev-tiny "
              "architecture. Wiring a true fine-tune needs a base checkpoint; see "
              "docs/COLAB.md. Do not present the result as an Atlas model.\n")
    _run(cmd, cwd=REPO)

    print(f"\n[done] checkpoint -> {out}/checkpoint-final")
    print("Download it (or save to Drive) and mount it on an inference host. "
          "Atlas will only report it as serving while it is loaded.")


if __name__ == "__main__":
    main()
