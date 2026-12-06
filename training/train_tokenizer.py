#!/usr/bin/env python3
"""Train the byte-level BPE tokenizer that prepare_data.py and train.py require.

Nothing in this repo could produce a tokenizer before this script existed, which
made every "real run" instruction unusable. A tokenizer is a hard dependency:
prepare_data.py tokenizes with it, and a checkpoint cannot be served without it
sitting next to the weights.

Byte-level BPE means every byte is representable, so there is no UNK token and no
input can be silently dropped. The ByteLevel decoder is mandatory -- without it,
space/newline markers (Ġ / Ċ) leak into generated text.

Example:
  python3 training/train_tokenizer.py --input-dirs data/train --out models/tokenizers/atlas-32k --vocab-size 32000
"""
import argparse, pathlib, sys

TEXT_SUFFIXES = {".py", ".ts", ".tsx", ".js", ".jsx", ".md", ".txt", ".json", ".go",
                 ".rs", ".java", ".c", ".cpp", ".h", ".rb", ".php", ".swift", ".kt",
                 ".sql", ".sh", ".yaml", ".yml", ".toml", ".html", ".css"}


def iter_documents(dirs):
    for d in dirs:
        root = pathlib.Path(d)
        if not root.is_dir():
            print(f"[tokenizer] WARNING: {d} is not a directory, skipping", file=sys.stderr)
            continue
        for p in sorted(root.rglob("*")):
            if p.is_file() and p.suffix.lower() in TEXT_SUFFIXES:
                try:
                    yield p.read_text(encoding="utf-8", errors="ignore")
                except OSError:
                    continue


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input-dirs", nargs="+", required=True, help="directories of text/code to train on")
    ap.add_argument("--out", required=True, help="output directory for the tokenizer")
    ap.add_argument("--vocab-size", type=int, default=32000)
    ap.add_argument("--min-frequency", type=int, default=2)
    args = ap.parse_args()

    try:
        from tokenizers import Tokenizer, models, trainers, pre_tokenizers, decoders, processors
        from transformers import PreTrainedTokenizerFast
    except ImportError:
        print("ERROR: tokenizers and transformers are required. "
              "pip install -r training/requirements.txt", file=sys.stderr)
        sys.exit(2)

    docs = iter_documents(args.input_dirs)
    tok = Tokenizer(models.BPE(unk_token=None))
    tok.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
    tok.decoder = decoders.ByteLevel()          # required, or Ġ/Ċ leak into output
    tok.post_processor = processors.ByteLevel(trim_offsets=False)

    trainer = trainers.BpeTrainer(
        vocab_size=args.vocab_size,
        min_frequency=args.min_frequency,
        # No pad/unk needed: byte-level covers all input. Keeping BOS/EOS lets
        # the model learn document boundaries if you choose to add them.
        special_tokens=["<|endoftext|>"],
        initial_alphabet=pre_tokenizers.ByteLevel.alphabet(),
        show_progress=True,
    )
    # reset=False would break the alphabet; the iterator is consumed once here.
    tok.train_from_iterator(docs, trainer=trainer)

    out = pathlib.Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    fast = PreTrainedTokenizerFast(
        tokenizer_object=tok,
        bos_token="<|endoftext|>",
        eos_token="<|endoftext|>",
        unk_token=None,
        model_max_length=int(args.vocab_size),  # overwritten by caller's config if needed
    )
    fast.save_pretrained(out)

    actual = fast.vocab_size
    print(f"[tokenizer] trained: vocab_size={actual} -> {out}")
    if actual != args.vocab_size:
        print(f"[tokenizer] NOTE: requested {args.vocab_size} but the corpus only produced {actual}. "
              f"The model config's vocab_size must be set to {actual} or training will crash. "
              f"Supply a larger corpus or lower --vocab-size.")
    sample = "def add(a, b):\n    return a + b\n"
    ids = fast(sample)["input_ids"]
    print(f"[tokenizer] round-trip check: {len(ids)} tokens")
    print(f"[tokenizer] decoded: {fast.decode(ids)!r}")
    if "\u0120" in fast.decode(ids) or "\u010a" in fast.decode(ids):
        print("[tokenizer] ERROR: byte-level markers leaked through the decoder.", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
