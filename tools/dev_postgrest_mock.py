#!/usr/bin/env python3
"""DEV-ONLY mock of the Supabase PostgREST surface, backed by SQLite.

Why this exists: the sandboxed development environment cannot open outbound
connections to Supabase, so the API gateway cannot be integration-tested
against the live database. This harness implements the exact subset of the
PostgREST contract that apps/api's data layer uses, so the full stack
(auth -> conversations -> streaming -> limits -> admin aggregation) can be
exercised for real against a database, end to end.

This is NOT part of the product and must never be used in production. The
schema below mirrors infra/supabase/migrations/*.sql; production uses real
PostgreSQL (via Supabase) with the service-role key.

Run:  python3 tools/dev_postgrest_mock.py --port 54321 --db /tmp/atlas-dev.db
"""
from __future__ import annotations
import argparse, json, os, re, sqlite3, uuid, time, threading, traceback
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs, unquote

SCHEMA = {
    "profiles": """create table if not exists profiles (
        id text primary key, email text unique not null, display_name text default '',
        role text not null default 'user', tier text not null default 'free',
        custom_instructions text default '', email_verified integer not null default 0,
        created_at text not null)""",
    "app_credentials": """create table if not exists app_credentials (
        user_id text primary key, password_hash text not null, created_at text not null)""",
    "tiers": "create table if not exists tiers (id text primary key, limits text not null)",
    "conversations": """create table if not exists conversations (
        id text primary key, user_id text not null, title text not null default 'New conversation',
        model_id text not null default 'atlas-5.0', created_at text not null, updated_at text not null)""",
    "messages": """create table if not exists messages (
        id text primary key, conversation_id text not null, user_id text not null,
        role text not null, content text not null, model_id text,
        tokens_in integer, tokens_out integer, created_at text not null)""",
    "usage_events": """create table if not exists usage_events (
        id text primary key, user_id text, model_id text, kind text not null default 'chat',
        tokens_in integer default 0, tokens_out integer default 0, agent_seconds real default 0,
        repo_ops integer default 0, storage_bytes integer default 0, latency_ms integer,
        status text not null default 'ok', error text, created_at text not null)""",
    "projects": """create table if not exists projects (
        id text primary key, user_id text not null, name text not null, description text default '',
        created_at text not null)""",
    "project_files": """create table if not exists project_files (
        id text primary key, project_id text not null, user_id text not null, path text not null,
        content text not null default '', updated_at text not null, unique(project_id, path))""",
    "agent_sessions": """create table if not exists agent_sessions (
        id text primary key, user_id text not null, project_id text, mode text not null,
        status text not null default 'running', plan text, log text default '[]', created_at text not null)""",
    "integrations": """create table if not exists integrations (
        id text primary key, user_id text not null, provider text not null,
        status text not null default 'connected', credentials text not null default '{}',
        metadata text not null default '{}', created_at text not null, unique(user_id, provider))""",
    "deployments": """create table if not exists deployments (
        id text primary key, user_id text not null, provider text not null, project_ref text,
        external_id text, status text not null default 'unknown', url text, created_at text not null)""",
    "model_settings": "create table if not exists model_settings (model_id text primary key, enabled integer not null default 1, updated_at text)",
    "error_log": """create table if not exists error_log (
        id text primary key, user_id text, route text, message text, created_at text not null)""",
    "email_verification_tokens": """create table if not exists email_verification_tokens (
        id text primary key, user_id text not null, token_hash text not null,
        expires_at text not null, used_at text, created_at text not null)""",
    "password_reset_tokens": """create table if not exists password_reset_tokens (
        id text primary key, user_id text not null, token_hash text not null,
        expires_at text not null, used_at text, created_at text not null)""",
    "releases": """create table if not exists releases (
        id text primary key, title text not null, notes text not null default '', model_id text,
        published_by text, published_at text not null)""",
}

JSON_COLS = {"limits", "credentials", "metadata", "plan", "log"}
BOOL_COLS = {"enabled", "email_verified"}
TIERS = {
    "free": {"messages_per_day": 50, "input_tokens_per_day": 50000, "output_tokens_per_day": 20000,
             "agent_minutes_per_day": 10, "repo_ops_per_day": 100, "storage_mb": 100, "concurrent_tasks": 1},
    "plus": {"messages_per_day": 500, "input_tokens_per_day": 500000, "output_tokens_per_day": 200000,
             "agent_minutes_per_day": 120, "repo_ops_per_day": 1000, "storage_mb": 1024, "concurrent_tasks": 3},
    "pro": {"messages_per_day": 2500, "input_tokens_per_day": 2500000, "output_tokens_per_day": 1000000,
            "agent_minutes_per_day": 600, "repo_ops_per_day": 5000, "storage_mb": 10240, "concurrent_tasks": 8},
    "enterprise": {"messages_per_day": 100000, "input_tokens_per_day": 100000000, "output_tokens_per_day": 40000000,
                   "agent_minutes_per_day": 10000, "repo_ops_per_day": 100000, "storage_mb": 102400, "concurrent_tasks": 64},
}

