// 시간표 계산, 신청 데이터 변환, 브라우저 저장 등 화면과 무관한 함수 모음
import { supabase } from './supabase'

export const difficultyOptions = ['보통', '어려움']

// difficulties: 그 레이드에서 고를 수 있는 난이도. (성역은 보통 · 어려움, 초월은 1~3단계)
// tag: 있으면 신청 폼 버튼에서 이름 아래 줄에 작게 붙는다.
export const raidOptions = [
  {
    id: 'muspel',
    label: '무스펠',
    difficulties: difficultyOptions,
    // 클리어(O)하면 클리어한 사람의 이번 주 같은 난이도 신청 중 아직 시작하지 않은 시간을 뺀다. (DB의 _raid_drop_on_clear와 같아야 한다)
    dropOnClear: true,
    modes: ['보통(트라이)', '어려움(트라이)', '보통(반숙이상)', '어려움(반숙이상)'],
  },
  {
    id: 'snow',
    label: '비탄의 설원',
    difficulties: difficultyOptions,
    dropOnClear: true,
    modes: ['보통(트라이)', '어려움(트라이)', '보통(반숙이상)', '어려움(반숙이상)'],
  },
  {
    id: 'erakus',
    label: '에라쿠스 유적',
    tag: '(초월)',
    difficulties: ['1단계', '2단계', '3단계'],
    // 캐릭터마다 일주일에 들어갈 수 있는 횟수 (1~3단계 · 공략 방식 합쳐서)
    weeklyLimit: 5,
    // 한 타임 정원. 초월은 5인 1파티다. (없으면 RAID_FULL_SIZE = 5명 × 2파티)
    fullSize: 5,
    modes: ['1단계(트라이)', '2단계(트라이)', '3단계(트라이)', '1단계(반숙이상)', '2단계(반숙이상)', '3단계(반숙이상)'],
  },
  {
    id: 'rudra-challenge',
    label: '루드라 챌린지',
    tag: '(event)',
    // 난이도 구분이 없다. 고르면 바로 채워진다.
    difficulties: ['일반'],
    // 입장 조건: 전투력 (k 단위, 1200 = 1.2M) 이상
    minPowerK: 1200,
    // 오픈 시각(한국 시간). 이 시각 전에는 고를 때 확인 팝업을 띄우고, 오픈하는 주의 시간으로 미리 신청받는다.
    // 미리 받은 신청은 오픈 시각에 DB 예약 작업(supabase_preopen_carryover.sql)이 새 주 신청으로 옮긴다.
    openAt: '2026-12-02T00:00:00+09:00',
    openLabel: '12/2',
    modes: ['일반(트라이)', '일반(반숙이상)'],
  },
]

// 레이드에서 고를 수 있는 난이도. 레이드를 아직 안 골랐으면 기본(보통 · 어려움)을 보여 준다.
export function getRaidDifficulties(raidLabel) {
  return raidOptions.find((raid) => raid.label === raidLabel)?.difficulties ?? difficultyOptions
}

// 일주일 입장 횟수 제한. 0이면 제한 없음.
export function getRaidWeeklyLimit(raidLabel) {
  return raidOptions.find((raid) => raid.label === raidLabel)?.weeklyLimit ?? 0
}

// 클리어(O)하면 클리어한 사람의 같은 난이도 남은 신청을 빼는 레이드인지 (설원 · 무스펠)
export function isDropOnClearRaid(raidLabel) {
  return Boolean(raidOptions.find((raid) => raid.label === raidLabel)?.dropOnClear)
}

// 입장 조건 전투력 (k 단위). 0이면 조건 없음.
export function getRaidMinPowerK(raidLabel) {
  return raidOptions.find((raid) => raid.label === raidLabel)?.minPowerK ?? 0
}

// 전투력이 입장 조건을 못 넘는지. 조건이 없는 레이드면 false.
export function isBelowRaidMinPower(raidLabel, power) {
  const minPowerK = getRaidMinPowerK(raidLabel)
  return minPowerK > 0 && getPowerValue(power) < minPowerK
}

// 입장 조건 안내 문구 (예: "전투력 1.2M 이상")
export function formatRaidMinPower(raidLabel) {
  const minPowerK = getRaidMinPowerK(raidLabel)
  return minPowerK >= 1000 ? `전투력 ${minPowerK / 1000}M 이상` : `전투력 ${minPowerK}k 이상`
}

// 아직 오픈 전인 레이드면 그 레이드 정보, 아니면 null. (오픈 전이어도 미리 신청은 받는다)
export function getPreOpenRaid(raidLabel, now = new Date()) {
  const raid = raidOptions.find((option) => option.label === raidLabel)
  return raid?.openAt && now.getTime() < new Date(raid.openAt).getTime() ? raid : null
}

// 오픈 전 미리 신청에서 아직 고를 수 없는 요일. 이번 주 월 · 화는 오픈 전 시간이라 오픈한 뒤에 고른다.
export const PRE_OPEN_BLOCKED_DAYS = ['월', '화']

export function getPreOpenConfirmMessage(raid) {
  return `${raid.label}는 ${raid.openLabel}일 부터 시작됩니다.\n그럼에도 신청하시겠습니까?`
}

// 한 타임 정원. 레이드마다 다를 수 있다. (DB의 _raid_full_size와 같은 값이어야 한다)
export function getRaidFullSize(raidLabel) {
  return raidOptions.find((raid) => raid.label === raidLabel)?.fullSize ?? RAID_FULL_SIZE
}

// 정원이 한 파티(5명) 이하인 레이드는 A/B로 나누지 않는다.
export function isSinglePartyRaid(raidLabel) {
  return getRaidFullSize(raidLabel) <= PARTY_SIZE
}

// 한 시간대에 꾸릴 수 있는 파티 수. 정원을 넘으면 2파티(10인 레이드는 2공대)를 꾸리고, 그보다 많으면 대기다.
// DB의 _raid_max_parties와 같은 값이어야 한다.
export const MAX_PARTIES = 2

// 한 시간대에 대기 없이 들어갈 수 있는 인원 (기본 20명, 초월 10명)
export function getRaidSlotCapacity(raidLabel) {
  return getRaidFullSize(raidLabel) * MAX_PARTIES
}

// 파티 이름: 10인 레이드는 "1공대" · "2공대", 초월(5인 1파티)은 "1파티" · "2파티". (DB의 _raid_party_label과 같다)
export function getPartyGroupLabel(raidLabel, party) {
  return `${party}${isSinglePartyRaid(raidLabel) ? '파티' : '공대'}`
}

// 직접 배치(raid_slot_layouts.layout)의 자리 값: "1A" · "1B" · "2A" · "2B"(공대 · 파티 안의 자리), "W"(대기). 초월은 A만 쓴다.
export const LAYOUT_WAITING = 'W'

// 자리 값을 { party: 1 | 2 | 0(대기), side: 'A' | 'B' | null }로. 알 수 없는 값이면 null. (DB는 첫 글자로 공대를 본다)
function parseLayoutPin(value) {
  const text = typeof value === 'string' ? value : ''
  const party = text[0] === '1' ? 1 : text[0] === '2' ? 2 : text[0] === LAYOUT_WAITING ? 0 : null

  if (party === null) {
    return null
  }

  return { party, side: party && (text[1] === 'A' || text[1] === 'B') ? text[1] : null }
}

