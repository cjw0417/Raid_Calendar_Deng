import { supabase } from './supabase'

// 닉네임별 비밀번호 확인과 스케줄 쓰기.
// Supabase가 연결되어 있으면 DB 함수(supabase_member_password.sql)가 비밀번호를 확인하고,
// 연결되지 않은 로컬 모드에서는 이 브라우저의 localStorage에 비밀번호 해시를 둔다.

// 로컬 모드에서만 쓰는 초기 비밀번호. Supabase 모드의 초기 비밀번호는 DB app_settings에 있다.
const LOCAL_INITIAL_PASSWORD = '0000'
const LOCAL_CREDENTIALS_KEY = 'raid-calendar-credentials-v1'

export const PASSWORD_RULE = /^[0-9]{4,}$/

// 비밀번호 찾기 질문. 답이 질문에 드러나지 않도록 정해진 목록에서만 고른다.
export const HINT_QUESTIONS = [
  '처음 키운 반려동물 이름은?',
  '어릴 적 별명은?',
  '졸업한 초등학교 이름은?',
  '가장 좋아하는 음식은?',
  '처음 키운 게임 캐릭터 이름은?',
]

const resultMessages = {
  invalid: '닉네임 또는 비밀번호가 맞지 않아요.',
  locked: '여러 번 틀려서 5분 동안 잠겼어요. 잠시 후 다시 시도해 주세요.',
  weak: '비밀번호는 숫자 4자리 이상이어야 해요.',
  same_as_initial: '초기 비밀번호와 다른 비밀번호를 정해 주세요.',
  hint_required: '비밀번호 찾기 질문을 고르고 답을 2글자 이상 적어 주세요.',
  no_hint: '비밀번호 찾기 질문을 정하지 않은 닉네임이에요. 관리자에게 비밀번호 초기화를 요청해 주세요.',
  no_password: '아직 개인 비밀번호를 정하지 않은 닉네임이에요. 초기 비밀번호로 로그인해 비밀번호를 정해 주세요.',
  not_gathered: '전원 준비가 된 뒤에 클리어 여부를 정할 수 있어요.',
  invalid_request: '잘못된 요청이에요. 새로고침한 뒤 다시 해 주세요.',
  already_called: '이미 다른 사람이 준비 확인을 시작했어요. 준비 완료만 눌러 주세요.',
  not_called: '아직 준비 확인이 없거나 취소됐어요.',
  already_gathered: '이미 전원 준비가 되어 준비를 취소할 수 없어요. 필요하면 준비 확인을 취소해 주세요.',
  no_members: '출발할 사람을 한 명 이상 골라 주세요.',
  too_many_members: '정원보다 많이 골랐어요. 실제로 가는 사람만 골라 주세요.',
  other_party: '다른 파티에 든 사람은 이 파티의 준비 확인을 누를 수 없어요. 내 파티 줄에서 눌러 주세요.',
  in_other_party: '다른 파티로 이미 출발한 사람이 있어요. 그 사람을 빼고 골라 주세요.',
  not_leader: '이 시간대에 리딩 가능(O)으로 신청한 사람만 배치를 바꿀 수 있어요.',
  party_full: '그 자리는 꽉 찼어요. 바꿀 사람 위에 놓으면 서로 자리가 바뀌어요.',
  clear_changed: '그 사이 다른 사람이 클리어 횟수를 바꿨어요. 지금 횟수를 확인하고 다시 눌러 주세요.',
  no_entries_left: '출발한 사람 중 횟수가 남은 사람이 없어요. 출발 인원을 확인해 주세요.',
  clear_count_only: '클리어를 여러 번 기록한 시간대예요. 되돌리기로 1회씩 빼 주세요.',
  not_participant: '이 시간대에 신청한 사람만 표시할 수 있어요.',
  notify_limit: '이 시간대는 준비 확인 알림을 이미 두 번 보냈어요.',
  bad_request: '요청 내용이 올바르지 않아요.',
  confirm_not_open: '참여 확정은 레이드 이틀 전 13시부터 할 수 있어요. (수 · 목요일 레이드는 수요일 00시부터)',
  confirm_closed: '참여 확정이 마감됐어요. 못 가게 됐으면 일정 변경을 눌러 주세요.',
  already_started: '이미 시작한 시간이에요.',
  linked_alt: '본캐에 연결된 부캐 닉네임이에요. 본캐로 로그인한 뒤 캐릭터를 바꿔 주세요.',
  time_conflict: '같은 레이드를 같은 시간에 신청한 다른 캐릭터가 있어요.',
  alt_invalid: '부캐 닉네임을 확인해 주세요. 본캐와 같은 닉네임은 연결할 수 없어요.',
  alt_taken: '이미 다른 본캐에 연결된 부캐예요.',
  alt_has_alts: '부캐를 가진 본캐 닉네임은 부캐로 연결할 수 없어요.',
  alt_limit: '부캐는 5개까지 연결할 수 있어요.',
  alt_invalid_password: '부캐 비밀번호가 맞지 않아요. 부캐가 따로 정해 둔 비밀번호를 입력해 주세요.',
  alt_time_conflict: '부캐가 이번 주에 본캐 · 다른 부캐와 같은 레이드를 같은 시간에 신청했어요. 겹치는 신청을 먼저 지워 주세요.',
  not_admin: '관리자만 할 수 있어요. 관리자 목록을 확인해 주세요.',
  not_alt: '본캐에 연결된 부캐가 아니에요.',
  too_short: '건의는 5글자 이상 적어 주세요.',
  too_long: '건의는 1000글자까지 적을 수 있어요.',
  daily_limit: '오늘은 건의가 많이 와서 더 받지 못해요. 내일 다시 보내 주세요.',
  not_found: '이미 지워진 건의예요.',
}

