// 임시 인메모리 PostgreSQL(PGlite)에서 프로젝트 SQL 파일을 실제로 실행해 신청 순서 · 정원 · 시작 · 알림 동작을 확인한다.
// 운영 DB에는 접속하지 않는다. 실행: npm run test:sql
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8')
const db = new PGlite({ extensions: { pgcrypto } })
let failures = 0

const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : `\n  실제: ${JSON.stringify(actual)}\n  기대: ${JSON.stringify(expected)}`}`)
}
const rows = async (sql, params) => (await db.query(sql, params)).rows

// Supabase 환경 흉내: 역할, 확장 스키마, pg_net(전송 내용을 표에 남기는 대역), 실시간 publication
await db.exec(`
  create role anon; create role authenticated;
  create schema if not exists extensions;
  create extension if not exists pgcrypto with schema extensions;
  create schema net;
  create table net.sent (id serial primary key, body jsonb);
  create function net.http_post(url text, body jsonb, headers jsonb) returns bigint language sql as $$ insert into net.sent(body) values (body) returning id::bigint $$;
  create publication supabase_realtime;
`)

const stripExtension = (sql) => sql.replace(/create extension if not exists pg_net[^;]*;/, '')
await db.exec(read('supabase_schema.sql'))
// 예전 중복 확인 함수(5개 인자)가 있는 운영 DB에 다시 실행하는 경우도 함께 본다.
await db.exec(`create function public._schedule_time_conflict(text, text, text, text, jsonb) returns jsonb language sql as $$ select null::jsonb $$`)
await db.exec(read('supabase_member_password.sql'))
await db.exec(read('supabase_member_password.sql'))
await db.exec(read('supabase_schedule_archive.sql'))
// 여러 번 실행해도 안전한지 보려고 두 번 실행한다.
await db.exec(stripExtension(read('supabase_raid_runs.sql')))
await db.exec(stripExtension(read('supabase_raid_runs.sql')))
console.log('PASS SQL 파일 전체 실행 (raid_runs 2회)')

// 파티 칸이 생기기 전의 운영 DB: 시간대 · 레이드 조합마다 한 줄인 고유 조건이 있다. 다시 실행하면 파티까지 넣은 조건으로 바뀌어야 한다.
await db.exec(`alter table public.raid_runs add constraint raid_runs_week_start_day_time_raid_name_difficulty_mode_key unique (week_start, day, time, raid_name, difficulty, mode)`)
await db.exec(stripExtension(read('supabase_raid_runs.sql')))
check('예전 고유 조건(파티 없음)은 지움', (await rows(`select count(*)::int c from pg_constraint where conrelid='public.raid_runs'::regclass and contype='u'`))[0].c, 0)
check('파티까지 넣은 고유 조건', (await rows(`select count(*)::int c from pg_indexes where tablename='raid_runs' and indexname='raid_runs_slot_party_key'`))[0].c, 1)

check('새 설치의 초기 비밀번호는 임의 숫자 8자리', /^\d{8}$/.test((await rows(`select value from public.app_settings where key='initial_password'`))[0].value), true)

await db.exec(`insert into public.members (nickname, days, times) values ('옛방식', '{금}', '{21:00}')`)
await db.exec(stripExtension(read('supabase_raid_runs.sql')))
check('members의 옛 시간 값 정리', (await rows(`select days, times from public.members where nickname='옛방식'`))[0], { days: [], times: [] })

const beforeCron = read('supabase_raid_reminders.sql').split('-- [예약 작업]')[0]
await db.exec(beforeCron)
await db.exec(beforeCron)
console.log('PASS 자동 알림 SQL 실행 (예약 작업 부분 제외, 2회)')

check('실시간 대상 4개 등록 (직접 배치 포함)', (await rows(`select tablename from pg_publication_tables where pubname='supabase_realtime' order by 1`)).map((r) => r.tablename), ['members', 'raid_runs', 'raid_schedules', 'raid_slot_layouts'])

await db.exec(`update public.app_settings set value='https://discord.example/webhook' where key='discord_webhook_url'`)

// 테스트 계정: 비밀번호 검증 함수만 대역으로 바꾼다. (비밀번호 로직은 이번 수정 범위 밖)
await db.exec(`
  create or replace function public._verify_member_password(p_nickname text, p_password text, p_allow_initial boolean)
  returns text language sql as $$ select 'ok'::text $$;