// 신청 순서로 정렬된 인원을 공대(파티)로 나눈다. DB의 _raid_slot_assignment와 같은 기준이어야 한다.
//   1. 직접 배치(layout)로 공대가 정해진 사람은 그 공대에 둔다. (공대마다 신청순으로 fullSize명까지) W로 정해진 사람은 대기다.
//   2. 나머지는 신청순으로 1공대 빈자리, 2공대 빈자리를 채우고, 그래도 남으면 대기다.
// 직접 배치가 없으면 앞의 fullSize명이 1공대, 그다음 fullSize명이 2공대, 나머지는 대기다.
// groups: [{ party, members, partyA, partyB }] (2공대는 사람이 있을 때만), waiting: 대기 (신청순)
// partyOf: 닉네임 → 1 | 2 | 0(대기), pinnedWaiting: W로 정해진 닉네임, isManual: 직접 배치가 하나라도 적용됐는지
export function arrangeSlot(people, fullSize = RAID_FULL_SIZE, layout = null) {
  const pins = layout && typeof layout === 'object' ? layout : {}
  const members = { 1: [], 2: [] }
  const sidePins = new Map()
  const waitingSet = new Set()
  const pinnedWaiting = new Set()
  const unpinned = []
  let isManual = false

  people.forEach((person) => {
    const pin = parseLayoutPin(pins[person.nickname])

    if (pin?.party === 0) {
      waitingSet.add(person)
      pinnedWaiting.add(person.nickname)
      isManual = true
      return
    }

    if (pin && members[pin.party].length < fullSize) {
      members[pin.party].push(person)
      isManual = true

      if (pin.side) {
        sidePins.set(person, pin.side)
      }

      return
    }

    unpinned.push(person)
  })

  unpinned.forEach((person) => {
    if (members[1].length < fullSize) {
      members[1].push(person)
    } else if (members[2].length < fullSize) {
      members[2].push(person)
    } else {
      waitingSet.add(person)
    }
  })

  const order = new Map(people.map((person, index) => [person, index]))
  const bySignup = (a, b) => order.get(a) - order.get(b)
  const groups = [1, 2]
    .map((party) => {
      const groupMembers = [...members[party]].sort(bySignup)
      return { party, members: groupMembers, ...buildBalancedParties(groupMembers, fullSize, sidePins) }
    })
    .filter((group) => group.party === 1 || group.members.length > 0)
  const waiting = people.filter((person) => waitingSet.has(person))
  const partyOf = new Map([
    ...groups.flatMap((group) => group.members.map((person) => [person.nickname, group.party])),
    ...waiting.map((person) => [person.nickname, 0]),
  ])

  return { groups, waiting, partyOf, pinnedWaiting, isManual }
}

// 배치 기준 인원 표시: 공대(파티) 수만큼의 정원 중 몇 명이 들었는지, 대기는 +n. 직접 배치가 없으면 formatHeadcount와 같다.
export function formatArrangementHeadcount(arrangement, fullSize = RAID_FULL_SIZE) {
  const rosterCount = arrangement.groups.reduce((total, group) => total + group.members.length, 0)
  const waitingCount = arrangement.waiting.length
  return `${rosterCount}/${fullSize * arrangement.groups.length}${waitingCount > 0 ? ` · 대기 ${waitingCount}` : ''}`
}

// 그 공대의 인원 (party: 1 | 2)
export function getArrangedMembers(arrangement, party = 1) {
  return arrangement.groups.find((group) => group.party === party)?.members ?? []
}

// 한 사람을 옮긴 새 직접 배치. 지금 보이는 공대 · A/B 배치를 그대로 고정한 뒤 그 사람만 옮긴다.
// (대기자는 W로 정해진 사람만 고정하고, 나머지 대기자는 그대로 신청순으로 빈자리를 기다린다)
// target: { party: 1 | 2, side: 'A' | 'B' } 또는 { party: 0 }(대기) 또는 { swapWith: 닉네임 }(서로 자리 바꾸기)
// 반환값: { layout } 또는 { error: 'party_full' | 'same' }
export function buildMovedLayout(arrangement, fullSize, nickname, target) {
  const isSingle = fullSize <= PARTY_SIZE
  const layout = {}

  arrangement.groups.forEach(({ party, partyA, partyB }) => {
    partyA.forEach((person) => { layout[person.nickname] = `${party}A` })
    partyB.forEach((person) => { layout[person.nickname] = `${party}B` })
  })
  arrangement.pinnedWaiting.forEach((name) => { layout[name] = LAYOUT_WAITING })

  const from = layout[nickname] ?? null

  if (target.swapWith) {
    const other = layout[target.swapWith] ?? null

    if (target.swapWith === nickname || (from ?? LAYOUT_WAITING) === (other ?? LAYOUT_WAITING)) {
      return { error: 'same' }
    }

    layout[nickname] = other ?? LAYOUT_WAITING
    layout[target.swapWith] = from ?? LAYOUT_WAITING
    return { layout }
  }

  const value = target.party === 0 ? LAYOUT_WAITING : `${target.party}${isSingle ? 'A' : target.side ?? 'A'}`

  if (value === (from ?? LAYOUT_WAITING)) {
    return { error: 'same' }
  }

  if (value !== LAYOUT_WAITING) {
    const others = Object.entries(layout).filter(([name]) => name !== nickname).map(([, pin]) => pin)
    const partyCount = others.filter((pin) => pin[0] === value[0]).length
    const sideCount = others.filter((pin) => pin === value).length

    if (partyCount >= fullSize || (!isSingle && sideCount >= PARTY_SIZE)) {
      return { error: 'party_full' }
    }
  }

  layout[nickname] = value
  return { layout }
}

// 직접 배치 기록의 키 (주 · 요일 · 시간 · 레이드 조합)
export function getSlotLayoutKey(slot) {
  return [slot.weekStart, slot.day, slot.time, slot.raidName, slot.difficulty, slot.mode].join('|')
}

export function normalizeSlotLayout(entry) {
  if (!entry) {
    return null
  }

  const layout = entry.layout && typeof entry.layout === 'object' && !Array.isArray(entry.layout) ? entry.layout : {}

  return {
    weekStart: entry.week_start ?? entry.weekStart,
    day: entry.day,
    time: entry.time,
    raidName: entry.raid_name ?? entry.raidName,
    difficulty: entry.difficulty,
    mode: entry.mode,
    layout,
    updatedBy: entry.updated_by ?? entry.updatedBy ?? null,
    updatedAt: entry.updated_at ?? entry.updatedAt ?? null,
  }
}

// 직접 배치 목록에서 한 건을 바꾸거나 추가한다.
export function upsertSlotLayout(list, next) {
  if (!next) {
    return list
  }

  const key = getSlotLayoutKey(next)
  return list.some((entry) => getSlotLayoutKey(entry) === key)
    ? list.map((entry) => (getSlotLayoutKey(entry) === key ? next : entry))
    : [...list, next]
}

const SLOT_LAYOUTS_STORAGE_KEY = 'raid-calendar-slot-layouts-v1'

export function loadLocalSlotLayouts() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SLOT_LAYOUTS_STORAGE_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.map((entry) => normalizeSlotLayout(entry)).filter(Boolean) : []
  } catch {
    return []
  }
}

export function saveLocalSlotLayouts(list) {
  try {
    localStorage.setItem(SLOT_LAYOUTS_STORAGE_KEY, JSON.stringify(list))
  } catch {
    // Ignore storage errors.
  }
}

// ---------- 참여 확정 · 일정 변경 (supabase_slot_status.sql) ----------
// 상태 한 건: { weekStart, day, time, raidName, difficulty, mode, nickname, status: 'confirmed' | 'changed' }
export function normalizeSlotStatus(entry) {
  if (!entry?.nickname || !['confirmed', 'changed'].includes(entry.status)) {
    return null
  }

  return {
    weekStart: entry.week_start ?? entry.weekStart,
    day: entry.day,
    time: entry.time,
    raidName: entry.raid_name ?? entry.raidName,
    difficulty: entry.difficulty,
    mode: entry.mode,
    nickname: entry.nickname,
    status: entry.status,
    updatedAt: entry.updated_at ?? entry.updatedAt ?? null,
  }
}

// 상태 한 건의 키 (시간대 키 + 닉네임)
export function getSlotStatusKey(entry) {
  return `${getSlotLayoutKey(entry)}|${entry.nickname}`
}

// 그 시간대의 상태들을 새 목록(statuses)으로 바꾼다. 서버가 그 시간대 상태를 통째로 돌려줄 때 쓴다.
export function replaceSlotStatuses(list, slot, statuses) {
  const slotKey = getSlotLayoutKey(slot)
  return [...list.filter((entry) => getSlotLayoutKey(entry) !== slotKey), ...statuses]
}

// 한 사람의 상태를 바꾼다. status가 null이면 지운다.
export function setSlotStatusEntry(list, slot, nickname, status) {
  const key = getSlotStatusKey({ ...slot, nickname })
  const rest = list.filter((entry) => getSlotStatusKey(entry) !== key)
  return status ? [...rest, { ...slot, nickname, status, updatedAt: new Date().toISOString() }] : rest
}

const SLOT_STATUS_STORAGE_KEY = 'raid-calendar-slot-status-v1'

