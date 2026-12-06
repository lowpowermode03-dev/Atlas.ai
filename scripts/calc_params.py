#!/usr/bin/env python3
"""Compute exact parameter counts for Atlas architecture configs.

Formula (Llama-style decoder, SwiGLU MLP, RMSNorm, no biases, untied lm_head):
  embed      = vocab * hidden
  per layer  = attn_q + attn_k + attn_v + attn_o + 3*hidden*ffn + 2*hidden
  attn_q/o   = hidden * (n_head*head_dim) ; attn_k/v = hidden * (n_kv*head_dim)
  total      = embed + layers*per_layer + hidden(final norm) + vocab*hidden(lm_head)
Vision towers (multimodal configs) are counted separately in `vision_params`.
This is the single source of truth used by models/registry.json generation
and by tests. Run: python3 scripts/calc_params.py [--check]
"""
import json, sys, pathlib

def count(cfg):
    h = cfg["hidden_size"]; L = cfg["num_layers"]; V = cfg["vocab_size"]
    hd = cfg.get("head_dim", h // cfg["num_heads"])
    q = h * cfg["num_heads"] * hd
    kv = h * cfg["num_kv_heads"] * hd
    attn = q + 2 * kv + q
    mlp = 3 * h * cfg["intermediate_size"]
    per_layer = attn + mlp + 2 * h
    embed = V * h
    lm_head = 0 if cfg.get("tie_embeddings") else V * h
    total = embed + L * per_layer + h + lm_head
    return {"embed": embed, "per_layer": per_layer, "attn_per_layer": attn,
            "mlp_per_layer": mlp, "lm_head": lm_head,
            "language_params": total,
            "vision_params": cfg.get("vision_params", 0),
            "total_params": total + cfg.get("vision_params", 0)}

# --- Search a Codex config landing as close as possible to exactly 10B ---
def search_codex(target=10_000_000_000):
    best = None
    for h, heads, kv, ffn in [(4096,32,8,11008),(4096,32,32,11008),(3584,28,8,9728),
                              (4096,32,8,14336),(4608,36,8,12288),(4096,32,16,11008)]:
        for vocab in [32000, 50304, 50257, 49152, 64000, 32768]:
            for L in range(30, 65):
                cfg = {"hidden_size":h,"num_layers":L,"vocab_size":vocab,"num_heads":heads,
                       "num_kv_heads":kv,"intermediate_size":ffn,"tie_embeddings":False}
                n = count(cfg)["total_params"]
                err = abs(n-target)
                if best is None or err < best[0]:
                    best = (err, cfg, n)
    return best

if __name__ == "__main__":
    root = pathlib.Path(__file__).resolve().parent.parent
    reg_path = root / "models" / "registry.json"
    if "--search-codex" in sys.argv:
        err, cfg, n = search_codex()
        print(f"best err={err} ({err/1e9:.4f}B off) params={n} cfg={cfg}")
        sys.exit(0)
    reg = json.loads(reg_path.read_text())
    ok = True
    for m in reg["models"]:
        c = count(m["architecture"])
        claimed = m["architecture"].get("_claimed_total")
        print(f"{m['id']:16s} computed={c['total_params']:>13,} "
              f"({c['total_params']/1e9:.3f}B) lang={c['language_params']:,} vision={c['vision_params']:,}")
        if claimed and claimed != c["total_params"]:
            print(f"  !! registry claimed {claimed:,} != computed"); ok = False
        m["computed_params"] = c
    codex = next(m for m in reg["models"] if m["id"] == "atlas-codex")
    err = abs(codex["computed_params"]["total_params"] - 10_000_000_000)
    print(f"\nCodex distance from 10,000,000,000: {err:,} ({err/10_000_000_000*100:.3f}%)")
    if err / 10_000_000_000 > 0.01:
        print("FAIL: Codex must be within 1% of 10B target"); ok = False
    ids = [m["id"] for m in reg["models"]]
    if len(set(ids)) != len(ids): print("FAIL duplicate ids"); ok = False
    archs = [json.dumps(m["architecture"], sort_keys=True) for m in reg["models"]]
    if len(set(archs)) != len(archs): print("FAIL duplicate architectures (renamed checkpoint)"); ok = False
    print("CHECK", "PASS" if ok else "FAIL")
    sys.exit(0 if ok else 1)
