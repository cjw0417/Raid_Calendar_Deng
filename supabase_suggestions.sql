-- 건의함 (익명, 2026-12-02 사용자 결정)
-- Supabase SQL Editor에서 이 파일 전체를 한 번 실행한다. 여러 번 실행해도 안전하다.
-- 먼저 실행해 둘 파일: supabase_member_password.sql, supabase_admin.sql (비밀번호 · 관리자 확인 함수를 쓴다)
--
-- 동작
--   - 레기온원은 앱의 '건의하기'에서 글을 보낸다. 레기온원인지 비밀번호로 확인하지만, 이름은 어디에도 저장하지 않는다.
--   - 쓴 사람의 기기가 만든 무작위 열쇠(owner_key)를 함께 저장해, 그 기기에서만 '내 건의'의 처리 상태를 볼 수 있다.
--     관리자 함수는 열쇠를 돌려주지 않고, 열쇠로는 누가 썼는지 알 수 없다.
--   - 보낸 날은 날짜만 남긴다(시각 없음). 시각으로 누가 썼는지 맞춰 보지 못하게 한다.
--   - 하루(한국 날짜)에 모두 합쳐 50건까지만 받는다. (장난 글 막기)
--   - 디스코드로 알리지 않는다. 관리자는 관리자 화면의 '건의함'에서 본다.
--   - 상태: 'new' 새 건의(쓴 사람에게는 받음) → 'read' 읽음 → 'done' 반영함 / 'declined' 안 하기로 함
--     관리자가 건의함을 열면 새 건의는 읽음으로 바뀐다. 관리자는 지울 수도 있다(되돌릴 수 없다).
--
-- 건의 보기 (관리자):
--   select id, created_on, status, body from public.suggestions order by id desc;

-- 1. 건의 (외부에서 직접 읽기 · 쓰기 불가: RLS만 켜고 정책은 두지 않는다)
create table if not exists public.suggestions (
  id bigserial primary key,
  body text not null,
  owner_key text not null,
  status text not null default 'new',
  created_on date not null default ((now() at time zone 'Asia/Seoul')::date),
  -- 관리자가 상태를 바꾼 시각. 보낼 때는 비워 둔다. (보낸 시각이 남지 않게)
  updated_at timestamptz
);

-- 예전 판(보낼 때 updated_at에 시각을 넣던 판)으로 만든 표도 고친다. 아직 아무도 손대지 않은 새 건의의 시각은 지운다.
alter table public.suggestions alter column updated_at drop not null;
alter table public.suggestions alter column updated_at drop default;
update public.suggestions set updated_at = null where status = 'new';

create index if not exists suggestions_owner_key_idx on public.suggestions (owner_key);

alter table public.suggestions enable row level security;
revoke all on public.suggestions from anon, authenticated;
revoke all on sequence public.suggestions_id_seq from anon, authenticated;