export function describeAuthResult(result) {
  return resultMessages[result] ?? `새로고침한 뒤 다시 해 주세요. 계속 안 되면 관리자에게 이 문구를 보여 주세요. (코드 ${result})`
}

// 요청이 실패했을 때(인터넷 끊김 · 서버 오류) 보여 줄 문장. 서버의 영어 원문은 보여 주지 않고 콘솔에만 남긴다.
// 관리자가 원인을 찾을 수 있게 서버가 준 오류 코드가 있으면 끝에 붙인다.
export function describeError(error) {
  console.error(error)
  const text = String(error?.message ?? error ?? '')

  if ((typeof navigator !== 'undefined' && navigator.onLine === false)
    || /failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(text)) {
    return '인터넷 연결이 끊긴 것 같아요. 연결을 확인하고 다시 눌러 주세요.'
  }

  if (/timeout|timed out|aborted/i.test(text)) {
    return '서버 응답이 늦어요. 잠시 뒤 다시 눌러 주세요.'
  }

  const code = typeof error?.code === 'string' && error.code ? ` (코드 ${error.code})` : ''
  return `잠시 뒤 다시 눌러 주세요. 계속 안 되면 관리자에게 이 문구를 보여 주세요.${code}`
}

// 찾기 답 비교용: 공백을 없애고 소문자로 맞춘다. (DB의 _normalize_hint_answer와 같은 규칙)
export function normalizeHintAnswer(answer) {
  return String(answer ?? '').replace(/\s+/g, '').toLowerCase()
}

async function hashText(nickname, text) {
  const bytes = new TextEncoder().encode(`${nickname}:${text}`)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

// { [nickname]: { passwordHash, hintQuestion, hintAnswerHash } }
function readLocalCredentials() {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_CREDENTIALS_KEY) ?? '{}')
  } catch {
    return {}
  }
}

function writeLocalCredential(nickname, credential) {
  const credentials = readLocalCredentials()
  credentials[nickname] = credential
  localStorage.setItem(LOCAL_CREDENTIALS_KEY, JSON.stringify(credentials))
}

async function verifyLocalPassword(nickname, password, allowInitial) {
  const credential = readLocalCredentials()[nickname]

  if (!credential) {
    return allowInitial && password === LOCAL_INITIAL_PASSWORD ? 'initial' : 'invalid'
  }

  return credential.passwordHash === (await hashText(nickname, password)) ? 'ok' : 'invalid'
}

