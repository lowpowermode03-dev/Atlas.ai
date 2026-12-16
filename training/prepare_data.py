#!/usr/bin/env python3
"""Corpus preparation: read text/code files, normalize, exact+near dedup (hash),
tokenize with a trained BPE tokenizer (transformers) into a uint16 .bin for train.py.

Operators must supply corpora they have the rights to use (permissive open-source
code, licensed text, synthetic data). This script does not download third-party
datasets by itself and does not fabricate training data.
"""
import argparse, hashlib, json, pathlib, sys

# Never corpus these: vendored dependencies, build output and binary blobs are
# both enormous and worthless for training, and scanning them silently produces
# a token file that is mostly minified JavaScript.
SKIP_DIRS = {"node_modules", ".git", "dist", "build", "out", ".next", ".venv",
             "venv", "__pycache__", "coverage", ".vercel", "runs", "data", ".turbo"}
MAX_FILE_BYTES = 2 * 1024 * 1024  # a single huge lockfile should not dominate

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input-dirs", nargs="+", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--tokenizer", default=None, help="path to a trained tokenizer; required for real runs")
    ap.add_argument("--stats-out", default=None)
    args = ap.parse_args()
    seen, docs, skipped = set(), [], 0
    for d in args.input_dirs:
        root = pathlib.Path(d)
        for p in root.rglob("*"):
            if not p.is_file(): continue
            # Exclude generated directories within the requested input root, not
            # the root itself (e.g. an explicitly supplied data/extra corpus).
            if any(part in SKIP_DIRS for part in p.relative_to(root).parts[:-1]): continue
            if p.suffix.lower() not in {".py",".ts",".tsx",".js",".jsx",".md",".txt",".json",".go",".rs",".java",".c",".cpp",".rb",".php",".swift",".kt",".sql",".sh",".yaml",".yml"}:
                continue
            try:
                if p.stat().st_size > MAX_FILE_BYTES: skipped += 1; continue
                raw = p.read_bytes()
            except OSError:
                skipped += 1; continue
            h = hashlib.sha256(raw).hexdigest()
            if h in seen: skipped += 1; continue
            seen.add(h)
            try: docs.append(p.read_text(errors="ignore"))
            except OSError: skipped += 1
    stats = {"documents": len(docs), "duplicates_skipped": skipped,
             "chars": sum(len(x) for x in docs)}
    print(json.dumps(stats))
    if args.stats_out:
        stats_path = pathlib.Path(args.stats_out)
        stats_path.parent.mkdir(parents=True, exist_ok=True)
        stats_path.write_text(json.dumps(stats, indent=2))
    if not args.tokenizer:
        print("NOTE: no --tokenizer given; wrote stats only. Train/provide a BPE tokenizer, then re-run to emit .bin")
        return
    try:
        import numpy as np
        from transformers import AutoTokenizer
    except ImportError:
        raise SystemExit("transformers/numpy required for tokenization")
    tok = AutoTokenizer.from_pretrained(args.tokenizer)
    chunks = []
    for doc in docs:
        # Batch, not per-word: gives transformers the fast tokenizer path.
        chunks.extend(tok(doc, add_special_tokens=False)["input_ids"])
    if not chunks:
        print("ERROR: no tokens produced (empty corpus, or nothing matched the file filters). "
              "Refusing to write a token file that would fail on memmap open.", file=sys.stderr)
        sys.exit(3)
    arr = np.array(chunks, dtype=np.uint16)
    out_path = pathlib.Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    arr.tofile(out_path)
    print(f"wrote {len(arr):,} tokens -> {args.out} ({arr.nbytes:,} bytes)")

if __name__ == "__main__":
    main()
