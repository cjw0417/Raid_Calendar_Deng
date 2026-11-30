-- 오픈 전 미리 신청을 오픈하는 주로 넘기기 (루드라 챌린지, 2026-12-02 수요일 00시 오픈)
-- supabase_raid_runs.sql을 먼저 실행한 뒤, Supabase SQL Editor에서 이 파일 전체를 한 번 실행한다.
-- 여러 번 실행해도 안전하다. (예약 작업은 하나만 남는다)
--
-- 왜 필요한가
--   앱과 DB는 '이번 주 수요일 00시 이후에 저장한 신청'만 이번 주 신청으로 본다.
--   오픈 전 주(11/30 ~ 12/1)에 미리 받은 루드라 챌린지 신청은 12/2 00시가 되면 지난주 신청이 되어 일정표에서 빠진다.
--   그래서 오픈 시각에 그 신청들의 저장 시각(updated_at)을 지금으로 바꿔 새 주 신청으로 옮긴다.
--   시간대별 신청 순서(slot_signed_at)는 그대로 둔다. 먼저 미리 신청한 사람이 먼저다.
--
-- 동작
--   - 12/2 00:00 (한국 시간) = 12/1 15:00 UTC에 예약 작업이 한 번 돌고, 돈 뒤에는 예약을 스스로 지운다.
--   - 옮기는 대상: raid_name이 '루드라 챌린지'이고 지난주(오픈 전 주)에 저장된 신청.
--   - 앱은 오픈 전에 수~일 시간만 받는다. 이번 주에는 이미 지난 시간이라 알림 · 준비 확인이 돌지 않고,
--     옮긴 뒤에는 새 주의 같은 요일 · 시간(12/2 수 ~ 12/6 일)이 된다.
--
-- 예약이 잡혔는지 확인:
--   select jobname, schedule, command from cron.job where jobname = 'preopen-rudra-challenge';
-- 예약 시각을 놓쳤으면 오픈한 주(12/2 ~ 12/8) 안에 직접 실행해도 된다. 옮긴 건수를 돌려준다:
--   select public.carry_over_preopen_schedules('루드라 챌린지');

create or replace function public.carry_over_preopen_schedules(p_raid_name text)
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  moved integer;
begin
  -- 저장할 때 신청 순서를 지금 시각으로 다시 매기는 트리거를 잠시 끈다. (지난주 행을 고치면 새 주 신청으로 보고 다시 매긴다)
  -- 같은 트랜잭션 안이라 중간에 실패하면 끈 것도 함께 되돌려진다.
  alter table public.raid_schedules disable trigger raid_schedules_slot_signed_at;

  -- updated_at은 raid_schedules_updated_at 트리거가 지금 시각으로 채운다.
  update public.raid_schedules
  set updated_at = now()
  where raid_name = p_raid_name
    and updated_at >= public._current_week_start() - interval '7 days'
    and updated_at < public._current_week_start();

  get diagnostics moved = row_count;

  alter table public.raid_schedules enable trigger raid_schedules_slot_signed_at;

  return moved;
end;
$$;

revoke execute on function public.carry_over_preopen_schedules(text) from public, anon, authenticated;

-- [예약 작업] 여기부터는 Supabase의 pg_cron을 쓴다. (pg_cron은 UTC 기준)
create extension if not exists pg_cron with schema pg_catalog;

select cron.unschedule(jobid) from cron.job where jobname = 'preopen-rudra-challenge';
select cron.schedule(
  'preopen-rudra-challenge',
  '0 15 1 12 *',
  $job$select public.carry_over_preopen_schedules('루드라 챌린지'); select cron.unschedule('preopen-rudra-challenge');$job$
);