export function loadLocalSlotStatuses() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SLOT_STATUS_STORAGE_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.map((entry) => normalizeSlotStatus(entry)).filter(Boolean) : []
  } catch {
    return []
  }
}

export function saveLocalSlotStatuses(list) {
  try {
    localStorage.setItem(SLOT_STATUS_STORAGE_KEY, JSON.stringify(list))
  } catch {
    // Ignore storage errors.
  }
}

// 참여 확정은 레이드 이틀 전 13:00부터 전날 00:00까지 받는다. (예: 토요일 레이드 → 목 13:00 ~ 금 00:00)
// 주가 수요일 00시에 바뀌어 그 전에는 신청이 없으므로, 초기화 직후인 수 · 목요일 레이드는 수 00:00 ~ 시작 2시간 전에 받는다.
// DB의 _slot_confirm_times와 같은 기준이어야 한다.
export const CONFIRM_OPEN_HOUR = 13
export const CONFIRM_EARLY_DAYS = ['수', '목']
export const CONFIRM_CLOSE_BEFORE_MS = 2 * 60 * 60 * 1000

export function getConfirmWindow(weekDates, day, time) {
  const startsAt = getSlotStartDate(weekDates, day, time).getTime()

  if (CONFIRM_EARLY_DAYS.includes(day)) {
    return { opensAt: weekDates[0].getTime(), closesAt: startsAt - CONFIRM_CLOSE_BEFORE_MS, startsAt }
  }

  const raidDay = weekDates[weekdayNames.indexOf(day)]
  const opens = new Date(raidDay)
  opens.setDate(opens.getDate() - 2)
  opens.setHours(CONFIRM_OPEN_HOUR, 0, 0, 0)
  const closes = new Date(raidDay)
  closes.setDate(closes.getDate() - 1)
  closes.setHours(0, 0, 0, 0)

  return { opensAt: opens.getTime(), closesAt: closes.getTime(), startsAt }
}

// 확정 마감 시각 문구: "금 24:00", "수 17:00" (00:00은 전날 24:00으로 쓴다)
export function formatConfirmDeadline(time) {
  const date = new Date(time)
  const isMidnight = date.getHours() === 0 && date.getMinutes() === 0

  if (isMidnight) {
    date.setDate(date.getDate() - 1)
  }

  const dayName = ['일', '월', '화', '수', '목', '금', '토'][date.getDay()]
  return `${dayName} ${isMidnight ? '24:00' : `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`}`
}

// 'before'(전날 전) | 'open'(확정 받는 중) | 'closed'(확정 마감, 시작 전) | 'started'(시작함)
export function getConfirmPhase(window, nowTime) {
  if (nowTime < window.opensAt) return 'before'
  if (nowTime < window.closesAt) return 'open'
  if (nowTime < window.startsAt) return 'closed'
  return 'started'
}

// 그 파티의 인원을 신청순으로 자른다 (party: 1 | 2). 직접 배치 전의 예전 클리어 기록을 셀 때만 쓴다.
export function getPartyMembers(people, fullSize, party = 1) {
  return people.slice((party - 1) * fullSize, party * fullSize)
}

// 한 시간대의 클리어 기록 목록 [{ at, by, members }]. 클리어할 때 남긴 명단(clearLog)을 쓴다.
// 명단을 남기기 전의 클리어 O는 그 파티 전원(1파티는 먼저 신청한 getRaidFullSize명)이 1회 클리어한 것으로 본다.
// getSlotPeople(run): 그 시간대 · 레이드 조합의 신청 인원 (신청 순서대로)
export function getRunClears(run, getSlotPeople) {
  if (run?.clearLog?.length) {
    return run.clearLog
  }

  if (run?.cleared !== 'O') {
    return []
  }

  const roster = getPartyMembers(getSlotPeople(run), getRaidFullSize(run.raidName), run.party ?? 1).map((person) => person.nickname)
  return [{ at: null, by: run.clearedBy ?? null, members: [...new Set(roster)] }]
}

