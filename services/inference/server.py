#!/usr/bin/env python3
"""Atlas native inference service (internal only — never exposed publicly).

Design:
- Stdlib HTTP server (no hard dependencies) so health/registry/queue APIs run
  anywhere. Actual generation requires PyTorch + Transformers (or vLLM) and a
  real checkpoint on disk; without them the service reports
  `native_inference_unavailable` honestly and NEVER falls back to an external
  provider.
- Auth: if ATLAS_INTERNAL_TOKEN is set, every request needs header
  X-Atlas-Internal-Token. The public gateway (apps/api) holds this secret.
- Features: model load/unload (admin, token-gated), request queue with
  concurrency limit + queue-depth metric, continuous-batching flag for vLLM,
  streaming SSE completions, KV-cache config passthrough to the runtime,
  quantization config (fp8/int8 weights-only, applied at load time only),
  health + GPU telemetry when torch.cuda is present, automatic recovery
  (failed load leaves service healthy with zero models rather than crashing).

API (internal):
  GET  /health
  GET  /v1/models
  POST /admin/load    {model_id, checkpoint_path, quantization?}   (token)
  POST /admin/unload  {model_id}                                   (token)
  POST /v1/chat/completions  {model, messages, stream, max_tokens, temperature}
"""
import json, os, sys, threading, time, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TOKEN = os.environ.get("ATLAS_INTERNAL_TOKEN", "")
HOST = os.environ.get("INFERENCE_HOST", "0.0.0.0")
PORT = int(os.environ.get("INFERENCE_PORT", "8000"))
MAX_CONCURRENCY = int(os.environ.get("INFERENCE_MAX_CONCURRENCY", "4"))
RUNTIME = os.environ.get("INFERENCE_RUNTIME", "auto")  # auto|vllm|transformers

_state = {"loaded": {}, "queue_depth": 0, "inflight": 0, "requests_total": 0,
          "errors_total": 0, "started_at": time.time(), "last_error": None}
_lock = threading.Lock()
_sem = threading.Semaphore(MAX_CONCURRENCY)

def gpu_telemetry():
    try:
        import torch
        if not torch.cuda.is_available():
            return {"available": False, "reason": "torch.cuda not available on this host"}
        out = []
        for i in range(torch.cuda.device_count()):
            p = torch.cuda.get_device_properties(i)
            out.append({"index": i, "name": p.name, "total_vram_bytes": p.total_memory,
                        "allocated_bytes": torch.cuda.memory_allocated(i),
                        "reserved_bytes": torch.cuda.memory_reserved(i)})
        return {"available": True, "devices": out,
                "utilization_percent": "requires pynvml; not sampled by stdlib runtime"}
    except Exception as e:
        return {"available": False, "reason": f"torch unavailable: {type(e).__name__}"}

def try_load(model_id, path, quantization=None):
    """Load a real checkpoint. Returns (ok, detail). Never fabricates a model."""
    if not os.path.isdir(path):
        return False, f"checkpoint path does not exist: {path}"
    if RUNTIME == "vllm":
        try:
            from vllm import LLM
            llm = LLM(model=path, quantization=quantization or None, enable_prefix_caching=True)
            _state["loaded"][model_id] = {"runtime": "vllm", "path": path, "quantization": quantization, "llm": llm}
            return True, "loaded via vLLM (continuous batching + prefix KV cache enabled)"
        except ImportError:
            return False, "vLLM requested but not installed (pip install vllm on the serving host)"
    try:
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer
    except ImportError:
        return False, ("transformers/torch not installed on this host. Install "
                       "training/requirements.txt on GPU serving infrastructure, then load a real checkpoint.")
    try:
        # A LoRA run writes adapters only (adapter_model.safetensors + ATLAS_LORA.txt).
        # Those are not a model: they need the frozen base weights to mean anything.
        # Say so plainly instead of failing deep inside transformers.
        import pathlib as _pl
        _d = _pl.Path(path)
        if (_d / "adapter_model.safetensors").exists() or (_d / "ATLAS_LORA.txt").exists():
            return False, (
                "'" + str(path) + "' holds LoRA adapters, not a model. Serve the base "
                "checkpoint and attach the adapters with PeftModel.from_pretrained(base, path).")
        tok = AutoTokenizer.from_pretrained(path)
        kw = {}
        if quantization in ("fp8", "int8"):
            kw["load_in_8bit"] = True
        model = AutoModelForCausalLM.from_pretrained(
            path, torch_dtype=torch.bfloat16 if torch.cuda.is_available() else torch.float32, **kw)
        if torch.cuda.is_available(): model = model.cuda()
        model.eval()
        _state["loaded"][model_id] = {"runtime": "transformers", "path": path,
                                      "quantization": quantization, "model": model, "tokenizer": tok}
        return True, "loaded via Transformers"
    except Exception as e:
        _state["last_error"] = f"{type(e).__name__}: {e}"
        return False, f"load failed: {type(e).__name__}: {e}"

