#!/usr/bin/env python3
"""Atlas evaluation harness.

Runs: (1) perplexity on a held-out token file, (2) JSONL task suites in
training/eval_tasks/*.jsonl (each: {"prompt": ..., "expected": ..., "suite": ...}).
Writes models/<id>/eval_results.json ONLY from a real run against a real checkpoint.
Without torch/checkpoint it exits 2 and writes nothing — results are never invented.
"""
import argparse, json, math, pathlib, sys

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model-id", required=True)
    ap.add_argument("--checkpoint", required=True)
    ap.add_argument("--eval-dir", default="training/eval_tasks")
    ap.add_argument("--heldout", default=None, help="uint16 token .bin for perplexity")
    args = ap.parse_args()
    if not pathlib.Path(args.checkpoint).exists():
        print(f"ERROR: checkpoint not found: {args.checkpoint}. No evaluation performed; no results written.", file=sys.stderr)
        sys.exit(2)
    try:
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer
    except ImportError:
        print("ERROR: torch/transformers not installed. No evaluation performed; no results written.", file=sys.stderr)
        sys.exit(2)

    device = "cuda" if torch.cuda.is_available() else "cpu"
    tok = AutoTokenizer.from_pretrained(args.checkpoint) if pathlib.Path(args.checkpoint, "tokenizer_config.json").exists() else None
    model = AutoModelForCausalLM.from_pretrained(args.checkpoint, torch_dtype=torch.bfloat16 if device=="cuda" else torch.float32).to(device).eval()
    results = {"model_id": args.model_id, "checkpoint": args.checkpoint, "device": device, "suites": {}}

    if args.heldout and tok is not None:
        import numpy as np
        data = torch.from_numpy(np.memmap(args.heldout, dtype=np.uint16, mode="r").astype(np.int64))
        seq, total_loss, n = 1024, 0.0, 0
        with torch.no_grad():
            for i in range(0, min(len(data)-seq, seq*20), seq):
                x = data[i:i+seq].unsqueeze(0).to(device)
                total_loss += float(model(input_ids=x, labels=x).loss); n += 1
        results["heldout_perplexity"] = math.exp(total_loss/max(1,n))

    for f in sorted(pathlib.Path(args.eval_dir).glob("*.jsonl")):
        tasks = [json.loads(l) for l in f.read_text().splitlines() if l.strip()]
        correct = 0
        for t in tasks:
            if tok is None: continue
            ids = tok(t["prompt"], return_tensors="pt").to(device)
            with torch.no_grad():
                gen = model.generate(**ids, max_new_tokens=64, do_sample=False)
            text = tok.decode(gen[0][ids["input_ids"].shape[1]:], skip_special_tokens=True)
            if str(t.get("expected","")).lower() in text.lower(): correct += 1
        results["suites"][f.stem] = {"n": len(tasks), "exact_or_contains_accuracy": correct/max(1,len(tasks)) if tok else None,
                                    "note": "requires tokenizer in checkpoint" if tok is None else "greedy decoding"}
    out = pathlib.Path(f"models/{args.model_id}/eval_results.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"model_id": args.model_id, "status": "evaluated", "results": results}, indent=2))
    print(f"[eval] wrote {out}: {json.dumps(results)[:500]}")

if __name__ == "__main__":
    main()