// 이번 주 입장 횟수 ("레이드|닉네임" → 횟수). 클리어 1회마다 그 명단에 있는 캐릭터를 1회로 센다.
// 클리어 X(실패)와 표시 안 한 시간대는 세지 않는다. 횟수 제한이 있는 레이드만 센다.
export function countWeeklyEntries(raidRuns, weekStartKey, getSlotPeople) {
  const counts = new Map()

  raidRuns.forEach((run) => {
    if (run.weekStart !== weekStartKey || !getRaidWeeklyLimit(run.raidName)) {
      return
    }

    getRunClears(run, getSlotPeople).forEach(({ members }) => members.forEach((nickname) => {
      const key = `${run.raidName}|${nickname}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }))
  })

  return counts
}

// 신청 목록 · 레이드별 인원을 늘어놓는 순서 (raidOptions · 난이도 순서를 따른다)
export function compareRaidTarget(a, b) {
  const raidIndex = (label) => {
    const index = raidOptions.findIndex((raid) => raid.label === label)
    return index === -1 ? 99 : index
  }
  const raidDiff = raidIndex(a.raidName) - raidIndex(b.raidName)
  if (raidDiff !== 0) return raidDiff

  const difficulties = getRaidDifficulties(a.raidName)
  const difficultyIndex = (difficulty) => {
    const index = difficulties.indexOf(difficulty)
    return index === -1 ? 99 : index
  }
  const difficultyDiff = difficultyIndex(a.difficulty) - difficultyIndex(b.difficulty)
  if (difficultyDiff !== 0) return difficultyDiff

  return (a.mode ?? '').localeCompare(b.mode ?? '')
}

// 아직 열리지 않은 레이드. 버튼만 보여 주고 누르면 오픈 날짜를 알린다.
// 난이도 · 공략 방식이 정해지면 여기서 빼고 raidOptions · raidTabOptions · raidDifficultyAvailability에 추가한다.
export const upcomingRaids = [
  // tag는 이름 아래 줄에 작게 붙는다.
  { id: 'ascension-fortress', label: '승천의 요새', tag: '(5성역)', openDate: '1/20' },
]

export function getUpcomingRaidMessage(raid) {
  return `${raid.openDate}일 오픈 예정입니다.`
}

// 요일별 신청 현황에서 접힌 시간 줄에 미리 보여줄 직업 아이콘 수
export const SUMMARY_ICON_PREVIEW_LIMIT = 4
// 접힌 시간 줄에 이름을 몇 명까지 적을지 (나머지는 '외 N명')
export const STACK_NAME_LIMIT = 2

// 모집 글 링크의 ?slot=주 시작|요일|시간|레이드|난이도|방식 을 읽는다. 없거나 모양이 틀리면 null.
export function parseSharedSlot(search) {
  try {
    const value = new URLSearchParams(search).get('slot')
    const [weekStart, day, time, raidName, difficulty, mode] = String(value ?? '').split('|')

    if (!weekStart || !weekdayNames.includes(day) || !/^\d{2}:\d{2}$/.test(time ?? '') || !raidName || !difficulty || !mode) {
      return null
    }

    return { weekStart, day, time, raidName, difficulty, mode }
  } catch {
    return null
  }
}

// 한 파티 인원
export const PARTY_SIZE = 5

// 한 타임 기본 정원 (한 파티 5명 × 2파티). 레이드별 정원은 getRaidFullSize로 본다.
export const RAID_FULL_SIZE = PARTY_SIZE * 2

// 시작한 뒤에도 이 시간 동안은 '내 다음 레이드'에 진행 중으로 남겨 둔다.
export const RAID_ONGOING_MS = 60 * 60 * 1000

// 준비 확인은 시작 이 시간 전부터 누를 수 있다. (디스코드 알림이 너무 일찍 가지 않게)
export const RALLY_OPEN_BEFORE_MS = 60 * 60 * 1000

// 앱으로 돌아왔을 때 마지막으로 불러온 뒤 이 시간이 지났으면 현황을 다시 불러온다.
export const REFRESH_MIN_INTERVAL_MS = 30 * 1000

// 파티를 나눌 때 양쪽에 고르게 넣을 직업
export const HEALER_CLASS = '치유성'

// 파티 열 안에서 뒤쪽에 두는 직업: 호법성은 4번째, 치유성은 5번째 자리. (나머지 직업은 0)
export const SUPPORT_CLASS = '호법성'

export function getPartyPositionRank(member) {
  return member.className === HEALER_CLASS ? 2 : member.className === SUPPORT_CLASS ? 1 : 0
}

// 자정을 넘겨 끝나는 레이드를 위해, 새벽 이 시간까지는 전날 카드를 접지 않고 지난주 화요일 레이드도 표시할 수 있게 둔다.
export const LATE_NIGHT_GRACE_MS = 6 * 60 * 60 * 1000

// 토스트 알림이 떠 있는 시간 (ms)
export const TOAST_DURATION = { info: 3500, success: 3000, error: 6000 }

// 되돌리기 같은 버튼이 달린 알림은 누를 시간을 넉넉히 준다.
export const TOAST_ACTION_DURATION = 8000

// '내 레이드만 보기' 설정을 이 브라우저에 기억해 둔다.
export const ONLY_MINE_STORAGE_KEY = 'raid-calendar-only-mine-v1'

// 준비 확인 동작이 끝났을 때 알림 문구
export const RALLY_SUCCESS_MESSAGES = {
  call: '준비 확인을 시작했어요.',
  check: '준비 완료로 표시했어요.',
  uncheck: '준비를 취소했어요.',
  cancel: '준비 확인을 취소했어요.',
  remind: '디스코드로 다시 알렸어요.',
  start: '고른 인원으로 시작했어요.',
  members: '출발 인원을 바꿨어요.',
}

export const modeOptions = ['트라이', '반숙이상']

// 요일별 현황에서 같은 레이드 · 난이도끼리 한 묶음으로 모은다. (2026-12-01 사용자 결정: 레이드로 묶고 줄마다 공략 방식)
// items: { raidName, difficulty, mode, ... } 목록. 묶음은 처음 나온 순서대로,
// 묶음 안은 공략 방식(트라이 → 반숙이상) 순서이고 같은 방식끼리는 받은 순서를 그대로 지킨다.
export function bundleByRaid(items) {
  const modeOrder = (mode) => {
    const index = modeOptions.indexOf(mode ?? '트라이')
    return index < 0 ? modeOptions.length : index
  }
  const bundles = new Map()

  items.forEach((item) => {
    const key = `${item.raidName} ${item.difficulty}`

    if (!bundles.has(key)) {
      bundles.set(key, { key, raidName: item.raidName, difficulty: item.difficulty, items: [] })
    }

    bundles.get(key).items.push(item)
  })

  return [...bundles.values()].map((bundle) => ({
    ...bundle,
    items: [...bundle.items].sort((a, b) => modeOrder(a.mode) - modeOrder(b.mode)),
  }))
}

export const raidTabOptions = [
  { id: 'muspel-normal', label: '무스펠 보통', raid: '무스펠', difficulty: '보통' },
  { id: 'muspel-hard', label: '무스펠 어려움', raid: '무스펠', difficulty: '어려움' },
  { id: 'snow-normal', label: '비탄의 설원 보통', raid: '비탄의 설원', difficulty: '보통' },
  { id: 'snow-hard', label: '비탄의 설원 어려움', raid: '비탄의 설원', difficulty: '어려움' },
  { id: 'erakus-1', label: '에라쿠스 유적 1단계', raid: '에라쿠스 유적', difficulty: '1단계' },
  { id: 'erakus-2', label: '에라쿠스 유적 2단계', raid: '에라쿠스 유적', difficulty: '2단계' },
  { id: 'erakus-3', label: '에라쿠스 유적 3단계', raid: '에라쿠스 유적', difficulty: '3단계' },
  { id: 'rudra-challenge', label: '루드라 챌린지', raid: '루드라 챌린지', difficulty: '일반' },
]

export const raidDifficultyAvailability = {
  무스펠: ['보통', '어려움'],
  '비탄의 설원': ['보통', '어려움'],
  '에라쿠스 유적': ['1단계', '2단계', '3단계'],
  '루드라 챌린지': ['일반'],
}

export const STORAGE_KEY = 'raid-calendar-members-v1'

export const RAID_SCHEDULES_STORAGE_KEY = 'raid-calendar-raid-schedules-v1'

// 지난 신청 보관 (다시 등록한 뒤 지워도 다시 불러올 수 있게)
export const ARCHIVED_SCHEDULES_STORAGE_KEY = 'raid-calendar-archived-schedules-v1'

export const LOGIN_STORAGE_KEY = 'raid-calendar-login-v1'

// '비밀번호 저장'을 켠 기기에서만 비밀번호를 남겨 두고, 다음 접속 때 입력칸에 미리 채운다.
export const SAVED_PASSWORD_STORAGE_KEY = 'raid-calendar-saved-password-v1'

export const RAID_RUNS_STORAGE_KEY = 'raid-calendar-raid-runs-v1'
// 모바일 첫 사용 안내를 본 기기
export const MOBILE_GUIDE_STORAGE_KEY = 'raid-calendar-mobile-guide-v1'
// '내 파티 일정 변경' 알림에서 [확인]을 누른 변경
export const CHANGE_SEEN_STORAGE_KEY = 'raid-calendar-change-seen-v1'

// 모바일에서 햄버거 메뉴로 한 번에 하나씩 보여주는 영역 (data-section 값과 맞춘다)
// short: 모바일 하단 탭에 쓰는 짧은 이름
// 홈: 지금 할 일 + 내 이번 주 일정 (PC 오른쪽 칸과 같은 내용). 이번 주에 신청한 사람은 홈에서 시작한다. (2026-12-01 사용자 결정)
export const MOBILE_SECTIONS = [
  { id: 'home', label: '홈', short: '홈' },
  { id: 'day', label: '이번 주 현황', short: '이번 주' },
  { id: 'calendar', label: '파티 보기', short: '파티' },
  { id: 'form', label: '레이드 신청', short: '신청' },
  { id: 'members', label: '레이드별 인원', short: '인원' },
]

export const weekdayNames = ['수', '목', '금', '토', '일', '월', '화']

export const weekdayTimeSlots = [
  '19:00',
  '20:00',
  '21:00',
  '22:00',
  '23:00',
  '00:00',
]

export const weekendTimeSlots = [
  '12:00',
  '13:00',
  '14:00',
  '15:00',
  '16:00',
  '17:00',
  '18:00',
  '19:00',
  '20:00',
  '21:00',
  '22:00',
  '23:00',
  '00:00',
]

export const hiddenWeekdayTimeSlots = ['12:00', '13:00', '14:00', '15:00', '16:00']

export const timeSlots = Array.from(new Set([...weekdayTimeSlots, ...weekendTimeSlots, ...hiddenWeekdayTimeSlots])).sort((a, b) => {
  const aMinutes = a === '00:00' ? 24 * 60 : timeToMinutes(a)
  const bMinutes = b === '00:00' ? 24 * 60 : timeToMinutes(b)
  return aMinutes - bMinutes
})

export function formatIsoDate(date) {
  const offset = date.getTimezoneOffset() * 60000
  return new Date(date.getTime() - offset).toISOString().slice(0, 10)
}

export function buildFallbackHolidaySet(year) {
  const set = new Set()
  const fixedHolidayDates = [
    `${year}-01-01`,
    `${year}-03-01`,
    `${year}-05-05`,
    `${year}-06-06`,
    `${year}-08-15`,
    `${year}-10-03`,
    `${year}-10-09`,
    `${year}-12-25`,
  ]

  fixedHolidayDates.forEach((date) => set.add(date))

  // 공휴일 API를 못 쓸 때의 예비 값. 해마다 달라지는 날(음력 명절, 대체 공휴일 등)을 2026-11 기준 같은 API 값으로 넣었다.
  const yearlyHolidayMap = {
    2026: ['02-16', '02-17', '02-18', '03-02', '05-01', '05-25', '06-03', '07-17', '08-17', '09-24', '09-25', '09-26', '10-05'],
    2027: ['02-06', '02-08', '02-09', '05-03', '05-13', '07-19', '08-16', '09-14', '09-15', '09-16', '10-04', '10-11'],
    2028: ['01-26', '01-27', '01-28', '05-01', '05-02', '07-17', '10-02', '10-04'],
    2029: ['02-12', '02-13', '02-14', '05-01', '05-07', '05-21', '07-17', '09-21', '09-22', '09-24'],
    2030: ['02-02', '02-04', '02-05', '05-01', '05-06', '05-09', '07-17', '09-11', '09-12', '09-13'],
  }

  ;(yearlyHolidayMap[year] ?? []).forEach((date) => set.add(`${year}-${date}`))

  return set
}

export function getHolidaySetForYear(year) {
  return fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/KR`)
    .then((response) => {
      if (!response.ok) {
        throw new Error(`Holiday API failed: ${response.status}`)
      }

      return response.json()
    })
    .then((holidays) => new Set(holidays.map((holiday) => holiday.date)))
    .catch(() => buildFallbackHolidaySet(year))
}

export const classOptions = [
  '수호성',
  '검성',
  '권성',
  '궁성',
  '정령성',
  '마도성',
  '살성',
  '호법성',
  '치유성',
]

// 직접 입력하는 전투력의 허용 범위 (k 단위)
export const POWER_MIN_K = 100
export const POWER_MAX_K = 5000

// k 단위 전투력을 저장 · 표시 형식으로 바꾼다. 숫자는 그대로 두고 1000 미만은 "950k", 이상은 "1250M".
export function formatPower(powerK) {
  return `${powerK}${powerK >= 1000 ? 'M' : 'k'}`
}

// 직접 입력한 전투력을 저장 형식으로 바꾼다. 알아볼 수 없거나 범위를 벗어나면 null.
// "950", "950k", "1250", "1250M", "1.25M", "1.25", "1,250,000"을 모두 받는다.
export function parsePowerInput(text) {
  const matched = String(text ?? '').replace(/[\s,]/g, '').toLowerCase().match(/^(\d+(?:\.\d+)?)(k|m)?$/)

  if (!matched) {
    return null
  }

  const value = Number(matched[1])
  let powerK = value

  if (matched[2] !== 'k' && value < 10) {
    // "1.25" · "1.25M"처럼 10보다 작은 수는 백만 단위로 보고 1250으로 바꾼다.
    powerK = value * 1000
  } else if (!matched[2] && value >= 10000) {
    // 단위 없이 "1250000"처럼 원래 숫자로 쓰면 k로 바꾼다.
    powerK = value / 1000
  }

  powerK = Math.round(powerK)

  return powerK >= POWER_MIN_K && powerK <= POWER_MAX_K ? formatPower(powerK) : null
}

export function normalizeRaidName(raidValue) {
  const normalized = String(raidValue ?? '')
    .replace(/비탄의\s*성역/g, '비탄의 설원')
    .replace(/비탄의\s*설원/g, '비탄의 설원')
    .replace(/\s+/g, ' ')
    .trim()

  if (!normalized) {
    return '무스펠'
  }

  const matched = raidOptions.find((raid) => {
    const label = raid.label
    return (
      raid.id === raidValue ||
      label === raidValue ||
      label.replace(/\s+/g, ' ') === normalized ||
      raidValue === label.replace(/\s+/g, ' ')
    )
  })

  return matched?.label ?? normalized
}

export function getRaidLabel(raidValue) {
  const normalized = normalizeRaidName(raidValue)
  return raidOptions.find((raid) => {
    const label = raid.label
    return raid.id === normalized || label === normalized || label === raidValue || label.replace(/\s+/g, ' ') === normalized
  })?.label ?? '무스펠'
}

export function getDifficultyForRaid(raidLabel) {
  if (raidLabel === '비탄의 설원') return '보통'
  return '보통'
}

export function normalizeLeadReady(value) {
  const normalized = String(value ?? 'X').toUpperCase()
  return normalized === 'O' || normalized === 'TRUE' || normalized === 'YES' ? 'O' : 'X'
}

export function getClassIconPath(className) {
  return `/img/${className}.webp`
}

export function getNicknameClassName(nickname) {
  return nickname && nickname.length >= 4 ? 'nickname-truncate' : ''
}

// 기준 시각이 속한 주의 수요일 00시
export function getWeekStart(baseDate) {
  const start = new Date(baseDate)
  const offset = (baseDate.getDay() + 4) % 7
  start.setDate(baseDate.getDate() - offset)
  start.setHours(0, 0, 0, 0)
  return start
}

export function getWeekDates(weekStartTime) {
  const start = new Date(weekStartTime)

  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start)
    date.setDate(start.getDate() + index)
    return date
  })
}

export function getNextResetDate() {
  const now = new Date()
  const nextReset = new Date(now)
  nextReset.setHours(0, 0, 0, 0)

  const daysToWednesday = (3 - nextReset.getDay() + 7) % 7
  nextReset.setDate(nextReset.getDate() + (daysToWednesday === 0 ? 7 : daysToWednesday))

  return nextReset
}

export function timeToMinutes(time) {
  const [hours, minutes] = time.split(':').map(Number)
  return hours * 60 + minutes
}

// 화요일 00:00은 수요일 00:00(주간 리셋)과 같은 시각이라, 시작하는 순간 사라져서 신청을 받지 않는다.
export function isResetOverlapSlot(day, time) {
  return day === '화' && time === '00:00'
}

// 저장 값 00:00은 그 요일 밤 12시라서 화면에는 24:00으로 보여 준다.
export function formatTimeLabel(time) {
  return time === '00:00' ? '24:00' : time
}

// 인원 표시: 한 파티 정원까지는 "7/10", 넘으면 2파티까지 세어 "13/20", 그보다 많으면 "20/20 +3" (fullSize: 그 레이드 정원)
export function formatHeadcount(count, fullSize = RAID_FULL_SIZE) {
  const capacity = fullSize * Math.min(MAX_PARTIES, Math.max(1, Math.ceil(count / fullSize)))
  const overflow = count - capacity
  return `${Math.min(count, capacity)}/${capacity}${overflow > 0 ? ` · 대기 ${overflow}` : ''}`
}

export function buildEmptyDayTimeSelection() {
  return Object.fromEntries(weekdayNames.map((day) => [day, []]))
}

export function normalizeDayTimeSelection(rawSelection) {
  const nextSelection = buildEmptyDayTimeSelection()

  if (!rawSelection || typeof rawSelection !== 'object') {
    return nextSelection
  }

  Object.entries(rawSelection).forEach(([day, times]) => {
    if (!weekdayNames.includes(day)) {
      return
    }

    const normalizedTimes = Array.isArray(times)
      ? [...new Set(times.filter((time) => typeof time === 'string' && timeSlots.includes(time) && !isResetOverlapSlot(day, time)))]
      : []

    nextSelection[day] = normalizedTimes
  })

  return nextSelection
}

export function getSelectedDayList(dayTimeSelection) {
  return Object.entries(dayTimeSelection ?? {})
    .filter(([day, times]) => weekdayNames.includes(day) && Array.isArray(times) && times.length > 0)
    .map(([day]) => day)
}

export function getCombinedTimes(dayTimeSelection) {
  return [...new Set(Object.values(dayTimeSelection ?? {}).flat().filter((time) => timeSlots.includes(time)))].sort(
    (a, b) => timeSlots.indexOf(a) - timeSlots.indexOf(b),
  )
}

// 저장된 레코드에서 요일별 시간 선택을 복원한다.
// 요일별 데이터가 없는 이전 레코드는 days × times 조합으로 복원한다.
export function resolveDayTimeSelection(record) {
  const selection = normalizeDayTimeSelection(record.day_time_selection ?? record.dayTimeSelection)

  if (getSelectedDayList(selection).length > 0) {
    return selection
  }

  const legacyDays = Array.isArray(record.days) ? record.days : []
  const legacyTimes = Array.isArray(record.times) ? record.times : []

  return normalizeDayTimeSelection(Object.fromEntries(legacyDays.map((day) => [day, legacyTimes])))
}

// 스케줄을 구분하는 키 (레이드 · 난이도 · 공략 방식).
export function getScheduleKey(entry) {
  return `${entry.raidName}|${entry.difficulty}|${entry.mode}`
}

// members 쪽에 남은 같은 스케줄(닉네임 · 레이드 조합). 스케줄을 지우거나 줄일 때 같이 맞춰야 캘린더에 반영된다.
export function isScheduleMember(member, nickname, target) {
  return member.nickname === nickname
    && getRaidLabel(member.raidFocus) === target.raidName
    && (member.difficulty ?? getDifficultyForRaid(target.raidName)) === target.difficulty
    && (member.mode ?? '트라이') === target.mode
}

// 스케줄 키 "무스펠|어려움|트라이"를 "무스펠 · 어려움 · 트라이"로 표시한다.
export function formatScheduleKey(key) {
  return key.split('|').join(' · ')
}

// 시간 삭제 대상 { entry, day, time }을 "목요일 19:00" / "목요일 전체" 형태로 표시한다. (time이 null이면 그 요일 전체)
export function describePendingSlot({ day, time }) {
  return `${day}요일 ${time ? formatTimeLabel(time) : '전체'}`
}

// 요일별 시간 선택을 "목 19:00 / 금 20:00, 21:00" 형태로 표시한다.
export function formatDayTimeSelection(dayTimeSelection) {
  return weekdayNames
    .filter((day) => (dayTimeSelection?.[day] ?? []).length > 0)
    .map((day) => `${day} ${[...dayTimeSelection[day]].sort((a, b) => timeSlots.indexOf(a) - timeSlots.indexOf(b)).map(formatTimeLabel).join(', ')}`)
    .join(' / ')
}

// 요일별 시간 선택을 [요일, 시간] 쌍 목록으로 펼친다.
export function getDayTimePairs(dayTimeSelection) {
  return Object.entries(dayTimeSelection ?? {}).flatMap(([day, times]) =>
    Array.isArray(times) ? times.map((time) => [day, time]) : [],
  )
}

// 이번 주 요일 · 시간을 실제 시각으로 바꾼다. 00:00은 그 요일 밤 12시(다음 날 0시)로 본다.
export function getSlotStartDate(weekDates, day, time) {
  const date = new Date(weekDates[weekdayNames.indexOf(day)])

  if (time === '00:00') {
    date.setDate(date.getDate() + 1)
    return date
  }

  const [hours, minutes] = time.split(':').map(Number)
  date.setHours(hours, minutes, 0, 0)
  return date
}

// 남은 시간을 "2시간 10분 후" / "15분 후" / "진행 중" 으로 표시한다.
export function formatTimeUntil(diffMs) {
  if (diffMs <= 0) {
    return '진행 중'
  }

  const totalMinutes = Math.ceil(diffMs / 60000)
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60

  if (days > 0) {
    return `${days}일 ${hours}시간 후`
  }

  return hours > 0 ? `${hours}시간 ${minutes}분 후` : `${minutes}분 후`
}

// 전투력을 비교할 수 있는 숫자로 바꾼다. 알 수 없으면 0.
// "1250M"은 1250, "950k"는 950, 예전 구간 값 "600~700k"는 아래쪽 값 600.
export function getPowerValue(power) {
  const matched = String(power ?? '').match(/\d+/)
  return matched ? Number(matched[0]) : 0
}

// 한 타임 인원을 A/B 파티로 나눈다. people은 신청 순서로 정렬되어 있어야 한다. 앞의 fullSize명이 정원이고 나머지는 대기다.
// 가능한 나눔을 모두 비교해 리딩 가능자 수 → 치유성 수 → 호법성 수 → 전투력 합 순으로 가장 고른 것을 고른다. (최대 252가지)
// 정원이 한 파티 이하(초월 5인)면 나누지 않고 모두 A에 두며 B는 비워 둔다.
// sidePins: 직접 배치로 자리가 정해진 사람 → 'A' | 'B'. 그 사람은 그 자리에 두고 나머지만 고르게 나눈다. (한 자리에 5명 넘게 정해졌으면 넘는 사람은 자유)
export function buildBalancedParties(people, fullSize = RAID_FULL_SIZE, sidePins = null) {
  const roster = people.slice(0, fullSize)
  // 파티 안 순서: 다른 직업(리딩 가능자 먼저, 그다음 전투력 순) → 호법성 → 치유성. 5명이면 호법성이 4번째, 치유성이 5번째다.
  const byRole = (a, b) => getPartyPositionRank(a) - getPartyPositionRank(b)
    || (b.leadReady === 'O') - (a.leadReady === 'O')
    || getPowerValue(b.power) - getPowerValue(a.power)

  if (fullSize <= PARTY_SIZE) {
    return { partyA: [...roster].sort(byRole), partyB: [], waiting: people.slice(fullSize) }
  }

  const count = roster.length
  // 자리가 정해진 사람 (roster 순서의 번호 → 'A' | 'B'). 한 자리에 PARTY_SIZE명까지만 지킨다.
  const pinnedSide = new Map()
  const pinnedCount = { A: 0, B: 0 }
  roster.forEach((member, index) => {
    const side = sidePins?.get(member)

    if ((side === 'A' || side === 'B') && pinnedCount[side] < PARTY_SIZE) {
      pinnedSide.set(index, side)
      pinnedCount[side] += 1
    }
  })
  // A 인원: 반씩 나누되, 정해진 자리를 지킬 수 있는 범위 안에서 고른다.
  const lowerA = Math.max(pinnedCount.A, count - PARTY_SIZE)
  const upperA = Math.min(PARTY_SIZE, count - pinnedCount.B)
  const sizeA = Math.min(Math.max(Math.ceil(count / 2), lowerA), upperA)
  const hasPins = pinnedSide.size > 0
  const sum = (getValue) => roster.reduce((total, member) => total + getValue(member), 0)
  const leaderValue = (member) => (member.leadReady === 'O' ? 1 : 0)
  const healerValue = (member) => (member.className === HEALER_CLASS ? 1 : 0)
  const supportValue = (member) => (member.className === SUPPORT_CLASS ? 1 : 0)
  // 고르게 나눌 기준 (앞일수록 먼저): 리딩 가능자 수 → 치유성 수 → 호법성 수 → 전투력 합
  const values = [leaderValue, healerValue, supportValue, (member) => getPowerValue(member.power)]
  const totals = values.map((getValue) => sum(getValue))
  let bestMask = 0
  let bestCost = null

  // 자리가 정해진 사람이 없으면 첫 사람은 항상 A에 둔다. (같은 나눔이 A/B만 뒤바뀌어 사람마다 다르게 보이지 않게)
  // 정해진 사람이 있으면 그 자리를 지키는 나눔만 본다.
  for (let mask = hasPins ? 0 : 1; mask < (1 << count); mask += hasPins ? 1 : 2) {
    const partyA = roster.filter((_, index) => mask & (1 << index))

    if (partyA.length !== sizeA || [...pinnedSide].some(([index, side]) => Boolean(mask & (1 << index)) !== (side === 'A'))) {
      continue
    }

    const cost = values.map((getValue, index) => Math.abs(2 * partyA.reduce((total, member) => total + getValue(member), 0) - totals[index]))
    // 앞 기준부터 비교해 처음 차이 나는 기준으로 고른다.
    const firstDiff = bestCost ? cost.findIndex((value, index) => value !== bestCost[index]) : -1
    const isBetter = !bestCost || (firstDiff >= 0 && cost[firstDiff] < bestCost[firstDiff])

    if (isBetter) {
      bestMask = mask
      bestCost = cost
    }
  }

  return {
    partyA: roster.filter((_, index) => bestMask & (1 << index)).sort(byRole),
    partyB: roster.filter((_, index) => !(bestMask & (1 << index))).sort(byRole),
    waiting: people.slice(fullSize),
  }
}

// 레이드 · 난이도 · 공략 방식 순으로 정렬한다.
export function compareSchedules(a, b) {
  const raidOrder = { 무스펠: 0, '비탄의 설원': 1 }
  const difficultyOrder = { 보통: 0, 어려움: 1 }

  return (raidOrder[a.raidName] ?? 99) - (raidOrder[b.raidName] ?? 99)
    || (difficultyOrder[a.difficulty] ?? 99) - (difficultyOrder[b.difficulty] ?? 99)
    || (a.mode ?? '').localeCompare(b.mode ?? '')
}

export function buildDefaultMember(overrides = {}) {
  const initialSelection = buildEmptyDayTimeSelection()

  return {
    id: `member-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    nickname: '나의닉네임',
    days: [],
    times: [],
    dayTimeSelection: initialSelection,
    attendance: '참',
    // 로그인 직후 폼에는 아무것도 선택되지 않은 상태로 시작한다.
    className: '',
    power: '',
    raidFocus: '',
    difficulty: '',
    mode: '',
    leadReady: '',
    ...overrides,
  }
}

export function normalizeMemberRecord(member) {
  if (!member) {
    return null
  }

  const raidFocus = normalizeRaidName(member.raid_focus ?? member.raidFocus ?? '무스펠')
  const dayTimeSelection = resolveDayTimeSelection(member)
  const normalizedDays = getSelectedDayList(dayTimeSelection)
  const normalizedTimes = getCombinedTimes(dayTimeSelection)

  return {
    id: member.id ?? `member-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    nickname: member.nickname ?? '닉네임',
    days: normalizedDays,
    times: normalizedTimes,
    dayTimeSelection,
    attendance: member.attendance ?? '참',
    className: member.class_name ?? member.className ?? '수호성',
    power: member.power ?? '600~700k',
    raidFocus,
    difficulty: member.difficulty ?? getDifficultyForRaid(raidFocus),
    mode: member.mode ?? '트라이',
    leadReady: normalizeLeadReady(member.lead_ready ?? member.leadReady ?? 'X'),
    updatedAt: member.updated_at ?? member.updatedAt ?? new Date().toISOString(),
  }
}

// 이번 주(수요일 00시) 이후에 저장된 기록인지. 지난주에 저장한 신청은 매주 수요일에 초기화된 것으로 본다.
export function isSavedThisWeek(record, weekStartTime) {
  const savedTime = new Date(record.updatedAt).getTime()
  return Number.isNaN(savedTime) || savedTime >= weekStartTime
}

// 클리어한 캐릭터의 아직 시작하지 않은 신청 시간을 뺀다. (DB의 _raid_drop_slots와 같은 기준)
//   - 에라쿠스(횟수를 다 씀): 그 레이드의 모든 난이도 · 공략 방식. 이미 시작한 시간대는 남기되 cleared(지금 클리어한 시간대)는 뺀다.
//   - 설원 · 무스펠(클리어하면 빠짐): difficulty를 주면 그 난이도만. keepCleared면 cleared 시간대는 시작 전이어도 남긴다.
//     (클리어한 칸에서 빠지면 2공대 사람이 1공대로 올라와 클리어 기록과 섞이기 때문)
// cleared: { difficulty, mode, day, time }. 남은 시간이 없는 신청은 목록에서 지운다. 반환값: { entries, removed(뺀 시간대 수) }
export function dropExhaustedSlots(entries, { raidName, nickname, weekStartTime, now = new Date(), cleared = null, difficulty = null, keepCleared = false }) {
  const weekDates = getWeekDates(weekStartTime)
  let removed = 0
  const next = []

  entries.forEach((entry) => {
    if (
      entry.nickname !== nickname || entry.raidName !== raidName || (difficulty && entry.difficulty !== difficulty)
      || entry.attendance !== '참' || !isSavedThisWeek(entry, weekStartTime)
    ) {
      next.push(entry)
      return
    }

    const isClearedSlot = (day, time) => Boolean(cleared)
      && entry.difficulty === cleared.difficulty && entry.mode === cleared.mode && day === cleared.day && time === cleared.time
    const isKept = (day, time) => (
      keepCleared
        ? isClearedSlot(day, time) || getSlotStartDate(weekDates, day, time).getTime() <= now.getTime()
        : getSlotStartDate(weekDates, day, time).getTime() <= now.getTime() && !isClearedSlot(day, time)
    )
    const selection = normalizeDayTimeSelection(entry.dayTimeSelection)
    const kept = Object.fromEntries(weekdayNames.map((day) => [day, selection[day].filter((time) => isKept(day, time))]))
    const entryRemoved = getDayTimePairs(selection).length - getDayTimePairs(kept).length

    if (entryRemoved === 0) {
      next.push(entry)
      return
    }

    removed += entryRemoved

    if (getSelectedDayList(kept).length > 0) {
      next.push({ ...entry, dayTimeSelection: kept, days: getSelectedDayList(kept), times: getCombinedTimes(kept), updatedAt: now.toISOString() })
    }
  })

  return { entries: removed > 0 ? next : entries, removed }
}

// 그 시간대에 처음 신청한 시각. 기록이 없는 예전 신청은 마지막 저장 시각으로 본다. (DB의 _raid_slot_roster와 같은 기준)
export function getSlotSignedTime(record, day, time) {
  const signedTime = new Date(record.slotSignedAt?.[`${day}|${time}`] ?? record.updatedAt).getTime()
  return Number.isNaN(signedTime) ? 0 : signedTime
}

// 한 시간대 인원을 신청 순서로 정렬한다. 같은 시각이면 닉네임 코드값 순으로, 어느 화면에서든 순서가 같게 한다.
export function compareSlotPeople(a, b) {
  if (a.signedTime !== b.signedTime) {
    return a.signedTime - b.signedTime
  }

  if (a.nickname === b.nickname) {
    return 0
  }

  return a.nickname < b.nickname ? -1 : 1
}

// 로컬 모드에서 DB 트리거(_stamp_slot_signed_at)와 같은 규칙으로 시간대별 신청 시각을 채운다.
// restored: 되돌리기로 다시 넣을 때 쓰는, 뺄 때의 신청 시각
export function stampSlotSignedAt(previous, selection, nowIso, weekStartTime, restored = null) {
  const wasThisWeek = Boolean(previous) && isSavedThisWeek(previous, weekStartTime)

  return Object.fromEntries(getDayTimePairs(selection).map(([day, time]) => {
    const slotKey = `${day}|${time}`
    const kept = wasThisWeek
      ? previous.slotSignedAt?.[slotKey] ?? ((previous.dayTimeSelection?.[day] ?? []).includes(time) ? previous.updatedAt : null)
      : null

    return [slotKey, kept ?? restored?.[slotKey] ?? nowIso]
  }))
}

export function normalizeRaidScheduleEntry(entry) {
  if (!entry) {
    return null
  }

  const nickname = entry.nickname ?? '닉네임'
  const raidName = normalizeRaidName(entry.raid_name ?? entry.raidName ?? '무스펠')
  const difficulty = entry.difficulty ?? '쉬움'
  const mode = entry.mode ?? '트라이'
  const dayTimeSelection = resolveDayTimeSelection(entry)
  const normalizedDays = getSelectedDayList(dayTimeSelection)
  const normalizedTimes = getCombinedTimes(dayTimeSelection)

  return {
    id: entry.id ?? `schedule-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    nickname,
    raidName,
    difficulty,
    mode,
    days: normalizedDays,
    times: normalizedTimes,
    dayTimeSelection,
    attendance: entry.attendance ?? '참',
    className: entry.class_name ?? entry.className ?? '수호성',
    power: entry.power ?? '600~700k',
    leadReady: normalizeLeadReady(entry.lead_ready ?? entry.leadReady ?? 'X'),
    updatedAt: entry.updated_at ?? entry.updatedAt ?? new Date().toISOString(),
    slotSignedAt: entry.slot_signed_at ?? entry.slotSignedAt ?? {},
  }
}

export function loadLocalMembers() {
  const saved = localStorage.getItem(STORAGE_KEY)

  if (!saved) {
    return []
  }

  try {
    const parsed = JSON.parse(saved)
    return Array.isArray(parsed) ? parsed.map((member) => normalizeMemberRecord(member)).filter(Boolean) : []
  } catch {
    return []
  }
}

export function saveLocalMembers(nextMembers) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(nextMembers))
}

export function loadLocalRaidSchedules() {
  const saved = localStorage.getItem(RAID_SCHEDULES_STORAGE_KEY)

  if (!saved) {
    return []
  }

  try {
    const parsed = JSON.parse(saved)
    return Array.isArray(parsed) ? parsed.map((entry) => normalizeRaidScheduleEntry(entry)).filter(Boolean) : []
  } catch {
    return []
  }
}

export function saveLocalRaidSchedules(nextSchedules) {
  localStorage.setItem(RAID_SCHEDULES_STORAGE_KEY, JSON.stringify(nextSchedules))
}

// 지난 신청 보관 (raid_schedule_archive)
export function loadLocalArchivedSchedules() {
  try {
    const parsed = JSON.parse(localStorage.getItem(ARCHIVED_SCHEDULES_STORAGE_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.map((entry) => normalizeRaidScheduleEntry(entry)).filter(Boolean) : []
  } catch {
    return []
  }
}

export function saveLocalArchivedSchedules(nextSchedules) {
  try {
    localStorage.setItem(ARCHIVED_SCHEDULES_STORAGE_KEY, JSON.stringify(nextSchedules))
  } catch {
    // Ignore storage errors.
  }
}

// 보관 목록에 지난 신청을 합친다. 캐릭터 · 레이드 조합마다 가장 최근에 저장된 것 한 건만 남긴다.
// 바뀐 것이 없으면 prev를 그대로 돌려준다.
export function mergeArchivedSchedules(prev, entries) {
  const byKey = new Map(prev.map((entry) => [`${entry.nickname}|${getScheduleKey(entry)}`, entry]))
  let changed = false

  entries.forEach((entry) => {
    const key = `${entry.nickname}|${getScheduleKey(entry)}`
    const existing = byKey.get(key)

    if (!existing || new Date(existing.updatedAt).getTime() < new Date(entry.updatedAt).getTime()) {
      byKey.set(key, entry)
      changed = true
    }
  })

  return changed ? [...byKey.values()] : prev
}

// 시간대별 준비 / 클리어 기록 (raid_runs)
export function formatDateKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

// 기록 한 건의 키. 같은 시간대 · 레이드 조합도 파티(1 | 2)마다 기록이 따로 있다.
export function getRaidRunKey(run) {
  return [run.weekStart, run.day, run.time, run.raidName, run.difficulty, run.mode, run.party ?? 1].join('|')
}

export function normalizeRaidRun(entry) {
  if (!entry) {
    return null
  }

  return {
    weekStart: entry.week_start ?? entry.weekStart,
    day: entry.day,
    time: entry.time,
    raidName: entry.raid_name ?? entry.raidName,
    difficulty: entry.difficulty,
    mode: entry.mode,
    // 그 시간대의 몇 번째 파티 기록인지 (파티 칸이 생기기 전 기록은 1파티)
    party: Number(entry.party ?? 1) || 1,
    // 준비: 호출한 사람 · 시각, 체크한 닉네임, 모두 모인 시각
    rallyCalledBy: entry.rally_called_by ?? entry.rallyCalledBy ?? null,
    rallyCalledAt: entry.rally_called_at ?? entry.rallyCalledAt ?? null,
    rallyCheckins: entry.rally_checkins ?? entry.rallyCheckins ?? [],
    gatheredAt: entry.gathered_at ?? entry.gatheredAt ?? null,
    cleared: entry.cleared ?? null,
    clearedBy: entry.cleared_by ?? entry.clearedBy ?? null,
    // 클리어할 때마다 남긴 명단 [{ at, by, members }]과, 마지막 횟수를 썼다고 디스코드로 알린 사람
    clearLog: entry.clear_log ?? entry.clearLog ?? [],
    clearFinished: entry.clear_finished ?? entry.clearFinished ?? [],
    // 이 시간대에서 0회가 되어 신청이 자동으로 빠진 사람 (신청이 없어도 출발한 사람으로 본다)
    clearDropped: entry.clear_dropped ?? entry.clearDropped ?? [],
    // 준비 확인 알림을 보낸 횟수 (시간대마다 최대 2번). 클리어 알림은 한 번만 보낸다.
    rallyNotifyCount: entry.rally_notify_count ?? entry.rallyNotifyCount ?? (entry.rally_notified_at ? 1 : 0),
    clearedNotified: Boolean(entry.cleared_notified_at ?? entry.clearedNotified),
  }
}

// 횟수 제한 레이드의 쓴 횟수 직접 조정 (supabase_raid_entries.sql). 로컬 모드는 이 브라우저에 저장한다.
export const ENTRY_ADJUSTMENTS_STORAGE_KEY = 'raid-calendar-entry-adjustments-v1'

export function normalizeEntryAdjustment(entry) {
  if (!entry) {
    return null
  }

  return {
    weekStart: entry.week_start ?? entry.weekStart,
    nickname: entry.nickname,
    raidName: entry.raid_name ?? entry.raidName,
    adjustment: Number(entry.adjustment) || 0,
  }
}

// 조정 목록에서 같은 주 · 캐릭터 · 레이드 한 건을 바꾸거나 추가한다.
export function upsertEntryAdjustment(list, next) {
  if (!next) {
    return list
  }

  const isSame = (entry) => entry.weekStart === next.weekStart && entry.nickname === next.nickname && entry.raidName === next.raidName
  return list.some(isSame) ? list.map((entry) => (isSame(entry) ? next : entry)) : [...list, next]
}

export function loadLocalEntryAdjustments() {
  try {
    const parsed = JSON.parse(localStorage.getItem(ENTRY_ADJUSTMENTS_STORAGE_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.map((entry) => normalizeEntryAdjustment(entry)).filter(Boolean) : []
  } catch {
    return []
  }
}

export function saveLocalEntryAdjustments(list) {
  try {
    localStorage.setItem(ENTRY_ADJUSTMENTS_STORAGE_KEY, JSON.stringify(list))
  } catch {
    // Ignore storage errors.
  }
}

export function loadLocalRaidRuns() {
  try {
    const parsed = JSON.parse(localStorage.getItem(RAID_RUNS_STORAGE_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.map((entry) => normalizeRaidRun(entry)).filter(Boolean) : []
  } catch {
    return []
  }
}

export function saveLocalRaidRuns(nextRuns) {
  try {
    localStorage.setItem(RAID_RUNS_STORAGE_KEY, JSON.stringify(nextRuns))
  } catch {
    // Ignore storage errors.
  }
}

// 기록 목록에서 한 건을 바꾸거나 추가한다.
export function upsertRaidRun(runs, nextRun) {
  const key = getRaidRunKey(nextRun)
  const index = runs.findIndex((run) => getRaidRunKey(run) === key)

  if (index < 0) {
    return [...runs, nextRun]
  }

  const nextRuns = [...runs]
  nextRuns[index] = nextRun
  return nextRuns
}

export function readStoredLoginNickname() {
  try {
    return localStorage.getItem(LOGIN_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export function writeStoredLoginNickname(nextNickname) {
  try {
    if (nextNickname) {
      localStorage.setItem(LOGIN_STORAGE_KEY, nextNickname)
      return
    }

    localStorage.removeItem(LOGIN_STORAGE_KEY)
  } catch {
    // Ignore storage errors.
  }
}

export function readStoredLoginPassword() {
  try {
    return localStorage.getItem(SAVED_PASSWORD_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export function writeStoredLoginPassword(nextPassword) {
  try {
    if (nextPassword) {
      localStorage.setItem(SAVED_PASSWORD_STORAGE_KEY, nextPassword)
      return
    }

    localStorage.removeItem(SAVED_PASSWORD_STORAGE_KEY)
  } catch {
    // Ignore storage errors.
  }
}

export function buildEmptyPasswordForm() {
  return { current: '', next: '', confirm: '', hintQuestion: '', hintAnswer: '', error: '', message: '' }
}

// 본캐 · 부캐 연결 목록. 실패하거나 로컬 모드면 null (부캐 기능은 Supabase 모드 전용)
export async function fetchMemberAlts() {
  if (!supabase) {
    return null
  }

  const { data, error } = await supabase.from('member_alts').select('alt_nickname, owner_nickname')

  if (error || !Array.isArray(data)) {
    return null
  }

  return data.map((row) => ({ altNickname: row.alt_nickname, ownerNickname: row.owner_nickname }))
}

// ---------- PC 오른쪽 칸 (시간대 상세 · 신청) ----------
// 열어 둘지(open)와 가운데를 보는 방식(view)을 이 브라우저에 기억한다. 기억한 것이 없으면 열어 둔다.
// view: 'compact'(간단히: 가운데는 작은 칸, 자세한 것은 오른쪽 칸) | 'full'(자세히: 가운데에서 이름까지 펼쳐 봄)
export const SIDE_PANEL_STORAGE_KEY = 'raid-calendar-side-panel-v1'

export function readSidePanel() {
  try {
    const saved = JSON.parse(localStorage.getItem(SIDE_PANEL_STORAGE_KEY) ?? 'null')
    return { open: saved?.open !== false, view: saved?.view === 'full' ? 'full' : 'compact' }
  } catch {
    return { open: true, view: 'compact' }
  }
}

export function writeSidePanel(value) {
  try {
    localStorage.setItem(SIDE_PANEL_STORAGE_KEY, JSON.stringify(value))
  } catch {
    // 저장이 막혀 있어도 화면은 그대로 쓴다.
  }
}