`)

const selection = (...slots) => {
  const out = {}
  for (const [day, time] of slots) (out[day] ??= []).push(time)
  return out
}
const save = async (nick, sel, { lead = 'X', power = '600~700k', cls = '검성', raid = '무스펠', difficulty = '보통' } = {}) => {
  const res = await rows(`select public.member_save_schedule($1,'pw',$2::jsonb,$3::jsonb) r`, [
    nick,
    JSON.stringify({ attendance: '참', class_name: cls, power, lead_ready: lead }),
    JSON.stringify({ nickname: nick, raid_name: raid, difficulty, mode: '트라이', days: Object.keys(sel), times: [...new Set(Object.values(sel).flat())], day_time_selection: sel, attendance: '참', class_name: cls, power, lead_ready: lead }),
  ])
  if (res[0].r.error) throw new Error(`${nick} 저장 실패: ${JSON.stringify(res[0].r)}`)
  return res[0].r
}
const weekStart = (await rows(`select (public._current_week_start() at time zone 'Asia/Seoul')::date::text d`))[0].d
const rally = async (nick, action, day = '금', time = '21:00') => (await rows(
  `select public.member_raid_rally($1,'pw',$2::date,$3,$4,'무스펠','보통','트라이',$5) r`,
  [nick, weekStart, day, time, action],
))[0].r
// 파티를 골라 준비 확인 (members: 출발 인원, 없으면 null)
const rallyParty = async (nick, action, party, members = null, day = '금', time = '21:00') => (await rows(
  `select public.member_raid_rally($1,'pw',$2::date,$3,$4,'무스펠','보통','트라이',$5,$6::text[],$7) r`,
  [nick, weekStart, day, time, action, members, party],
))[0].r
// 1공대 인원 (먼저 신청한 10명). party 2는 그다음 10명.
const roster = async (day = '금', time = '21:00', party = 1) => (await rows(
  `select nickname from public._raid_party_roster($1::date,$2,$3,'무스펠','보통','트라이',$4)`, [weekStart, day, time, party],
)).map((r) => r.nickname)
// 2공대까지의 정원
const slotRoster = async (day = '금', time = '21:00') => (await rows(
  `select nickname from public._raid_slot_roster($1::date,$2,$3,'무스펠','보통','트라이')`, [weekStart, day, time],
)).map((r) => r.nickname)

// 1. 먼저 신청한 사람이 정원에 들어가고, 다시 저장해도 순서가 그대로인지
const names = Array.from({ length: 12 }, (_, i) => `유저${String(i + 1).padStart(2, '0')}`)
for (const nick of names) {
  await db.exec(`select pg_sleep(0.002)`)
  await save(nick, selection(['금', '21:00']))
}
check('신청 순서대로 앞 10명이 1공대', await roster(), names.slice(0, 10))
check('11번째부터 2공대', await roster('금', '21:00', 2), names.slice(10))
check('2공대까지 정원 (20명까지)', await slotRoster(), names)
check('파티 번호는 1 · 2만', (await rows(`select count(*)::int c from public._raid_party_roster($1::date,'금','21:00','무스펠','보통','트라이',3)`, [weekStart]))[0].c, 0)

const before = (await rows(`select slot_signed_at from public.raid_schedules where nickname='유저01'`))[0].slot_signed_at['금|21:00']
await db.exec(`select pg_sleep(0.01)`)
const resaved = await save('유저01', selection(['금', '21:00'], ['토', '20:00']))
const after = resaved.schedule.slot_signed_at
check('다시 저장해도 기존 시간대 신청 시각 유지', after['금|21:00'], before)
check('새로 넣은 시간대는 새 시각', after['토|20:00'] !== before && Boolean(after['토|20:00']), true)
check('다시 저장해도 1공대 순서 유지', await roster(), names.slice(0, 10))

const removed = await save('유저01', selection(['토', '20:00']))
check('뺀 시간대는 신청 시각에서도 빠짐', Object.keys(removed.schedule.slot_signed_at), ['토|20:00'])
check('1번이 빠지면 2공대 1번이 1공대로', await roster(), names.slice(1, 11))
await save('유저01', selection(['금', '21:00'], ['토', '20:00']))
check('뺐다가 1분 안에 다시 넣으면 원래 순서', await roster(), names.slice(0, 10))

await save('유저01', selection(['토', '20:00']))
await db.exec(`update public.raid_slot_removed set removed_at = now() - interval '2 minutes'`)
await save('유저01', selection(['금', '21:00'], ['토', '20:00']))
check('1분이 지나 다시 넣으면 맨 뒤로', (await rows(
  `select nickname from public._raid_slot_voters($1::date,'금','21:00','무스펠','보통','트라이') v
   order by date_trunc('milliseconds', coalesce((v.slot_signed_at->>'금|21:00')::timestamptz, v.updated_at)) desc limit 1`, [weekStart],
))[0].nickname, '유저01')

await rows(`select public.member_delete_schedule('유저02','pw','무스펠','보통','트라이')`)
check('삭제하면 정원에서 빠짐', (await roster()).includes('유저02'), false)
await save('유저02', selection(['금', '21:00']))
check('삭제를 되돌리면 원래 순서', (await roster())[0], '유저02')

// 대기 → 정원 알림: 지난 시간은 알리지 않으므로 이번 주 마지막 날 밤 시간대로 확인한다.
// 2공대까지 20명이 정원이라 22명이 신청하면 21 · 22번째가 대기다.
const promoteNames = Array.from({ length: 22 }, (_, i) => `승격${String(i + 1).padStart(2, '0')}`)
const isLastHour = (await rows(`select (select public._current_week_start()) + interval '6 days 23 hours' <= now() as v`))[0].v
if (isLastHour) {
  console.log('SKIP 대기 → 정원 알림: 화요일 23시 이후에는 미래 시간대가 없어 건너뜀')
} else {
  const sentCount = async () => (await rows(`select count(*)::int c from net.sent`))[0].c
  const lastSent = async () => (await rows(`select body from net.sent order by id desc limit 1`))[0].body
  for (const nick of promoteNames) {
    await db.exec(`select pg_sleep(0.002)`)
    await save(nick, selection(['화', '23:00']))
  }
  let sent = await sentCount()
  await save('승격22', selection(['화', '22:00']))
  check('대기자가 빠지면 알림 없음', await sentCount(), sent)
  await save('승격22', selection(['화', '23:00']))

  sent = await sentCount()
  await rows(`select public.member_delete_schedule('승격03','pw','무스펠','보통','트라이')`)
  check('정원이 빠지면 알림 1건', await sentCount(), sent + 1)
  const promotedMessage = await lastSent()
  check('알림 제목', promotedMessage.embeds[0].title, '🎟 대기에서 정원으로')
  check('올라온 사람(21번째)이 알림에 있음', promotedMessage.embeds[0].description.endsWith('승격21'), true)
  check('알림의 시간대', promotedMessage.embeds[0].description.includes('(화) 23:00 · 무스펠 · 보통 · 트라이'), true)

  // 2공대에서 빠져도 대기 1번이 정원으로 올라온다.
  sent = await sentCount()
  await rows(`select public.member_delete_schedule('승격15','pw','무스펠','보통','트라이')`)
  check('2공대가 빠지면 알림 1건', await sentCount(), sent + 1)
  check('2공대로 올라온 사람이 알림에 있음', (await lastSent()).embeds[0].description.endsWith('승격22'), true)

  for (const nick of ['승격19', '승격20', '승격21', '승격22']) {
    await rows(`select public.member_delete_schedule($1,'pw','무스펠','보통','트라이')`, [nick])
  }
  const afterDrop = await sentCount()
  await rows(`select public.member_delete_schedule('승격01','pw','무스펠','보통','트라이')`)
  check('대기자가 없으면 알림 없음', await sentCount(), afterDrop)
}

// 2. 지난주 행을 다시 저장하면 새 신청이 되는지
await db.exec(`alter table public.raid_schedules disable trigger user`)
await db.exec(`update public.raid_schedules set updated_at = public._current_week_start() - interval '3 days', slot_signed_at='{"금|21:00":"2020-01-01T00:00:00+00:00"}' where nickname='유저12'`)
await db.exec(`alter table public.raid_schedules enable trigger user`)
const newWeek = await save('유저12', selection(['금', '21:00']))
check('지난주 행을 다시 저장하면 이번 주 시각으로', newWeek.schedule.slot_signed_at['금|21:00'].startsWith('2020'), false)
check('지난주 행은 보관 테이블에 남음', (await rows(`select count(*)::int c from public.raid_schedule_archive where nickname='유저12'`))[0].c, 1)

// 3. 컬럼 추가 전 기존 행(시각 기록 없음)의 처리
await db.exec(`alter table public.raid_schedules disable trigger user`)
await db.exec(`update public.raid_schedules set slot_signed_at='{}' where nickname='유저11'`)
await db.exec(`alter table public.raid_schedules enable trigger user`)
const oldUpdated = (await rows(`select updated_at from public.raid_schedules where nickname='유저11'`))[0].updated_at
const legacy = await save('유저11', selection(['금', '21:00']))
check('기록 없던 기존 행은 마지막 저장 시각을 신청 시각으로', new Date(legacy.schedule.slot_signed_at['금|21:00']).getTime(), new Date(oldUpdated).getTime())

// 4. 준비 확인은 파티마다 그 파티 인원만 센다
const current = await roster()
const overflow = await roster('금', '21:00', 2)
check('2공대 인원 있음', overflow.length > 0 && overflow.every((n) => !current.includes(n)), true)
check('2공대 사람은 1공대 준비 확인을 시작할 수 없음', (await rally(overflow[0], 'call')).error, 'other_party')
let result = await rally(current[0], 'call')
check('호출 성공', result.error ?? 'ok', 'ok')
check('호출 알림 제목에 1공대', (await rows(`select body from net.sent order by id desc limit 1`))[0].body.embeds[0].title, '📣 준비 확인 | 무스펠 · 보통 · 트라이 · 1공대')
check('2공대 사람은 1공대 준비 완료를 누를 수 없음', (await rally(overflow[0], 'check')).error, 'other_party')
for (const nick of current.slice(1, 9)) await rally(nick, 'check')
result = await rally(current[9], 'check').then(() => rows(`select gathered_at is not null g from public.raid_runs where day='금' and time='21:00' and party=1`))
check('1공대 10명이 다 누르면 2공대 없이도 전원 준비', result[0].g, true)

const gatheredMsg = (await rows(`select body from net.sent order by id desc limit 1`))[0].body
check('전원 준비 알림 제목', gatheredMsg.embeds[0].title.startsWith('✅ 전원 준비'), true)
check('전원 준비 알림 인원 문구', gatheredMsg.embeds[0].fields[0].value, '10명 모두 준비됐어요')

result = await rows(`select public.member_set_raid_run_status($1,'pw',$2::date,'금','21:00','무스펠','보통','트라이','cleared','O') r`, [current[0], weekStart])
check('전원 준비 뒤 클리어 표시', result[0].r.error ?? 'ok', 'ok')

// 2공대는 따로 준비 확인 · 시작 · 클리어
check('1공대 사람은 2공대 준비 확인을 시작할 수 없음', (await rallyParty(current[1], 'call', 2)).error, 'other_party')
result = await rallyParty(overflow[0], 'call', 2)
check('2공대 호출 성공 (1공대와 다른 기록)', [result.error ?? 'ok', result.run.party, result.run.rally_checkins], ['ok', 2, [overflow[0]]])
check('2공대 호출 알림 제목', (await rows(`select body from net.sent order by id desc limit 1`))[0].body.embeds[0].title, '📣 준비 확인 | 무스펠 · 보통 · 트라이 · 2공대')
check('2공대 호출 알림 인원은 2공대만', (await rows(`select body from net.sent order by id desc limit 1`))[0].body.embeds[0].fields.find((f) => f.name.includes('인원') && f.inline)?.value, `${overflow.length}명`)
check('1공대로 이미 출발한 사람은 2공대 출발 인원으로 못 고름', (await rallyParty(overflow[0], 'start', 2, [overflow[0], current[0]])).error, 'in_other_party')
for (const nick of overflow.slice(1)) await rallyParty(nick, 'check', 2)
check('2공대가 다 누르면 2공대 전원 준비', (await rows(`select gathered_at is not null g from public.raid_runs where day='금' and time='21:00' and party=2`))[0].g, true)
check('2공대 클리어 전에는 클리어 기록 없음', (await rows(`select cleared from public.raid_runs where day='금' and time='21:00' and party=2`))[0].cleared, null)
result = (await rows(`select public.member_set_raid_run_status($1,'pw',$2::date,'금','21:00','무스펠','보통','트라이','cleared','X',2) r`, [overflow[0], weekStart]))[0].r
check('2공대만 실패(X)로 표시, 1공대는 그대로', [result.run.cleared, (await rows(`select cleared from public.raid_runs where day='금' and time='21:00' and party=1`))[0].cleared], ['X', 'O'])
check('파티 번호가 틀리면 거절', (await rallyParty(overflow[0], 'check', 3)).error, 'bad_request')

// 5. 이 인원으로 시작
const sat = selection(['토', '21:00'])
for (const nick of ['가', '나', '다']) await save(nick, sat)
result = await rally('가', 'start', '토', '21:00')
check('호출 전에는 시작 불가', result.error, 'not_called')
await rally('가', 'call', '토', '21:00')
check('한 명이 안 눌러 아직 전원 준비 아님', (await rows(`select gathered_at is null n from public.raid_runs where day='토' and time='21:00'`))[0].n, true)
result = await rows(`select public.member_set_raid_run_status('가','pw',$1::date,'토','21:00','무스펠','보통','트라이','cleared','O') r`, [weekStart])
check('시작 전에는 클리어 불가', result[0].r.error, 'not_gathered')
await rally('나', 'check', '토', '21:00')
result = await rally('다', 'start', '토', '21:00')
check('이 인원으로 시작 성공', result.error ?? 'ok', 'ok')
check('시작하면 전원 준비 상태', Boolean(result.run.gathered_at), true)
const startMsg = (await rows(`select body from net.sent order by id desc limit 1`))[0].body
check('시작 알림 제목', startMsg.embeds[0].title.startsWith('▶️ 이 인원으로 시작'), true)
check('시작 알림 인원 문구', startMsg.embeds[0].fields[0].value, '2/3명 출발')
check('시작 알림에는 출발하는 사람만', startMsg.embeds[0].fields.find((f) => f.name === '참여 인원')?.value, '가, 나')
check('시작 알림에 함께 출발하지 않는 사람', startMsg.embeds[0].fields.find((f) => f.name.includes('출발 안 함'))?.value, '다')
result = await rally('다', 'start', '토', '21:00')
check('이미 시작했으면 다시 시작 불가', result.error, 'already_gathered')
result = await rows(`select public.member_set_raid_run_status('가','pw',$1::date,'토','21:00','무스펠','보통','트라이','cleared','O') r`, [weekStart])
check('시작 뒤에는 클리어 가능', result[0].r.error ?? 'ok', 'ok')
result = await rally('외부인', 'start', '토', '21:00')
check('신청 안 한 사람은 시작 불가', result.error, 'not_participant')

// 6. 24:00 표기와 대기 필드
await save('심야', selection(['수', '00:00']))
await rally('심야', 'call', '수', '00:00')
const nightMsg = (await rows(`select body from net.sent order by id desc limit 1`))[0].body
check('알림의 00:00은 24:00으로', nightMsg.embeds[0].description.includes('24:00'), true)

await db.exec(`delete from public.raid_runs`)
const callMsgBefore = (await rows(`select count(*)::int c from net.sent`))[0].c
await rally(current[0], 'call')
const overflowMsg = (await rows(`select body from net.sent order by id desc limit 1`))[0].body
check('호출 알림 전송', (await rows(`select count(*)::int c from net.sent`))[0].c, callMsgBefore + 1)
check('2공대 인원은 대기로 안 나옴', Boolean(overflowMsg.embeds[0].fields.find((f) => f.name.includes('대기'))), false)
check('호출 알림 인원은 1공대 기준', overflowMsg.embeds[0].fields.find((f) => f.name.includes('인원') && f.inline)?.value, '10명')

// 7. 자동 알림
const reminderNames = Array.from({ length: 10 }, (_, i) => `알림${i + 1}`)
for (const nick of reminderNames) await save(nick, selection(['일', '21:00']))
for (const nick of reminderNames.slice(0, 9)) await save(`${nick}적음`, selection(['일', '20:00']))
const atKst = (clock, addDays = 4) => `(select ($1::date + ${addDays} + time '${clock}') at time zone 'Asia/Seoul')`
const remind = async (clock) => (await rows(`select public._send_raid_reminders(${atKst(clock)}) c`, [weekStart]))[0].c
const remind2 = async (clock, addDays) => (await rows(`select public._send_raid_reminders(${atKst(clock, addDays)}) c`, [weekStart]))[0].c
const reminderSentCount = async () => (await rows(`select count(*)::int c from net.sent`))[0].c

check('시작 30분 넘게 남으면 알림 없음', await remind('20:20'), 0)
check('시작 30분 안쪽이면 알림', await remind('20:40'), 1)
const reminderMsg = (await rows(`select body from net.sent order by id desc limit 1`))[0].body
check('자동 알림 제목', reminderMsg.embeds[0].title, '⏰ 곧 시작 | 무스펠 · 보통 · 트라이')
check('자동 알림 인원', reminderMsg.embeds[0].fields.find((f) => f.name.includes('인원') && f.inline)?.value, '10명')
check('같은 시간대는 한 번만 알림', await remind('20:45'), 0)
check('기준 인원보다 적으면 알림 없음', await remind('19:40'), 0)

await db.exec(`update public.app_settings set value='9' where key='reminder_min_members'`)
check('기준 인원을 낮추면 알림', await remind('19:40'), 1)

await save('호출됨', selection(['일', '23:00']))
await rally('호출됨', 'call', '일', '23:00')
await db.exec(`update public.app_settings set value='1' where key='reminder_min_members'`)
const beforeCalled = await reminderSentCount()
check('이미 준비 확인을 시작했으면 알림 없음', await remind('22:40'), 0)
check('자동 알림 추가 전송 없음', await reminderSentCount(), beforeCalled)

// 2공대까지 찬 시간대는 파티마다 따로 알린다. (기준 3명: 1공대 10명, 2공대 3명)
await db.exec(`update public.app_settings set value='3' where key='reminder_min_members'`)
for (let i = 1; i <= 13; i += 1) {
  await db.exec(`select pg_sleep(0.002)`)
  await save(`두공대${i}`, selection(['일', '22:00']))
}
const beforeTwoParty = await reminderSentCount()
check('2공대 시간대는 파티마다 자동 알림', await remind('21:40'), 2)
check('파티마다 제목과 인원', (await rows(`select body from net.sent where id > $1 order by id`, [beforeTwoParty])).map((r) => [
  r.body.embeds[0].title,
  r.body.embeds[0].fields.find((f) => f.name.includes('인원') && f.inline)?.value,
]), [['⏰ 곧 시작 | 무스펠 · 보통 · 트라이 · 1공대', '10명'], ['⏰ 곧 시작 | 무스펠 · 보통 · 트라이 · 2공대', '3명']])

// 8. 초월(에라쿠스 유적)은 5인 1파티라 정원이 5명
check('레이드별 정원', (await rows(`select public._raid_full_size('에라쿠스 유적') a, public._raid_full_size('무스펠') b`))[0], { a: 5, b: 10 })
const erakusNames = Array.from({ length: 7 }, (_, i) => `초월${i + 1}`)
for (const nick of erakusNames) {
  await db.exec(`select pg_sleep(0.002)`)
  await save(nick, selection(['화', '22:00']), { raid: '에라쿠스 유적', difficulty: '1단계' })
}
const erakusRoster = async (party = 1) => (await rows(
  `select nickname from public._raid_party_roster($1::date,'화','22:00','에라쿠스 유적','1단계','트라이',$2)`, [weekStart, party],
)).map((r) => r.nickname)
check('초월은 먼저 신청한 5명이 1파티', await erakusRoster(), erakusNames.slice(0, 5))
check('초월 6번째부터 2파티', await erakusRoster(2), erakusNames.slice(5))

// 대기 → 정원 알림은 지난 시간대에는 가지 않으므로, 화요일 22시가 지났으면 건너뛴다.
const isPastErakusSlot = (await rows(`select (select public._current_week_start()) + interval '6 days 22 hours' <= now() as v`))[0].v
if (isPastErakusSlot) {
  console.log('SKIP 초월 대기 → 정원 알림: 화요일 22시 이후라 건너뜀')
} else {
  let sentBefore = await reminderSentCount()
  await rows(`select public.member_delete_schedule('초월2','pw','에라쿠스 유적','1단계','트라이')`)
  check('초월 1파티가 빠지면 2파티 1번(6번째)이 1파티로', await erakusRoster(), ['초월1', '초월3', '초월4', '초월5', '초월6'])
  check('대기자가 없으면 승격 알림 없음', await reminderSentCount(), sentBefore)

  // 2파티까지 10명이 차고 11번째부터 대기
  for (const nick of ['초월8', '초월9', '초월10', '초월11', '초월12']) {
    await db.exec(`select pg_sleep(0.002)`)
    await save(nick, selection(['화', '22:00']), { raid: '에라쿠스 유적', difficulty: '1단계' })
  }
  sentBefore = await reminderSentCount()
  await rows(`select public.member_delete_schedule('초월3','pw','에라쿠스 유적','1단계','트라이')`)
  check('초월 정원이 빠지면 대기 1번(11번째)이 2파티로', await erakusRoster(2), ['초월8', '초월9', '초월10', '초월11', '초월12'])
  check('초월 승격 알림 1건', await reminderSentCount(), sentBefore + 1)
  check('초월 승격 알림에 11번째', (await rows(`select body from net.sent order by id desc limit 1`))[0].body.embeds[0].description.endsWith('초월12'), true)
}

// 자동 알림 기준(10명)이 정원보다 크면 정원(5명)이 차도 알린다.
await db.exec(`update public.app_settings set value='10' where key='reminder_min_members'`)
const erakusAlarm = Array.from({ length: 5 }, (_, i) => `알림초월${i + 1}`)
for (const nick of erakusAlarm) await save(nick, selection(['월', '21:00']), { raid: '에라쿠스 유적', difficulty: '2단계' })
check('초월은 5명이면 자동 알림', await remind2('20:40', 5), 1)
check('초월 자동 알림 인원', (await rows(`select body from net.sent order by id desc limit 1`))[0].body.embeds[0].fields.find((f) => f.name.includes('인원') && f.inline)?.value, '5명')

// ---------- 같은 시간 다른 레이드는 허용, 본캐 · 부캐의 같은 레이드는 막음 ----------
const trySave = async (nick, sel, options) => save(nick, sel, options).then(() => 'ok', (error) => (error.message.includes('time_conflict') ? 'time_conflict' : error.message))
const link = async (owner, alt) => (await rows(`select public.member_link_alt($1,'pw',$2,'pw') r`, [owner, alt]))[0].r
const fri20 = selection(['금', '20:00'])
check('옛 5개 인자 함수는 남지 않음', (await rows(`select count(*)::int c from pg_proc where proname='_schedule_time_conflict'`))[0].c, 1)
check('중복 확인 함수는 외부에서 못 부름', (await rows(`select has_function_privilege('anon', 'public._schedule_time_conflict(text,text,text,text,jsonb,text)', 'execute') ok`))[0].ok, false)
check('본캐: 금 20:00 무스펠 어려움', await trySave('겹본캐', fri20, { difficulty: '어려움' }), 'ok')
check('같은 캐릭터: 같은 시간 다른 난이도', await trySave('겹본캐', fri20, { difficulty: '보통' }), 'ok')
check('같은 캐릭터: 같은 시간 다른 레이드', await trySave('겹본캐', fri20, { raid: '에라쿠스 유적', difficulty: '1단계' }), 'ok')
check('같은 캐릭터: 같은 신청을 다시 저장', await trySave('겹본캐', fri20, { difficulty: '어려움' }), 'ok')

check('부캐 연결', await link('겹본캐', '겹부캐'), 'ok')
check('부캐: 본캐와 같은 레이드 같은 시간은 막음', await trySave('겹부캐', fri20, { difficulty: '어려움' }), 'time_conflict')
check('부캐: 같은 시간 다른 레이드는 됨', await trySave('겹부캐', fri20, { raid: '비탄의 설원' }), 'ok')
check('본캐: 부캐와 같은 레이드 같은 시간은 막음', await trySave('겹본캐', fri20, { raid: '비탄의 설원' }), 'time_conflict')
check('부캐: 같은 레이드 다른 시간은 됨', await trySave('겹부캐', selection(['금', '22:00']), { difficulty: '어려움' }), 'ok')

await trySave('겹부캐2', fri20, { raid: '비탄의 설원' })
check('연결: 다른 부캐와 같은 레이드 같은 시간이면 막음', await link('겹본캐', '겹부캐2'), 'alt_time_conflict')
await trySave('겹부캐3', fri20, { difficulty: '어려움' })
check('연결: 본캐와 같은 레이드 같은 시간이면 막음', await link('겹본캐', '겹부캐3'), 'alt_time_conflict')
await trySave('겹부캐4', fri20, { raid: '에라쿠스 유적', difficulty: '2단계' })
check('연결: 같은 시간이어도 다른 레이드면 됨', await link('겹본캐', '겹부캐4'), 'ok')
check('같은 시간 두 레이드의 정원은 따로', [
  (await rows(`select nickname from public._raid_slot_roster($1::date,'금','20:00','무스펠','어려움','트라이')`, [weekStart])).map((r) => r.nickname).includes('겹본캐'),
  (await rows(`select nickname from public._raid_slot_roster($1::date,'금','20:00','에라쿠스 유적','1단계','트라이')`, [weekStart])).map((r) => r.nickname),
], [true, ['겹본캐']])

// ---------- 횟수 제한 레이드 쓴 횟수 조정 (supabase_raid_entries.sql) ----------
await db.exec(read('supabase_raid_entries.sql'))
await db.exec(read('supabase_raid_entries.sql'))
console.log('PASS 횟수 조정 SQL 실행 (2회)')
check('횟수 조정 표도 실시간 대상', (await rows(`select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='raid_entry_adjustments'`)).length, 1)

const adjust = async (nick, delta, raid = '에라쿠스 유적') => (await rows(`select public.member_adjust_raid_entries($1,'pw',$2,$3) r`, [nick, raid, delta]))[0].r
check('쓴 횟수 +1', await adjust('조정캐', 1), { dropped: 0, nickname: '조정캐', raidName: '에라쿠스 유적', weekStart, adjustment: 1 })
check('한 번 더 +1', (await adjust('조정캐', 1)).adjustment, 2)
check('-1', (await adjust('조정캐', -1)).adjustment, 1)
check('다른 캐릭터는 따로', (await adjust('다른캐', -1)).adjustment, -1)
check('1 · -1 말고는 거절', await adjust('조정캐', 3), { error: 'invalid_request' })
check('레이드 이름 없으면 거절', await adjust('조정캐', 1, ' '), { error: 'invalid_request' })
for (let i = 0; i < 15; i += 1) await adjust('많이누름', 1)
check('조정 값은 10까지', (await adjust('많이누름', 1)).adjustment, 10)
check('이번 주로 저장', (await rows(`select week_start::text w from public.raid_entry_adjustments where nickname='조정캐'`))[0].w, weekStart)
check('누구나 읽기 가능', (await rows(`select has_table_privilege('anon', 'public.raid_entry_adjustments', 'select') ok`))[0].ok, true)
check('표에 직접 쓰기 불가', (await rows(`select has_table_privilege('anon', 'public.raid_entry_adjustments', 'insert') ok`))[0].ok, false)

// ---------- 에라쿠스: 한 번 출발해 여러 번 클리어, 출발한 사람만 차감, 0회가 될 때만 디스코드 ----------
const ER = ['목', '22:00', '에라쿠스 유적', '3단계', '트라이']
const erRally = async (nick, action) => (await rows(`select public.member_raid_rally($1,'pw',$2::date,$3,$4,$5,$6,$7,$8) r`, [nick, weekStart, ...ER, action]))[0].r
const erDepart = async (nick, action, members) => (await rows(`select public.member_raid_rally($1,'pw',$2::date,$3,$4,$5,$6,$7,$8,$9::text[]) r`, [nick, weekStart, ...ER, action, members]))[0].r
const erClear = async (nick, action, expected) => (await rows(`select public.member_raid_clear_count($1,'pw',$2::date,$3,$4,$5,$6,$7,$8,$9) r`, [nick, weekStart, ...ER, action, expected]))[0].r
const erStatus = async (nick, value) => (await rows(`select public.member_set_raid_run_status($1,'pw',$2::date,$3,$4,$5,$6,$7,'cleared',$8) r`, [nick, weekStart, ...ER, value]))[0].r
const left = async (nick) => (await rows(`select public._raid_entries_left($1::date,'에라쿠스 유적',$2) l`, [weekStart, nick]))[0].l
const lefts = async (...nicks) => Promise.all(nicks.map(left))
const sentTotal = async () => (await rows(`select count(*)::int c from net.sent`))[0].c
const lastEmbed = async () => (await rows(`select body from net.sent order by id desc limit 1`))[0].body.embeds[0]
const crew = ['원정1', '원정2', '원정3', '원정4', '원정5', '원정6']
for (const nick of crew) {
  await db.exec(`select pg_sleep(0.002)`)
  await save(nick, selection([ER[0], ER[1]]), { raid: ER[2], difficulty: ER[3] })
}
check('앱의 주간 제한과 같은 값', (await rows(`select public._raid_weekly_limit('에라쿠스 유적') a, public._raid_weekly_limit('무스펠') b`))[0], { a: 5, b: 0 })
check('시작 전에는 클리어 불가', (await erClear('원정1', 'add', 0)).error, 'not_gathered')
await erRally('원정1', 'call')
for (const nick of ['원정2', '원정3', '원정4']) await erRally(nick, 'check')
check('전원 준비 전에는 클리어 불가', (await erClear('원정1', 'add', 0)).error, 'not_gathered')
await erRally('원정1', 'start')

let sentBase = await sentTotal()
let cleared = await erClear('원정1', 'add', 0)
check('출발한 사람만 차감 (준비 안 한 원정5 · 2파티 원정6 제외)', cleared.run.clear_log.map((e) => e.members), [['원정1', '원정2', '원정3', '원정4']])
check('첫 클리어로 4/5', await lefts('원정1', '원정4', '원정5', '원정6'), [4, 4, 5, 5])
check('횟수가 남은 클리어는 디스코드 알림 없음', [await sentTotal(), cleared.notified], [sentBase, false])
check('동시에 누르면 한 번만', [(await erClear('원정2', 'add', 0)).error, (await left('원정1'))], ['clear_changed', 4])
check('같은 출발에서 두 번째 클리어', (await erClear('원정2', 'add', 1)).run.clear_log.length, 2)
check('두 번째 클리어로 3/5', await lefts('원정1', '원정5'), [3, 5])
await erRally('원정5', 'check')
await erClear('원정3', 'add', 2)
check('늦게 준비한 사람은 그 뒤부터 차감', await lefts('원정1', '원정5'), [2, 4])
const undone = await erClear('원정3', 'undo', 3)
check('되돌리면 횟수도 돌아옴', [undone.run.clear_log.length, undone.run.cleared, ...(await lefts('원정1', '원정5'))], [2, 'O', 3, 5])
check('신청 안 한 사람은 불가', (await erClear('외부인', 'add', 2)).error, 'not_participant')
check('횟수 제한이 없는 레이드는 불가', (await rows(`select public.member_raid_clear_count('가','pw',$1::date,'토','21:00','무스펠','보통','트라이','add',0) r`, [weekStart]))[0].r.error, 'bad_request')

// 원정1은 밖에서 2회 더 써서 남은 1회
await adjust('원정1', 1)
await adjust('원정1', 1)
check('직접 조정도 반영해 남은 1회', await left('원정1'), 1)
sentBase = await sentTotal()
cleared = await erClear('원정2', 'add', 2)
check('1/5에서 클리어하면 디스코드 1건', [await sentTotal(), cleared.notified], [sentBase + 1, true])
let embed = await lastEmbed()
check('알림 제목 (2파티가 있는 시간대라 1파티 표시)', embed.title, '🏆 이번 주 5회 완료! | 에라쿠스 유적 · 3단계 · 트라이 · 1파티')
check('알림 일정 · 이번 출발 클리어 횟수', [embed.description.includes('(목) 22:00'), embed.description.includes('클리어 3회')], [true, true])
check('알림에 다 쓴 사람', embed.fields[0].value, '원정1')
check('알림에 참여 인원과 남은 횟수', embed.fields[1].value, '원정1 0/5, 원정2 2/5, 원정3 2/5, 원정4 2/5, 원정5 4/5')
await erClear('원정2', 'undo', 3)
cleared = await erClear('원정2', 'add', 2)
check('되돌렸다 다시 눌러도 같은 사람은 다시 알리지 않음', [await sentTotal(), cleared.notified], [sentBase + 1, false])
cleared = await erClear('원정2', 'add', 3)
check('0회인 사람은 더 차감하지 않음', [cleared.run.clear_log.at(-1).members.includes('원정1'), await left('원정1')], [false, 0])
check('0회인 사람 말고 나머지는 차감', await lefts('원정2', '원정5'), [1, 3])
cleared = await erClear('원정2', 'add', 4)
check('여러 명이 함께 0/5가 되면 한 번에 알림', [await sentTotal(), (await lastEmbed()).fields[0].value], [sentBase + 2, '원정2, 원정3, 원정4'])
await rows(`select public.member_delete_schedule('원정2','pw','에라쿠스 유적','3단계','트라이')`)
check('클리어한 뒤 신청을 지워도 차감 유지', await lefts('원정2', '원정6'), [0, 5])
await erClear('원정5', 'add', 5)
await erClear('원정5', 'add', 6)
check('마지막 사람까지 0/5', await left('원정5'), 0)
check('모두 0회면 더 셀 수 없음', (await erClear('원정5', 'add', 7)).error, 'no_entries_left')
check('예전 화면에서 여러 번 센 클리어를 한꺼번에 못 지움', (await erStatus('원정5', null)).error, 'clear_count_only')
check('0/5가 되면 클리어한 시간대 신청도 빠짐', (await rows(`select nickname from public.raid_schedules where raid_name=$1 and difficulty=$2 and nickname = any($3) order by nickname`, [ER[2], ER[3], crew])).map((r) => r.nickname), ['원정6'])
check('신청이 빠져도 출발한 사람은 클리어를 누를 수 있음', (await erClear('원정1', 'add', 7)).error, 'no_entries_left')
// 아래 확인을 위해 다시 신청한다. (1분 안에 다시 넣으면 원래 신청 순서로 돌아간다)
for (const nick of ['원정1', '원정3', '원정4', '원정5']) await save(nick, selection([ER[0], ER[1]]), { raid: ER[2], difficulty: ER[3] })
await erRally('원정1', 'cancel')
check('준비 확인을 취소하면 차감도 되돌아감', await lefts('원정1', '원정2', '원정5'), [3, 5, 5])

// 출발 인원 고르기: 다른 파티 사람을 대신 넣거나 시작한 뒤에 고친다. (원정2는 신청을 지워 원정6이 1파티. 원정7은 2파티)
await save('원정7', selection([ER[0], ER[1]]), { raid: ER[2], difficulty: ER[3] })
await erRally('원정1', 'call')
check('시작 전에는 출발 인원을 못 고침', (await erDepart('원정1', 'members', ['원정1'])).error, 'not_gathered')
check('아무도 안 고르면 시작 불가', (await erDepart('원정1', 'start', [])).error, 'no_members')
check('신청하지 않은 사람만 고르면 시작 불가', (await erDepart('원정1', 'start', ['외부인'])).error, 'no_members')
check('정원보다 많이 고르면 시작 불가', (await erDepart('원정1', 'start', ['원정1', '원정3', '원정4', '원정5', '원정6', '원정7'])).error, 'too_many_members')
check('신청 안 한 사람은 출발 인원을 못 고름', (await erDepart('외부인', 'start', ['원정1'])).error, 'not_participant')
const departRun = await erDepart('원정1', 'start', ['원정3', '원정7', '외부인'])
check('고른 사람으로 시작 (신청자만, 2파티 사람 포함)', [departRun.run.rally_checkins, Boolean(departRun.run.gathered_at)], [['원정3', '원정7'], true])
check('고른 사람만 차감 (2파티 원정7 포함, 호출한 원정1 제외)', (await erClear('원정1', 'add', 0)).run.clear_log[0].members, ['원정3', '원정7'])
check('시작한 뒤 출발 인원 고치기', (await erDepart('원정3', 'members', ['원정3', '원정4'])).run.rally_checkins, ['원정3', '원정4'])
check('고친 뒤의 클리어는 새 인원으로, 앞 기록은 그대로', (await erClear('원정1', 'add', 1)).run.clear_log.map((e) => e.members), [['원정3', '원정7'], ['원정3', '원정4']])
check('인원 고치기는 알림 없음', (await erDepart('원정3', 'members', ['원정3'])).notified, false)
check('옛 9 · 10개 인자 함수는 남지 않음', (await rows(`select count(*)::int c from pg_proc where proname in ('member_raid_rally', 'member_raid_clear_count', 'member_set_raid_run_status')`))[0].c, 3)
// 1파티로 출발한 원정7은 2파티에서 다시 출발할 수 없다. (클리어가 두 번 차감되지 않게)
const party2Call = (await rows(`select public.member_raid_rally('원정7','pw',$1::date,$2,$3,$4,$5,$6,'call',null,2) r`, [weekStart, ...ER]))[0].r
check('2파티 호출 (원정7 혼자라 바로 전원 준비)', [party2Call.run.party, Boolean(party2Call.run.gathered_at)], [2, true])
check('다른 파티로 이미 출발한 사람은 못 고름', (await rows(`select public.member_raid_rally('원정7','pw',$1::date,$2,$3,$4,$5,$6,'members',array['원정3','원정7'],2) r`, [weekStart, ...ER]))[0].r.error, 'in_other_party')
const party2Clear = (await rows(`select public.member_raid_clear_count('원정7','pw',$1::date,$2,$3,$4,$5,$6,'add',0,2) r`, [weekStart, ...ER]))[0].r
check('2파티 클리어는 1파티와 따로 셈', [
  party2Clear.run.clear_log.map((e) => e.members),
  (await rows(`select jsonb_array_length(clear_log) n from public.raid_runs where day=$1 and time=$2 and raid_name=$3 and party=1`, ER.slice(0, 3)))[0].n,
], [[['원정7']], 2])
await rows(`select public.member_raid_rally('원정7','pw',$1::date,$2,$3,$4,$5,$6,'cancel',null,2) r`, [weekStart, ...ER])
await erRally('원정1', 'cancel')

// 예전 화면(O/X)과의 호환
await erRally('원정1', 'call')
await erRally('원정1', 'start')
check('예전 화면의 O는 1회로 기록', (await erStatus('원정1', 'O')).run.clear_log.map((e) => e.members), [['원정1']])
check('예전 화면의 O를 다시 보내도 1회', (await erStatus('원정1', 'O')).run.clear_log.length, 1)
check('표시를 지우면 차감도 되돌아감', [(await erStatus('원정1', null)).run.clear_log, await left('원정1')], [[], 3])
check('실패(X)는 차감 없음', [(await erStatus('원정1', 'X')).run.cleared, await left('원정1')], ['X', 3])

// 이 기능 전에 클리어 O로 표시한 기록 옮기기
await db.exec(`update public.raid_runs set cleared='O', cleared_by='원정1', cleared_at=now(), clear_log='[]' where day='목' and time='22:00'`)
await db.exec(stripExtension(read('supabase_raid_runs.sql')))
await db.exec(stripExtension(read('supabase_raid_runs.sql')))
check('예전 O 기록은 그 파티 전원 1회로 한 번만 옮김', (await rows(`select party, clear_log from public.raid_runs where day='목' and time='22:00' order by party`)).map((r) => [r.party, r.clear_log.map((e) => e.members)]), [[1, [['원정1', '원정3', '원정4', '원정5', '원정6']]], [2, [['원정7']]]])

// 다른 레이드는 O/X 그대로, 명단만 남김
await save('무스1', selection(['목', '23:00']))
await save('무스2', selection(['목', '23:00']))
await rally('무스1', 'call', '목', '23:00')
await rally('무스1', 'start', '목', '23:00')
sentBase = await sentTotal()
const muspelClear = await rows(`select public.member_set_raid_run_status('무스1','pw',$1::date,'목','23:00','무스펠','보통','트라이','cleared','O') r`, [weekStart])
check('다른 레이드: 준비한 사람을 클리어 명단에', muspelClear[0].r.run.clear_log.map((e) => e.members), [['무스1']])
check('다른 레이드: 클리어 알림은 그대로 1건', [await sentTotal(), (await lastEmbed()).title], [sentBase + 1, '🏆 클리어! | 무스펠 · 보통 · 트라이'])
check('클리어하면 빠지는 레이드는 설원 · 무스펠만 (앱의 dropOnClear와 같음)', (await rows(`select public._raid_drop_on_clear('무스펠') a, public._raid_drop_on_clear('비탄의 설원') b, public._raid_drop_on_clear('에라쿠스 유적') c, public._raid_drop_on_clear('루드라 챌린지') d`))[0], { a: true, b: true, c: false, d: false })

// ---------- 설원 · 무스펠: 클리어(O)하면 클리어한 사람의 같은 난이도 남은 신청이 빠진다 ----------
// 지난 시간대(수 12:00)에서 클리어하고 미래 시간대(화 22:00 · 23:00)가 빠지는지 보므로, 수요일 12시 전이나 화요일 21시 이후에는 건너뛴다.
const canCheckClearDrop = (await rows(`select (select public._current_week_start()) + interval '12 hours' <= now() and (select public._current_week_start()) + interval '6 days 21 hours' > now() as v`))[0].v
if (!canCheckClearDrop) {
  console.log('SKIP 설원 클리어 신청 정리: 수요일 12시 전이거나 화요일 21시 이후라 건너뜀')
} else {
  const SN = { raid: '비탄의 설원', difficulty: '보통' }
  await save('설원1', selection(['수', '12:00'], ['화', '23:00']), SN)
  await save('설원2', selection(['수', '12:00'], ['화', '23:00']), SN)
  await save('설원3', selection(['화', '23:00']), SN)
  await save('설원1', selection(['화', '22:00']), { raid: '비탄의 설원', difficulty: '어려움' })
  const snRally = (nick, action) => rows(`select public.member_raid_rally($1,'pw',$2::date,'수','12:00','비탄의 설원','보통','트라이',$3) r`, [nick, weekStart, action])
  await snRally('설원1', 'call')
  await snRally('설원2', 'check')
  const snSlots = async (nick, difficulty = '보통') => (await rows(`select day_time_selection s from public.raid_schedules where nickname=$1 and raid_name='비탄의 설원' and difficulty=$2`, [nick, difficulty]))[0]?.s ?? null
  const snClear = (await rows(`select public.member_set_raid_run_status('설원1','pw',$1::date,'수','12:00','비탄의 설원','보통','트라이','cleared','O') r`, [weekStart]))[0].r
  check('설원 클리어: 클리어한 사람을 알려 줌', [...snClear.dropped].sort(), ['설원1', '설원2'])
  check('설원 클리어: 클리어한 시간대는 남고 아직 안 한 같은 난이도 시간은 빠짐', [await snSlots('설원1'), await snSlots('설원2')], [{ 수: ['12:00'] }, { 수: ['12:00'] }])
  check('설원 클리어: 다른 난이도(어려움) 신청은 그대로', await snSlots('설원1', '어려움'), { 화: ['22:00'] })
  check('설원 클리어: 클리어하지 않은 사람은 그대로', await snSlots('설원3'), { 화: ['23:00'] })
  check('설원 클리어: 클리어 명단에 두 사람', snClear.run.clear_log[0].members, ['설원1', '설원2'])
  const snAgain = (await rows(`select public.member_set_raid_run_status('설원1','pw',$1::date,'수','12:00','비탄의 설원','보통','트라이','cleared','X') r`, [weekStart]))[0].r
  check('설원 클리어: 실패(X)는 빼지 않음', [snAgain.run.cleared, snAgain.dropped], ['X', []])
}
check('클리어 내부 함수는 외부에서 못 부름', (await rows(`select has_function_privilege('anon','public._raid_clear_add(uuid,text)','execute') a, has_function_privilege('anon','public._raid_entries_left(date,text,text)','execute') b, has_function_privilege('anon','public.member_raid_clear_count(text,text,date,text,text,text,text,text,text,integer,integer)','execute') c, has_function_privilege('anon','public._raid_party_roster(date,text,text,text,text,text,integer)','execute') d`))[0], { a: false, b: false, c: true, d: false })

// ---------- 0/5가 되면 아직 시작하지 않은 에라쿠스 신청을 일정표에서 뺀다 ----------
// 지난 시간대(수 12:00)와 미래 시간대(화 22:00 · 23:00)가 둘 다 있어야 하므로 수요일 12시 전이나 화요일 21시 이후에는 건너뛴다.
const canCheckDrop = (await rows(`select (select public._current_week_start()) + interval '12 hours' <= now() and (select public._current_week_start()) + interval '6 days 21 hours' > now() as v`))[0].v
check('신청 정리 함수는 외부에서 못 부름', (await rows(`select has_function_privilege('anon','public._raid_drop_exhausted_slots(date,text,text,text,text,text,text)','execute') a`))[0].a, false)
if (!canCheckDrop) {
  console.log('SKIP 0/5 신청 정리: 수요일 12시 전이거나 화요일 21시 이후라 건너뜀')
} else {
  const ER3 = { raid: '에라쿠스 유적', difficulty: '3단계' }
  const DROP_RUN = ['화', '22:00', '에라쿠스 유적', '3단계', '트라이']
  const schedule = async (nick, raid, difficulty) => (await rows(
    `select day_time_selection s, days, times from public.raid_schedules where nickname=$1 and raid_name=$2 and difficulty=$3`,
    [nick, raid, difficulty],
  ))[0] ?? null
  const dropRally = async (nick, action) => (await rows(`select public.member_raid_rally($1,'pw',$2::date,$3,$4,$5,$6,$7,$8) r`, [nick, weekStart, ...DROP_RUN, action]))[0].r
  const dropClear = async (nick, expected, action = 'add') => (await rows(`select public.member_raid_clear_count($1,'pw',$2::date,$3,$4,$5,$6,$7,$9,$8) r`, [nick, weekStart, ...DROP_RUN, expected, action]))[0].r

  await save('소진1', selection(['수', '12:00'], ['화', '22:00'], ['화', '23:00']), ER3)
  await save('소진1', selection(['화', '21:00']), { raid: '에라쿠스 유적', difficulty: '1단계' })
  await save('소진1', selection(['화', '23:00']))
  await save('소진2', selection(['화', '22:00'], ['화', '23:00']), ER3)

  for (let i = 0; i < 3; i += 1) await adjust('소진1', 1)
  check('횟수가 남아 있으면 신청을 빼지 않음', [(await adjust('소진1', 1)).dropped, await left('소진1'), (await schedule('소진1', '에라쿠스 유적', '3단계')).s], [0, 1, { 수: ['12:00'], 화: ['22:00', '23:00'] }])

  await dropRally('소진1', 'call')
  await dropRally('소진2', 'check')
  await dropRally('소진1', 'start')
  const dropCleared = await dropClear('소진1', 0)
  check('0/5가 된 사람을 알려 줌', [dropCleared.dropped, await lefts('소진1', '소진2')], [['소진1'], [0, 4]])
  check('지금 클리어한 시간대와 아직 시작하지 않은 시간대를 빼고 지난 시간대만 남김', await schedule('소진1', '에라쿠스 유적', '3단계'), { s: { 수: ['12:00'] }, days: ['수'], times: ['12:00'] })
  check('다른 단계 신청도 빼고, 남은 시간이 없으면 신청을 지움', await schedule('소진1', '에라쿠스 유적', '1단계'), null)
  check('다른 레이드 신청은 그대로', (await schedule('소진1', '무스펠', '보통')).s, { 화: ['23:00'] })
  check('횟수가 남은 사람 신청은 그대로', (await schedule('소진2', '에라쿠스 유적', '3단계')).s, { 화: ['22:00', '23:00'] })
  check('클리어 명단에는 그대로 남음', (await rows(`select clear_log from public.raid_runs where day=$1 and time=$2 and raid_name=$3 and difficulty=$4`, DROP_RUN.slice(0, 4)))[0].clear_log[0].members, ['소진1', '소진2'])

  const dropUndone = await dropClear('소진1', 1, 'undo')
  check('신청이 빠져도 출발한 사람은 되돌리기 가능', [dropUndone.error ?? null, dropUndone.run.clear_log.length, await left('소진1')], [null, 0, 1])
  check('신청이 빠지고 출발도 안 한 사람은 계속 불가', (await dropClear('외부인', 0)).error, 'not_participant')
  const reCleared = await dropClear('소진1', 0)
  check('되돌린 뒤 다시 클리어하면 신청이 빠진 사람도 다시 차감', [reCleared.run.clear_log[0].members, reCleared.run.clear_dropped, await lefts('소진1', '소진2')], [['소진1', '소진2'], ['소진1'], [0, 4]])

  for (let i = 0; i < 3; i += 1) await adjust('소진2', 1)
  check('직접 줄여 0회가 되면 아직 시작하지 않은 신청을 모두 뺌', [(await adjust('소진2', 1)).dropped, await left('소진2'), await schedule('소진2', '에라쿠스 유적', '3단계')], [2, 0, null])
  await dropRally('소진1', 'cancel')
}

// ---------- 직접 배치: 리딩 가능자가 공대 · A/B · 대기를 옮긴다 ----------
const saveLayout = async (nick, day, time, layout, raid = '무스펠', difficulty = '보통') => (await rows(
  `select public.member_save_slot_layout($1,'pw',$2::date,$3,$4,$5,$6,'트라이',$7::jsonb) r`,
  [nick, weekStart, day, time, raid, difficulty, layout === null ? null : JSON.stringify(layout)],
))[0].r
const assignment = async (day, time, raid = '무스펠', difficulty = '보통') => Object.fromEntries((await rows(
  `select nickname, party from public._raid_slot_assignment($1::date,$2,$3,$4,$5,'트라이')`, [weekStart, day, time, raid, difficulty],
)).map((r) => [r.nickname, r.party]))
const byParty = (map, party) => Object.entries(map).filter(([, p]) => p === party).map(([n]) => n).sort()

const layoutNames = Array.from({ length: 13 }, (_, i) => `배치${String(i + 1).padStart(2, '0')}`)
for (const [i, nick] of layoutNames.entries()) {
  await db.exec(`select pg_sleep(0.002)`)
  await save(nick, selection(['목', '21:00']), { lead: i === 0 || i === 11 ? 'O' : 'X' })
}
check('직접 배치 전에는 신청순', [byParty(await assignment('목', '21:00'), 1), byParty(await assignment('목', '21:00'), 2)], [layoutNames.slice(0, 10), layoutNames.slice(10)])
check('신청 안 한 사람은 배치 못 바꿈', (await saveLayout('외부인', '목', '21:00', {})).error, 'not_participant')
check('리딩 가능자가 아니면 배치 못 바꿈', (await saveLayout('배치02', '목', '21:00', {})).error, 'not_leader')
check('잘못된 자리 값은 거절', (await saveLayout('배치01', '목', '21:00', { 배치02: '3A' })).error, 'bad_request')
check('한 파티(A)에 6명은 거절', (await saveLayout('배치01', '목', '21:00', Object.fromEntries(layoutNames.slice(0, 6).map((n) => [n, '1A'])))).error, 'party_full')
check('한 공대에 11명은 거절', (await saveLayout('배치01', '목', '21:00', Object.fromEntries(layoutNames.slice(0, 11).map((n, i) => [n, i < 5 ? '1A' : '1B'])))).error, 'party_full')

// 2공대의 배치12를 1공대로, 1공대의 배치01을 2공대로. 나머지는 신청순으로 빈자리를 채운다.
let layoutResult = await saveLayout('배치12', '목', '21:00', { 배치12: '1A', 배치01: '2B', 외부인: '1A' })
check('배치 저장 (신청자가 아닌 닉네임은 버림)', [Object.entries(layoutResult.layout?.layout ?? {}).sort(), layoutResult.layout?.updated_by], [[['배치01', '2B'], ['배치12', '1A']], '배치12'])
let placed = await assignment('목', '21:00')
check('옮긴 사람은 그 공대에, 나머지는 신청순으로 빈자리', [byParty(placed, 1), byParty(placed, 2)], [
  [...layoutNames.slice(1, 10), '배치12'].sort(),
  ['배치01', '배치11', '배치13'],
])
check('파티 인원도 직접 배치를 따름', (await roster('목', '21:00', 1)).includes('배치12'), true)
check('준비 확인도 직접 배치를 따름 (2공대로 간 배치01은 1공대 호출 불가)', (await rally('배치01', 'call', '목', '21:00')).error, 'other_party')
check('1공대로 옮긴 배치12는 1공대 호출 가능', (await rally('배치12', 'call', '목', '21:00')).error ?? 'ok', 'ok')
await rally('배치12', 'cancel', '목', '21:00')

// 대기(W)로 옮기면 정원 자리가 비어 다음 사람이 들어온다.
await saveLayout('배치01', '목', '21:00', { 배치03: 'W' })
placed = await assignment('목', '21:00')
check('대기로 옮기면 그 사람은 대기, 자리는 신청순으로 채움', [placed['배치03'], byParty(placed, 0), byParty(placed, 2)], [0, ['배치03'], ['배치12', '배치13']])
await saveLayout('배치01', '목', '21:00', null)
check('비우면 신청순 자동 배치로', byParty(await assignment('목', '21:00'), 1), layoutNames.slice(0, 10))
await save('초월리더', selection(['목', '21:00']), { raid: '에라쿠스 유적', difficulty: '1단계', lead: 'O' })
check('초월은 B 자리 없음', (await saveLayout('초월리더', '목', '21:00', { 초월리더: '1B' }, '에라쿠스 유적', '1단계')).error, 'bad_request')
check('초월은 2파티(2A)로 옮길 수 있음', [(await saveLayout('초월리더', '목', '21:00', { 초월리더: '2A' }, '에라쿠스 유적', '1단계')).error ?? 'ok', (await assignment('목', '21:00', '에라쿠스 유적', '1단계'))['초월리더']], ['ok', 2])
check('배치 저장 함수는 누구나 부를 수 있고 내부 함수는 못 부름', (await rows(`select has_function_privilege('anon','public.member_save_slot_layout(text,text,date,text,text,text,text,text,jsonb)','execute') a, has_function_privilege('anon','public._raid_slot_assignment(date,text,text,text,text,text)','execute') b, has_table_privilege('anon','public.raid_slot_layouts','insert') c`))[0], { a: true, b: false, c: false })

// 직접 배치가 있을 때의 대기 → 정원 알림 (지난 시간대에는 가지 않으므로 월요일 23시가 지났으면 건너뜀)
const isPastMonday = (await rows(`select (select public._current_week_start()) + interval '5 days 23 hours' <= now() as v`))[0].v
if (isPastMonday) {
  console.log('SKIP 직접 배치 대기 알림: 월요일 23시 이후라 건너뜀')
} else {
  const monNames = Array.from({ length: 21 }, (_, i) => `월배치${String(i + 1).padStart(2, '0')}`)
  for (const [i, nick] of monNames.entries()) {
    await db.exec(`select pg_sleep(0.002)`)
    await save(nick, selection(['월', '23:00']), { lead: i === 0 ? 'O' : 'X' })
  }
  const monSent = async () => (await rows(`select count(*)::int c from net.sent`))[0].c
  await saveLayout('월배치01', '월', '23:00', { 월배치05: 'W' })
  check('대기로 옮긴 사람 대신 21번째가 정원', (await assignment('월', '23:00'))['월배치21'], 2)
  let before = await monSent()
  await rows(`select public.member_delete_schedule('월배치05','pw','무스펠','보통','트라이')`)
  check('대기로 정해진 사람이 빠지면 알림 없음', await monSent(), before)
  await save('월배치22', selection(['월', '23:00']))
  await saveLayout('월배치01', '월', '23:00', { 월배치02: '2A' })
  before = await monSent()
  await rows(`select public.member_delete_schedule('월배치02','pw','무스펠','보통','트라이')`)
  check('직접 배치된 사람이 빠지면 대기 1번이 올라오고 알림', [await monSent(), (await rows(`select body from net.sent order by id desc limit 1`))[0].body.embeds[0].description.endsWith('월배치22')], [before + 1, true])
  await save('월배치23', selection(['월', '23:00']))
  before = await monSent()
  await rows(`select public.member_delete_schedule('월배치23','pw','무스펠','보통','트라이')`)
  check('대기자가 빠지면 알림 없음 (직접 배치 있음)', await monSent(), before)
}

// 오픈 전 미리 신청 넘기기 (루드라 챌린지): 지난주에 저장된 미리 신청만 이번 주로 옮기고, 신청 순서는 그대로 둔다.
await db.exec(read('supabase_preopen_carryover.sql').split('-- [예약 작업]')[0])
await db.exec(read('supabase_preopen_carryover.sql').split('-- [예약 작업]')[0])
console.log('PASS 미리 신청 넘기기 SQL 실행 (예약 작업 부분 제외, 2회)')
for (const nick of ['미리1', '미리2', '미리옛날', '미리무스펠']) {
  await save(nick, selection(['수', '20:00']), { raid: nick === '미리무스펠' ? '무스펠' : '루드라 챌린지', difficulty: nick === '미리무스펠' ? '보통' : '일반', power: '1300M' })
}
await db.exec(`alter table public.raid_schedules disable trigger user`)
await db.exec(`
  update public.raid_schedules set updated_at = public._current_week_start() - interval '2 days', slot_signed_at = '{"수|20:00":"2020-01-01T00:00:01+00:00"}' where nickname = '미리1';
  update public.raid_schedules set updated_at = public._current_week_start() - interval '1 day', slot_signed_at = '{"수|20:00":"2020-01-01T00:00:02+00:00"}' where nickname = '미리2';
  update public.raid_schedules set updated_at = public._current_week_start() - interval '10 days' where nickname = '미리옛날';
  update public.raid_schedules set updated_at = public._current_week_start() - interval '1 day' where nickname = '미리무스펠';
