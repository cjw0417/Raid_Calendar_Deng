-- 닉네임별 개인 비밀번호 설정
-- Supabase SQL Editor에서 이 파일 전체를 한 번 실행한다. 여러 번 실행해도 안전하다.
--
-- 동작
--   - 처음 쓰는 닉네임은 초기 비밀번호(app_settings.initial_password)로 로그인한 뒤 개인 비밀번호를 정한다.
--   - 개인 비밀번호를 정한 닉네임은 그 비밀번호로만 로그인·저장·삭제할 수 있다.
--   - 개인 비밀번호를 정할 때 비밀번호 찾기 질문과 답도 정하고, 비밀번호를 잊으면 답을 맞혀 새로 정한다.
--   - 비밀번호·찾기 답을 합쳐 10번 연속으로 틀리면 5분 동안 잠긴다.
--   - 스케줄 읽기는 지금처럼 누구나 할 수 있고, 쓰기는 아래 함수를 통해서만 가능하다.
--   - 본캐에 부캐를 연결하면, 본캐로 로그인해 본캐 비밀번호로 부캐 신청 · 준비 · 클리어까지 할 수 있다.
--     부캐 닉네임으로는 따로 로그인하지 않는다.
--   - 같은 계정(본캐 + 부캐)의 두 캐릭터가 같은 레이드(레이드 · 난이도 · 공략 방식)를 같은 요일 · 시간에 신청할 수 없다.
--     같은 시간에 서로 다른 레이드를 신청하는 것은 된다.
--   - 관리자 대신 처리(supabase_admin.sql)를 쓰면 아래 SQL 작업도 앱의 관리자 화면에서 할 수 있다.
--
-- 부캐 연결을 관리자가 직접 끊으려면:
--   delete from public.member_alts where alt_nickname = '부캐닉네임';
--
-- 찾기 답까지 잊은 사람이 있으면 아래를 실행해 초기화한다. (다시 초기 비밀번호로 로그인해 새로 정한다)
--   delete from public.member_credentials where nickname = '닉네임';
--
-- 초기 비밀번호를 바꾸려면:
--   update public.app_settings set value = '새초기비밀번호' where key = 'initial_password';

create extension if not exists pgcrypto with schema extensions;

-- 1. 설정 / 비밀번호 테이블 (외부에서 직접 읽기·쓰기 불가: RLS만 켜고 정책은 두지 않는다)
create table if not exists public.app_settings (
  key text primary key,
  value text not null
);

insert into public.app_settings (key, value)
values ('initial_password', lpad(floor(random() * 100000000)::text, 8, '0'))
on conflict (key) do nothing;

