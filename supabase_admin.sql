-- 관리자 대신 처리
-- Supabase SQL Editor에서 이 파일 전체를 한 번 실행한다. 여러 번 실행해도 안전하다.
-- 먼저 실행해 둘 파일: supabase_member_password.sql(관리자 대신 처리 표시를 읽도록 고친 판),
--                      supabase_raid_runs.sql, supabase_raid_entries.sql, supabase_slot_status.sql
--
-- 동작
--   - 관리자는 admin_members 표에 닉네임(본캐)을 넣어 정한다. 앱은 관리자에게만 '관리자' 버튼을 보여 준다.
--   - 관리자는 자기 비밀번호로 다른 레기온원 대신 처리한다.
--       신청 넣기 · 빼기 · 옮기기, 참여 확정 · 확정 취소 · 일정 변경, 준비 완료 · 준비 취소, 횟수 제한 레이드 횟수 조정
--       → admin_act: 그 사람이 직접 누를 때와 같은 member_* 함수를 같은 규칙(정원 · 확정 시간 · 같은 시간 중복 등)으로 실행한다.
--         비밀번호 확인만 관리자 확인으로 바꾼다. (_verify_member_password가 이 함수 안에서만 통과시킨다)
--       비밀번호 초기화 · 잠금 풀기 · 부캐 연결 끊기
--       → admin_account
--   - 관리자가 한 일은 admin_action_log에 남는다. (누가 · 누구를 · 무엇을 · 언제)
--     관리자 화면의 '이번 주 관리 기록'에서 이번 주 것만 보여 주고(admin_recent_actions), 한 건씩 또는 모두 지울 수 있다(admin_delete_actions).
--     앱은 p_params에 기록에만 쓰는 값을 덧붙인다: p_admin_slot { day, time } 명단에서 뺀 시간,
--     p_admin_reason 'no_show' 시작한 뒤 출발하지 않은 사람을 뺌. (member_* 함수에는 넘기지 않는다)
--
-- 관리자: 조댕 (2026-12-02 사용자 결정). 이 파일을 실행하면 넣는다. (아래 1번)
--   다른 관리자를 더하거나 빼려면 (닉네임은 본캐로):
--   insert into public.admin_members (nickname) values ('관리자닉네임') on conflict do nothing;
--   delete from public.admin_members where nickname = '관리자닉네임';
--   조댕을 뺀 뒤 이 파일을 다시 실행하면 조댕이 다시 들어가니, 그때는 1번의 insert 줄도 지운다.
--
-- 관리자가 한 일 보기:
--   select created_at, admin_nickname, target_nickname, action, result from public.admin_action_log order by id desc limit 50;

-- 1. 관리자 목록 · 기록 (외부에서 직접 읽기 · 쓰기 불가: RLS만 켜고 정책은 두지 않는다)
create table if not exists public.admin_members (
  nickname text primary key,
  created_at timestamptz not null default now()
);

create table if not exists public.admin_action_log (
  id bigserial primary key,
  admin_nickname text not null,
  target_nickname text not null,
  action text not null,
  params jsonb not null default '{}'::jsonb,
  result jsonb,
  created_at timestamptz not null default now()
);

alter table public.admin_members enable row level security;
alter table public.admin_action_log enable row level security;
revoke all on public.admin_members from anon, authenticated;
revoke all on public.admin_action_log from anon, authenticated;

-- 관리자 (2026-12-02 사용자 결정)
insert into public.admin_members (nickname) values ('조댕') on conflict (nickname) do nothing;

-- 2. 관리자인지 (앱이 '관리자' 버튼을 보여 줄지 정할 때만 쓴다. 실제 권한은 아래 함수가 비밀번호와 함께 다시 확인한다)
create or replace function public.member_is_admin(p_nickname text)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select exists (select 1 from public.admin_members where nickname = btrim(coalesce(p_nickname, '')));
$$;