-- 2. 건의 보내기 (레기온원). p_owner_key: 기기가 만든 무작위 16진수 32~64자
--    반환값: { "suggestion": { id, body, status, created_on } }
--            또는 { "error": 'invalid' | 'locked' | 'bad_request' | 'too_short' | 'too_long' | 'daily_limit' }
create or replace function public.member_submit_suggestion(p_nickname text, p_password text, p_body text, p_owner_key text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  verify_result text;
  body_value text := btrim(coalesce(p_body, ''));
  key_value text := btrim(coalesce(p_owner_key, ''));
  today date := (now() at time zone 'Asia/Seoul')::date;
  inserted public.suggestions;
begin
  if key_value !~ '^[0-9a-f]{32,64}$' then
    return jsonb_build_object('error', 'bad_request');
  end if;

  if char_length(body_value) < 5 then
    return jsonb_build_object('error', 'too_short');
  end if;

  if char_length(body_value) > 1000 then
    return jsonb_build_object('error', 'too_long');
  end if;

  verify_result := public._verify_member_password(p_nickname, p_password, false);

  if verify_result <> 'ok' then
    return jsonb_build_object('error', verify_result);
  end if;

  if (select count(*) from public.suggestions where created_on = today) >= 50 then
    return jsonb_build_object('error', 'daily_limit');
  end if;

  insert into public.suggestions (body, owner_key, created_on)
  values (body_value, key_value, today)
  returning * into inserted;

  return jsonb_build_object('suggestion', jsonb_build_object(
    'id', inserted.id, 'body', inserted.body, 'status', inserted.status, 'created_on', inserted.created_on
  ));
end;
$$;

-- 3. 내 건의 (그 기기의 열쇠로 찾는다). 비밀번호는 받지 않는다: 열쇠를 가진 기기만 볼 수 있다.
--    반환값: { "suggestions": [{ id, body, status, created_on }, ...] } (최근 순, 50건까지) 또는 { "error": 'bad_request' }
create or replace function public.member_my_suggestions(p_owner_keys text[])
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if p_owner_keys is null or cardinality(p_owner_keys) > 50 then
    return jsonb_build_object('error', 'bad_request');
  end if;

  return jsonb_build_object('suggestions', coalesce((
    select jsonb_agg(jsonb_build_object('id', mine.id, 'body', mine.body, 'status', mine.status, 'created_on', mine.created_on) order by mine.id desc)
    from (
      select id, body, status, created_on
      from public.suggestions
      where owner_key = any(p_owner_keys)
      order by id desc
      limit 50
    ) mine
  ), '[]'::jsonb));
end;
$$;

-- 4. 건의함 (관리자). p_mark_read가 true면 돌려준 뒤 새 건의를 읽음으로 바꾼다. (돌려주는 목록에는 새 건의로 보인다)
--    반환값: { "suggestions": [{ id, body, status, created_on }, ...] } (최근 순, 200건까지)
--            또는 { "error": 'not_admin' | 'invalid' | 'locked' | 'bad_request' }
create or replace function public.admin_suggestions(p_admin_nickname text, p_admin_password text, p_mark_read boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  verify_result text;
  listed jsonb;
begin
  verify_result := public._verify_admin(p_admin_nickname, p_admin_password);

  if verify_result <> 'ok' then
    return jsonb_build_object('error', verify_result);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', recent.id, 'body', recent.body, 'status', recent.status, 'created_on', recent.created_on) order by recent.id desc), '[]'::jsonb)
  into listed
  from (
    select id, body, status, created_on
    from public.suggestions
    order by id desc
    limit 200
  ) recent;

  if coalesce(p_mark_read, false) then
    update public.suggestions set status = 'read', updated_at = now() where status = 'new';
  end if;

  return jsonb_build_object('suggestions', listed);
end;
$$;

-- 5. 건의 상태 바꾸기 · 지우기 (관리자). p_status: 'read' | 'done' | 'declined' | 'delete'(지우기)
--    반환값: { "ok": true } 또는 { "error": 'not_admin' | 'invalid' | 'locked' | 'bad_request' | 'not_found' }
create or replace function public.admin_set_suggestion(p_admin_nickname text, p_admin_password text, p_id bigint, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  verify_result text;
  changed_count integer;
begin
  verify_result := public._verify_admin(p_admin_nickname, p_admin_password);

  if verify_result <> 'ok' then
    return jsonb_build_object('error', verify_result);
  end if;

  if p_id is null or coalesce(p_status, '') not in ('read', 'done', 'declined', 'delete') then
    return jsonb_build_object('error', 'bad_request');
  end if;

  if p_status = 'delete' then
    delete from public.suggestions where id = p_id;
  else
    update public.suggestions set status = p_status, updated_at = now() where id = p_id;
  end if;

  get diagnostics changed_count = row_count;

  if changed_count = 0 then
    return jsonb_build_object('error', 'not_found');
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

-- 6. 앱에서 호출할 수 있는 함수만 공개
revoke execute on function public.member_submit_suggestion(text, text, text, text) from public;
revoke execute on function public.member_my_suggestions(text[]) from public;
revoke execute on function public.admin_suggestions(text, text, boolean) from public;
revoke execute on function public.admin_set_suggestion(text, text, bigint, text) from public;
grant execute on function public.member_submit_suggestion(text, text, text, text) to anon, authenticated;
grant execute on function public.member_my_suggestions(text[]) to anon, authenticated;
grant execute on function public.admin_suggestions(text, text, boolean) to anon, authenticated;
grant execute on function public.admin_set_suggestion(text, text, bigint, text) to anon, authenticated;