`)
await db.exec(`alter table public.raid_schedules enable trigger user`)
check('미리 신청 넘기기: 지난주 루드라 신청 2건만 옮김', (await rows(`select public.carry_over_preopen_schedules('루드라 챌린지') n`))[0].n, 2)
check(
  '미리 신청 넘기기: 옮긴 신청은 이번 주, 2주 전 · 다른 레이드는 그대로',
  (await rows(`select nickname, updated_at >= public._current_week_start() as this_week from public.raid_schedules where nickname like '미리%' order by nickname`)).map((r) => [r.nickname, r.this_week]),
  [['미리1', true], ['미리2', true], ['미리무스펠', false], ['미리옛날', false]],
)
check(
  '미리 신청 넘기기: 신청 순서(slot_signed_at)는 그대로',
  (await rows(`select slot_signed_at ->> '수|20:00' s from public.raid_schedules where nickname in ('미리1', '미리2') order by nickname`)).map((r) => r.s),
  ['2020-01-01T00:00:01+00:00', '2020-01-01T00:00:02+00:00'],
)
check('미리 신청 넘기기: 끈 트리거는 다시 켜짐', (await rows(`select tgenabled from pg_trigger where tgname = 'raid_schedules_slot_signed_at'`))[0].tgenabled, 'O')
check('미리 신청 넘기기: 한 번 더 돌려도 옮길 것 없음', (await rows(`select public.carry_over_preopen_schedules('루드라 챌린지') n`))[0].n, 0)
check('미리 신청 넘기기 함수는 밖에서 못 부름', (await rows(`select has_function_privilege('anon','public.carry_over_preopen_schedules(text)','execute') a`))[0].a, false)

// ---------- 참여 확정 · 일정 변경 ----------
await db.exec(read('supabase_slot_status.sql'))
await db.exec(read('supabase_slot_status.sql'))
console.log('PASS 참여 확정 SQL 실행 (2회)')
check('실시간 대상에 확정 표 추가', (await rows(`select count(*)::int c from pg_publication_tables where pubname='supabase_realtime' and tablename='raid_slot_status'`))[0].c, 1)
const confirmTimes = async (week, day, time) => (await rows(
  `select to_char(opens_at at time zone 'Asia/Seoul','MM-DD HH24:MI') o, to_char(closes_at at time zone 'Asia/Seoul','MM-DD HH24:MI') c, to_char(starts_at at time zone 'Asia/Seoul','MM-DD HH24:MI') s from public._slot_confirm_times($1::date,$2,$3)`,
  [week, day, time],
))[0]
check('확정 시간: 토요일 레이드는 목 13:00 ~ 금 00:00', await confirmTimes('2026-12-02', '토', '21:00'), { o: '12-03 13:00', c: '12-04 00:00', s: '12-05 21:00' })
check('확정 시간: 금요일 레이드는 수 13:00 ~ 목 00:00', await confirmTimes('2026-12-02', '금', '21:00'), { o: '12-02 13:00', c: '12-03 00:00', s: '12-04 21:00' })
check('확정 시간: 수요일 레이드는 수 00:00 ~ 시작 2시간 전 (초기화 직후)', await confirmTimes('2026-12-02', '수', '21:00'), { o: '12-02 00:00', c: '12-02 19:00', s: '12-02 21:00' })
check('확정 시간: 목요일 24:00 레이드는 수 00:00 ~ 금 00:00의 2시간 전', await confirmTimes('2026-12-02', '목', '00:00'), { o: '12-02 00:00', c: '12-03 22:00', s: '12-04 00:00' })
check('확정 시간: 화요일 24:00 레이드는 일 13:00 ~ 월 00:00', await confirmTimes('2026-12-02', '화', '00:00'), { o: '12-06 13:00', c: '12-07 00:00', s: '12-09 00:00' })

// 확정 시간 계산만 대역으로 바꿔 열림 · 마감 · 시작 후를 만든다. (끝나면 파일을 다시 실행해 되돌린다)
const setConfirmWindow = (opens, closes, starts) => db.exec(`
  create or replace function public._slot_confirm_times(p_week_start date, p_day text, p_time text)
  returns table (opens_at timestamptz, closes_at timestamptz, starts_at timestamptz)
  language sql as $$ select now() + interval '${opens}', now() + interval '${closes}', now() + interval '${starts}' $$;