-- 관리자 확인: 관리자 목록에 있고 비밀번호가 맞아야 한다. 틀리면 그 관리자 계정의 실패 횟수가 늘어난다. (10번이면 5분 잠김)
--    반환값: 'ok' / 'not_admin' / 'invalid' / 'locked' / 'bad_request'(대신 처리 중에 다시 부름)
create or replace function public._verify_admin(p_admin_nickname text, p_admin_password text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  admin_value text := btrim(coalesce(p_admin_nickname, ''));
begin
  -- 대신 처리 표시가 켜진 채로 관리자 확인을 다시 하지 않는다. (비밀번호 확인이 통과돼 버리므로)
  if coalesce(current_setting('raid.admin_actor', true), '') <> '' then
    return 'bad_request';
  end if;

  if not exists (select 1 from public.admin_members where nickname = admin_value) then
    return 'not_admin';
  end if;

  return public._verify_member_password(admin_value, p_admin_password, false);
end;
$$;

revoke execute on function public._verify_admin(text, text) from public, anon, authenticated;

-- 3. 대신 처리 (신청 · 확정 · 일정 변경 · 준비 · 횟수)
--    p_action: 부를 함수 이름 (아래 목록만 된다), p_params: 그 함수의 인자에서 비밀번호만 뺀 것 ({ "p_nickname": 대상, ... })
--    반환값: 그 함수의 반환값 그대로, 또는 { "error": 'not_admin' | 'invalid' | 'locked' | 'bad_request' }
create or replace function public.admin_act(p_admin_nickname text, p_admin_password text, p_action text, p_params jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  admin_value text := btrim(coalesce(p_admin_nickname, ''));
  params jsonb := case when jsonb_typeof(p_params) = 'object' then p_params else '{}'::jsonb end;
  target text := btrim(coalesce(params->>'p_nickname', ''));
  verify_result text;
  result jsonb;
begin
  verify_result := public._verify_admin(admin_value, p_admin_password);

  if verify_result <> 'ok' then
    return jsonb_build_object('error', verify_result);
  end if;

  if target = '' then
    return jsonb_build_object('error', 'bad_request');
  end if;

  -- 이 호출 안에서만 대신 처리 표시를 켠다. (아래 member_* 함수의 비밀번호 확인이 통과된다)
  perform set_config('raid.admin_actor', admin_value, true);

  if p_action = 'member_save_schedule' then
    result := public.member_save_schedule(target, null, params->'p_member', params->'p_schedule');
  elsif p_action = 'member_delete_schedule' then
    result := public.member_delete_schedule(target, null, params->>'p_raid_name', params->>'p_difficulty', params->>'p_mode');
  elsif p_action = 'member_delete_all_schedules' then
    result := public.member_delete_all_schedules(target, null);
  elsif p_action = 'member_set_slot_status' then
    result := public.member_set_slot_status(
      target, null, (params->>'p_week_start')::date, params->>'p_day', params->>'p_time',
      params->>'p_raid_name', params->>'p_difficulty', params->>'p_mode', params->>'p_action'
    );
  elsif p_action = 'member_raid_rally' and params->>'p_action' in ('check', 'uncheck') then
    -- 준비 확인은 대신 '준비 완료 · 준비 취소'만 누른다. (호출 · 출발 · 취소는 그 시간대 사람이 한다)
    result := public.member_raid_rally(
      target, null, (params->>'p_week_start')::date, params->>'p_day', params->>'p_time',
      params->>'p_raid_name', params->>'p_difficulty', params->>'p_mode', params->>'p_action',
      null, coalesce((params->>'p_party')::integer, 1)
    );
  elsif p_action = 'member_adjust_raid_entries' then
    result := public.member_adjust_raid_entries(target, null, params->>'p_raid_name', (params->>'p_delta')::integer);
  else
    result := jsonb_build_object('error', 'bad_request');
  end if;

  perform set_config('raid.admin_actor', '', true);

  insert into public.admin_action_log (admin_nickname, target_nickname, action, params, result)
  values (
    admin_value,
    target,
    coalesce(p_action, ''),
    params,
    case when result ? 'error' then result else jsonb_build_object('ok', true) end
  );

  return result;
end;
$$;

-- 4. 계정 정리 (비밀번호 초기화 · 잠금 풀기 · 부캐 연결 끊기)
--    p_action: 'reset_password' 개인 비밀번호 · 찾기 답을 지운다. 그 사람은 초기 비밀번호로 로그인해 새로 정한다.
--              'unlock'         여러 번 틀려 잠긴 것을 바로 푼다.
--              'unlink_alt'     p_nickname(부캐)을 본캐에서 떼어 낸다. 부캐의 신청 기록은 남는다.
--    부캐 닉네임으로 초기화 · 잠금 풀기를 하면 그 부캐가 연결된 본캐 계정에 한다. (부캐는 따로 비밀번호가 없다)
--    반환값: 'ok' / 'not_admin' / 'invalid' / 'locked' / 'bad_request'
--            'no_password'(아직 개인 비밀번호를 정하지 않은 닉네임) / 'not_alt'(연결된 부캐가 아님)
create or replace function public.admin_account(p_admin_nickname text, p_admin_password text, p_action text, p_nickname text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  admin_value text := btrim(coalesce(p_admin_nickname, ''));
  target text := btrim(coalesce(p_nickname, ''));
  verify_result text;
  result text := 'ok';
begin
  verify_result := public._verify_admin(admin_value, p_admin_password);

  if verify_result <> 'ok' then
    return verify_result;
  end if;

  if target = '' then
    return 'bad_request';
  end if;

  if p_action = 'reset_password' then
    delete from public.member_credentials where nickname = public._account_nickname(target);

    if not found then
      result := 'no_password';
    end if;
  elsif p_action = 'unlock' then
    update public.member_credentials
    set failed_attempts = 0, locked_until = null
    where nickname = public._account_nickname(target);

    if not found then
      result := 'no_password';
    end if;
  elsif p_action = 'unlink_alt' then
    delete from public.member_alts where alt_nickname = target;

    if not found then
      result := 'not_alt';
    end if;
  else
    result := 'bad_request';
  end if;

  insert into public.admin_action_log (admin_nickname, target_nickname, action, result)
  values (admin_value, target, 'account:' || coalesce(p_action, ''), to_jsonb(result));

  return result;
end;
$$;

-- 5. 이번 주 관리 기록 (관리자만). 기록은 이번 주(수요일 0시부터) 것만, 최근 50건을 최근 순으로 보여 준다.
--    반환값: { "actions": [{ id, admin_nickname, target_nickname, action, params, result, created_at }, ...] }
--            또는 { "error": 'not_admin' | 'invalid' | 'locked' | 'bad_request' }
create or replace function public.admin_recent_actions(p_admin_nickname text, p_admin_password text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  verify_result text;
begin
  verify_result := public._verify_admin(p_admin_nickname, p_admin_password);

  if verify_result <> 'ok' then
    return jsonb_build_object('error', verify_result);
  end if;

  return jsonb_build_object('actions', coalesce((
    select jsonb_agg(to_jsonb(recent) order by recent.id desc)
    from (
      select id, admin_nickname, target_nickname, action, params, result, created_at
      from public.admin_action_log
      where created_at >= public._current_week_start()
      order by id desc
      limit 50
    ) recent
  ), '[]'::jsonb));
end;
$$;

-- 6. 관리 기록 지우기 (관리자만, 이번 주 기록만). p_ids: 지울 기록 번호들, null이면 이번 주 기록을 모두 지운다.
--    반환값: { "deleted": 지운 건수 } 또는 { "error": 'not_admin' | 'invalid' | 'locked' | 'bad_request' }
create or replace function public.admin_delete_actions(p_admin_nickname text, p_admin_password text, p_ids bigint[] default null)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  verify_result text;
  deleted_count integer;
begin
  verify_result := public._verify_admin(p_admin_nickname, p_admin_password);

  if verify_result <> 'ok' then
    return jsonb_build_object('error', verify_result);
  end if;

  if p_ids is not null and cardinality(p_ids) = 0 then
    return jsonb_build_object('error', 'bad_request');
  end if;

  delete from public.admin_action_log
  where created_at >= public._current_week_start()
    and (p_ids is null or id = any(p_ids));

  get diagnostics deleted_count = row_count;
  return jsonb_build_object('deleted', deleted_count);
end;
$$;

-- 7. 앱에서 호출할 수 있는 함수만 공개
revoke execute on function public.member_is_admin(text) from public;
revoke execute on function public.admin_act(text, text, text, jsonb) from public;
revoke execute on function public.admin_account(text, text, text, text) from public;
revoke execute on function public.admin_recent_actions(text, text) from public;
revoke execute on function public.admin_delete_actions(text, text, bigint[]) from public;
grant execute on function public.member_is_admin(text) to anon, authenticated;
grant execute on function public.admin_act(text, text, text, jsonb) to anon, authenticated;
grant execute on function public.admin_account(text, text, text, text) to anon, authenticated;
grant execute on function public.admin_recent_actions(text, text) to anon, authenticated;
grant execute on function public.admin_delete_actions(text, text, bigint[]) to anon, authenticated;
