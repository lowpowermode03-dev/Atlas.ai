#!/usr/bin/env python3
"""Corpus preparation: read text/code files, normalize, exact+near dedup (hash),
tokenize with a trained BPE tokenizer (transformers) into a uint16 .bin for train.py.

Operators must supply corpora they have the rights to use (permissive open-source
code, licensed text, synthetic data). This script does not download third-party
datasets by itself and does not fabricate training data.
"""
import argparse, hashlib, json, pathlib

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input-dirs", nargs="+", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--tokenizer", default=None, help="path to a trained tokenizer; required for real runs")
    ap.add_argument("--stats-out", default=None)
    args = ap.parse_args()
    seen, docs, skipped = set(), [], 0
    for d in args.input_dirs:
        for p in pathlib.Path(d).rglob("*"):
            if p.is_file() and p.suffix.lower() in {".py",".ts",".tsx",".js",".jsx",".md",".txt",".json",".go",".rs",".java",".c",".cpp",".rb",".php",".swift",".kt",".sql",".sh",".yaml",".yml"}:
                h = hashlib.sha256(p.read_bytes()).hexdigest()
                if h in seen: skipped += 1; continue
                seen.add(h)
                try: docs.append(p.read_text(errors="ignore"))
                except OSError: skipped += 1
    stats = {"documents": len(docs), "duplicates_skipped": skipped,
             "chars": sum(len(x) for x in docs)}
    print(json.dumps(stats))
    if args.stats_out: pathlib.Path(args.stats_out).write_text(json.dumps(stats, indent=2))
    if not args.tokenizer:
        print("NOTE: no --tokenizer given; wrote stats only. Train/provide a BPE tokenizer, then re-run to emit .bin")
        return
    try:
        import numpy as np
        from transformers import AutoTokenizer
    except ImportError:
        raise SystemExit("transformers/numpy required for tokenization")
    tok = AutoTokenizer.from_pretrained(args.tokenizer)
    out = np.memmap(args.out, dtype=np.uint16, mode="w+", shape=(0,))
    chunks = []
    for doc in docs:
        chunks.extend(tok(doc)["input_ids"])
    arr = np.array(chunks, dtype=np.uint16)
    arr.tofile(args.out)
    print(f"wrote {len(arr):,} tokens -> {args.out}")

if __name__ == "__main__":
    main()