`)
const slotStatus = async (nick, action, day = '금', time = '20:00') => (await rows(
  `select public.member_set_slot_status($1,'pw',$2::date,$3,$4,'무스펠','어려움','트라이',$5) r`, [nick, weekStart, day, time, action],
))[0].r
const statusOf = async (nick, day = '금', time = '20:00') => (await rows(
  `select status from public.raid_slot_status where week_start=$1::date and day=$2 and time=$3 and raid_name='무스펠' and difficulty='어려움' and mode='트라이' and nickname=$4`,
  [weekStart, day, time, nick],
))[0]?.status ?? null
const HARD = { difficulty: '어려움' }
await save('확정1', selection(['금', '20:00']), HARD)
await save('확정2', selection(['금', '20:00'], ['토', '20:00']), HARD)
await save('확정3', selection(['금', '20:00']), HARD)

await setConfirmWindow('-1 hour', '3 hours', '7 hours')
let statusResult = await slotStatus('확정1', 'confirm')
check('참여 확정', [statusResult.error ?? 'ok', await statusOf('확정1')], ['ok', 'confirmed'])
check('확정하면 그 시간대 상태 목록을 돌려줌', statusResult.statuses.map((s) => [s.nickname, s.status]), [['확정1', 'confirmed']])
check('신청하지 않은 사람은 확정 불가', (await slotStatus('외부인', 'confirm')).error, 'not_participant')
check('잘못된 동작은 거절', (await slotStatus('확정1', 'delete')).error, 'bad_request')
await slotStatus('확정1', 'unconfirm')
check('확정 취소', await statusOf('확정1'), null)
await slotStatus('확정1', 'confirm')
await save('확정1', selection(['토', '20:00']), HARD)
check('신청에서 그 시간대를 빼면 확정 표시도 지워짐', await statusOf('확정1'), null)
await save('확정1', selection(['금', '20:00']), HARD)

await setConfirmWindow('1 hour', '5 hours', '9 hours')
check('받기 전에는 확정 불가', (await slotStatus('확정1', 'confirm')).error, 'confirm_not_open')
await setConfirmWindow('-10 hours', '-1 hour', '3 hours')
check('마감이 지나면 확정 불가', (await slotStatus('확정1', 'confirm')).error, 'confirm_closed')

statusResult = await slotStatus('확정2', 'change')
check('일정 변경: 마감 뒤에도 시작 전이면 가능', statusResult.error ?? 'ok', 'ok')
check('일정 변경: 그 시간대만 신청에서 빠짐', [statusResult.deleted, statusResult.schedule.day_time_selection], [false, { 토: ['20:00'] }])
check('일정 변경: 상태가 남음', await statusOf('확정2'), 'changed')
check('일정 변경: 그 시간대 신청자에서 빠짐', (await rows(`select nickname from public._raid_slot_voters($1::date,'금','20:00','무스펠','어려움','트라이') where nickname like '확정%' order by nickname`, [weekStart])).map((r) => r.nickname), ['확정1', '확정3'])
const changeMessage = (await rows(`select body from net.sent where body->'embeds'->0->>'title' like '🔁 일정 변경%' order by id desc limit 1`))[0]?.body.embeds[0]
check('일정 변경: 이 시간대 첫 변경은 디스코드로 알림', [
  statusResult.notified,
  changeMessage?.title,
  changeMessage?.description.includes('확정2님이 다른 시간으로'),
  /^\d+\/10명 · 빈자리 \d+/.test(changeMessage?.fields[0].value ?? ''),
], [true, '🔁 일정 변경 | 무스펠 · 어려움 · 트라이', true, true])
statusResult = await slotStatus('확정3', 'change')
check('일정 변경: 남은 시간이 없으면 신청을 지움', [statusResult.deleted, statusResult.schedule, (await rows(`select count(*)::int c from public.raid_schedules where nickname='확정3'`))[0].c], [true, null, 0])
check('일정 변경: 같은 시간대 두 번째 변경은 알리지 않음', [statusResult.notified, (await rows(`select count(*)::int c from net.sent where body->'embeds'->0->>'title' like '🔁 일정 변경%'`))[0].c], [false, 1])
await save('확정2', selection(['금', '20:00'], ['토', '20:00']), HARD)
check('다시 신청하면 일정 변경 표시가 지워짐 (마감 뒤라 자동 확정)', await statusOf('확정2'), 'confirmed')
await setConfirmWindow('-10 hours', '-5 hours', '-1 hour')
check('시작한 뒤에는 일정 변경 불가', (await slotStatus('확정2', 'change')).error, 'already_started')

// 마감 뒤 신청은 자동 확정. 확정해 놓고 마감 뒤에 바꿔도 다른 때와 똑같이 일정 변경만 된다. (일정 위반은 없앴다)
await setConfirmWindow('-1 hour', '3 hours', '7 hours')
await save('미리신청', selection(['금', '20:00']), HARD)
check('마감 전 신청은 자동 확정 안 됨', await statusOf('미리신청'), null)
await setConfirmWindow('-10 hours', '-1 hour', '3 hours')
await save('늦은신청', selection(['금', '20:00']), HARD)
check('마감 뒤 신청은 자동 확정', await statusOf('늦은신청'), 'confirmed')
await slotStatus('늦은신청', 'change')
check('확정해 놓고 마감 뒤에도 일정 변경 가능', await statusOf('늦은신청'), 'changed')
await slotStatus('미리신청', 'change')
check('확정 안 한 사람도 마감 뒤 일정 변경 가능', await statusOf('미리신청'), 'changed')

// 일정 위반은 없앴다: 위반 기록 열과 노쇼 트리거가 없어야 하고, 예전 DB에 남아 있던 것도 이 파일을 실행하면 지워진다.
const violationLeftovers = async () => (await rows(`
  select
    (select count(*)::int from information_schema.columns where table_schema='public' and table_name='raid_slot_status' and column_name='late_change') late_change,
    (select count(*)::int from information_schema.columns where table_schema='public' and table_name='raid_runs' and column_name='no_shows') no_shows,
    (select count(*)::int from pg_trigger where tgname='raid_runs_no_shows') trigger_count,
    (select count(*)::int from pg_proc where proname='_raid_runs_no_shows') function_count