create table if not exists public.member_credentials (
  nickname text primary key,
  password_hash text not null,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

-- 비밀번호 찾기 질문 / 답(해시)
alter table public.member_credentials add column if not exists hint_question text;
alter table public.member_credentials add column if not exists hint_answer_hash text;

-- 본캐에 연결한 부캐. 부캐는 본캐 비밀번호로 저장·삭제·준비 표시를 하고, 부캐 닉네임으로 따로 로그인하지 않는다.
-- 한 부캐는 한 본캐에만 연결되고(alt_nickname이 기본키), 부캐에 또 부캐를 달 수 없다.
create table if not exists public.member_alts (
  alt_nickname text primary key,
  owner_nickname text not null,
  created_at timestamptz not null default now(),
  check (alt_nickname <> owner_nickname)
);

create index if not exists member_alts_owner_idx on public.member_alts (owner_nickname);

alter table public.app_settings enable row level security;
alter table public.member_credentials enable row level security;
alter table public.member_alts enable row level security;
revoke all on public.app_settings from anon, authenticated;
revoke all on public.member_credentials from anon, authenticated;

-- 부캐 연결은 캘린더에 "OO의 부캐"로 보여 주려고 누구나 읽을 수 있다. 쓰기는 아래 함수로만.
revoke all on public.member_alts from anon, authenticated;
grant select on public.member_alts to anon, authenticated;
drop policy if exists "Anyone can read member alts" on public.member_alts;
create policy "Anyone can read member alts"
on public.member_alts
for select
using (true);

-- 2. 내부용 함수
-- 비밀번호·찾기 답을 틀렸을 때 실패 횟수를 늘리고, 10번째면 5분 동안 잠근다.
create or replace function public._record_failed_attempt(p_nickname text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  update public.member_credentials
  set failed_attempts = case when failed_attempts + 1 >= 10 then 0 else failed_attempts + 1 end,
      locked_until = case when failed_attempts + 1 >= 10 then now() + interval '5 minutes' else locked_until end
  where nickname = p_nickname;
end;
$$;

-- 찾기 답 비교용: 앞뒤·중간 공백을 없애고 소문자로 맞춘다.
create or replace function public._normalize_hint_answer(p_answer text)
returns text
language sql
immutable
as $$
  select lower(regexp_replace(coalesce(p_answer, ''), '\s+', '', 'g'));
$$;

-- 부캐면 연결된 본캐 닉네임, 아니면 그대로. 비밀번호 · 중복 시간 확인은 본캐(계정) 기준으로 한다.
create or replace function public._account_nickname(p_nickname text)
returns text
language sql
stable
security definer
set search_path = public, extensions
as $$
  select coalesce((select owner_nickname from public.member_alts where alt_nickname = p_nickname), p_nickname);
$$;

-- 비밀번호 확인. 부캐 닉네임이면 본캐 비밀번호로 확인한다.
--    반환값: 'ok' 개인 비밀번호 일치 / 'initial' 개인 비밀번호가 없고 초기 비밀번호 일치
--            'invalid' 불일치 / 'locked' 잠김
create or replace function public._verify_member_password(p_nickname text, p_password text, p_allow_initial boolean)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  account_nickname text := public._account_nickname(p_nickname);
  cred public.member_credentials;
  initial_password text;
begin
  -- 관리자 대신 처리 (supabase_admin.sql의 admin_act): 관리자 비밀번호를 확인한 뒤 그 호출 안에서만 이 표시를 켠다.
  -- set_config(..., true)로 켜서 호출(트랜잭션)이 끝나면 저절로 꺼지고, 앱에서 직접 켤 방법은 없다.
  -- 로그인 · 처음 비밀번호 설정(p_allow_initial = true)에는 쓰지 않는다.
  if not p_allow_initial and coalesce(current_setting('raid.admin_actor', true), '') <> '' then
    return 'ok';
  end if;

  select * into cred from public.member_credentials where nickname = account_nickname for update;

  if not found then
    select value into initial_password from public.app_settings where key = 'initial_password';

    if p_allow_initial and p_password = initial_password then
      return 'initial';
    end if;

    return 'invalid';
  end if;

  if cred.locked_until is not null and cred.locked_until > now() then
    return 'locked';
  end if;

  if cred.password_hash = extensions.crypt(p_password, cred.password_hash) then
    update public.member_credentials
    set failed_attempts = 0, locked_until = null
    where nickname = account_nickname;

    return 'ok';
  end if;

  perform public._record_failed_attempt(account_nickname);
  return 'invalid';
end;
$$;

revoke execute on function public._record_failed_attempt(text) from public, anon, authenticated;
revoke execute on function public._normalize_hint_answer(text) from public, anon, authenticated;
revoke execute on function public._verify_member_password(text, text, boolean) from public, anon, authenticated;
revoke execute on function public._account_nickname(text) from public, anon, authenticated;

-- 3. 로그인
--    반환값: 'ok' / 'must_change'(초기 비밀번호로 들어옴 → 개인 비밀번호 설정 필요) / 'invalid' / 'locked'
--            'linked_alt'(본캐에 연결된 부캐 닉네임 → 본캐로 로그인해야 함)
create or replace function public.member_login(p_nickname text, p_password text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  result text;
begin
  -- 부캐 닉네임으로는 로그인하지 않는다. (다른 사람이 초기 비밀번호로 그 닉네임을 새로 쓰는 것도 막는다)
  if exists (select 1 from public.member_alts where alt_nickname = btrim(p_nickname)) then
    return 'linked_alt';
  end if;

  result := public._verify_member_password(btrim(p_nickname), p_password, true);
  return case when result = 'initial' then 'must_change' else result end;
end;
$$;

-- 4. 개인 비밀번호 설정 / 변경 / 찾기
-- 새 비밀번호 규칙 확인. 문제가 없으면 null.
create or replace function public._check_new_password(p_new_password text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  initial_password text;
begin
  if p_new_password is null or p_new_password !~ '^[0-9]{4,}$' then
    return 'weak';
  end if;

  select value into initial_password from public.app_settings where key = 'initial_password';

  if p_new_password = initial_password then
    return 'same_as_initial';
  end if;

  return null;
end;
$$;

revoke execute on function public._check_new_password(text) from public, anon, authenticated;

-- 처음 설정: 초기 비밀번호로 들어온 닉네임이 개인 비밀번호와 찾기 질문·답을 정한다.
--    반환값: 'ok' / 'invalid' / 'locked' / 'weak' / 'same_as_initial' / 'hint_required'
create or replace function public.member_setup_password(
  p_nickname text,
  p_initial_password text,
  p_new_password text,
  p_hint_question text,
  p_hint_answer text
)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  nickname_value text := btrim(p_nickname);
  verify_result text;
  password_problem text;
begin
  verify_result := public._verify_member_password(nickname_value, p_initial_password, true);

  if verify_result <> 'initial' then
    return case when verify_result = 'ok' then 'invalid' else verify_result end;
  end if;

  password_problem := public._check_new_password(p_new_password);

  if password_problem is not null then
    return password_problem;
  end if;

  if btrim(coalesce(p_hint_question, '')) = '' or length(public._normalize_hint_answer(p_hint_answer)) < 2 then
    return 'hint_required';
  end if;

  -- 그사이 다른 사람이 먼저 설정했다면 덮어쓰지 않는다.
  insert into public.member_credentials (nickname, password_hash, hint_question, hint_answer_hash)
  values (
    nickname_value,
    extensions.crypt(p_new_password, extensions.gen_salt('bf')),
    btrim(p_hint_question),
    extensions.crypt(public._normalize_hint_answer(p_hint_answer), extensions.gen_salt('bf'))
  )
  on conflict (nickname) do nothing;

  if not found then
    return 'invalid';
  end if;

  return 'ok';
end;
$$;

-- 변경: 지금 비밀번호를 알고 있을 때 새 비밀번호로 바꾼다.
--    반환값: 'ok' / 'invalid' / 'locked' / 'weak' / 'same_as_initial'
create or replace function public.member_set_password(p_nickname text, p_current_password text, p_new_password text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  nickname_value text := btrim(p_nickname);
  verify_result text;
  password_problem text;
begin
  verify_result := public._verify_member_password(nickname_value, p_current_password, false);

  if verify_result <> 'ok' then
    return verify_result;
  end if;

  password_problem := public._check_new_password(p_new_password);

  if password_problem is not null then
    return password_problem;
  end if;

  update public.member_credentials
  set password_hash = extensions.crypt(p_new_password, extensions.gen_salt('bf')),
      failed_attempts = 0,
      locked_until = null,
      updated_at = now()
  where nickname = nickname_value;

  return 'ok';
end;
$$;

-- 찾기 질문 조회.
--    반환값: { "status": "ok", "question": "..." }
--            { "status": "no_password" } 아직 개인 비밀번호를 정하지 않음 (초기 비밀번호로 로그인하면 된다)
--            { "status": "no_hint" }     비밀번호는 있지만 찾기 질문이 없음 (관리자 초기화 필요)
-- 반환 형식이 예전(text)과 달라서 먼저 지운다.
drop function if exists public.member_get_hint_question(text);

create function public.member_get_hint_question(p_nickname text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  cred public.member_credentials;
begin
  if exists (select 1 from public.member_alts where alt_nickname = btrim(p_nickname)) then
    return jsonb_build_object('status', 'linked_alt');
  end if;

  select * into cred from public.member_credentials where nickname = btrim(p_nickname);

  if not found then
    return jsonb_build_object('status', 'no_password');
  end if;

  if cred.hint_question is null or cred.hint_answer_hash is null then
    return jsonb_build_object('status', 'no_hint');
  end if;

  return jsonb_build_object('status', 'ok', 'question', cred.hint_question);
end;
$$;

-- 찾기: 질문의 답을 맞히면 새 비밀번호로 바꾼다. 틀리면 비밀번호를 틀린 것과 똑같이 센다.
--    반환값: 'ok' / 'invalid' / 'locked' / 'no_hint' / 'weak' / 'same_as_initial'
create or replace function public.member_reset_password(p_nickname text, p_hint_answer text, p_new_password text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  nickname_value text := btrim(p_nickname);
  cred public.member_credentials;
  password_problem text;
begin
  select * into cred from public.member_credentials where nickname = nickname_value for update;

  if not found or cred.hint_answer_hash is null then
    return 'no_hint';
  end if;

  if cred.locked_until is not null and cred.locked_until > now() then
    return 'locked';
  end if;

  -- 새 비밀번호 형식은 답을 확인하기 전에 봐서, 형식 실수로 실패 횟수가 늘지 않게 한다.
  password_problem := public._check_new_password(p_new_password);

  if password_problem is not null then
    return password_problem;
  end if;

  if cred.hint_answer_hash <> extensions.crypt(public._normalize_hint_answer(p_hint_answer), cred.hint_answer_hash) then
    perform public._record_failed_attempt(nickname_value);
    return 'invalid';
  end if;

  update public.member_credentials
  set password_hash = extensions.crypt(p_new_password, extensions.gen_salt('bf')),
      failed_attempts = 0,
      locked_until = null,
      updated_at = now()
  where nickname = nickname_value;

  return 'ok';
end;
$$;

-- 5. 같은 시간 중복 신청 확인
-- 이번 주 시작(수요일 00시, 한국 시간). 앱이 지난주 신청을 초기화된 것으로 보는 기준과 같다.
create or replace function public._current_week_start()
returns timestamptz
language sql
stable
set search_path = public, extensions
as $$
  select (date_trunc('week', (now() at time zone 'Asia/Seoul') - interval '2 days') + interval '2 days') at time zone 'Asia/Seoul';
$$;

-- p_nickname이 p_selection({ "수": ["21:00"], ... })으로 신청하려 할 때, 같은 계정(본캐 + 부캐)의 다른 캐릭터가
-- 이번 주에 같은 레이드 조합을 같은 요일 · 시간에 참여로 신청한 것이 있으면 하나를 돌려준다. 없으면 null.
-- 다른 레이드 조합은 같은 시간이어도 겹치는 것으로 보지 않는다. (앱의 takenSlots와 같은 기준)
-- p_account: 확인할 계정(본캐). 아직 연결하지 않은 부캐를 확인할 때 쓰고, 없으면 p_nickname의 계정을 본다.
drop function if exists public._schedule_time_conflict(text, text, text, text, jsonb);

create or replace function public._schedule_time_conflict(
  p_nickname text,
  p_raid_name text,
  p_difficulty text,
  p_mode text,
  p_selection jsonb,
  p_account text default null
)
returns jsonb
language sql
stable
security definer
set search_path = public, extensions
as $$
  with account as (
    select coalesce(p_account, public._account_nickname(p_nickname)) as nickname
  ),
  characters as (
    select nickname from account
    union
    select a.alt_nickname from public.member_alts a join account on a.owner_nickname = account.nickname
  ),
  new_slots as (
    select d.key as slot_day, t.value as slot_time
    from jsonb_each(case when jsonb_typeof(p_selection) = 'object' then p_selection else '{}'::jsonb end) d
    cross join lateral jsonb_array_elements_text(case when jsonb_typeof(d.value) = 'array' then d.value else '[]'::jsonb end) t
  )
  select jsonb_build_object(
    'nickname', s.nickname,
    'raid_name', s.raid_name,
    'difficulty', s.difficulty,
    'mode', s.mode,
    'day', n.slot_day,
    'time', n.slot_time
  )
  from public.raid_schedules s
  join new_slots n on coalesce(s.day_time_selection -> n.slot_day, '[]'::jsonb) ? n.slot_time
  where s.nickname in (select nickname from characters)
    and s.nickname <> p_nickname
    and s.raid_name = p_raid_name
    and s.difficulty = p_difficulty
    and s.mode = p_mode
    and s.attendance = '참'
    and s.updated_at >= public._current_week_start()
  limit 1;
$$;

revoke execute on function public._current_week_start() from public, anon, authenticated;
revoke execute on function public._schedule_time_conflict(text, text, text, text, jsonb, text) from public, anon, authenticated;

-- 6. 스케줄 저장 (members 개인 정보 + raid_schedules 한 건)
--    p_nickname은 로그인한 본캐 또는 본캐에 연결된 부캐. 비밀번호는 본캐 비밀번호.
--    반환값: { "member": {...}, "schedule": {...} }
--            또는 { "error": 'invalid' | 'locked' } / { "error": 'time_conflict', "conflict": {...} }
create or replace function public.member_save_schedule(p_nickname text, p_password text, p_member jsonb, p_schedule jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  nickname_value text := btrim(p_nickname);
  verify_result text;
  conflict jsonb;
  member_row public.members;
  schedule_row public.raid_schedules;
begin
  verify_result := public._verify_member_password(nickname_value, p_password, false);

  if verify_result <> 'ok' then
    return jsonb_build_object('error', verify_result);
  end if;

  -- 같은 계정의 저장이 동시에 들어와 둘 다 중복 확인을 통과하지 않도록 계정 단위로 순서를 세운다.
  perform pg_advisory_xact_lock(hashtext('member_schedule:' || public._account_nickname(nickname_value)));

  if p_schedule->>'attendance' = '참' then
    conflict := public._schedule_time_conflict(
      nickname_value,
      p_schedule->>'raid_name',
      p_schedule->>'difficulty',
      p_schedule->>'mode',
      p_schedule->'day_time_selection'
    );

    if conflict is not null then
      return jsonb_build_object('error', 'time_conflict', 'conflict', conflict);
    end if;
  end if;

  insert into public.members (nickname, attendance, class_name, power, lead_ready)
  values (
    nickname_value,
    p_member->>'attendance',
    p_member->>'class_name',
    p_member->>'power',
    p_member->>'lead_ready'
  )
  on conflict (nickname) do update
  set attendance = excluded.attendance,
      class_name = excluded.class_name,
      power = excluded.power,
      lead_ready = excluded.lead_ready
  returning * into member_row;

  insert into public.raid_schedules (
    nickname, raid_name, difficulty, mode, days, times, day_time_selection,
    attendance, class_name, power, lead_ready, updated_at
  )
  values (
    nickname_value,
    p_schedule->>'raid_name',
    p_schedule->>'difficulty',
    p_schedule->>'mode',
    array(select jsonb_array_elements_text(coalesce(p_schedule->'days', '[]'::jsonb))),
    array(select jsonb_array_elements_text(coalesce(p_schedule->'times', '[]'::jsonb))),
    coalesce(p_schedule->'day_time_selection', '{}'::jsonb),
    p_schedule->>'attendance',
    p_schedule->>'class_name',
    p_schedule->>'power',
    p_schedule->>'lead_ready',
    now()
  )
  on conflict (nickname, raid_name, difficulty, mode) do update
  set days = excluded.days,
      times = excluded.times,
      day_time_selection = excluded.day_time_selection,
      attendance = excluded.attendance,
      class_name = excluded.class_name,
      power = excluded.power,
      lead_ready = excluded.lead_ready,
      updated_at = now()
  returning * into schedule_row;

  return jsonb_build_object('member', to_jsonb(member_row), 'schedule', to_jsonb(schedule_row));
end;
$$;

-- 7. 스케줄 한 건 삭제
create or replace function public.member_delete_schedule(p_nickname text, p_password text, p_raid_name text, p_difficulty text, p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  nickname_value text := btrim(p_nickname);
  verify_result text;
begin
  verify_result := public._verify_member_password(nickname_value, p_password, false);

  if verify_result <> 'ok' then
    return jsonb_build_object('error', verify_result);
  end if;

  delete from public.raid_schedules
  where nickname = nickname_value
    and raid_name = p_raid_name
    and difficulty = p_difficulty
    and mode = p_mode;

  -- 예전 방식으로 members에 남아 있는 같은 스케줄도 비운다.
  update public.members
  set days = '{}', times = '{}'
  where nickname = nickname_value
    and raid_focus = p_raid_name
    and difficulty = p_difficulty
    and mode = p_mode;

  return jsonb_build_object('ok', true);
end;
$$;

-- 8. 내 스케줄 전체 삭제
create or replace function public.member_delete_all_schedules(p_nickname text, p_password text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  nickname_value text := btrim(p_nickname);
  verify_result text;
begin
  verify_result := public._verify_member_password(nickname_value, p_password, false);

  if verify_result <> 'ok' then
    return jsonb_build_object('error', verify_result);
  end if;

  delete from public.raid_schedules where nickname = nickname_value;
  update public.members set days = '{}', times = '{}' where nickname = nickname_value;

  return jsonb_build_object('ok', true);
end;
$$;

-- 9. 부캐 연결 / 해제
--    연결: 본캐로 로그인한 사람이 부캐 닉네임을 본캐에 붙인다.
--          부캐가 이미 개인 비밀번호를 정한 닉네임이면 그 비밀번호를 한 번 확인하고, 연결 뒤에는 지운다.
--          (아직 비밀번호가 없는 닉네임은 누구나 초기 비밀번호로 쓸 수 있는 상태라 따로 확인하지 않는다)
--    반환값: 'ok' / 'invalid' / 'locked' / 'bad_request'
--            'alt_invalid'(빈 닉네임 · 자기 자신) / 'alt_taken'(이미 어떤 본캐의 부캐)
--            'alt_has_alts'(부캐를 가진 본캐) / 'alt_limit'(부캐 5개 초과)
--            'alt_invalid_password'(부캐 비밀번호 불일치) / 'alt_time_conflict'(이번 주에 같은 레이드를 같은 시간에 신청함)
create or replace function public.member_link_alt(p_nickname text, p_password text, p_alt_nickname text, p_alt_password text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  nickname_value text := btrim(p_nickname);
  alt_value text := btrim(coalesce(p_alt_nickname, ''));
  verify_result text;
  alt_row public.raid_schedules;
begin
  -- 부캐 닉네임 + 본캐 비밀번호로 부르는 경우를 막는다. 연결은 본캐로만 한다.
  if exists (select 1 from public.member_alts where alt_nickname = nickname_value) then
    return 'bad_request';
  end if;

  verify_result := public._verify_member_password(nickname_value, p_password, false);

  if verify_result <> 'ok' then
    return verify_result;
  end if;

  if alt_value = '' or alt_value = nickname_value then
    return 'alt_invalid';
  end if;

  perform pg_advisory_xact_lock(hashtext('member_schedule:' || nickname_value));

  if exists (select 1 from public.member_alts where alt_nickname = alt_value) then
    return 'alt_taken';
  end if;

  if exists (select 1 from public.member_alts where owner_nickname = alt_value) then
    return 'alt_has_alts';
  end if;

  if (select count(*) from public.member_alts where owner_nickname = nickname_value) >= 5 then
    return 'alt_limit';
  end if;

  if exists (select 1 from public.member_credentials where nickname = alt_value) then
    verify_result := public._verify_member_password(alt_value, coalesce(p_alt_password, ''), false);

    if verify_result = 'locked' then
      return 'locked';
    end if;

    if verify_result <> 'ok' then
      return 'alt_invalid_password';
    end if;
  end if;

  -- 부캐가 이번 주에 본캐 · 다른 부캐와 같은 레이드를 같은 시간에 신청해 뒀으면 먼저 정리하게 한다.
  for alt_row in
    select * from public.raid_schedules
    where nickname = alt_value
      and attendance = '참'
      and updated_at >= public._current_week_start()
  loop
    if public._schedule_time_conflict(
      alt_value, alt_row.raid_name, alt_row.difficulty, alt_row.mode, alt_row.day_time_selection, nickname_value
    ) is not null then
      return 'alt_time_conflict';
    end if;
  end loop;

  -- 연결한 뒤에는 본캐 비밀번호만 쓴다.
  delete from public.member_credentials where nickname = alt_value;
  insert into public.member_alts (alt_nickname, owner_nickname) values (alt_value, nickname_value);

  return 'ok';
end;
$$;

-- 해제: 연결만 끊는다. 부캐의 신청 기록은 남고, 부캐 닉네임은 다시 초기 비밀번호로 로그인해 개인 비밀번호를 정한다.
--    반환값: 'ok' / 'invalid' / 'locked' / 'bad_request'
create or replace function public.member_unlink_alt(p_nickname text, p_password text, p_alt_nickname text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  nickname_value text := btrim(p_nickname);
  verify_result text;
begin
  if exists (select 1 from public.member_alts where alt_nickname = nickname_value) then
    return 'bad_request';
  end if;

  verify_result := public._verify_member_password(nickname_value, p_password, false);

  if verify_result <> 'ok' then
    return verify_result;
  end if;

  delete from public.member_alts
  where owner_nickname = nickname_value
    and alt_nickname = btrim(coalesce(p_alt_nickname, ''));

  if not found then
    return 'bad_request';
  end if;

  return 'ok';
end;
$$;

-- 10. 앱에서 호출할 수 있는 함수만 공개
revoke execute on function public.member_login(text, text) from public;
revoke execute on function public.member_setup_password(text, text, text, text, text) from public;
revoke execute on function public.member_set_password(text, text, text) from public;
revoke execute on function public.member_get_hint_question(text) from public;
revoke execute on function public.member_reset_password(text, text, text) from public;
revoke execute on function public.member_save_schedule(text, text, jsonb, jsonb) from public;
revoke execute on function public.member_delete_schedule(text, text, text, text, text) from public;
revoke execute on function public.member_delete_all_schedules(text, text) from public;
revoke execute on function public.member_link_alt(text, text, text, text) from public;
revoke execute on function public.member_unlink_alt(text, text, text) from public;

grant execute on function public.member_login(text, text) to anon, authenticated;
grant execute on function public.member_setup_password(text, text, text, text, text) to anon, authenticated;
grant execute on function public.member_set_password(text, text, text) to anon, authenticated;
grant execute on function public.member_get_hint_question(text) to anon, authenticated;
grant execute on function public.member_reset_password(text, text, text) to anon, authenticated;
grant execute on function public.member_save_schedule(text, text, jsonb, jsonb) to anon, authenticated;
grant execute on function public.member_delete_schedule(text, text, text, text, text) to anon, authenticated;
grant execute on function public.member_delete_all_schedules(text, text) to anon, authenticated;
grant execute on function public.member_link_alt(text, text, text, text) to anon, authenticated;
grant execute on function public.member_unlink_alt(text, text, text) to anon, authenticated;

-- 11. 테이블 직접 쓰기 막기 (읽기 정책 "Anyone can read ..."는 그대로 둔다)
drop policy if exists "Anyone can insert members" on public.members;
drop policy if exists "Anyone can update members" on public.members;
drop policy if exists "Anyone can delete members" on public.members;
drop policy if exists "Anyone can insert raid schedules" on public.raid_schedules;
drop policy if exists "Anyone can update raid schedules" on public.raid_schedules;
drop policy if exists "Anyone can delete raid schedules" on public.raid_schedules;

notify pgrst, 'reload schema';