function checkNewPassword(newPassword) {
  if (!PASSWORD_RULE.test(newPassword)) {
    return 'weak'
  }

  return newPassword === LOCAL_INITIAL_PASSWORD ? 'same_as_initial' : null
}

// ---------- 관리자 대신 처리 (supabase_admin.sql) ----------
// 관리자가 다른 사람 대신 처리할 때 비밀번호 자리에 이것을 넘긴다. callRpc가 admin_act로 돌려 보낸다.
// DB는 관리자 비밀번호를 확인한 뒤, 그 사람이 직접 누를 때와 같은 함수를 같은 규칙으로 실행한다.
// note: 관리 기록에만 남길 덧붙임 (예: { p_admin_slot: { day, time }, p_admin_reason: 'no_show' }). DB 함수는 쓰지 않는다.
export function adminCredential(adminNickname, adminPassword, note = null) {
  return { isAdminCredential: true, adminNickname, adminPassword, note }
}

// admin_act가 대신 실행할 수 있는 함수 (supabase_admin.sql의 목록과 같다)
const ADMIN_ACT_FUNCTIONS = new Set([
  'member_save_schedule',
  'member_delete_schedule',
  'member_delete_all_schedules',
  'member_set_slot_status',
  'member_raid_rally',
  'member_adjust_raid_entries',
])

const LOCAL_ADMINS_KEY = 'raid-calendar-admins-v1'

async function callRpc(name, params) {
  const credential = params?.p_password

  if (credential?.isAdminCredential) {
    if (!ADMIN_ACT_FUNCTIONS.has(name)) {
      return { error: 'bad_request' }
    }

    const targetParams = { ...params }
    delete targetParams.p_password

    return callRpc('admin_act', {
      p_admin_nickname: credential.adminNickname,
      p_admin_password: credential.adminPassword,
      p_action: name,
      p_params: { ...targetParams, ...(credential.note ?? {}) },
    })
  }

  const { data, error } = await supabase.rpc(name, params)

  if (error) {
    throw error
  }

  return data
}

// 반환값: 'ok' | 'must_change' | 'invalid' | 'locked'
export async function memberLogin(nickname, password) {
  if (supabase) {
    return callRpc('member_login', { p_nickname: nickname, p_password: password })
  }

  const result = await verifyLocalPassword(nickname, password, true)
  return result === 'initial' ? 'must_change' : result
}

// 처음 설정: 초기 비밀번호로 들어온 닉네임이 개인 비밀번호와 찾기 질문·답을 정한다.
// 반환값: 'ok' | 'invalid' | 'locked' | 'weak' | 'same_as_initial' | 'hint_required'
export async function memberSetupPassword(nickname, initialPassword, newPassword, hintQuestion, hintAnswer) {
  if (supabase) {
    return callRpc('member_setup_password', {
      p_nickname: nickname,
      p_initial_password: initialPassword,
      p_new_password: newPassword,
      p_hint_question: hintQuestion,
      p_hint_answer: hintAnswer,
    })
  }

  const verifyResult = await verifyLocalPassword(nickname, initialPassword, true)

  if (verifyResult !== 'initial') {
    return 'invalid'
  }

  const passwordProblem = checkNewPassword(newPassword)

  if (passwordProblem) {
    return passwordProblem
  }

  if (!hintQuestion || normalizeHintAnswer(hintAnswer).length < 2) {
    return 'hint_required'
  }

  writeLocalCredential(nickname, {
    passwordHash: await hashText(nickname, newPassword),
    hintQuestion,
    hintAnswerHash: await hashText(nickname, normalizeHintAnswer(hintAnswer)),
  })
  return 'ok'
}

