-- 참여 확정 · 일정 변경
-- supabase_raid_runs.sql을 먼저 실행한 뒤, Supabase SQL Editor에서 이 파일 전체를 한 번 실행한다.
-- 여러 번 실행해도 안전하다. 실행하기 전에는 앱에서 확정 · 일정 변경 버튼이 오류를 알린다. (신청 · 준비 확인은 그대로 된다)
--
-- 동작
--   - 참여 확정: 레이드 이틀 전 13:00부터 전날 00:00까지, 그 시간대에 신청한 사람이 "참여 확정"을 누른다.
--     (예: 토요일 레이드 → 목 13:00 ~ 금 00:00) 주가 수요일 00시에 바뀌므로
--     초기화 직후인 수 · 목요일 레이드는 수 00:00 ~ 시작 2시간 전에 받는다.
--     확정하지 않은 사람은 자리를 그대로 두고 "미확정"으로만 보인다.
--   - 일정 변경: 다른 시간에 가기로 한 사람이 누른다. 그 시간대 신청이 일정표에서 빠지고(대기 1번이 올라온다),
--     이름은 그 시간대의 "일정 변경" 줄에 남는다. 시작 전까지 누를 수 있다. 다시 신청하면 일정 변경 표시는 지워진다.
--   - 신청에서 시간대를 빼면 그 시간대의 확정 표시도 지워진다. (트리거)
--
-- 상태 보기:
--   select * from public.raid_slot_status
--   where week_start = (current_date - ((extract(isodow from current_date)::int + 4) % 7))
--   order by array_position(array['수', '목', '금', '토', '일', '월', '화'], day), time, nickname;

-- 1. 상태 표 (읽기는 누구나, 쓰기는 아래 함수로만)
--    status: 'confirmed'(참여 확정) | 'changed'(일정 변경)
create table if not exists public.raid_slot_status (
  week_start date not null,
  day text not null,
  time text not null,
  raid_name text not null,
  difficulty text not null,
  mode text not null,
  nickname text not null,
  status text not null check (status in ('confirmed', 'changed')),
  updated_at timestamptz not null default now(),
  primary key (week_start, day, time, raid_name, difficulty, mode, nickname)
);

alter table public.raid_slot_status enable row level security;

drop policy if exists "Anyone can read raid slot status" on public.raid_slot_status;
create policy "Anyone can read raid slot status"
on public.raid_slot_status
for select
using (true);

-- 실시간 반영 (다른 사람이 확정 · 일정 변경을 누르면 바로 보이도록)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'raid_slot_status'
     ) then
    alter publication supabase_realtime add table public.raid_slot_status;
  end if;
end;
$$;

-- 2. 확정을 받는 시각. 앱의 getConfirmWindow(src/lib/schedule.js)와 같은 기준이어야 한다. (한국 시간)
--    금 ~ 화 레이드: 이틀 전 13:00 ~ 전날 00:00 (예: 토요일 레이드 → 목 13:00 ~ 금 00:00)
--    수 · 목 레이드: 주가 수요일 00시에 바뀌어 그 전에는 신청이 없으므로 수 00:00 ~ 시작 2시간 전
--    starts_at: 시작 시각 (00:00은 그 요일 밤 12시)
create or replace function public._slot_confirm_times(p_week_start date, p_day text, p_time text)
returns table (opens_at timestamptz, closes_at timestamptz, starts_at timestamptz)
language sql
immutable
set search_path = public, extensions
as $$
  select
    case when p_day in ('수', '목')
      then p_week_start::timestamp at time zone 'Asia/Seoul'
      else ((x.slot_date - 2) + time '13:00') at time zone 'Asia/Seoul'
    end,
    case when p_day in ('수', '목')
      then y.start_at - interval '2 hours'
      else (x.slot_date - 1)::timestamp at time zone 'Asia/Seoul'
    end,
    y.start_at
  from (
    select p_week_start + (array_position(array['수', '목', '금', '토', '일', '월', '화'], p_day) - 1) as slot_date
  ) x
  cross join lateral (
    select ((x.slot_date + case when p_time = '00:00' then 1 else 0 end) + p_time::time) at time zone 'Asia/Seoul' as start_at
  ) y;
$$;