`))[0]
check('위반 기록 열 · 노쇼 트리거 없음', await violationLeftovers(), { late_change: 0, no_shows: 0, trigger_count: 0, function_count: 0 })
await db.exec(`
  alter table public.raid_slot_status add column late_change boolean not null default false;
  alter table public.raid_runs add column no_shows text[] not null default '{}';
  create function public._raid_runs_no_shows() returns trigger language plpgsql as $$ begin return new; end; $$;
  create trigger raid_runs_no_shows before insert or update on public.raid_runs for each row execute procedure public._raid_runs_no_shows();
`)
await db.exec(read('supabase_slot_status.sql'))
check('예전 DB에 남은 위반 기록 열 · 트리거도 다시 실행하면 지워짐', await violationLeftovers(), { late_change: 0, no_shows: 0, trigger_count: 0, function_count: 0 })
for (const nick of ['출발A', '출발B']) await save(nick, selection(['화', '12:00']))
await rally('출발A', 'call', '화', '12:00')
await rally('출발A', 'start', '화', '12:00')
check('위반을 없앤 뒤에도 준비 확인 · 출발은 그대로', (await rows(`select gathered_at is not null started from public.raid_runs where week_start=$1::date and day='화' and time='12:00' and raid_name='무스펠' and difficulty='보통' and party=1`, [weekStart]))[0].started, true)
await rally('출발A', 'cancel', '화', '12:00')
check('확정 함수는 누구나, 내부 함수는 못 부름', (await rows(`select has_function_privilege('anon','public.member_set_slot_status(text,text,date,text,text,text,text,text,text)','execute') a, has_function_privilege('anon','public._slot_confirm_times(date,text,text)','execute') b, has_table_privilege('anon','public.raid_slot_status','insert') c`))[0], { a: true, b: false, c: false })

await db.exec(`
  create or replace function public._verify_member_password(p_nickname text, p_password text, p_allow_initial boolean)
  returns text language sql as $$ select 'invalid'::text $$;
