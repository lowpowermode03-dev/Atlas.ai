-- ATLAS AI platform schema (Supabase PostgreSQL)
-- Apply with: supabase db push   OR via the Supabase connector migration tool.
-- Backend (apps/api) connects with the service role key / DATABASE_URL and
-- bypasses RLS; RLS below protects direct PostgREST access by end users.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key,
  email text unique not null,
  display_name text default '',
  role text not null default 'user' check (role in ('user','admin')),
  tier text not null default 'free',
  custom_instructions text default '',
  created_at timestamptz not null default now()
);

-- Backend-managed credentials (scrypt hashes). RLS enabled with NO policies:
-- only the backend service role can read/write. Never exposed via PostgREST.
create table if not exists public.app_credentials (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  password_hash text not null,
  created_at timestamptz not null default now()
);
alter table public.app_credentials enable row level security;

create table if not exists public.tiers (
  id text primary key,
  limits jsonb not null
);
insert into public.tiers(id, limits) values
  ('free',       '{"messages_per_day":50,"input_tokens_per_day":50000,"output_tokens_per_day":20000,"agent_minutes_per_day":10,"repo_ops_per_day":100,"storage_mb":100,"concurrent_tasks":1}'),
  ('plus',       '{"messages_per_day":500,"input_tokens_per_day":500000,"output_tokens_per_day":200000,"agent_minutes_per_day":120,"repo_ops_per_day":1000,"storage_mb":1024,"concurrent_tasks":3}'),
  ('pro',        '{"messages_per_day":2500,"input_tokens_per_day":2500000,"output_tokens_per_day":1000000,"agent_minutes_per_day":600,"repo_ops_per_day":5000,"storage_mb":10240,"concurrent_tasks":8}'),
  ('enterprise', '{"messages_per_day":100000,"input_tokens_per_day":100000000,"output_tokens_per_day":40000000,"agent_minutes_per_day":10000,"repo_ops_per_day":100000,"storage_mb":102400,"concurrent_tasks":64}')
on conflict (id) do nothing;

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null default 'New conversation',
  model_id text not null default 'atlas-5.0',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('system','user','assistant')),
  content text not null,
  model_id text,
  tokens_in int, tokens_out int,
  created_at timestamptz not null default now()
);

create table if not exists public.usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  model_id text,
  kind text not null default 'chat',
  tokens_in int default 0, tokens_out int default 0,
  agent_seconds numeric default 0, repo_ops int default 0, storage_bytes bigint default 0,
  latency_ms int, status text not null default 'ok', error text,
  created_at timestamptz not null default now()
);

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null, description text default '',
  created_at timestamptz not null default now()
);

create table if not exists public.project_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  path text not null, content text not null default '',
  updated_at timestamptz not null default now(),
  unique (project_id, path)
);

create table if not exists public.agent_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  mode text not null, status text not null default 'running',
  plan jsonb, log jsonb default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.integrations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null, status text not null default 'connected',
  -- credentials are written ONLY by the backend service role (encrypted when
  -- ATLAS_TOKEN_ENCRYPTION_KEY is configured). Never expose via PostgREST.
  credentials jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, provider)
);

create table if not exists public.deployments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null, project_ref text, external_id text,
  status text not null default 'unknown', url text,
  created_at timestamptz not null default now()
);

create table if not exists public.model_settings (
  model_id text primary key, enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.error_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  route text, message text, created_at timestamptz not null default now()
);

-- indexes for admin aggregation + per-user history
create index if not exists idx_usage_user_created on public.usage_events(user_id, created_at desc);
create index if not exists idx_usage_model_created on public.usage_events(model_id, created_at desc);
create index if not exists idx_messages_conv on public.messages(conversation_id, created_at);
create index if not exists idx_conversations_user on public.conversations(user_id, updated_at desc);
create index if not exists idx_files_project on public.project_files(project_id, path);

-- Row Level Security: owners manage their own rows via Supabase Auth;
-- the backend service role bypasses RLS entirely.
alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.usage_events enable row level security;
alter table public.projects enable row level security;
alter table public.project_files enable row level security;
alter table public.agent_sessions enable row level security;
alter table public.integrations enable row level security;
alter table public.deployments enable row level security;
alter table public.tiers enable row level security;
alter table public.model_settings enable row level security;
alter table public.error_log enable row level security;

drop policy if exists profiles_owner on public.profiles;
create policy profiles_owner on public.profiles for all using (auth.uid() = id) with check (auth.uid() = id);
drop policy if exists conversations_owner on public.conversations;
create policy conversations_owner on public.conversations for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists messages_owner on public.messages;
create policy messages_owner on public.messages for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists usage_owner on public.usage_events;
create policy usage_owner on public.usage_events for select using (auth.uid() = user_id);
drop policy if exists projects_owner on public.projects;
create policy projects_owner on public.projects for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists files_owner on public.project_files;
create policy files_owner on public.project_files for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists agent_owner on public.agent_sessions;
create policy agent_owner on public.agent_sessions for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
-- integrations: NO anon/authenticated policy => PostgREST cannot read credentials.
-- Backend service role manages them.
drop policy if exists deployments_owner on public.deployments;
create policy deployments_owner on public.deployments for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists tiers_read on public.tiers;
create policy tiers_read on public.tiers for select using (true);
drop policy if exists model_settings_read on public.model_settings;
create policy model_settings_read on public.model_settings for select using (true);
