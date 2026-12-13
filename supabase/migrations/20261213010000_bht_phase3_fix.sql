-- Fix: empty reasons array made `flagged` NULL (array_length('{}') is NULL). Add Data API grants
-- (this project does not auto-grant table privileges) and drop unneeded default privileges.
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
          case when p_completed then now() end, coalesce(array_length(reasons,1), 0) > 0, nullif(array_to_string(reasons, '; '), ''))
  on conflict (run_id) do update set
    points = excluded.points, active_ms = excluded.active_ms, tasks = excluded.tasks,
    stars_earned = excluded.stars_earned, keystrokes = excluded.keystrokes,
    completed_at = coalesce(t.completed_at, excluded.completed_at),
    flagged = t.flagged or excluded.flagged,
    flag_reason = nullif(concat_ws('; ', nullif(t.flag_reason, ''), nullif(excluded.flag_reason, '')), ''),
    updated_at = now();
  return case when coalesce(array_length(reasons,1), 0) > 0 then 'flagged' else 'ok' end;
end $$;


revoke all on public.bht_profiles, public.bht_saves, public.bht_runs from anon;
revoke all on public.bht_profiles, public.bht_saves, public.bht_runs from authenticated;
grant select on public.bht_profiles, public.bht_runs to authenticated;
grant select, insert, update on public.bht_saves to authenticated;
