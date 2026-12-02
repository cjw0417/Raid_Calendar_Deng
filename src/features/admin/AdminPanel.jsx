// 관리자 화면: 다른 레기온원 대신 처리 (2026-12-02 사용자 결정: 상단 '관리자' 버튼 → 따로 화면, 사람을 고른 뒤 그 사람 신청을 한 목록에서 처리)
// 할 수 있는 것: 신청 빼기 · 옮기기, 대신 신청, 참여 확정 · 일정 변경 · 준비 완료, 횟수 조정, 비밀번호 초기화 · 잠금 풀기 · 부캐 연결 끊기.
// 처리는 그 사람이 직접 누를 때와 같은 함수 · 규칙으로 하고(App의 adminActions), DB가 관리자 비밀번호를 다시 확인한다.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ModeBadge } from '../../components/common'
import { describeAuthResult, describeError } from '../../lib/memberApi'
import {
  classOptions,
  formatTimeLabel,
  getRaidDifficulties,
  getRaidWeeklyLimit,
  modeOptions,
  parsePowerInput,
  raidOptions,
  timeSlots,
  weekdayNames,
} from '../../lib/schedule'
import { formatSuggestionDate } from '../suggestion/suggestionText'
import './admin.css'

const getSlotKey = (slot) => `${slot.raidName}|${slot.difficulty}|${slot.mode}|${slot.day}|${slot.time}`

