-- Block Hero Typing — Phase 3: profiles, cloud saves, leaderboard runs.
-- Shared Creeper project: every object is prefixed bht_. Creeper/Axolotl objects are not touched.
-- Privacy: no email/username stored here (login lives in Supabase Auth). Public names are generated.

-- ---------- Tables ----------
create table if not exists public.bht_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null unique,
  public_opt_in boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.bht_saves (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null,
  saved_at timestamptz not null default now(),
  constraint bht_saves_size check (pg_column_size(data) < 1000000)
);

create table if not exists public.bht_runs (
  run_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  difficulty text not null check (difficulty in ('beginner','intermediate','advanced','expert')),
  letters_only boolean not null default false,
  points integer not null default 0 check (points >= 0),
  active_ms bigint not null default 0 check (active_ms >= 0),
  tasks integer not null default 0 check (tasks >= 0),
  stars_earned integer not null default 0 check (stars_earned >= 0),
  keystrokes integer not null default 0 check (keystrokes >= 0),
  completed_at timestamptz,
  flagged boolean not null default false,
  flag_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bht_runs_board_idx on public.bht_runs (difficulty, letters_only, flagged);
create index if not exists bht_runs_user_idx on public.bht_runs (user_id);

alter table public.bht_profiles enable row level security;
alter table public.bht_saves enable row level security;
alter table public.bht_runs enable row level security;

-- Owners may read their own rows. Saves are also writable by the owner. Runs are written only via bht_submit_run.
create policy bht_profiles_own_select on public.bht_profiles for select to authenticated using (user_id = auth.uid());
create policy bht_saves_own_select on public.bht_saves for select to authenticated using (user_id = auth.uid());
create policy bht_saves_own_insert on public.bht_saves for insert to authenticated with check (user_id = auth.uid());
create policy bht_saves_own_update on public.bht_saves for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy bht_runs_own_select on public.bht_runs for select to authenticated using (user_id = auth.uid());

-- ---------- Profile: create with a generated public name ----------
create or replace function public.bht_ensure_profile()
returns public.bht_profiles
language plpgsql security definer set search_path = public as $$
declare
  adj text[] := array['Brave','Swift','Quiet','Lucky','Clever','Mossy','Sunny','Misty','Bold','Nimble','Cozy','Jolly','Stormy','Amber','Frosty','Ember'];
  ani text[] := array['Fox','Otter','Owl','Badger','Heron','Lynx','Finch','Beetle','Newt','Hare','Wren','Moth','Toad','Elk','Ferret','Robin'];
  uid uuid := auth.uid();
  p public.bht_profiles;
  candidate text;
begin
  if uid is null then raise exception 'not signed in'; end if;
  select * into p from public.bht_profiles where user_id = uid;
  if found then return p; end if;
  for i in 1..50 loop
    candidate := adj[1 + floor(random()*array_length(adj,1))::int] || ani[1 + floor(random()*array_length(ani,1))::int] || (10 + floor(random()*90))::int;
    begin
      insert into public.bht_profiles(user_id, display_name) values (uid, candidate) returning * into p;
      return p;
    exception when unique_violation then
      if exists (select 1 from public.bht_profiles where user_id = uid) then
        select * into p from public.bht_profiles where user_id = uid; return p;
      end if;
    end;
  end loop;
  raise exception 'could not generate a display name';
end $$;

create or replace function public.bht_set_opt_in(p_opt_in boolean)
returns void language sql security definer set search_path = public as $$
  update public.bht_profiles set public_opt_in = p_opt_in where user_id = auth.uid();
$$;

-- New random public name (no free text accepted).
create or replace function public.bht_reroll_name()
returns text language plpgsql security definer set search_path = public as $$
declare p public.bht_profiles;
begin
  delete from public.bht_profiles where user_id = auth.uid() returning * into p;
  if not found then raise exception 'no profile'; end if;
  perform public.bht_ensure_profile();
  update public.bht_profiles set public_opt_in = p.public_opt_in, created_at = p.created_at where user_id = auth.uid();
  return (select display_name from public.bht_profiles where user_id = auth.uid());
end $$;

-- ---------- Run submission with plausibility checks ----------
-- Hard limits reject the call; soft limits store the run but flag it (hidden from boards).
create or replace function public.bht_submit_run(
  p_run_id uuid, p_difficulty text, p_letters_only boolean,
  p_points integer, p_active_ms bigint, p_tasks integer, p_stars integer,
  p_keystrokes integer, p_completed boolean default false
) returns text
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  r public.bht_runs;
  reasons text[] := '{}';
  wall_ms bigint;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if p_difficulty not in ('beginner','intermediate','advanced','expert') then raise exception 'bad difficulty'; end if;
  if p_points < 0 or p_active_ms < 0 or p_tasks < 0 or p_stars < 0 or p_keystrokes < 0 then raise exception 'negative value'; end if;
  if p_stars < p_tasks or p_stars > p_tasks * 3 then raise exception 'stars out of range'; end if;

  select * into r from public.bht_runs where run_id = p_run_id;
  if found then
    if r.user_id <> uid then raise exception 'not your run'; end if;
    if r.completed_at is not null then return 'already completed'; end if;
    if r.difficulty <> p_difficulty or r.letters_only <> p_letters_only then raise exception 'run settings cannot change'; end if;
    if now() - r.updated_at < interval '10 seconds' then return 'too soon'; end if;
    if p_points < r.points or p_active_ms < r.active_ms or p_tasks < r.tasks or p_keystrokes < r.keystrokes then
      raise exception 'values went backwards';
    end if;
    -- Active time cannot grow faster than real time since the last submit (+60 s slack for buffered saves).
    wall_ms := (extract(epoch from (now() - r.updated_at)) * 1000)::bigint;
    if p_active_ms - r.active_ms > wall_ms + 60000 then reasons := reasons || 'active time faster than wall clock'; end if;
  else
    if (select count(*) from public.bht_runs where user_id = uid and created_at > now() - interval '1 hour') >= 20 then
      raise exception 'too many new runs';
    end if;
    if p_active_ms > 20 * 60000 then reasons := reasons || 'first submit after long offline play'; end if;
  end if;

  -- Soft plausibility limits.
  if p_tasks > 0 and p_points > p_tasks * 175 then reasons := reasons || 'points per task too high'; end if;
  if p_active_ms > 0 and p_keystrokes::numeric / (p_active_ms / 60000.0) > 1100 then reasons := reasons || 'keystroke rate above ~220 WPM'; end if;
  if p_active_ms > 0 and p_tasks::numeric / (p_active_ms / 60000.0) > 90 then reasons := reasons || 'task rate too high'; end if;

  insert into public.bht_runs as t (run_id, user_id, difficulty, letters_only, points, active_ms, tasks, stars_earned, keystrokes, completed_at, flagged, flag_reason)
  values (p_run_id, uid, p_difficulty, p_letters_only, p_points, p_active_ms, p_tasks, p_stars, p_keystrokes,
          case when p_completed then now() end, array_length(reasons,1) > 0, array_to_string(reasons, '; '))
  on conflict (run_id) do update set
    points = excluded.points, active_ms = excluded.active_ms, tasks = excluded.tasks,
    stars_earned = excluded.stars_earned, keystrokes = excluded.keystrokes,
    completed_at = coalesce(t.completed_at, excluded.completed_at),
    flagged = t.flagged or excluded.flagged,
    flag_reason = nullif(concat_ws('; ', nullif(t.flag_reason, ''), nullif(excluded.flag_reason, '')), ''),
    updated_at = now();
  return case when array_length(reasons,1) > 0 then 'flagged' else 'ok' end;
end $$;

-- ---------- Public leaderboards (opted-in, unflagged; best run per player) ----------
-- p_board: 'points' (highest) | 'time' (fastest completed). p_filter: 'all' | 'standard' | 'letters'.
create or replace function public.bht_leaderboard(p_board text, p_difficulty text, p_filter text default 'all', p_limit integer default 50)
returns table(display_name text, value bigint, letters_only boolean, at timestamptz)
language sql stable security definer set search_path = public as $$
  select display_name, value, letters_only, at from (
    select distinct on (r.user_id) pr.display_name,
      case when p_board = 'time' then r.active_ms else r.points::bigint end as value,
      r.letters_only, coalesce(r.completed_at, r.updated_at) as at
    from public.bht_runs r join public.bht_profiles pr on pr.user_id = r.user_id
    where pr.public_opt_in and not r.flagged and r.difficulty = p_difficulty
      and (p_board <> 'time' or r.completed_at is not null)
      and (p_filter = 'all' or (p_filter = 'letters') = r.letters_only)
    order by r.user_id, case when p_board = 'time' then r.active_ms else -r.points end
  ) best
  order by case when p_board = 'time' then value else -value end
  limit least(greatest(p_limit, 1), 100);
$$;

-- ---------- Account deletion (removes login and all game data) ----------
create or replace function public.bht_delete_account()
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  delete from auth.users where id = auth.uid(); -- cascades to bht_profiles, bht_saves, bht_runs
end $$;

-- ---------- Grants ----------
revoke all on function public.bht_ensure_profile(), public.bht_set_opt_in(boolean), public.bht_reroll_name(),
  public.bht_submit_run(uuid,text,boolean,integer,bigint,integer,integer,integer,boolean), public.bht_delete_account() from public, anon;
grant execute on function public.bht_ensure_profile(), public.bht_set_opt_in(boolean), public.bht_reroll_name(),
  public.bht_submit_run(uuid,text,boolean,integer,bigint,integer,integer,integer,boolean), public.bht_delete_account() to authenticated;
grant execute on function public.bht_leaderboard(text,text,text,integer) to anon, authenticated;