`)
check('비밀번호가 틀리면 배치 저장도 거절', (await saveLayout('배치01', '목', '21:00', {})).error, 'invalid')
check('비밀번호가 틀리면 클리어도 거절', (await erClear('원정1', 'add', 1)).error, 'invalid')
check('비밀번호가 틀리면 거절', await adjust('조정캐', 1), { error: 'invalid' })
check('거절되면 값 그대로', (await rows(`select adjustment from public.raid_entry_adjustments where nickname='조정캐'`))[0].adjustment, 1)

// ---------- 관리자 대신 처리 (supabase_admin.sql) ----------
// 비밀번호 확인 대역을 걷어 내고 실제 함수(관리자 대신 처리 표시를 읽는 판)로 되돌린 뒤 계정을 만든다.
await db.exec(read('supabase_member_password.sql'))
await db.exec(read('supabase_admin.sql'))
await db.exec(read('supabase_admin.sql'))
console.log('PASS 관리자 SQL 실행 (2회)')
await db.exec(`
  insert into public.member_credentials (nickname, password_hash) values
    ('관리자', extensions.crypt('1111', extensions.gen_salt('bf'))),
    ('일반인', extensions.crypt('2222', extensions.gen_salt('bf'))),
    ('대상', extensions.crypt('3333', extensions.gen_salt('bf')))
  on conflict (nickname) do update set password_hash = excluded.password_hash, failed_attempts = 0, locked_until = null;
  insert into public.admin_members (nickname) values ('관리자') on conflict do nothing;