// ---------- 명단 아래 '이름으로 추가' (관리자에게만, 2026-12-02 사용자 결정) ----------
// 레이드 페이지에 등록하지 않은 사람도 닉네임만 적어 이 시간에 넣는다. 처음 보는 닉네임이면 직업 · 전투력 · 리딩을 함께 정한다.
// getCharacter(nickname): 저장된 캐릭터 정보 { className, power, leadReady } 또는 null
// onAdd(nickname, info): 성공하면 true (규칙 확인 · 알림은 App의 대신 신청이 한다)
export function AdminSlotAddForm({ slot, people, getCharacter, onAdd, busy }) {
  const [nickname, setNickname] = useState('')
  const [className, setClassName] = useState('')
  const [powerText, setPowerText] = useState('')
  const [leadReady, setLeadReady] = useState('X')
  const [error, setError] = useState('')
  const trimmed = nickname.trim()
  const known = trimmed ? getCharacter(trimmed) : null
  const listId = `admin-add-names-${slot.day}-${slot.time}-${slot.raidName}-${slot.difficulty}-${slot.mode}`.replace(/\s+/g, '')
  const slotText = `${slot.day}요일 ${formatTimeLabel(slot.time)} ${slot.raidName} ${slot.difficulty} ${slot.mode}`

  const submit = async (event) => {
    event.preventDefault()

    if (!trimmed) {
      setError('넣을 닉네임을 적어 주세요.')
      return
    }

    let info = known

    if (!info) {
      const power = parsePowerInput(powerText)

      if (!className) {
        setError('처음 보는 닉네임이에요. 직업을 골라 주세요.')
        return
      }

      if (!power) {
        setError('전투력을 숫자로 적어 주세요. (예: 750k, 1.2M)')
        return
      }

      info = { className, power, leadReady }
    }

    setError('')

    if (await onAdd(trimmed, info)) {
      setNickname('')
      setClassName('')
      setPowerText('')
      setLeadReady('X')
    }
  }

  return (
    <form className="admin-slot-add" aria-label={`${slotText}에 이름으로 추가 (관리자)`} onSubmit={submit}>
      <span className="admin-slot-add-title">관리자 · 이름으로 추가</span>
      <div className="admin-slot-add-row">
        <input
          value={nickname}
          list={listId}
          placeholder="닉네임"
          aria-label="추가할 닉네임"
          onChange={(event) => setNickname(event.target.value)}
        />
        <button type="submit" className="admin-button is-primary" disabled={busy}>추가</button>
      </div>
      <datalist id={listId}>
        {people.map((name) => <option key={name} value={name} />)}
      </datalist>
      {trimmed && known && (
        <p className="admin-note">{known.className} · {known.power} · {known.leadReady === 'O' ? '리딩 가능' : '리딩 불가'}(저장된 정보)로 넣어요.</p>
      )}
      {trimmed && !known && (
        <div className="admin-slot-add-fields">
          <p className="admin-note">처음 보는 닉네임이에요. 직업 · 전투력을 정해 주세요.</p>
          <label className="admin-field">
            <span>직업</span>
            <select value={className} onChange={(event) => setClassName(event.target.value)}>
              <option value="">고르기</option>
              {classOptions.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="admin-field">
            <span>전투력</span>
            <input value={powerText} inputMode="decimal" placeholder="예: 750k" onChange={(event) => setPowerText(event.target.value)} />
          </label>
          <label className="admin-field">
            <span>리딩</span>
            <select value={leadReady} onChange={(event) => setLeadReady(event.target.value)}>
              <option value="O">리딩 가능</option>
              <option value="X">리딩 불가</option>
            </select>
          </label>
        </div>
      )}
      {error && <p className="admin-error" role="alert">{error}</p>}
    </form>
  )
}

// ---------- 이번 주 관리 기록 (admin_action_log) ----------
const DAY_LETTERS = '일월화수목금토'

// "12/2(수) 21:03"
function formatLogTime(value) {
  const date = new Date(value)

  if (Number.isNaN(date.getTime())) {
    return ''
  }

  const pad = (number) => String(number).padStart(2, '0')
  return `${date.getMonth() + 1}/${date.getDate()}(${DAY_LETTERS[date.getDay()]}) ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// 저장한 시간 고르기 { 토: ['21:00'] } → "토 21:00"
function formatLogSelection(selection) {
  const text = weekdayNames
    .filter((day) => (selection?.[day] ?? []).length > 0)
    .map((day) => `${day} ${selection[day].map(formatTimeLabel).join(' · ')}`)
    .join(', ')

  return text || '시간 없음'
}

// 기록 한 건을 사람이 읽는 글로: "금 21:00 무스펠 보통 트라이 참여 확정"
function describeLogAction(item) {
  const params = item.params ?? {}
  const schedule = params.p_schedule ?? {}
  const slotText = [params.p_day && `${params.p_day} ${formatTimeLabel(params.p_time)}`, params.p_raid_name, params.p_difficulty, params.p_mode].filter(Boolean).join(' ')
  const removedSlot = params.p_admin_slot

  // 명단에서 뺀 기록: 어느 시간을 뺐는지 (시작한 뒤 출발하지 않은 사람이면 '출발 안 함')
  if (removedSlot && ['member_save_schedule', 'member_delete_schedule'].includes(item.action)) {
    const raidText = item.action === 'member_save_schedule'
      ? [schedule.raid_name, schedule.difficulty, schedule.mode]
      : [params.p_raid_name, params.p_difficulty, params.p_mode]

    return `${removedSlot.day} ${formatTimeLabel(removedSlot.time)} ${raidText.filter(Boolean).join(' ')} 빼기${params.p_admin_reason === 'no_show' ? ' · 출발 안 함' : ''}`
  }

  const describe = {
    member_save_schedule: () => `${[schedule.raid_name, schedule.difficulty, schedule.mode].filter(Boolean).join(' ')} 신청 저장 (${formatLogSelection(schedule.day_time_selection)})`,
    member_delete_schedule: () => `${slotText} 신청 빼기`,
    member_delete_all_schedules: () => '이번 주 신청 모두 빼기',
    member_set_slot_status: () => `${slotText} ${{ confirm: '참여 확정', unconfirm: '확정 취소', change: '일정 변경' }[params.p_action] ?? params.p_action}`,
    member_raid_rally: () => `${slotText} ${{ check: '준비 완료', uncheck: '준비 취소' }[params.p_action] ?? params.p_action}`,
    member_adjust_raid_entries: () => `${params.p_raid_name} 남은 횟수 ${Number(params.p_delta) > 0 ? '−1' : '+1'}`,
    'account:reset_password': () => '비밀번호 초기화',
    'account:unlock': () => '잠금 풀기',
    'account:unlink_alt': () => '부캐 연결 끊기',
  }[item.action]

  return describe ? describe() : item.action
}

// 안 된 기록이면 그 까닭 코드 (계정 정리는 글자, 대신 처리는 { error })
function getLogError(item) {
  if (typeof item.result === 'string') {
    return item.result === 'ok' ? '' : item.result
  }

  return item.result?.error ?? ''
}

// onDelete(ids): 기록 지우기 (ids가 null이면 이번 주 기록 모두). 지우기 전에 한 번 묻는다. (지우면 되돌릴 수 없어서)
function ActionLog({ log, onReload, onDelete, isDeleting, confirm }) {
  const confirmDelete = async (title, message, ids) => {
    if (await confirm({ title, message, confirmLabel: '지우기' })) {
      onDelete(ids)
    }
  }

  return (
    <section className="admin-section" aria-labelledby="admin-log-title">
      <div className="admin-section-head">
        <h3 id="admin-log-title">이번 주 관리 기록</h3>
        {log.state !== 'local' && (
          <div className="admin-slot-actions">
            <button type="button" className="admin-button" onClick={onReload}>다시 불러오기</button>
            {log.state === 'ready' && log.actions.length > 0 && (
              <button
                type="button"
                className="admin-button is-danger admin-log-clear"
                disabled={isDeleting}
                onClick={() => confirmDelete(`이번 주 관리 기록 ${log.actions.length}건을 모두 지울까요?`, '지운 기록은 되돌릴 수 없어요.', null)}
              >
                모두 지우기
              </button>
            )}
          </div>
        )}
      </div>
      {log.state === 'local' && <p className="admin-note">관리 기록은 Supabase에 연결했을 때만 남아요.</p>}
      {log.state === 'loading' && <p className="admin-empty">불러오는 중이에요.</p>}
      {log.state === 'error' && <p className="admin-error" role="alert">관리 기록을 불러오지 못했어요. {log.message}</p>}
      {log.deleteError && <p className="admin-error" role="alert">기록을 지우지 못했어요. {log.deleteError}</p>}
      {log.state === 'ready' && (log.actions.length > 0 ? (
        <ul className="admin-log">
          {log.actions.map((item) => {
            const error = getLogError(item)
            const text = describeLogAction(item)

            return (
              <li key={item.id}>
                <span className="admin-log-time">{formatLogTime(item.created_at)}</span>
                <span className="admin-log-text">
                  <strong>{item.admin_nickname}</strong> → <strong>{item.target_nickname}</strong> · {text}
                </span>
                {error && <span className="admin-log-error">안 됨 · {describeAuthResult(error)}</span>}
                <button
                  type="button"
                  className="admin-button admin-log-delete"
                  disabled={isDeleting}
                  aria-label={`${item.target_nickname} · ${text} 기록 지우기`}
                  onClick={() => confirmDelete('이 기록을 지울까요?', `${item.target_nickname} · ${text}\n지운 기록은 되돌릴 수 없어요.`, [item.id])}
                >
                  지우기
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="admin-empty">이번 주에 관리자가 처리한 일이 없어요.</p>
      ))}
    </section>
  )
}

// 시간대 한 줄의 상태 글자: 파티 · 참여 확정 · 준비 확인
function describeSlotState(slot) {
  const parts = [slot.partyLabel || '정원 안']

  if (slot.hasStarted) {
    parts.push('진행 중')
  } else if (slot.confirmPhase === 'open') {
    parts.push(slot.status === 'confirmed' ? '확정함' : '미확정 · 확정 받는 중')
  } else if (slot.confirmPhase === 'closed') {
    parts.push(slot.status === 'confirmed' ? '확정함' : '미확정')
  } else if (slot.confirmPhase === 'before') {
    parts.push('확정 받기 전')
  }

  if (slot.isGathered) {
    parts.push(slot.isMeChecked ? '출발함' : '출발 (안 감)')
  } else if (slot.isRallyCalled) {
    parts.push(slot.isMeChecked ? '준비 완료' : '준비 확인 중')
  }

  return parts.join(' · ')
}

function SlotRow({ slot, busy, actions }) {
  const [isMoving, setIsMoving] = useState(false)
  const [moveDay, setMoveDay] = useState(slot.day)
  const [moveTime, setMoveTime] = useState(slot.time)
  const hasWeeklyLimit = getRaidWeeklyLimit(slot.raidName) > 0
  const isConfirmOpen = slot.confirmPhase === 'open'
  const canChange = !slot.hasStarted && (slot.confirmPhase === 'open' || slot.confirmPhase === 'closed')
  // 준비 완료는 그 파티에 든 사람만 (대기는 아님). 횟수 제한 레이드는 출발 뒤에 온 사람도 누를 수 있다. (일반 화면과 같은 기준)
  const canReady = slot.isRallyCalled && !slot.isWaitlisted && !slot.isMeChecked && (!slot.isGathered || hasWeeklyLimit)
  const canUnready = slot.isRallyCalled && slot.isMeChecked && !slot.isGathered
  const label = `${slot.day}요일 ${formatTimeLabel(slot.time)} ${slot.raidName} ${slot.difficulty} ${slot.mode}`

  return (
    <li className="admin-slot" data-slot-key={getSlotKey(slot)}>
      <div className="admin-slot-head">
        <strong>{slot.day} {formatTimeLabel(slot.time)}</strong>
        <span>{slot.raidName} {slot.difficulty}</span>
        <ModeBadge mode={slot.mode} />
      </div>
      <p className="admin-slot-state">{slot.headcountText} · {describeSlotState(slot)}</p>
      <div className="admin-slot-actions">
        {isConfirmOpen && slot.status !== 'confirmed' && (
          <button type="button" className="admin-button is-primary" disabled={busy} onClick={() => actions.setStatus(slot, 'confirm')}>참여 확정</button>
        )}
        {isConfirmOpen && slot.status === 'confirmed' && (
          <button type="button" className="admin-button" disabled={busy} onClick={() => actions.setStatus(slot, 'unconfirm')}>확정 취소</button>
        )}
        {canChange && (
          <button type="button" className="admin-button" disabled={busy} onClick={() => actions.setStatus(slot, 'change')}>일정 변경</button>
        )}
        {canReady && (
          <button type="button" className="admin-button is-primary" disabled={busy} onClick={() => actions.setReady(slot, 'check')}>준비 완료</button>
        )}
        {canUnready && (
          <button type="button" className="admin-button" disabled={busy} onClick={() => actions.setReady(slot, 'uncheck')}>준비 취소</button>
        )}
        {!slot.hasStarted && (
          <button type="button" className="admin-button" aria-expanded={isMoving} disabled={busy} onClick={() => setIsMoving((prev) => !prev)}>
            옮기기
          </button>
        )}
        {!slot.hasStarted && (
          <button type="button" className="admin-button is-danger" disabled={busy} aria-label={`${label} 빼기`} onClick={() => actions.removeSlot(slot)}>
            빼기
          </button>
        )}
      </div>
      {isMoving && (
        <div className="admin-move" role="group" aria-label={`${label} 옮기기`}>
          <label className="admin-field">
            <span>요일</span>
            <select value={moveDay} onChange={(event) => setMoveDay(event.target.value)}>
              {weekdayNames.map((day) => <option key={day} value={day}>{day}요일</option>)}
            </select>
          </label>
          <label className="admin-field">
            <span>시간</span>
            <select value={moveTime} onChange={(event) => setMoveTime(event.target.value)}>
              {timeSlots.map((time) => <option key={time} value={time}>{formatTimeLabel(time)}</option>)}
            </select>
          </label>
          <button
            type="button"
            className="admin-button is-primary"
            disabled={busy || (moveDay === slot.day && moveTime === slot.time)}
            onClick={async () => {
              if (await actions.moveSlot(slot, moveDay, moveTime)) {
                setIsMoving(false)
              }
            }}
          >
            옮기기 확인
          </button>
          <button type="button" className="admin-button" onClick={() => setIsMoving(false)}>취소</button>
        </div>
      )}
    </li>
  )
}

// 대신 신청: 레이드 · 시간과 그 사람 캐릭터 정보(저장된 것이 있으면 채워 둔다)를 골라 한 시간씩 넣는다.
function SignupForm({ person, busy, todayName, actions }) {
  const firstRaid = raidOptions[0]?.label ?? ''
  const [raidName, setRaidName] = useState(firstRaid)
  const [difficulty, setDifficulty] = useState(() => getRaidDifficulties(firstRaid)[0] ?? '')
  const [mode, setMode] = useState(modeOptions[0])
  const [day, setDay] = useState(todayName)
  const [time, setTime] = useState('21:00')
  const [className, setClassName] = useState(person.character?.className ?? '')
  const [powerText, setPowerText] = useState(person.character?.power ?? '')
  const [leadReady, setLeadReady] = useState(person.character?.leadReady ?? 'X')
  const [error, setError] = useState('')
  const difficulties = getRaidDifficulties(raidName)

  const submit = async (event) => {
    event.preventDefault()

    if (!className) {
      setError('직업을 골라 주세요.')
      return
    }

    // 저장된 전투력(예전 '700~800k' 같은 값)은 그대로 쓰고, 새로 적은 값만 바꿔 저장한다.
    const power = powerText === person.character?.power ? powerText : parsePowerInput(powerText)

    if (!power) {
      setError('전투력을 숫자로 적어 주세요. (예: 750k, 1.2M)')
      return
    }

    setError('')
    await actions.addSignup(person.nickname, { className, power, leadReady }, { raidName, difficulty, mode }, day, time)
  }

  return (
    <form className="admin-signup" onSubmit={submit}>
      <div className="admin-fields">
        <label className="admin-field">
          <span>레이드</span>
          <select
            value={raidName}
            onChange={(event) => {
              setRaidName(event.target.value)
              setDifficulty(getRaidDifficulties(event.target.value)[0] ?? '')
            }}
          >
            {raidOptions.map((raid) => <option key={raid.id} value={raid.label}>{raid.label}</option>)}
          </select>
        </label>
        <label className="admin-field">
          <span>난이도</span>
          <select value={difficulty} onChange={(event) => setDifficulty(event.target.value)}>
            {difficulties.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className="admin-field">
          <span>공략 방식</span>
          <select value={mode} onChange={(event) => setMode(event.target.value)}>
            {modeOptions.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className="admin-field">
          <span>요일</span>
          <select value={day} onChange={(event) => setDay(event.target.value)}>
            {weekdayNames.map((value) => <option key={value} value={value}>{value}요일</option>)}
          </select>
        </label>
        <label className="admin-field">
          <span>시간</span>
          <select value={time} onChange={(event) => setTime(event.target.value)}>
            {timeSlots.map((value) => <option key={value} value={value}>{formatTimeLabel(value)}</option>)}
          </select>
        </label>
        <label className="admin-field">
          <span>직업</span>
          <select value={className} onChange={(event) => setClassName(event.target.value)}>
            <option value="">고르기</option>
            {classOptions.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className="admin-field">
          <span>전투력</span>
          <input value={powerText} inputMode="decimal" placeholder="예: 750k" onChange={(event) => setPowerText(event.target.value)} />
        </label>
        <label className="admin-field">
          <span>리딩</span>
          <select value={leadReady} onChange={(event) => setLeadReady(event.target.value)}>
            <option value="O">리딩 가능</option>
            <option value="X">리딩 불가</option>
          </select>
        </label>
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}
      <button type="submit" className="admin-button is-primary admin-submit" disabled={busy}>
        {person.nickname} 이름으로 신청 넣기
      </button>
    </form>
  )
}

// 건의함 (익명). 처음에는 접어 두고 '건의 보기'를 누르면 불러온다. 그때 새 건의는 읽음으로 바뀐다(쓴 사람에게도 읽음으로 보인다).
// load(markRead) → { suggestions } | { error }, setStatus(id, status) → { ok } | { error }, onRead(): 새 건의 수를 0으로
const ADMIN_SUGGESTION_LABELS = { new: '새 건의', read: '읽음', done: '반영함', declined: '안 하기로 함' }

function SuggestionBox({ newCount, load, setStatus, onRead, confirm }) {
  // { state: 'closed' | 'loading' | 'ready' | 'error', items, message }
  const [box, setBox] = useState({ state: 'closed', items: [], message: '' })
  const [busyId, setBusyId] = useState(null)

  const open = async () => {
    setBox({ state: 'loading', items: [], message: '' })

    try {
      const result = await load(true)

      if (result?.suggestions) {
        setBox({ state: 'ready', items: result.suggestions, message: '' })
        onRead()
      } else {
        setBox({ state: 'error', items: [], message: describeAuthResult(result?.error) })
      }
    } catch (error) {
      setBox({ state: 'error', items: [], message: `건의함을 불러오지 못했어요. ${describeError(error)}` })
    }
  }

  const change = async (item, status) => {
    if (status === 'delete' && !(await confirm({
      title: '이 건의를 지울까요?',
      message: `${item.body.length > 80 ? `${item.body.slice(0, 80)}…` : item.body}\n지운 건의는 되돌릴 수 없고, 쓴 사람의 내 건의에서도 사라져요.`,
      confirmLabel: '지우기',
    }))) {
      return
    }

    setBusyId(item.id)

    try {
      const result = await setStatus(item.id, status)

      if (result?.error) {
        setBox((prev) => ({ ...prev, message: describeAuthResult(result.error) }))
        return
      }

      setBox((prev) => ({
        ...prev,
        message: '',
        items: status === 'delete' ? prev.items.filter((other) => other.id !== item.id) : prev.items.map((other) => (other.id === item.id ? { ...other, status } : other)),
      }))
    } catch (error) {
      setBox((prev) => ({ ...prev, message: `바꾸지 못했어요. ${describeError(error)}` }))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section className="admin-section admin-suggestions" aria-labelledby="admin-suggestion-title">
      <div className="admin-section-head">
        <h3 id="admin-suggestion-title">
          건의함
          {newCount > 0 && <span className="admin-suggestion-new">새 건의 {newCount}건</span>}
        </h3>
        <div className="admin-slot-actions">
          <button type="button" className="admin-button" disabled={box.state === 'loading'} onClick={open}>
            {box.state === 'closed' ? '건의 보기' : '다시 불러오기'}
          </button>
        </div>
      </div>
      <p className="admin-note">이름 없이 온 건의예요. 관리자도 누가 썼는지 알 수 없어요. 열면 새 건의는 읽음으로 바뀌고, 쓴 사람의 내 건의에도 그렇게 보여요.</p>
      {box.state === 'loading' && <p className="admin-empty">불러오는 중…</p>}
      {box.message && <p className="admin-empty" role="alert">{box.message}</p>}
      {box.state === 'ready' && box.items.length === 0 && <p className="admin-empty">아직 온 건의가 없어요.</p>}
      {box.state === 'ready' && box.items.length > 0 && (
        <ul className="admin-suggestion-list">
          {box.items.map((item) => (
            <li key={item.id} className={`admin-suggestion is-${item.status}`}>
              <div className="admin-suggestion-head">
                <span className="admin-suggestion-status">{ADMIN_SUGGESTION_LABELS[item.status] ?? item.status}</span>
                <span className="admin-suggestion-date">{formatSuggestionDate(item.createdOn)}</span>
              </div>
              <p className="admin-suggestion-body">{item.body}</p>
              <div className="admin-slot-actions">
                <button type="button" className="admin-button is-primary" aria-pressed={item.status === 'done'} disabled={busyId === item.id || item.status === 'done'} onClick={() => change(item, 'done')}>반영함</button>
                <button type="button" className="admin-button" aria-pressed={item.status === 'declined'} disabled={busyId === item.id || item.status === 'declined'} onClick={() => change(item, 'declined')}>안 하기로 함</button>
                {(item.status === 'done' || item.status === 'declined') && (
                  <button type="button" className="admin-button" disabled={busyId === item.id} onClick={() => change(item, 'read')}>읽음으로 되돌리기</button>
                )}
                <button type="button" className="admin-button is-danger admin-suggestion-delete" disabled={busyId === item.id} onClick={() => change(item, 'delete')}>지우기</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// confirm: 앱 안 확인창을 띄우는 함수 ({ title, message, confirmLabel } → true | false)
// suggestions: { newCount, load, setStatus, onRead } 건의함 (관리자 기록 바로 위)
export default function AdminPanel({ people, getPerson, actions: rawActions, loadLog, deleteLog, busy, isShared, todayName, onClose, confirm, suggestions }) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState('')
  // 이번 주 관리 기록: { state: 'loading' | 'ready' | 'local' | 'error', actions, message, deleteError }
  const [log, setLog] = useState({ state: 'loading', actions: [] })
  const [logTick, setLogTick] = useState(0)
  const [isDeletingLog, setIsDeletingLog] = useState(false)
  const loadLogRef = useRef(loadLog)
  const closeRef = useRef(null)
  const detailRef = useRef(null)

  useEffect(() => {
    loadLogRef.current = loadLog
  })

  // 열 때와, 대신 처리를 하나 끝낼 때마다 기록을 다시 불러온다. (불러오는 동안에도 보던 목록은 그대로 둔다)
  useEffect(() => {
    let isCancelled = false

    const load = async () => {
      let result

      try {
        result = await loadLogRef.current()
      } catch (error) {
        if (!isCancelled) {
          setLog((prev) => ({ ...prev, state: 'error', message: describeError(error) }))
        }
        return
      }

      if (isCancelled) {
        return
      }

      if (result === null) {
        setLog({ state: 'local', actions: [] })
      } else if (result?.error) {
        setLog((prev) => ({ ...prev, state: 'error', message: describeAuthResult(result.error) }))
      } else {
        setLog({ state: 'ready', actions: result?.actions ?? [] })
      }
    }

    load()

    return () => {
      isCancelled = true
    }
  }, [logTick])

  const reloadLog = () => setLogTick((tick) => tick + 1)

  // 관리 기록 지우기 (ids가 null이면 이번 주 기록 모두). 지운 뒤 다시 불러온다.
  const removeLog = async (ids) => {
    let result
    setIsDeletingLog(true)

    try {
      result = await deleteLog(ids)
    } catch (error) {
      setLog((prev) => ({ ...prev, deleteError: describeError(error) }))
      return
    } finally {
      setIsDeletingLog(false)
    }

    if (result?.error) {
      setLog((prev) => ({ ...prev, deleteError: describeAuthResult(result.error) }))
      return
    }

    setLog((prev) => ({ ...prev, deleteError: '' }))
    reloadLog()
  }
  // 대신 처리가 끝나면 기록을 다시 불러온다.
  const actions = Object.fromEntries(Object.entries(rawActions).map(([name, action]) => [
    name,
    async (...args) => {
      const result = await action(...args)
      reloadLog()
      return result
    },
  ]))
  const trimmedQuery = query.trim()
  const filteredPeople = useMemo(
    () => (trimmedQuery ? people.filter((person) => person.nickname.includes(trimmedQuery)) : people),
    [people, trimmedQuery],
  )
  const hasExactMatch = people.some((person) => person.nickname === trimmedQuery)
  const person = selected ? getPerson(selected) : null

  // 열리면 닫기 버튼에 초점을 둬서 키보드로 바로 닫을 수 있게 한다.
  useEffect(() => {
    closeRef.current?.focus()
  }, [])

  const choose = (nickname) => {
    setSelected(nickname)
    // 휴대폰은 사람 목록 아래로 내용이 이어지므로 고른 사람의 칸으로 내려 준다.
    setTimeout(() => detailRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 0)
  }

  const confirmThen = async (title, message, confirmLabel, task) => {
    if (await confirm({ title, message, confirmLabel })) {
      task()
    }
  }

  return (
    <div className="admin-backdrop" onClick={onClose}>
      <div className="admin-panel" role="dialog" aria-modal="true" aria-label="관리자 · 대신 처리" onClick={(event) => event.stopPropagation()}>
        <header className="admin-head">
          <div>
            <h2>관리자 · 대신 처리</h2>
            <p>고른 사람이 직접 누른 것과 똑같이 처리돼요. 정원 · 확정 시간 같은 규칙도 같고, 처리한 일은 맨 아래 이번 주 관리 기록에 남아요.</p>
          </div>
          <button type="button" className="admin-close" ref={closeRef} onClick={onClose}>닫기</button>
        </header>

        <div className="admin-body">
          <section className="admin-section" aria-labelledby="admin-people-title">
            <h3 id="admin-people-title">1. 사람 고르기</h3>
            <label className="admin-field admin-search">
              <span>닉네임 찾기</span>
              <input value={query} placeholder="닉네임 일부를 적어도 돼요" onChange={(event) => setQuery(event.target.value)} />
            </label>
            <div className="admin-people" role="list" aria-label="레기온원">
              {filteredPeople.map((item) => (
                <button
                  key={item.nickname}
                  type="button"
                  role="listitem"
                  className={`admin-person ${selected === item.nickname ? 'is-selected' : ''}`}
                  aria-pressed={selected === item.nickname}
                  onClick={() => choose(item.nickname)}
                >
                  <span>{item.nickname}</span>
                  {item.ownerNickname && <small>{item.ownerNickname}의 부캐</small>}
                  {!item.ownerNickname && item.hasSignup && <small>이번 주 신청 있음</small>}
                </button>
              ))}
              {filteredPeople.length === 0 && <p className="admin-empty">찾는 닉네임이 없어요.</p>}
            </div>
            {trimmedQuery && !hasExactMatch && (
              <button type="button" className="admin-button admin-new-person" onClick={() => choose(trimmedQuery)}>
                '{trimmedQuery}' 이름으로 대신 신청하기 (앱을 아직 안 쓰는 분)
              </button>
            )}
          </section>

          {person && (
            <div ref={detailRef} className="admin-detail" key={person.nickname}>
              <section className="admin-section" aria-labelledby="admin-slots-title">
                <h3 id="admin-slots-title">
                  2. {person.nickname}의 이번 주 신청 <span className="admin-count">{person.slots.length}건</span>
                </h3>
                <p className="admin-character">
                  {person.ownerNickname && <>본캐 {person.ownerNickname}의 부캐 · </>}
                  {person.character
                    ? `${person.character.className} · ${person.character.power} · ${person.character.leadReady === 'O' ? '리딩 가능' : '리딩 불가'}`
                    : '저장된 캐릭터 정보가 없어요. 대신 신청할 때 정해 주세요.'}
                </p>
                {person.slots.length > 0 ? (
                  <ul className="admin-slots">
                    {person.slots.map((slot) => <SlotRow key={getSlotKey(slot)} slot={slot} busy={busy} actions={actions} />)}
                  </ul>
                ) : (
                  <p className="admin-empty">이번 주에 남은 신청이 없어요.</p>
                )}
                {person.slots.length > 0 && (
                  <button
                    type="button"
                    className="admin-button is-danger admin-remove-all"
                    disabled={busy}
                    onClick={() => confirmThen(`${person.nickname}의 이번 주 신청을 모두 뺄까요?`, '되돌릴 수 없어요.', '모두 빼기', () => actions.removeAll(person.nickname))}
                  >
                    {person.nickname}의 이번 주 신청 모두 빼기
                  </button>
                )}
              </section>

              <section className="admin-section" aria-labelledby="admin-signup-title">
                <h3 id="admin-signup-title">3. 대신 신청</h3>
                <SignupForm person={person} busy={busy} todayName={todayName} actions={actions} />
              </section>

              {person.usages.length > 0 && (
                <section className="admin-section" aria-labelledby="admin-usage-title">
                  <h3 id="admin-usage-title">4. 횟수</h3>
                  <ul className="admin-usages">
                    {person.usages.map((usage) => (
                      <li key={usage.raidName} className="admin-usage">
                        <span><strong>{usage.raidName}</strong> 남은 횟수 {usage.left}/{usage.limit}</span>
                        <div className="admin-slot-actions">
                          <button
                            type="button"
                            className="admin-button"
                            disabled={busy || usage.left <= 0}
                            aria-label={`${usage.raidName} 남은 횟수 1회 줄이기`}
                            onClick={() => actions.adjustEntries(person.nickname, usage.raidName, 1)}
                          >
                            −1 (밖에서 씀)
                          </button>
                          <button
                            type="button"
                            className="admin-button"
                            disabled={busy || usage.used <= 0}
                            aria-label={`${usage.raidName} 남은 횟수 1회 늘리기`}
                            onClick={() => actions.adjustEntries(person.nickname, usage.raidName, -1)}
                          >
                            +1 (잘못 차감)
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <section className="admin-section" aria-labelledby="admin-account-title">
                <h3 id="admin-account-title">{person.usages.length > 0 ? 5 : 4}. 계정</h3>
                {person.ownerNickname ? (
                  <>
                    <p className="admin-note">부캐는 본캐 {person.ownerNickname}의 비밀번호를 써요. 비밀번호는 본캐를 골라 초기화해 주세요.</p>
                    {isShared && (
                      <div className="admin-slot-actions">
                        <button
                          type="button"
                          className="admin-button is-danger"
                          disabled={busy}
                          onClick={() => confirmThen(`${person.nickname}을 본캐 ${person.ownerNickname}에서 떼어 낼까요?`, `신청 기록은 남고, ${person.nickname}은 초기 비밀번호로 따로 로그인하게 돼요.`, '연결 끊기', () => actions.account('unlink_alt', person.nickname))}
                        >
                          부캐 연결 끊기
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <p className="admin-note">비밀번호와 찾기 답까지 잊은 분은 초기화해 주세요. 초기 비밀번호로 로그인해 새로 정하게 돼요.</p>
                    <div className="admin-slot-actions">
                      <button
                        type="button"
                        className="admin-button is-danger"
                        disabled={busy}
                        onClick={() => confirmThen(`${person.nickname}의 비밀번호와 찾기 답을 지울까요?`, `${person.nickname}은 초기 비밀번호로 로그인해 새로 정해야 해요.`, '비밀번호 초기화', () => actions.account('reset_password', person.nickname))}
                      >
                        비밀번호 초기화
                      </button>
                      {isShared && (
                        <button type="button" className="admin-button" disabled={busy} onClick={() => actions.account('unlock', person.nickname)}>
                          잠금 풀기
                        </button>
                      )}
                    </div>
                  </>
                )}
              </section>
            </div>
          )}

          <SuggestionBox {...suggestions} confirm={confirm} />
          <ActionLog log={log} onReload={reloadLog} onDelete={removeLog} isDeleting={isDeletingLog} confirm={confirm} />
        </div>
      </div>
    </div>
  )
}