// 변경: 지금 비밀번호를 알고 있을 때. 반환값: 'ok' | 'invalid' | 'locked' | 'weak' | 'same_as_initial'
export async function memberSetPassword(nickname, currentPassword, newPassword) {
  if (supabase) {
    return callRpc('member_set_password', {
      p_nickname: nickname,
      p_current_password: currentPassword,
      p_new_password: newPassword,
    })
  }

  if ((await verifyLocalPassword(nickname, currentPassword, false)) !== 'ok') {
    return 'invalid'
  }

  const passwordProblem = checkNewPassword(newPassword)

  if (passwordProblem) {
    return passwordProblem
  }

  const credential = readLocalCredentials()[nickname]
  writeLocalCredential(nickname, { ...credential, passwordHash: await hashText(nickname, newPassword) })
  return 'ok'
}

// 찾기 질문. 반환값: { status: 'ok', question } | { status: 'no_password' } | { status: 'no_hint' }
export async function memberGetHintQuestion(nickname) {
  if (supabase) {
    return callRpc('member_get_hint_question', { p_nickname: nickname })
  }

  const credential = readLocalCredentials()[nickname]

  if (!credential) {
    return { status: 'no_password' }
  }

  return credential.hintQuestion ? { status: 'ok', question: credential.hintQuestion } : { status: 'no_hint' }
}

// 찾기: 답을 맞히면 새 비밀번호로 바꾼다.
// 반환값: 'ok' | 'invalid' | 'locked' | 'no_hint' | 'weak' | 'same_as_initial'
export async function memberResetPassword(nickname, hintAnswer, newPassword) {
  if (supabase) {
    return callRpc('member_reset_password', {
      p_nickname: nickname,
      p_hint_answer: hintAnswer,
      p_new_password: newPassword,
    })
  }

  const credential = readLocalCredentials()[nickname]

  if (!credential?.hintAnswerHash) {
    return 'no_hint'
  }

  const passwordProblem = checkNewPassword(newPassword)

  if (passwordProblem) {
    return passwordProblem
  }

  if (credential.hintAnswerHash !== (await hashText(nickname, normalizeHintAnswer(hintAnswer)))) {
    return 'invalid'
  }

  writeLocalCredential(nickname, { ...credential, passwordHash: await hashText(nickname, newPassword) })
  return 'ok'
}

// 아래 쓰기 함수들은 Supabase 모드 전용이다. 반환값: 성공 데이터 또는 { error: 'invalid' | 'locked' }
export function saveMemberSchedule(nickname, password, member, schedule) {
  return callRpc('member_save_schedule', {
    p_nickname: nickname,
    p_password: password,
    p_member: member,
    p_schedule: schedule,
  })
}

export function deleteMemberSchedule(nickname, password, target) {
  return callRpc('member_delete_schedule', {
    p_nickname: nickname,
    p_password: password,
    p_raid_name: target.raidName,
    p_difficulty: target.difficulty,
    p_mode: target.mode,
  })
}

export function deleteAllMemberSchedules(nickname, password) {
  return callRpc('member_delete_all_schedules', { p_nickname: nickname, p_password: password })
}

// 부캐 연결 / 해제 (Supabase 모드 전용). nickname · password는 로그인한 본캐.
// altPassword는 부캐가 이미 개인 비밀번호를 정한 닉네임일 때만 확인한다. 반환값: 'ok' 또는 오류 코드
export function linkMemberAlt(nickname, password, altNickname, altPassword) {
  return callRpc('member_link_alt', {
    p_nickname: nickname,
    p_password: password,
    p_alt_nickname: altNickname,
    p_alt_password: altPassword,
  })
}

export function unlinkMemberAlt(nickname, password, altNickname) {
  return callRpc('member_unlink_alt', { p_nickname: nickname, p_password: password, p_alt_nickname: altNickname })
}

// 2파티 기록만 파티 번호를 보낸다. 1파티는 보내지 않아 파티 칸이 생기기 전의 DB 함수로도 그대로 동작한다.
const partyParam = (run) => ((run.party ?? 1) > 1 ? { p_party: run.party } : {})

