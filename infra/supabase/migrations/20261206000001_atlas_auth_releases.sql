-- ATLAS auth tokens + releases (backend service-role only; RLS with no policies)
create table if not exists public.email_verification_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  token_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.email_verification_tokens enable row level security;

create table if not exists public.password_reset_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  token_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.password_reset_tokens enable row level security;

create table if not exists public.releases (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  notes text not null default '',
  model_id text,
  published_by uuid references public.profiles(id) on delete set null,
  published_at timestamptz not null default now()
);
alter table public.releases enable row level security;
drop policy if exists releases_read on public.releases;
create policy releases_read on public.releases for select using (true);

alter table public.profiles add column if not exists email_verified boolean not null default false;