`)
const adminAct = async (admin, password, action, params) => (await rows(`select public.admin_act($1,$2,$3,$4::jsonb) r`, [admin, password, action, JSON.stringify(params)]))[0].r
const adminAccount = async (admin, password, action, nick) => (await rows(`select public.admin_account($1,$2,$3,$4) r`, [admin, password, action, nick]))[0].r
const HALF_SLOT = { raid_name: '무스펠', difficulty: '보통', mode: '반숙이상' }
const saveParams = (nick, sel) => ({
  p_nickname: nick,
  p_member: { attendance: '참', class_name: '검성', power: '600~700k', lead_ready: 'X' },
  p_schedule: { nickname: nick, ...HALF_SLOT, days: Object.keys(sel), times: [...new Set(Object.values(sel).flat())], day_time_selection: sel, attendance: '참', class_name: '검성', power: '600~700k', lead_ready: 'X' },
})
const halfSchedule = async (nick) => (await rows(`select day_time_selection from public.raid_schedules where nickname=$1 and raid_name='무스펠' and difficulty='보통' and mode='반숙이상'`, [nick]))[0]?.day_time_selection ?? null
const failedAttempts = async (nick) => (await rows(`select failed_attempts from public.member_credentials where nickname=$1`, [nick]))[0]?.failed_attempts ?? null

check('관리자인지: 목록에 있는 사람만', (await rows(`select public.member_is_admin('관리자') a, public.member_is_admin('일반인') b, public.member_is_admin(' 관리자 ') c`))[0], { a: true, b: false, c: true })
check('관리자가 아니면 대신 처리 거절', [await adminAct('일반인', '2222', 'member_save_schedule', saveParams('대상', selection(['일', '23:00']))), await halfSchedule('대상')], [{ error: 'not_admin' }, null])
check('관리자 비밀번호가 틀리면 거절하고 실패 횟수를 셈', [await adminAct('관리자', '9999', 'member_save_schedule', saveParams('대상', selection(['일', '23:00']))), await failedAttempts('관리자'), await halfSchedule('대상')], [{ error: 'invalid' }, 1, null])

let adminResult = await adminAct('관리자', '1111', 'member_save_schedule', saveParams('대상', selection(['일', '23:00'], ['토', '23:00'])))
check('대신 신청: 대상 이름으로 저장 (관리자 실패 횟수는 0으로)', [adminResult.schedule?.nickname, await halfSchedule('대상'), await failedAttempts('관리자')], ['대상', { 일: ['23:00'], 토: ['23:00'] }, 0])
adminResult = await adminAct('관리자', '1111', 'member_save_schedule', saveParams('계정없음', selection(['일', '23:00'])))
check('대신 신청: 앱을 안 쓰는(비밀번호 없는) 사람도', [adminResult.schedule?.nickname, await halfSchedule('계정없음')], ['계정없음', { 일: ['23:00'] }])
check('대신 처리가 끝나면 표시가 꺼져 본인 비밀번호 확인은 그대로', [
  (await rows(`select coalesce(current_setting('raid.admin_actor', true), '') v`))[0].v,
  (await rows(`select public.member_save_schedule('대상','틀린비번',$1::jsonb,$2::jsonb) r`, [JSON.stringify(saveParams('대상', {}).p_member), JSON.stringify(saveParams('대상', selection(['월', '23:00'])).p_schedule)]))[0].r,
  await halfSchedule('대상'),
], ['', { error: 'invalid' }, { 일: ['23:00'], 토: ['23:00'] }])
check('대신 처리도 같은 규칙: 같은 계정(본캐 · 부캐)의 같은 레이드 같은 시간은 막음', await (async () => {
  await db.exec(`insert into public.member_alts (alt_nickname, owner_nickname) values ('대상부캐', '대상') on conflict do nothing`)
  return (await adminAct('관리자', '1111', 'member_save_schedule', saveParams('대상부캐', selection(['일', '23:00'])))).error
})(), 'time_conflict')
adminResult = await adminAct('관리자', '1111', 'member_save_schedule', saveParams('대상', selection(['토', '23:00'], ['월', '22:00'])))
check('옮기기: 일 23:00 → 월 22:00', await halfSchedule('대상'), { 월: ['22:00'], 토: ['23:00'] })

// 참여 확정 · 일정 변경: 확정 시간 규칙은 그 사람이 누를 때와 같다.
const slotParams = (nick, action, day = '토', time = '23:00') => ({ p_nickname: nick, p_week_start: weekStart, p_day: day, p_time: time, p_raid_name: '무스펠', p_difficulty: '보통', p_mode: '반숙이상', p_action: action })
const halfStatusOf = async (nick, day = '토', time = '23:00') => (await rows(
  `select status from public.raid_slot_status where week_start=$1::date and day=$2 and time=$3 and raid_name='무스펠' and difficulty='보통' and mode='반숙이상' and nickname=$4`, [weekStart, day, time, nick],
))[0]?.status ?? null
await setConfirmWindow('-1 hour', '3 hours', '7 hours')
check('대신 참여 확정', [(await adminAct('관리자', '1111', 'member_set_slot_status', slotParams('대상', 'confirm'))).error ?? null, await halfStatusOf('대상')], [null, 'confirmed'])
check('대신 확정 취소', [(await adminAct('관리자', '1111', 'member_set_slot_status', slotParams('대상', 'unconfirm'))).error ?? null, await halfStatusOf('대상')], [null, null])
await setConfirmWindow('-10 hours', '-1 hour', '3 hours')
check('마감 뒤에는 관리자도 확정 불가 (같은 규칙)', (await adminAct('관리자', '1111', 'member_set_slot_status', slotParams('대상', 'confirm'))).error, 'confirm_closed')
check('대신 일정 변경: 그 시간만 빠지고 일정 변경 줄에 남음', [(await adminAct('관리자', '1111', 'member_set_slot_status', slotParams('대상', 'change'))).error ?? null, await halfStatusOf('대상'), await halfSchedule('대상')], [null, 'changed', { 월: ['22:00'] }])

check('준비 확인은 대신 준비 완료 · 취소만 (호출 · 출발은 안 됨)', [
  await adminAct('관리자', '1111', 'member_raid_rally', { ...slotParams('대상', 'call', '월', '22:00') }),
  await adminAct('관리자', '1111', 'member_raid_rally', { ...slotParams('대상', 'start', '월', '22:00') }),
], [{ error: 'bad_request' }, { error: 'bad_request' }])
check('목록에 없는 함수는 거절', [
  await adminAct('관리자', '1111', 'member_link_alt', { p_nickname: '대상', p_alt_nickname: '아무개' }),
  await adminAct('관리자', '1111', 'member_save_schedule', { p_nickname: ' ' }),
], [{ error: 'bad_request' }, { error: 'bad_request' }])

adminResult = await adminAct('관리자', '1111', 'member_adjust_raid_entries', { p_nickname: '대상', p_raid_name: '에라쿠스 유적', p_delta: 1 })
check('대신 횟수 조정', [adminResult.error ?? null, (await rows(`select adjustment from public.raid_entry_adjustments where nickname='대상' and raid_name='에라쿠스 유적'`))[0]?.adjustment], [null, 1])
check('대신 신청 한 건 빼기', [(await adminAct('관리자', '1111', 'member_delete_schedule', { p_nickname: '계정없음', ...Object.fromEntries(Object.entries(HALF_SLOT).map(([key, value]) => [`p_${key}`, value])) })).ok, await halfSchedule('계정없음')], [true, null])
check('대신 이번 주 신청 모두 빼기', [(await adminAct('관리자', '1111', 'member_delete_all_schedules', { p_nickname: '대상' })).ok, (await rows(`select count(*)::int c from public.raid_schedules where nickname='대상'`))[0].c], [true, 0])

// 계정 정리
await db.exec(`update public.member_credentials set failed_attempts = 3, locked_until = now() + interval '5 minutes' where nickname = '일반인'`)
check('관리자가 아니면 계정 정리 거절', await adminAccount('일반인', '2222', 'unlock', '일반인'), 'not_admin')
check('잠금 풀기', [await adminAccount('관리자', '1111', 'unlock', '일반인'), (await rows(`select failed_attempts, locked_until from public.member_credentials where nickname='일반인'`))[0]], ['ok', { failed_attempts: 0, locked_until: null }])
check('풀린 뒤에는 본인 비밀번호로 로그인', (await rows(`select public.member_login('일반인','2222') r`))[0].r, 'ok')
check('비밀번호 초기화: 비밀번호 · 찾기 답을 지움 (부캐로 고르면 본캐 계정)', [await adminAccount('관리자', '1111', 'reset_password', '대상부캐'), (await rows(`select count(*)::int c from public.member_credentials where nickname='대상'`))[0].c], ['ok', 0])
check('초기화한 계정은 다시 초기화할 것이 없음', await adminAccount('관리자', '1111', 'reset_password', '대상'), 'no_password')
check('부캐 연결 끊기', [await adminAccount('관리자', '1111', 'unlink_alt', '대상부캐'), (await rows(`select count(*)::int c from public.member_alts where alt_nickname='대상부캐'`))[0].c, await adminAccount('관리자', '1111', 'unlink_alt', '대상부캐')], ['ok', 0, 'not_alt'])
check('모르는 계정 정리는 거절', await adminAccount('관리자', '1111', 'delete_member', '대상'), 'bad_request')
check('관리자가 한 일은 기록에 남음', (await rows(`select count(*)::int c from public.admin_action_log where admin_nickname='관리자'`))[0].c > 10, true)
check('파일을 실행하면 조댕이 관리자', (await rows(`select public.member_is_admin('조댕') a`))[0].a, true)
await db.exec(`insert into public.admin_action_log (admin_nickname, target_nickname, action, created_at) values ('관리자', '지난주', 'member_delete_all_schedules', now() - interval '30 days')`)
const recentActions = async (admin, password) => (await rows(`select public.admin_recent_actions($1,$2) r`, [admin, password]))[0].r
const recent = (await recentActions('관리자', '1111')).actions
check('이번 주 관리 기록: 최근 순, 이번 주 것만 (지난주 기록은 안 보임)', [
  recent.length > 10,
  recent[0].action,
  recent[0].target_nickname,
  recent.every((item, index) => index === 0 || recent[index - 1].id > item.id),
  recent.some((item) => item.target_nickname === '지난주'),
], [true, 'account:delete_member', '대상', true, false])
check('이번 주 관리 기록: 관리자가 아니거나 비밀번호가 틀리면 못 봄', [await recentActions('일반인', '2222'), await recentActions('관리자', '0000')], [{ error: 'not_admin' }, { error: 'invalid' }])

// 명단에서 뺄 때 앱이 덧붙이는 값(뺀 시간 · 출발 안 함)은 기록에만 남고 저장에는 영향이 없다.
adminResult = await adminAct('관리자', '1111', 'member_save_schedule', { ...saveParams('출발안함', selection(['일', '22:00'])), p_admin_slot: { day: '일', time: '23:00' }, p_admin_reason: 'no_show' })
check('출발 안 함으로 뺌: 저장은 그대로 되고 기록에 이유 · 뺀 시간이 남음', [
  adminResult.schedule?.nickname,
  (await rows(`select params->>'p_admin_reason' reason, params->'p_admin_slot'->>'time' slot_time from public.admin_action_log where target_nickname='출발안함' order by id desc limit 1`))[0],
], ['출발안함', { reason: 'no_show', slot_time: '23:00' }])

// 관리 기록 지우기 (이번 주 것만)
const deleteActions = async (admin, password, ids) => (await rows(`select public.admin_delete_actions($1,$2,$3::bigint[]) r`, [admin, password, ids]))[0].r
const beforeDelete = (await recentActions('관리자', '1111')).actions
check('관리 기록 지우기: 관리자가 아니면 거절, 빈 목록도 거절', [await deleteActions('일반인', '2222', null), await deleteActions('관리자', '1111', [])], [{ error: 'not_admin' }, { error: 'bad_request' }])
check('관리 기록 한 건 지우기', [await deleteActions('관리자', '1111', [beforeDelete[0].id]), (await recentActions('관리자', '1111')).actions.some((item) => item.id === beforeDelete[0].id)], [{ deleted: 1 }, false])
check('관리 기록 모두 지우기: 이번 주 것만 (지난주 기록은 그대로)', [
  await deleteActions('관리자', '1111', null),
  (await recentActions('관리자', '1111')).actions.length,
  (await rows(`select count(*)::int c from public.admin_action_log where target_nickname='지난주'`))[0].c,
], [{ deleted: beforeDelete.length - 1 }, 0, 1])
check('대신 처리 함수는 누구나 부르되, 관리자 확인 · 목록 · 기록은 못 봄', (await rows(`
  select has_function_privilege('anon','public.admin_act(text,text,text,jsonb)','execute') a,
         has_function_privilege('anon','public.admin_account(text,text,text,text)','execute') b,
         has_function_privilege('anon','public.member_is_admin(text)','execute') c,
         has_function_privilege('anon','public._verify_admin(text,text)','execute') d,
         has_table_privilege('anon','public.admin_members','select') e,
         has_table_privilege('anon','public.admin_action_log','select') f,
         has_function_privilege('anon','public.admin_recent_actions(text,text)','execute') g,
         has_function_privilege('anon','public.admin_delete_actions(text,text,bigint[])','execute') h