// 시간대별 클리어 표시 (supabase_raid_runs.sql). field: 'cleared', value: 'O' | 'X' | null
// O로 바뀌면 DB가 디스코드 웹후크로 알림을 보낸다. 반환값: { run, notified } 또는 { error }
export function setRaidRunStatus(nickname, password, run, field, value) {
  return callRpc('member_set_raid_run_status', {
    p_nickname: nickname,
    p_password: password,
    p_week_start: run.weekStart,
    p_day: run.day,
    p_time: run.time,
    p_raid_name: run.raidName,
    p_difficulty: run.difficulty,
    p_mode: run.mode,
    p_field: field,
    p_value: value,
    ...partyParam(run),
  })
}

// 횟수 제한 레이드(에라쿠스 유적)의 클리어 1회 추가('add') / 마지막 1회 되돌리기('undo'). (supabase_raid_runs.sql)
// expectedCount: 지금 화면의 클리어 횟수. 다른 사람이 먼저 바꿨으면 clear_changed 오류와 최신 기록을 돌려준다.
// 누군가 마지막 횟수를 쓰면 DB가 디스코드로 알린다. 반환값: { run, notified } 또는 { error, run? }
export function setRaidClearCount(nickname, password, run, action, expectedCount) {
  return callRpc('member_raid_clear_count', {
    p_nickname: nickname,
    p_password: password,
    p_week_start: run.weekStart,
    p_day: run.day,
    p_time: run.time,
    p_raid_name: run.raidName,
    p_difficulty: run.difficulty,
    p_mode: run.mode,
    p_action: action,
    p_expected_count: expectedCount,
    ...partyParam(run),
  })
}

// 횟수 제한 레이드(에라쿠스 유적)의 이번 주 쓴 횟수를 1회 더하거나(delta 1) 뺀다(delta -1). (supabase_raid_entries.sql)
// nickname은 조정할 캐릭터(부캐면 본캐 비밀번호). 반환값: { weekStart, nickname, raidName, adjustment } 또는 { error }
export function adjustRaidEntries(nickname, password, raidName, delta) {
  return callRpc('member_adjust_raid_entries', {
    p_nickname: nickname,
    p_password: password,
    p_raid_name: raidName,
    p_delta: delta,
  })
}

// 시간대별 준비 호출 / 체크 (supabase_raid_runs.sql). action: 'call' | 'check' | 'uncheck' | 'cancel' | 'remind' | 'start' | 'members'
// members: 'start' · 'members'에서 실제로 출발하는 닉네임 목록
// 호출하거나 모두 체크하면 DB가 디스코드 웹후크로 알림을 보낸다. 반환값: { run, notified } 또는 { error, run? }
export function setRaidRally(nickname, password, run, action, members = null) {
  return callRpc('member_raid_rally', {
    p_nickname: nickname,
    p_password: password,
    p_week_start: run.weekStart,
    p_day: run.day,
    p_time: run.time,
    p_raid_name: run.raidName,
    p_difficulty: run.difficulty,
    p_mode: run.mode,
    p_action: action,
    ...(members ? { p_members: members } : {}),
    ...partyParam(run),
  })
}

// 참여 확정 · 확정 취소 · 일정 변경 (supabase_slot_status.sql)
// action: 'confirm' | 'unconfirm' | 'change'
// 반환값: { statuses: [그 시간대 상태], schedule: 바뀐 신청 | null, deleted } 또는 { error }
export function setSlotStatus(nickname, password, slot, action) {
  return callRpc('member_set_slot_status', {
    p_nickname: nickname,
    p_password: password,
    p_week_start: slot.weekStart,
    p_day: slot.day,
    p_time: slot.time,
    p_raid_name: slot.raidName,
    p_difficulty: slot.difficulty,
    p_mode: slot.mode,
    p_action: action,
  })
}

// 관리자인지. '관리자' 버튼을 보여 줄지만 정하고, 실제 권한은 DB가 관리자 비밀번호로 다시 확인한다.
// Supabase는 admin_members 표(supabase_admin.sql, 실행 전이면 false), 로컬 모드는 이 브라우저의 관리자 목록.
export async function checkIsAdmin(nickname) {
  if (!nickname) {
    return false
  }

  if (supabase) {
    try {
      // 정확히 true일 때만 관리자로 본다. (예상하지 못한 응답을 관리자로 잘못 보지 않게)
      return (await callRpc('member_is_admin', { p_nickname: nickname })) === true
    } catch {
      return false
    }
  }

  try {
    return JSON.parse(localStorage.getItem(LOCAL_ADMINS_KEY) ?? '[]').includes(nickname)
  } catch {
    return false
  }
}

