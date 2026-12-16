-- 심방 후속 — Supabase 스키마
-- Supabase 대시보드 → SQL Editor → New query 에 통째로 붙여 넣고 Run.
-- 모든 표는 "로그인한 본인 데이터만" 읽고 쓸 수 있도록 행 단위 보안(RLS)을 켭니다.

create table if not exists public.members (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users on delete cascade,
  name        text not null,
  soon        text,          -- 순 (예: 101순)
  leader      text,          -- 순장
  phone       text,
  family      text,
  memo        text,
  created_at  timestamptz not null default now()
);

create table if not exists public.visits (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users on delete cascade,
  member_id   uuid references public.members on delete cascade,
  date        date not null default current_date,
  summary     text,
  created_at  timestamptz not null default now()
);

create table if not exists public.followups (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users on delete cascade,
  member_id   uuid references public.members on delete set null,
  title       text not null,
  kind        text not null default 'call',   -- call / visit / pray / connect / help / etc
  priority    smallint not null default 0,    -- 0 보통, 1 중요, 2 긴급
  due         date,                           -- 비어 있으면 체크리스트
  repeat_days integer,                        -- 완료하면 N일 뒤 다시 생성
  memo        text,
  done_at     timestamptz,
  done_note   text,
  created_at  timestamptz not null default now()
);

create index if not exists followups_owner_due on public.followups (owner_id, due);
create index if not exists visits_owner_member on public.visits (owner_id, member_id);

-- 로그인한 사용자만 표에 접근(비로그인 anon 은 차단). 어떤 행을 보는지는 아래 RLS가 정합니다.
revoke all on public.members, public.visits, public.followups from anon;
grant select, insert, update, delete on public.members, public.visits, public.followups to authenticated;

alter table public.members   enable row level security;
alter table public.visits    enable row level security;
alter table public.followups enable row level security;

drop policy if exists "own rows" on public.members;
drop policy if exists "own rows" on public.visits;
drop policy if exists "own rows" on public.followups;

create policy "own rows" on public.members   for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "own rows" on public.visits    for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "own rows" on public.followups for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- ── 2026-12-16 추가: 담당·출처 (심방후속-등록 스킬용) ──
alter table public.followups add column if not exists assignee text;   -- 담당(비우면 목회자 본인). 예: 순장, 교구, 국희영 집사
alter table public.followups add column if not exists source text;     -- 출처 키(중복 방지). 예: voxmark:2026-12-15/201순#1
alter table public.visits    add column if not exists source text;
alter table public.members   add column if not exists source text;     -- 예: ohjic:201순:정병옥
do $$ begin alter table public.followups add constraint followups_owner_source unique (owner_id, source); exception when duplicate_object or duplicate_table then null; end $$;
do $$ begin alter table public.visits    add constraint visits_owner_source    unique (owner_id, source); exception when duplicate_object or duplicate_table then null; end $$;
do $$ begin alter table public.members   add constraint members_owner_source   unique (owner_id, source); exception when duplicate_object or duplicate_table then null; end $$;