`))[0], { a: true, b: true, c: true, d: false, e: false, f: false, g: true, h: true })

// ---------- 건의함 (supabase_suggestions.sql): 익명 · 기기 열쇠로 내 건의 · 관리자만 목록 ----------
await db.exec(read('supabase_suggestions.sql'))
await db.exec(read('supabase_suggestions.sql'))
console.log('PASS 건의함 SQL 실행 (2회)')
const KEY_A = 'a'.repeat(32)
const KEY_B = 'b'.repeat(40)
const submit = async (nick, password, body, key) => (await rows(`select public.member_submit_suggestion($1,$2,$3,$4) r`, [nick, password, body, key]))[0].r
const mySuggestions = async (keys) => (await rows(`select public.member_my_suggestions($1::text[]) r`, [keys]))[0].r
const adminSuggestions = async (admin, password, markRead = false) => (await rows(`select public.admin_suggestions($1,$2,$3) r`, [admin, password, markRead]))[0].r
const setSuggestion = async (admin, password, id, status) => (await rows(`select public.admin_set_suggestion($1,$2,$3,$4) r`, [admin, password, id, status]))[0].r

check('건의 보내기: 비밀번호가 틀리면 거절', await submit('일반인', '0000', '파티 표를 더 크게 해 주세요', KEY_A), { error: 'invalid' })
check('건의 보내기: 너무 짧거나 길거나 열쇠가 이상하면 거절', [
  await submit('일반인', '2222', '좋아요', KEY_A),
  await submit('일반인', '2222', '가'.repeat(1001), KEY_A),
  await submit('일반인', '2222', '파티 표를 더 크게 해 주세요', 'not-a-key'),
], [{ error: 'too_short' }, { error: 'too_long' }, { error: 'bad_request' }])
const sent = await submit('일반인', '2222', '  파티 표를 더 크게 해 주세요  ', KEY_A)
await submit('관리자', '1111', '알림을 더 일찍 보내 주세요', KEY_B)
check('건의 보내기: 앞뒤 공백을 빼고 새 건의로 저장', [sent.suggestion?.body, sent.suggestion?.status], ['파티 표를 더 크게 해 주세요', 'new'])
check('익명: 표에 이름 칸이 없고 날짜만 남음 (시각 없음)', (await rows(`
  select array_agg(column_name::text order by column_name) cols from information_schema.columns where table_schema='public' and table_name='suggestions'
`))[0].cols, ['body', 'created_on', 'id', 'owner_key', 'status', 'updated_at'])
check('익명: 보낸 시각도 남지 않음 (updated_at은 관리자가 바꿀 때만)', (await rows(`select updated_at from public.suggestions where id = $1`, [sent.suggestion.id]))[0].updated_at, null)
check('익명: 보낸 사람 이름이 어디에도 없음', (await rows(`select count(*)::int c from public.suggestions where body like '%일반인%' or owner_key like '%일반인%'`))[0].c, 0)
check('내 건의: 그 기기의 열쇠로 쓴 것만', (await mySuggestions([KEY_A])).suggestions.map((item) => item.body), ['파티 표를 더 크게 해 주세요'])
check('내 건의: 열쇠가 너무 많으면 거절', await mySuggestions(Array.from({ length: 51 }, (_, i) => String(i))), { error: 'bad_request' })
check('건의함: 관리자가 아니거나 비밀번호가 틀리면 못 봄', [await adminSuggestions('일반인', '2222'), await adminSuggestions('관리자', '0000')], [{ error: 'not_admin' }, { error: 'invalid' }])
const listed = (await adminSuggestions('관리자', '1111', true)).suggestions
check('건의함: 최근 순, 열쇠는 돌려주지 않음', [listed.map((item) => item.body), listed.every((item) => !('owner_key' in item))], [['알림을 더 일찍 보내 주세요', '파티 표를 더 크게 해 주세요'], true])
check('건의함: 열 때 돌려준 목록은 새 건의, 그 뒤에는 읽음 (쓴 사람에게도)', [listed.map((item) => item.status), (await mySuggestions([KEY_A])).suggestions[0].status], [['new', 'new'], 'read'])
const firstId = sent.suggestion.id
check('상태 바꾸기: 반영함 → 쓴 사람의 내 건의에도', [await setSuggestion('관리자', '1111', firstId, 'done'), (await mySuggestions([KEY_A])).suggestions[0].status], [{ ok: true }, 'done'])
check('상태 바꾸기: 관리자만, 모르는 상태 · 번호는 거절', [
  await setSuggestion('일반인', '2222', firstId, 'declined'),
  await setSuggestion('관리자', '1111', firstId, 'new'),
  await setSuggestion('관리자', '1111', 999999, 'read'),
], [{ error: 'not_admin' }, { error: 'bad_request' }, { error: 'not_found' }])
check('지우기: 지우면 내 건의에서도 사라짐', [await setSuggestion('관리자', '1111', firstId, 'delete'), (await mySuggestions([KEY_A])).suggestions.length], [{ ok: true }, 0])
await db.exec(`insert into public.suggestions (body, owner_key) select '하루 제한 확인용 글', 'c' || lpad(n::text, 31, '0') from generate_series(1, 49) n`)
check('하루 50건까지만 받음', await submit('일반인', '2222', '하루 제한을 넘는 글', KEY_A), { error: 'daily_limit' })
check('건의 함수는 누구나 부르되, 건의 표는 직접 못 봄', (await rows(`
  select has_function_privilege('anon','public.member_submit_suggestion(text,text,text,text)','execute') a,
         has_function_privilege('anon','public.member_my_suggestions(text[])','execute') b,
         has_function_privilege('anon','public.admin_suggestions(text,text,boolean)','execute') c,
         has_function_privilege('anon','public.admin_set_suggestion(text,text,bigint,text)','execute') d,
         has_table_privilege('anon','public.suggestions','select') e,
         has_table_privilege('anon','public.suggestions','insert') f
`))[0], { a: true, b: true, c: true, d: true, e: false, f: false })

console.log(failures ? `\n실패 ${failures}건` : '\n모두 통과')
process.exit(failures ? 1 : 0)