// 관리자 계정 정리 (supabase_admin.sql의 admin_account).
// action: 'reset_password' 비밀번호 · 찾기 답 지우기 | 'unlock' 잠금 풀기 | 'unlink_alt' 부캐 연결 끊기 (nickname이 부캐)
// 반환값: 'ok' 또는 오류 코드 ('not_admin' | 'invalid' | 'locked' | 'no_password' | 'not_alt' | 'bad_request')
export async function adminAccountAction(adminNickname, adminPassword, action, nickname) {
  if (supabase) {
    return callRpc('admin_account', {
      p_admin_nickname: adminNickname,
      p_admin_password: adminPassword,
      p_action: action,
      p_nickname: nickname,
    })
  }

  // 로컬 모드: 이 브라우저에 둔 비밀번호만 지운다. (잠금 · 부캐 연결은 Supabase 모드에만 있다)
  if (action !== 'reset_password') {
    return 'bad_request'
  }

  const credentials = readLocalCredentials()

  if (!credentials[nickname]) {
    return 'no_password'
  }

  delete credentials[nickname]
  localStorage.setItem(LOCAL_CREDENTIALS_KEY, JSON.stringify(credentials))
  return 'ok'
}

// 이번 주 관리 기록 (supabase_admin.sql의 admin_recent_actions). 관리자 비밀번호로 확인한다.
// 반환값: { actions: [...] } 또는 { error }. 로컬 모드는 기록을 남기지 않아 null.
export async function fetchAdminActions(adminNickname, adminPassword) {
  if (!supabase) {
    return null
  }

  return callRpc('admin_recent_actions', { p_admin_nickname: adminNickname, p_admin_password: adminPassword })
}

// 관리 기록 지우기 (supabase_admin.sql의 admin_delete_actions). ids: 지울 기록 번호들, null이면 이번 주 기록 모두.
// 반환값: { deleted } 또는 { error }. 로컬 모드는 기록이 없어 null.
export async function deleteAdminActions(adminNickname, adminPassword, ids) {
  if (!supabase) {
    return null
  }

  return callRpc('admin_delete_actions', { p_admin_nickname: adminNickname, p_admin_password: adminPassword, p_ids: ids })
}

// 직접 배치 저장 (supabase_raid_runs.sql). 그 시간대에 리딩 가능(O)으로 신청한 사람만 바꿀 수 있다.
// layout: { 닉네임: '1A' | '1B' | '2A' | '2B' | 'W' }. 비우면 신청순 자동 배치로 돌아간다.
// 반환값: { layout: {...} } 또는 { error }
export function saveSlotLayout(nickname, password, slot, layout) {
  return callRpc('member_save_slot_layout', {
    p_nickname: nickname,
    p_password: password,
    p_week_start: slot.weekStart,
    p_day: slot.day,
    p_time: slot.time,
    p_raid_name: slot.raidName,
    p_difficulty: slot.difficulty,
    p_mode: slot.mode,
    p_layout: layout,
  })
}

// ---------- 건의함 (supabase_suggestions.sql, 익명) ----------
// DB에는 이름을 저장하지 않는다. 보낼 때 이 기기가 무작위 열쇠를 만들어 함께 보내고, 열쇠는 이 기기에만 남긴다.
// '내 건의'는 이 기기에 남은 열쇠로 찾으므로, 다른 기기에서는 보이지 않는다.
const SUGGESTION_KEYS_KEY = 'raid-calendar-suggestion-keys-v1'
// 로컬 모드(Supabase 없음)에서 건의를 두는 곳
const LOCAL_SUGGESTIONS_KEY = 'raid-calendar-suggestions-v1'
export const SUGGESTION_MAX_LENGTH = 1000

function readJson(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}

