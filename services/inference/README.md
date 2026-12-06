# Atlas Inference Service (internal only)

Atlas-operated model serving. This service must **never** be exposed directly
to public users — all traffic goes through the authenticated gateway in
`apps/api`, which enforces tenant isolation, per-tier usage limits, and
model allowlists, and holds `ATLAS_INTERNAL_TOKEN`.

## Run (development, no weights)
```bash
python3 services/inference/server.py   # health + honest unavailable state
curl localhost:8000/health
```

## Run (production GPU host)
```bash
pip install -r training/requirements.txt   # + vllm for the preferred runtime
ATLAS_INTERNAL_TOKEN=... INFERENCE_RUNTIME=vllm python3 services/inference/server.py
# then load a real, evaluated checkpoint through the gateway/admin:
# POST /admin/load {"model_id":"atlas-codex","checkpoint_path":"/srv/atlas/checkpoints/codex-10b-v1","quantization":"fp8"}
```

## Behavior contract
- No checkpoint loaded → `503 native_inference_unavailable`. The gateway surfaces
  this verbatim. **No external provider fallback, ever.**
- Queue: bounded concurrency (`INFERENCE_MAX_CONCURRENCY`), queue-depth metric
  in `/health`, `429` on queue timeout.
- vLLM path enables continuous batching + prefix KV caching; Transformers path
  is the correctness fallback.
- Quantization (`fp8`/`int8` weights-only) is applied at load time only, after evaluation.