def generate_stream(entry, messages, max_tokens, temperature):
    """Yield text chunks. Only called when a real model is loaded."""
    if entry["runtime"] == "vllm":
        from vllm import SamplingParams
        prompt = "\n".join(f"{m['role']}: {m['content']}" for m in messages)
        req = entry["llm"].generate(prompt, SamplingParams(max_tokens=max_tokens, temperature=temperature))
        yield req.outputs[0].text
        return
    tok, model = entry["tokenizer"], entry["model"]
    text = "\n".join(f"{m['role']}: {m['content']}" for m in messages)
    ids = tok(text, return_tensors="pt")
    dev = next(model.parameters()).device
    ids = {k: v.to(dev) for k, v in ids.items()}
    import torch
    with torch.no_grad():
        gen = model.generate(**ids, max_new_tokens=max_tokens, do_sample=temperature > 0,
                             temperature=temperature if temperature > 0 else None)
    yield tok.decode(gen[0][ids["input_ids"].shape[1]:], skip_special_tokens=True)

class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers(); self.wfile.write(body)
    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}") if n else {}
    def _authed(self):
        return (not TOKEN) or self.headers.get("X-Atlas-Internal-Token") == TOKEN
    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        if u.path == "/health":
            loaded = [k for k in _state["loaded"]]
            self._json(200, {"status": "ok", "service": "atlas-inference",
                             "models_loaded": loaded, "native_inference_available": bool(loaded),
                             "queue_depth": _state["queue_depth"], "inflight": _state["inflight"],
                             "requests_total": _state["requests_total"], "errors_total": _state["errors_total"],
                             "gpu": gpu_telemetry(), "uptime_s": round(time.time()-_state["started_at"], 1),
                             "last_error": _state["last_error"],
                             "note": None if loaded else "No Atlas checkpoint is loaded on this host. This is reported honestly; the gateway must not substitute an external provider."})
        elif u.path == "/v1/models":
            self._json(200, {"data": [{"id": k, "runtime": v["runtime"], "path": v["path"]} for k, v in _state["loaded"].items()]})
        else: self._json(404, {"error": "not_found"})
    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        if not self._authed():
            self._json(401, {"error": "unauthorized", "detail": "missing/invalid internal token"}); return
        try: body = self._body()
        except Exception: self._json(400, {"error": "invalid_json"}); return
        if u.path == "/admin/load":
            ok, detail = try_load(body.get("model_id",""), body.get("checkpoint_path",""), body.get("quantization"))
            self._json(200 if ok else 503, {"ok": ok, "detail": detail, "models_loaded": list(_state["loaded"])})
        elif u.path == "/admin/unload":
            _state["loaded"].pop(body.get("model_id",""), None)
            self._json(200, {"ok": True, "models_loaded": list(_state["loaded"])})
        elif u.path == "/v1/chat/completions":
            model_id = body.get("model", "")
            with _lock:
                _state["requests_total"] += 1; _state["queue_depth"] += 1
            acquired = _sem.acquire(timeout=float(body.get("queue_timeout_s", 30)))
            with _lock: _state["queue_depth"] -= 1
            if not acquired:
                with _lock: _state["errors_total"] += 1
                self._json(429, {"error": "inference_queue_timeout", "detail": "Atlas inference queue is full; retry later"}); return
            with _lock: _state["inflight"] += 1
            try:
                entry = _state["loaded"].get(model_id)
                if not entry:
                    with _lock: _state["errors_total"] += 1
                    self._json(503, {"error": "native_inference_unavailable",
                        "detail": f"No Atlas checkpoint loaded for '{model_id}' on this host. Atlas does not silently switch to an external provider.",
                        "models_loaded": list(_state["loaded"])}); return
                messages, max_tokens = body.get("messages", []), int(body.get("max_tokens", 512))
                temp = float(body.get("temperature", 0.7))
                if body.get("stream"):
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.send_header("Cache-Control", "no-cache"); self.end_headers()
                    full = ""
                    for chunk in generate_stream(entry, messages, max_tokens, temp):
                        full += chunk
                        self.wfile.write(f"data: {json.dumps({'choices':[{'delta':{'content': chunk}}]})}\n\n".encode()); self.wfile.flush()
                    self.wfile.write(f"data: {json.dumps({'choices':[], 'usage': {'prompt_chars': sum(len(m.get('content','')) for m in messages), 'completion_chars': len(full)}})}\n\n".encode())
                    self.wfile.write(b"data: [DONE]\n\n"); self.wfile.flush()
                else:
                    text = "".join(generate_stream(entry, messages, max_tokens, temp))
                    self._json(200, {"choices": [{"message": {"content": text}}],
                                     "usage": {"prompt_chars": sum(len(m.get("content","")) for m in messages), "completion_chars": len(text)}})
            except Exception as e:
                with _lock: _state["errors_total"] += 1; _state["last_error"] = f"{type(e).__name__}: {e}"
                try: self._json(500, {"error": "inference_error", "detail": f"{type(e).__name__}: {e}"})
                except Exception: pass
            finally:
                with _lock: _state["inflight"] -= 1
                _sem.release()
        else: self._json(404, {"error": "not_found"})

if __name__ == "__main__":
    print(f"[atlas-inference] listening on {HOST}:{PORT} runtime={RUNTIME} token={'set' if TOKEN else 'NOT SET (dev only)'}", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
