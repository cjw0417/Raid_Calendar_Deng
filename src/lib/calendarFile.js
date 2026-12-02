// 내 이번 주 레이드를 휴대폰 캘린더에 넣는 파일(.ics)을 만든다.
// 시작 30분 전에 캘린더 앱이 알려 주도록 알림(VALARM)을 붙인다. 레이드 길이는 1시간으로 넣는다.

const RAID_LENGTH_MS = 60 * 60 * 1000

// 2026-12-25T12:00:00.000Z → 20261225T120000Z
function toIcsTime(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

// 글 안의 쉼표 · 세미콜론 · 줄바꿈은 캘린더 파일 규칙대로 바꾼다.
function escapeText(text) {
  return String(text).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
}

// 한 줄은 75바이트까지라서 넘으면 다음 줄을 공백으로 시작해 잇는다. (한글은 3바이트라 글자 단위로 자른다)
function foldLine(line) {
  const encoder = new TextEncoder()
  const parts = []
  let current = ''
  let bytes = 0

  for (const char of line) {
    const size = encoder.encode(char).length

    if (bytes + size > (parts.length === 0 ? 75 : 74)) {
      parts.push(current)
      current = ''
      bytes = 0
    }

    current += char
    bytes += size
  }

  parts.push(current)
  return parts.join('\r\n ')
}

// slots: [{ nickname, raidName, difficulty, mode, day, time, startTime }] · weekStart: 'YYYY-MM-DD' · siteUrl: 앱 주소
export function buildCalendarFile(slots, { weekStart, siteUrl, now = new Date() }) {
  const stamp = toIcsTime(now)
  const events = slots.flatMap((slot) => {
    const summary = `${slot.raidName} ${slot.difficulty} ${slot.mode}`
    // 같은 시간을 다시 받아도 캘린더 앱이 같은 일정으로 알아보게 시간대마다 고정된 번호를 쓴다.
    const uid = encodeURIComponent([weekStart, slot.day, slot.time, slot.raidName, slot.difficulty, slot.mode, slot.nickname].join('|'))

    return [
      'BEGIN:VEVENT',
      `UID:${uid}@grew-schedule`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${toIcsTime(new Date(slot.startTime))}`,
      `DTEND:${toIcsTime(new Date(slot.startTime + RAID_LENGTH_MS))}`,
      `SUMMARY:${escapeText(`[레이드] ${summary}`)}`,
      `DESCRIPTION:${escapeText(`그루 성역스케줄 · ${slot.nickname}\n${siteUrl}`)}`,
      `URL:${siteUrl}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-PT30M',
      `DESCRIPTION:${escapeText(`30분 뒤 ${summary}`)}`,
      'END:VALARM',
      'END:VEVENT',
    ]
  })

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//grew//schedule//KO',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...events,
    'END:VCALENDAR',
  ].map(foldLine).join('\r\n') + '\r\n'
}