revoke execute on function public._slot_confirm_times(date, text, text) from public, anon, authenticated;

-- 3. 참여 확정 · 확정 취소 · 일정 변경
--    p_action: 'confirm' | 'unconfirm' | 'change'
--    반환값: { "statuses": [그 시간대의 상태들], "schedule": 바뀐 신청 | null, "deleted": true|false }
--            또는 { "error": 'invalid' | 'locked' | 'bad_request' | 'not_participant'
--                            | 'confirm_not_open'(아직 받기 전) | 'confirm_closed'(확정 마감) | 'already_started' }
create or replace function public.member_set_slot_status(
  p_nickname text,
  p_password text,
  p_week_start date,
  p_day text,
  p_time text,
  p_raid_name text,
  p_difficulty text,
  p_mode text,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  nickname_value text := btrim(p_nickname);
  verify_result text;
  times_row record;
  schedule_row public.raid_schedules;
  kept jsonb;
  deleted boolean := false;
begin
  verify_result := public._verify_member_password(nickname_value, p_password, false);

  if verify_result <> 'ok' then
    return jsonb_build_object('error', verify_result);
  end if;

  if p_action is null or p_action not in ('confirm', 'unconfirm', 'change')
     or array_position(array['수', '목', '금', '토', '일', '월', '화'], p_day) is null
     or p_week_start is distinct from (public._current_week_start() at time zone 'Asia/Seoul')::date then
    return jsonb_build_object('error', 'bad_request');
  end if;

  select * into schedule_row
  from public._raid_slot_voters(p_week_start, p_day, p_time, p_raid_name, p_difficulty, p_mode) v
  where v.nickname = nickname_value;

  if schedule_row.id is null then
    return jsonb_build_object('error', 'not_participant');
  end if;

  select * into times_row from public._slot_confirm_times(p_week_start, p_day, p_time);

  if p_action in ('confirm', 'unconfirm') then
    if now() < times_row.opens_at then
      return jsonb_build_object('error', 'confirm_not_open');
    end if;

    if now() >= times_row.closes_at then
      return jsonb_build_object('error', 'confirm_closed');
    end if;

    if p_action = 'confirm' then
      insert into public.raid_slot_status (week_start, day, time, raid_name, difficulty, mode, nickname, status, updated_at)
      values (p_week_start, p_day, p_time, p_raid_name, p_difficulty, p_mode, nickname_value, 'confirmed', now())
      on conflict (week_start, day, time, raid_name, difficulty, mode, nickname) do update
      set status = 'confirmed', updated_at = now();
    else
      delete from public.raid_slot_status
      where week_start = p_week_start and day = p_day and time = p_time
        and raid_name = p_raid_name and difficulty = p_difficulty and mode = p_mode
        and nickname = nickname_value and status = 'confirmed';
    end if;
  else
    if now() >= times_row.starts_at then
      return jsonb_build_object('error', 'already_started');
    end if;

    -- 그 시간대만 신청에서 뺀다. 남은 시간이 없으면 신청 한 건을 지운다.
    -- (빠진 자리는 _after_raid_slot_removed가 대기 승격 알림까지, 확정 표시는 아래 트리거가 지운다)
    select coalesce(jsonb_object_agg(d.key, d.times), '{}'::jsonb) into kept
    from (
      select e.key, jsonb_agg(t.value order by t.position) as times
      from jsonb_each(case when jsonb_typeof(schedule_row.day_time_selection) = 'object' then schedule_row.day_time_selection else '{}'::jsonb end) e
      cross join lateral jsonb_array_elements_text(case when jsonb_typeof(e.value) = 'array' then e.value else '[]'::jsonb end) with ordinality t(value, position)
      where not (e.key = p_day and t.value = p_time)
      group by e.key
    ) d;

    if kept = '{}'::jsonb then
      delete from public.raid_schedules where id = schedule_row.id;
      deleted := true;
      schedule_row := null;
    else
      update public.raid_schedules
      set day_time_selection = kept,
          days = array(
            select k.key from jsonb_object_keys(kept) k(key)
            order by array_position(array['수', '목', '금', '토', '일', '월', '화'], k.key)
          ),
          times = array(
            select u.value
            from (select distinct v.value from jsonb_each(kept) d cross join lateral jsonb_array_elements_text(d.value) v(value)) u
            order by u.value = '00:00', u.value
          )
      where id = schedule_row.id
      returning * into schedule_row;
    end if;

    insert into public.raid_slot_status (week_start, day, time, raid_name, difficulty, mode, nickname, status, updated_at)
    values (p_week_start, p_day, p_time, p_raid_name, p_difficulty, p_mode, nickname_value, 'changed', now())
    on conflict (week_start, day, time, raid_name, difficulty, mode, nickname) do update
    set status = 'changed', updated_at = now();
  end if;

  return jsonb_build_object(
    'statuses', coalesce((
      select jsonb_agg(to_jsonb(s) order by s.updated_at)
      from public.raid_slot_status s
      where s.week_start = p_week_start and s.day = p_day and s.time = p_time
        and s.raid_name = p_raid_name and s.difficulty = p_difficulty and s.mode = p_mode
    ), '[]'::jsonb),
    'schedule', case when schedule_row.id is null then null else to_jsonb(schedule_row) end,
    'deleted', deleted
  );
end;
$$;

revoke execute on function public.member_set_slot_status(text, text, date, text, text, text, text, text, text) from public;
grant execute on function public.member_set_slot_status(text, text, date, text, text, text, text, text, text) to anon, authenticated;

-- 4. 신청이 바뀌면 상태를 맞춘다. (이번 주 신청만)
--    뺀 시간대의 확정 표시는 지우고, 다시 넣은 시간대의 일정 변경 표시도 지운다.
--    이 트리거의 실패가 신청 저장 · 삭제를 막지 않도록 오류는 경고로만 남긴다.
create or replace function public._sync_raid_slot_status()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  week_start_value date := (public._current_week_start() at time zone 'Asia/Seoul')::date;
  old_slots text[] := '{}';
  new_slots text[] := '{}';
begin
  if tg_op in ('UPDATE', 'DELETE') and old.attendance = '참' and old.updated_at >= public._current_week_start() then
    select coalesce(array_agg(d.key || '|' || t.value), '{}') into old_slots
    from jsonb_each(case when jsonb_typeof(old.day_time_selection) = 'object' then old.day_time_selection else '{}'::jsonb end) d
    cross join lateral jsonb_array_elements_text(case when jsonb_typeof(d.value) = 'array' then d.value else '[]'::jsonb end) t;
  end if;

  if tg_op in ('INSERT', 'UPDATE') and new.attendance = '참' then
    select coalesce(array_agg(d.key || '|' || t.value), '{}') into new_slots
    from jsonb_each(case when jsonb_typeof(new.day_time_selection) = 'object' then new.day_time_selection else '{}'::jsonb end) d
    cross join lateral jsonb_array_elements_text(case when jsonb_typeof(d.value) = 'array' then d.value else '[]'::jsonb end) t;
  end if;

  -- 뺀 시간대의 확정 표시
  if cardinality(old_slots) > 0 then
    delete from public.raid_slot_status s
    where s.week_start = week_start_value
      and s.nickname = old.nickname and s.raid_name = old.raid_name and s.difficulty = old.difficulty and s.mode = old.mode
      and s.status = 'confirmed'
      and (s.day || '|' || s.time) = any(old_slots)
      and not ((s.day || '|' || s.time) = any(new_slots));
  end if;

  -- 다시 넣은 시간대의 일정 변경 표시
  if cardinality(new_slots) > 0 then
    delete from public.raid_slot_status s
    where s.week_start = week_start_value
      and s.nickname = new.nickname and s.raid_name = new.raid_name and s.difficulty = new.difficulty and s.mode = new.mode
      and s.status = 'changed'
      and (s.day || '|' || s.time) = any(new_slots)
      and not ((s.day || '|' || s.time) = any(old_slots));
  end if;

  return null;
exception when others then
  raise warning '_sync_raid_slot_status 실패: %', sqlerrm;
  return null;
end;
$$;

revoke execute on function public._sync_raid_slot_status() from public, anon, authenticated;

drop trigger if exists raid_schedules_sync_slot_status on public.raid_schedules;
create trigger raid_schedules_sync_slot_status
after insert or update or delete on public.raid_schedules
for each row
execute procedure public._sync_raid_slot_status();

notify pgrst, 'reload schema';