now = lambda: datetime.now(timezone.utc).isoformat()

def enc(col, v):
    if col in JSON_COLS and not isinstance(v, str):
        return json.dumps(v)
    if col in BOOL_COLS and isinstance(v, bool):
        return int(v)
    return v

def dec_row(row: sqlite3.Row) -> dict:
    out = {}
    for k in row.keys():
        v = row[k]
        if k in JSON_COLS and isinstance(v, str):
            try: v = json.loads(v)
            except Exception: v = {}
        if k in BOOL_COLS and v is not None:
            v = bool(v)
        out[k] = v
    return out

OPS = {"eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "is", "in"}

class Store:
    def __init__(self, path):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.lock = threading.RLock()
        for ddl in SCHEMA.values(): self.db.execute(ddl)
        for tid, limits in TIERS.items():
            self.db.execute("insert or ignore into tiers(id, limits) values (?,?)", (tid, json.dumps(limits)))
        self.db.commit()

    def table(self, name: str):
        if name not in SCHEMA: raise KeyError(name)
        return name

    def select(self, table, params):
      with self.lock:
        cols = params.get("select", ["*"])[0]
        sql = f"select * from {table}"
        where, args = build_where(params)
        if where: sql += " where " + where
        ob = params.get("order")
        if ob:
            clauses = []
            for part in ob[0].split(","):
                toks = part.strip().split(".")
                col = toks[0]
                direction = "desc" if "desc" in toks[1:] else "asc"
                clauses.append(f"{col} {direction}")
            sql += " order by " + ", ".join(clauses)
        lim = params.get("limit")
        if lim: sql += f" limit {int(lim[0])}"
        rows = [dec_row(r) for r in self.db.execute(sql, args).fetchall()]
        if cols != "*":
            keep = [c.strip() for c in cols.split(",")]
            rows = [{k: r.get(k) for k in keep} for r in rows]
        return rows

    def insert(self, table, payload, upsert=False, conflict=None):
      with self.lock:
        payload = payload if isinstance(payload, list) else [payload]
        meta = {r[1]: {"notnull": r[3], "default": r[4], "pk": r[5]} for r in
                self.db.execute(f"pragma table_info({table})").fetchall()}
        created_ids = []
        for item in payload:
            item = dict(item)
            # Emulate column defaults: surrogate id, timestamps, and NOT NULL
            # columns without a default (Postgres DDL supplies these defaults).
            if "id" in meta and "id" not in item:
                item["id"] = str(uuid.uuid4())
            for ts in ("created_at", "updated_at", "published_at", "published_date"):
                if ts in meta and ts not in item and not meta[ts]["default"]:
                    item[ts] = now()
            for col, m in meta.items():
                if m["notnull"] and m["default"] is None and not m["pk"] and col not in item:
                    item[col] = 0 if "int" in col or col in BOOL_COLS else ""
            cols = list(item.keys())
            vals = [enc(c, item[c]) for c in cols]
            ph = ",".join("?" * len(cols))
            if upsert and conflict:
                updates = ",".join(f"{c}=excluded.{c}" for c in cols if c != conflict)
                sql = (f"insert into {table} ({','.join(cols)}) values ({ph}) "
                       f"on conflict({conflict}) do update set {updates}")
            elif upsert:
                sql = f"insert or replace into {table} ({','.join(cols)}) values ({ph})"
            else:
                sql = f"insert into {table} ({','.join(cols)}) values ({ph})"
            self.db.execute(sql, vals)
            created_ids.append(item.get("id"))
        self.db.commit()
        rows = []
        for i in created_ids:
            if i is None:
                continue
            r = self.db.execute(f"select * from {table} where id=?", (i,)).fetchone()
            if r:
                rows.append(dec_row(r))
        return rows

    def update(self, table, payload, params):
      with self.lock:
        where, args = build_where(params)
        cols = list(payload.keys())
        sets = ",".join(f"{c}=?" for c in cols)
        vals = [enc(c, payload[c]) for c in cols] + args
        self.db.execute(f"update {table} set {sets}" + (f" where {where}" if where else ""), vals)
        self.db.commit()
        return self.select(table, params)

    def delete(self, table, params):
      with self.lock:
        where, args = build_where(params)
        self.db.execute(f"delete from {table}" + (f" where {where}" if where else ""), args)
        self.db.commit()
        return []

def build_where(params):
    clauses, args = [], []
    for key, values in params.items():
        if key in ("select", "order", "limit", "offset", "on_conflict", "columns", "apikey"): continue
        for v in values:
            m = re.match(r"^(not\.)?([a-z]+)\.(.*)$", v, re.S)
            if not m: continue
            neg, op, raw = m.groups()
            if op not in OPS: continue
            if op == "is":
                if raw.lower() == "null": clauses.append(f"{key} is {'not ' if neg else ''}null")
                elif raw.lower() in ("true", "false"): clauses.append(f"{key} = {1 if raw.lower()=='true' else 0}")
                continue
            if op == "in":
                items = [x.strip().strip('"') for x in raw.strip("()").split(",")]
                clauses.append(f"{key} {'not in' if neg else 'in'} ({','.join('?'*len(items))})")
                args.extend(items); continue
            sqlop = {"eq":"=","neq":"!=","gt":">","gte":">=","lt":"<","lte":"<=","like":"like","ilike":"like"}[op]
            if neg: sqlop = "not " + sqlop if sqlop in ("like",) else sqlop.replace("=","!=",1) if sqlop=="=" else sqlop
            if op == "ilike": clauses.append(f"lower({key}) like lower(?)")
            else: clauses.append(f"{key} {sqlop} ?")
            args.append(raw.strip('"'))
    return " and ".join(clauses), args

store: Store | None = None

class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def _dbg(self):
        if os.environ.get("MOCK_DEBUG"): print(f"[mock] {self.command} {self.path}", flush=True)
    def _send(self, code, obj, headers=None):
        body = b"" if obj is None else json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        if isinstance(obj, list):
            self.send_header("Content-Range", f"0-{max(0, len(obj) - 1)}/{len(obj)}")
        else:
            self.send_header("Content-Range", "*/1")
        self.send_header("Content-Length", str(len(body)))
        for k, v in (headers or {}).items(): self.send_header(k, v)
        self.end_headers()
        if body: self.wfile.write(body)
    def _path(self):
        u = urlparse(self.path)
        parts = u.path.strip("/").split("/")
        if parts and parts[0] == "rest": parts = parts[1:]
        if parts and parts[0] == "v1": parts = parts[1:]
        return (parts[0] if parts else None), parse_qs(u.query, keep_blank_values=True), u
    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n) if n else b""
        if not raw: return None
        try: return json.loads(raw)
        except Exception: return raw.decode("utf-8", "replace")
    def _is_head(self): return self.command == "HEAD"
    def do_HEAD(self): self.do_GET()
    def do_GET(self):
        self._dbg()
        table, params, _ = self._path()
        try:
            rows = store.select(store.table(table), params)
        except KeyError:
            return self._send(404, {"message": f"relation \"public.{table}\" does not exist"})
        accept = self.headers.get("accept") or ""
        if "vnd.pgrst.object" in accept:
            if len(rows) != 1:
                return self._send(406, {"code": "PGRST116", "message": "JSON object requested, multiple (or no) rows returned",
                                        "details": f"Results contain {len(rows)} rows"})
            return self._send(200, rows[0])
        if self._is_head():
            # PostgREST returns the exact count in Content-Range for HEAD requests.
            body = b""
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Range", f"0-{max(0, len(rows) - 1)}/{len(rows)}" if rows else "*/0")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        return self._send(200, rows)
    def do_POST(self):
        self._dbg()
        table, params, _ = self._path()
        body = self._body()
        try: store.table(table)
        except KeyError: return self._send(404, {"message": f"relation \"public.{table}\" does not exist"})
        prefer = self.headers.get("prefer") or ""
        want_obj = "vnd.pgrst.object" in (self.headers.get("accept") or "")
        upsert = "resolution=merge-duplicates" in prefer
        conflict = params.get("on_conflict", [None])[0]
        try:
            rows = store.insert(table, body, upsert=upsert, conflict=conflict)
        except sqlite3.IntegrityError as e:
            return self._send(409, {"code": "23505", "message": f"duplicate key value violates unique constraint ({e})"})
        if rows and want_obj:
            return self._send(201, rows[0] if len(rows) == 1 else {"code": "PGRST116", "message": "multiple rows"})
        return self._send(201, rows)
    def do_PATCH(self):
        self._dbg()
        table, params, _ = self._path()
        body = self._body()
        want_obj = "vnd.pgrst.object" in (self.headers.get("accept") or "")
        rows = store.update(table, body, params)
        if want_obj:
            if len(rows) != 1: return self._send(406, {"code": "PGRST116", "message": "JSON object requested, multiple (or no) rows returned"})
            return self._send(200, rows[0])
        return self._send(200, rows)
    def do_DELETE(self):
        self._dbg()
        table, params, _ = self._path()
        store.delete(table, params)
        return self._send(204, None)

def run_server(port, db_path):
    global store
    store = Store(db_path)
    return ThreadingHTTPServer(("0.0.0.0", port), H)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=54321)
    ap.add_argument("--db", default="/tmp/atlas-dev.db")
    a = ap.parse_args()
    global store
    store = Store(a.db)
    srv = ThreadingHTTPServer(("0.0.0.0", a.port), H)
    print(f"[dev-postgrest] sqlite-backed mock on :{a.port} db={a.db} tables={len(SCHEMA)}")
    srv.serve_forever()

if __name__ == "__main__":
    main()