// 이 기기에서 그 닉네임으로 보낸 건의의 열쇠 (최근 50개)
function readSuggestionKeys(nickname) {
  const keys = readJson(SUGGESTION_KEYS_KEY, {})[nickname]
  return Array.isArray(keys) ? keys.slice(-50) : []
}

function addSuggestionKey(nickname, key) {
  const all = readJson(SUGGESTION_KEYS_KEY, {})
  all[nickname] = [...(Array.isArray(all[nickname]) ? all[nickname] : []), key].slice(-50)
  localStorage.setItem(SUGGESTION_KEYS_KEY, JSON.stringify(all))
}

function newSuggestionKey() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function todayKey() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

const toSuggestion = (item) => ({ id: item.id, body: item.body, status: item.status, createdOn: item.created_on ?? item.createdOn })

// 건의 보내기. 반환값: { suggestion } 또는 { error }
export async function submitSuggestion(nickname, password, body) {
  const key = newSuggestionKey()
  const text = String(body ?? '').trim()
  let result

  if (supabase) {
    result = await callRpc('member_submit_suggestion', { p_nickname: nickname, p_password: password, p_body: text, p_owner_key: key })
  } else if (text.length < 5) {
    result = { error: 'too_short' }
  } else if (text.length > SUGGESTION_MAX_LENGTH) {
    result = { error: 'too_long' }
  } else {
    const list = readJson(LOCAL_SUGGESTIONS_KEY, [])
    const item = { id: (list.at(-1)?.id ?? 0) + 1, body: text, ownerKey: key, status: 'new', createdOn: todayKey() }
    localStorage.setItem(LOCAL_SUGGESTIONS_KEY, JSON.stringify([...list, item]))
    result = { suggestion: item }
  }

  if (result?.suggestion) {
    addSuggestionKey(nickname, key)
    return { suggestion: toSuggestion(result.suggestion) }
  }

  return result
}

// 이 기기에서 보낸 내 건의 (최근 순). 반환값: { suggestions } 또는 { error }
export async function fetchMySuggestions(nickname) {
  const keys = readSuggestionKeys(nickname)

  if (keys.length === 0) {
    return { suggestions: [] }
  }

  if (!supabase) {
    return { suggestions: readJson(LOCAL_SUGGESTIONS_KEY, []).filter((item) => keys.includes(item.ownerKey)).reverse().map(toSuggestion) }
  }

  const result = await callRpc('member_my_suggestions', { p_owner_keys: keys })
  return result?.suggestions ? { suggestions: result.suggestions.map(toSuggestion) } : result
}

// 건의함 (관리자). markRead면 돌려준 뒤 새 건의를 읽음으로 바꾼다. 반환값: { suggestions } 또는 { error }
export async function fetchAdminSuggestions(adminNickname, adminPassword, markRead = false) {
  if (!supabase) {
    const list = readJson(LOCAL_SUGGESTIONS_KEY, [])

    if (markRead) {
      localStorage.setItem(LOCAL_SUGGESTIONS_KEY, JSON.stringify(list.map((item) => (item.status === 'new' ? { ...item, status: 'read' } : item))))
    }

    return { suggestions: [...list].reverse().map(toSuggestion) }
  }

  const result = await callRpc('admin_suggestions', { p_admin_nickname: adminNickname, p_admin_password: adminPassword, p_mark_read: markRead })
  return result?.suggestions ? { suggestions: result.suggestions.map(toSuggestion) } : result
}

// 건의 상태 바꾸기 · 지우기 (관리자). status: 'read' | 'done' | 'declined' | 'delete'. 반환값: { ok } 또는 { error }
export async function setAdminSuggestion(adminNickname, adminPassword, id, status) {
  if (!supabase) {
    const list = readJson(LOCAL_SUGGESTIONS_KEY, [])
    const next = status === 'delete' ? list.filter((item) => item.id !== id) : list.map((item) => (item.id === id ? { ...item, status } : item))
    localStorage.setItem(LOCAL_SUGGESTIONS_KEY, JSON.stringify(next))
    return { ok: true }
  }

  return callRpc('admin_set_suggestion', { p_admin_nickname: adminNickname, p_admin_password: adminPassword, p_id: id, p_status: status })
}
