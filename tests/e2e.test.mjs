// 화면 동작 검증. 로컬 모드와 가짜 Supabase 모드로 앱을 띄워 실제 브라우저(설치된 Chrome)에서 확인한다.
// 외부 요청은 모두 막으므로 운영 DB에는 접속하지 않는다. 실행: npm run test:e2e
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'tests', '.output')
mkdirSync(out, { recursive: true })
const LOCAL = 'http://localhost:5199/'
const REMOTE = 'http://localhost:5198/'
const FAKE_SUPABASE = 'http://fake-supabase.test'
const NICK = '테스트본캐'
const PW = '1234'
const classes = ['수호성', '검성', '권성', '궁성', '정령성', '마도성', '살성', '호법성']
const powers = ['600~700k', '700~800k', '800~900k', '500~600k']
const emptySel = () => ({ 수: [], 목: [], 금: [], 토: [], 일: [], 월: [], 화: [] })
let failures = 0

const check = (label, actual, expected = true) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : `\n  실제: ${JSON.stringify(actual)}\n  기대: ${JSON.stringify(expected)}`}`)
}

// 2026-12-23(수) 20:30 KST: 이번 주 금요일 12/25가 평일 공휴일
const NOW = '2026-12-23T20:30:00+09:00'
const THIS_WEEK = '2026-12-23T10:00:00+09:00'

const sched = (nickname, i, sel, extra = {}) => ({
  id: `s-${nickname}`,
  nickname,
  raidName: '무스펠',
  difficulty: '보통',
  mode: '트라이',
  dayTimeSelection: { ...emptySel(), ...sel },
  days: Object.entries(sel).filter(([, t]) => t.length).map(([d]) => d),
  times: [...new Set(Object.values(sel).flat())],
  attendance: '참',
  className: classes[i % classes.length],
  power: powers[i % powers.length],
  leadReady: i % 5 === 0 ? 'O' : 'X',
  updatedAt: THIS_WEEK,
  ...extra,
})

// 금 21:00에 22명: 신청 순서는 레기온원1이 가장 먼저. 목록 순서는 일부러 뒤집어 둔다.
// 앞의 10명이 1공대, 그다음 10명이 2공대, 21 · 22번째는 대기다.
const crowd = Array.from({ length: 22 },(_, i) => sched(i === 0 ? '일곱글자닉네임' : `레기온원${i + 1}`, i, { 금: ['21:00'] }, {
  slotSignedAt: { '금|21:00': `2026-12-23T1${Math.floor(i / 10)}:${String(i).padStart(2, '0')}:00+09:00` },
  updatedAt: `2026-12-23T19:${String(59 - i).padStart(2, '0')}:00+09:00`,
})).reverse()

const credentials = { [NICK]: { passwordHash: createHash('sha256').update(`${NICK}:${PW}`).digest('hex'), hintQuestion: '어릴 적 별명은?', hintAnswerHash: 'x' } }
const memberRow = { nickname: NICK, id: 'm1', days: [], times: [], dayTimeSelection: emptySel(), attendance: '불참', className: '수호성', power: '700~800k', leadReady: 'O', raidFocus: '무스펠', difficulty: '보통', mode: '트라이', updatedAt: THIS_WEEK }

// 테스트용 개발 서버 두 개를 띄운다. 환경 변수가 .env보다 우선하므로 운영 DB 주소를 쓰지 않는다.
const servers = [
  [5199, { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' }],
  [5198, { VITE_SUPABASE_URL: FAKE_SUPABASE, VITE_SUPABASE_ANON_KEY: 'fake-key' }],
].map(([port, env]) => spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort'], {
  cwd: root,
  env: { ...process.env, ...env },
  stdio: 'ignore',
}))
process.on('exit', () => servers.forEach((server) => server.kill()))

for (const url of [LOCAL, REMOTE]) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (await fetch(url).then((response) => response.ok, () => false)) break
    await new Promise((done) => setTimeout(done, 500))
  }
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })

// sidePanel: PC 오른쪽 칸(시간대 상세)의 처음 상태. 기본은 예전 화면과 같은 동작(자세히 보기, 오른쪽 칸 접힘 → 줄은 그 자리에서 펼쳐짐)으로 두고,
//            새 기본 동작(간단히 보기, 시간대 상세가 열려 있음)을 보는 테스트만 null을 넘겨 저장 값 없이 시작한다.
async function open(url, { schedules = [], members = [memberRow], extraStorage = {}, viewport = { width: 1440, height: 900 }, hasTouch = false, isMobile = false, now = NOW, routes = null, showGuide = false, sidePanel = { open: false, view: 'full' } } = {}) {
  const context = await browser.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul', viewport, hasTouch, isMobile })
  await context.route('**/*', (route) => {
    const requestUrl = route.request().url()
    return requestUrl.startsWith('http://localhost:') ? route.continue() : route.abort()
  })
  if (routes) await routes(context)
  await context.addInitScript(({ schedules, members, credentials, extraStorage, showGuide, sidePanel }) => {
    if (sessionStorage.getItem('seeded')) return
    sessionStorage.setItem('seeded', '1')
    if (!showGuide) localStorage.setItem('raid-calendar-mobile-guide-v1', '1')
    if (sidePanel) localStorage.setItem('raid-calendar-side-panel-v1', JSON.stringify(sidePanel))
    localStorage.setItem('raid-calendar-raid-schedules-v1', JSON.stringify(schedules))
    localStorage.setItem('raid-calendar-members-v1', JSON.stringify(members))
    localStorage.setItem('raid-calendar-credentials-v1', JSON.stringify(credentials))
    Object.entries(extraStorage).forEach(([key, value]) => localStorage.setItem(key, value))
  }, { schedules, members, credentials, extraStorage, showGuide, sidePanel })
  const page = await context.newPage()
  page.on('pageerror', (error) => { failures += 1; console.log('FAIL 페이지 오류:', error.message) })
  await page.clock.setFixedTime(new Date(now))
  await page.goto(url)
  return { page, context }
}

const login = async (page) => {
  await page.fill('#loginNickname', NICK)
  await page.fill('#loginPassword', PW)
  await page.click('.login-button')
  await page.waitForSelector('.app-shell')
}

const pickTarget = async (page, raid = '무스펠', difficulty = '보통', mode = '트라이') => {
  // 모바일에서 이미 골라 접혀 있으면 먼저 펼친다.
  if (await page.locator('.target-summary').count()) await page.locator('.target-summary button').click()
  await page.locator('[aria-label="레이드"] button', { hasText: raid }).click()
  await page.locator('[aria-label="난이도"] button', { hasText: difficulty }).click()
  await page.locator('[aria-label="공략 방식"] button', { hasText: mode }).click()
}

// PC 오른쪽 영역의 탭을 바꾼다.
// PC는 파티 표가 '이번 주' 탭 아래에 있어서 '파티'는 이번 주 탭으로 간다.
const pcTab = (page, name) => page.locator('.pc-tab', { hasText: name === '파티' ? '이번 주' : name }).click()

const toastText = (page) => page.locator('.toast').allInnerTexts().then((texts) => texts.join(' | '))

// ---------- 6. 자동 로그인 ----------
{
  const { page, context } = await open(LOCAL, { extraStorage: { 'raid-calendar-login-v1': NICK, 'raid-calendar-saved-password-v1': PW } })
  await page.waitForSelector('.app-shell', { timeout: 5000 }).catch(() => {})
  check('#6 저장된 비밀번호로 자동 로그인', await page.locator('.app-shell').count(), 1)
  await context.close()

  const wrong = await open(LOCAL, { extraStorage: { 'raid-calendar-login-v1': NICK, 'raid-calendar-saved-password-v1': '9999' } })
  await wrong.page.waitForSelector('.login-error', { timeout: 5000 }).catch(() => {})
  check('#6 틀린 저장 비밀번호면 로그인 화면과 안내', (await wrong.page.locator('.login-error').innerText()).includes('저장된 비밀번호'))
  check('#6 틀린 저장 비밀번호는 지움', await wrong.page.evaluate(() => localStorage.getItem('raid-calendar-saved-password-v1')), null)
  await wrong.context.close()
}

// ---------- 3, 4, 5, 13, 14, 12, 17 폼 ----------
{
  const pastSel = { 화: ['00:00', '23:00'] }
  const { page, context } = await open(LOCAL, { schedules: [sched(NICK, 0, pastSel, { raidName: '비탄의 설원', id: 'other' })] })
  await login(page)
  await page.screenshot({ path: join(out, 'pc-first.png'), fullPage: false })

  // 5. 불참 제거
  check('#5 참여 여부 선택이 없음', await page.locator('[aria-label="참여 여부"]').count(), 0)

  // 11. 캐릭터 한 줄
  check('#11 다 채운 내 캐릭터는 한 줄', await page.locator('.character-summary').count(), 1)
  await page.locator('.character-summary button').click()
  check('#11 정보 수정을 누르면 펼침', await page.locator('#className').count(), 1)
  await page.locator('.character-collapse-button').click()
  check('#11 다시 접힘', await page.locator('.character-summary').count(), 1)

  await pickTarget(page)

  // 4. 화요일 00:00
  check('#4 화요일 24:00 칸 없음', await page.locator('[aria-label="화요일 24:00"]').count(), 0)
  check('#4 월요일 24:00 칸 있음', await page.locator('[aria-label="월요일 24:00"]').count(), 1)
  check('#4 캘린더에도 화요일 00:00 칸 없음', await page.locator('[id="calendar-slot-화-00:00"]').count(), 0)
  check('#4 저장돼 있던 화요일 00:00은 목록에서 빠짐', (await page.locator('.saved-slot-chip-time').allInnerTexts()).includes('24:00'), false)

  // 17. 00:00 표기
  check('#17 시간표 머리가 24:00', (await page.locator('.time-pick-head.is-row').allInnerTexts()).includes('24:00'))
  check('#17 00:00 표기 없음', (await page.locator('.time-pick-head.is-row').allInnerTexts()).includes('00:00'), false)

  // 3. 평일 공휴일 낮시간
  await page.locator('.field-label-row button', { hasText: '낮시간 보기' }).click()
  check('#3 공휴일(금) 12:00 칸이 눌림', await page.locator('[aria-label="금요일 12:00"]').count(), 1)
  check('#3 평일(목) 12:00 칸은 없음', await page.locator('[aria-label="목요일 12:00"]').count(), 0)
  await page.locator('[aria-label="금요일 12:00"]').click()
  check('#3 공휴일 낮시간 선택됨', await page.locator('[aria-label="금요일 12:00"]').getAttribute('aria-pressed'), 'true')

  // 13/14. 지난 시간은 막히고 이유를 알려 줌 (오늘 수요일 20:30 기준 수 19:00은 지남)
  // 화면 아래 '저장 안 됨' 안내에 가리지 않게 가운데로 옮긴 뒤 누른다.
  await page.locator('[aria-label="수요일 19:00"]').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await page.locator('[aria-label="수요일 19:00"]').click({ force: true })
  check('#13 지난 시간은 안 골라짐', await page.locator('[aria-label="수요일 19:00"]').getAttribute('aria-pressed'), 'false')
  check('#14 지난 시간을 누르면 이유 표시', (await toastText(page)).includes('이미 지난 시간'))
  await page.locator('[aria-label="화요일 23:00"]').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await page.locator('[aria-label="화요일 23:00"]').click({ force: true })
  check('같은 시간 다른 레이드도 고를 수 있음', await page.locator('[aria-label="화요일 23:00"]').getAttribute('aria-pressed'), 'true')
  check('같은 시간 다른 레이드는 점과 설명으로 표시', [
    await page.locator('.time-pick-cell.has-other-raid').count(),
    (await page.locator('[aria-label="화요일 23:00"]').getAttribute('title')).includes('비탄의 설원 보통 트라이'),
  ], [1, true])
  check('#13 머리 눌러 줄 전체를 골라도 지난 칸은 제외', await (async () => {
    await page.locator('.time-pick-head', { hasText: /^수$/ }).first().click()
    return page.locator('[aria-label="수요일 19:00"]').getAttribute('aria-pressed')
  })(), 'false')
  check('#13 같은 줄의 안 지난 칸은 골라짐', await page.locator('[aria-label="수요일 22:00"]').getAttribute('aria-pressed'), 'true')

  // 12. 변경 취소
  check('#12 변경 취소 버튼 표시', await page.locator('button', { hasText: '변경 취소' }).count(), 1)
  await page.locator('button', { hasText: '변경 취소' }).click()
  check('#12 변경 취소 후 선택 해제', await page.locator('[aria-label="금요일 12:00"]').getAttribute('aria-pressed'), 'false')
  await page.locator('.toast-action', { hasText: '되돌리기' }).click()
  check('#12 변경 취소 되돌리기', await page.locator('[aria-label="금요일 12:00"]').getAttribute('aria-pressed'), 'true')

  // 5/저장: 불참이었던 회원도 참여로 저장되어 캘린더에 나옴
  await page.locator('.member-actions .primary-button').click()
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((el) => el.innerText.includes('저장했어요')))
  check('#5 불참 기록이 있어도 참여로 저장', await page.evaluate(() => JSON.parse(localStorage.getItem('raid-calendar-raid-schedules-v1')).find((e) => e.raidName === '무스펠').attendance), '참')

  // 12. 시간을 모두 빼면 삭제 버튼
  await page.locator('.time-pick-cell.is-selected').first().waitFor()
  while (await page.locator('.time-pick-cell.is-selected').count()) await page.locator('.time-pick-cell.is-selected').first().click()
  check('#12 시간을 모두 빼면 버튼이 삭제로', await page.locator('.member-actions .primary-button').innerText(), '이 신청 삭제')
  await page.locator('.member-actions .primary-button').click()
  await page.waitForFunction(() => document.querySelector('.toast-message')?.innerText.includes('삭제했어요') || [...document.querySelectorAll('.toast-message')].some((t) => t.innerText.includes('삭제했어요')))
  check('#12 삭제 후 저장 목록에서 빠짐', await page.evaluate(() => JSON.parse(localStorage.getItem('raid-calendar-raid-schedules-v1')).some((e) => e.raidName === '무스펠' && e.nickname === '테스트본캐')), false)

  // 17. 캘린더 머리
  check('#17 캘린더 머리에 오늘 표시', (await page.locator('.day-header.is-today').innerText()).includes('오늘'))
  check('#17 캘린더 머리에 공휴일 표시', (await page.locator('.day-header.is-holiday').innerText()).includes('공휴일'))

  // 17. Esc
  await page.locator('.saved-schedule-clear').click()
  check('#17 전체 삭제 팝업 열림', await page.locator('.save-confirm-modal').count(), 1)
  await page.keyboard.press('Escape')
  check('#17 Esc로 팝업 닫힘', await page.locator('.save-confirm-modal').count(), 0)
  await context.close()
}

// ---------- 1, 7, 8, 9, 15, 16, 17 현황 ----------
{
  const healers = [sched('치유A', 3, { 토: ['21:00'] }, { className: '치유성', slotSignedAt: { '토|21:00': THIS_WEEK } }), sched('치유B', 4, { 토: ['21:00'] }, { className: '치유성', slotSignedAt: { '토|21:00': THIS_WEEK } })]
  const leaderOne = sched('혼자리더', 0, { 일: ['21:00'] }, { leadReady: 'O' })
  const nineNoLeader = Array.from({ length: 9 }, (_, i) => sched(`무리더${i + 1}`, 1, { 일: ['22:00'] }, { leadReady: 'X' }))
  // 시작까지 40분 남은 내 신청과, 하루 남은 내 신청
  const mine = sched(NICK, 0, { 수: ['21:00'], 목: ['21:00'] }, { id: 'mine', raidName: '무스펠', updatedAt: THIS_WEEK })
  const partners = [sched('파트너1', 1, { 수: ['21:00'] }), sched('파트너2', 2, { 수: ['21:00'] })]
  const schedules = [...crowd, ...healers, leaderOne, ...nineNoLeader, mine, ...partners]
  const { page, context } = await open(LOCAL, { schedules })
  await login(page)

  check('PC 탭: 처음에는 이번 주 (아래에 파티 표까지)', [
    await page.locator('.pc-tab.active').innerText(),
    await page.locator('.day-raid-summary-panel').isVisible(),
    await page.locator('.calendar-grid').isVisible(),
    await page.locator('.member-day-summary:visible').count(),
  ], ['이번 주', true, true, 0])
  check('PC 탭: 파티 탭은 따로 없음', await page.locator('.pc-tab').allInnerTexts(), ['이번 주', '클리어', '인원'])
  const [summaryBox, partyHeaderBox] = [await page.locator('.day-raid-summary-panel').boundingBox(), await page.locator('.calendar-panel > .panel-header').boundingBox()]
  check('PC 탭: 파티 표는 요일 카드 아래', partyHeaderBox.y >= summaryBox.y + summaryBox.height)
  await pcTab(page, '클리어')
  check('PC 탭: 다른 탭에서는 파티 표 숨김', await page.locator('.calendar-grid').isVisible(), false)
  await pcTab(page, '파티')

  // 1. 정원/2공대/대기
  const fridayCell = page.locator('[id="calendar-slot-금-21:00"]')
  check('#1 정원을 넘으면 2공대를 따로 보여 줌', await fridayCell.locator('.party-block-label').allInnerTexts(), ['1공대', '2공대'])
  check('#1 공대마다 A/B 5명씩', await fridayCell.locator('.party-column').evaluateAll((cols) => cols.map((c) => c.querySelectorAll('.time-member-pill').length)), [5, 5, 5, 5])
  const secondPartyNames = await fridayCell.locator('.party-block').nth(1).locator('.member-name-wrap > span:first-child').allInnerTexts()
  check('#1 11~20번째가 2공대', secondPartyNames.sort(), Array.from({ length: 10 }, (_, i) => `레기온원${i + 11}`).sort())
  const waitingText = await fridayCell.locator('.party-waiting').innerText()
  check('#1 2공대까지 차면 늦게 신청한 사람이 대기', waitingText, '대기 2명: 레기온원21, 레기온원22')
  check('#1 정원을 안 넘으면 공대 이름 없음', await page.locator('[id="calendar-slot-토-21:00"] .party-block-label').count(), 0)

  // 17. 치유성 분산
  const satColumns = await page.locator('[id="calendar-slot-토-21:00"] .party-column').evaluateAll((columns) => columns.map((c) => c.querySelectorAll('img.nickname-icon[alt="치유성"]').length))
  check('#17 치유성이 양쪽 파티로 나뉨', satColumns, [1, 1])

  // 9. 이름 잘림 측정
  const clipped = await page.locator('[id="calendar-slot-금-21:00"] .time-member-pill .member-name-wrap > span:first-child').evaluateAll((names) => names.filter((n) => n.scrollWidth > n.clientWidth).length)
  console.log('INFO 이름 폭', JSON.stringify(await page.locator('[id="calendar-slot-금-21:00"] .time-member-pill .member-name-wrap > span:first-child').evaluateAll((names) => names.map((n) => [n.innerText, n.scrollWidth, n.clientWidth]))))
  check('#9 1440px에서 잘린 이름 0명', clipped, 0)
  await page.locator('[id="calendar-slot-금-21:00"]').scrollIntoViewIfNeeded()
  await page.locator('[id="calendar-slot-금-21:00"]').screenshot({ path: join(out, 'pc-slot.png') })

  // 16. 추천 정렬
  await pcTab(page, '이번 주')
  check('#16 PC 추천은 세 곳을 한 줄에', [
    await page.locator('.recommend-card').count(),
    new Set(await page.locator('.recommend-card').evaluateAll((cards) => cards.map((card) => Math.round(card.getBoundingClientRect().top)))).size,
    await page.locator('.recommend-row').evaluate((el) => el.getBoundingClientRect().height <= 80),
  ], [3, 1, true])
  const recommend = await page.locator('.recommend-card').evaluateAll((cards) => cards.map((c) => c.querySelector('.recommend-time').innerText + ' / ' + c.querySelector('.recommend-status').innerText))
  check('#16 정원 찬 시간이 1위, 출발 가능 표시', recommend[0], '금요일 21:00 / 출발 가능')
  check('#16 9명 시간이 리더 있는 소수 시간보다 위', recommend[1].startsWith('일요일 22:00'))
  check('#16 2공대까지 넘으면 20/20 · 대기 수로', (await page.locator('.recommend-meta').first().innerText()).startsWith('20/20 · 대기 2 · 리딩 가능'))
  // 추천을 누르면 아래 파티 표의 그 칸으로 간다. (PC는 파티 표가 이번 주 탭 아래에 있다)
  await page.locator('.recommend-card').first().click()
  check('#16 추천을 누르면 파티 표의 그 칸으로', [await page.locator('.pc-tab.active').innerText(), await page.locator('[id="calendar-slot-금-21:00"]').isVisible()], ['이번 주', true])
  check('표기 통일: 캘린더 칸', await page.locator('[id="calendar-slot-금-21:00"] .slot-count').innerText(), '20/20 · 대기 2')

  // 15. 내 다음 레이드
  const small = await page.locator('.next-raid-card small').first().innerText()
  check('#15 내 파티 표시', /[AB]파티/.test(small))
  check('#15 시작 1시간 안이면 준비 확인 버튼', await page.locator('.next-raid-card .day-raid-rally-button').count(), 1)

  // 15. 요일별 현황의 시간 제한: 목요일(하루 뒤) 줄은 접혀 있으면 버튼이 없고, 펼치면 안내
  await pcTab(page, '이번 주')
  const thursdayRow = page.locator('[id="day-raid-row-목-무스펠 / 보통 / 트라이-21:00"]')
  check('#15 먼 시간은 접힌 줄에 버튼 없음', await thursdayRow.locator('.day-raid-run-row').count(), 0)
  await thursdayRow.locator('.day-raid-time-toggle').click()
  check('#15 먼 시간은 펼치면 준비 확인 대신 안내', await thursdayRow.locator('.day-raid-rally-hint').count(), 1)
  await thursdayRow.locator('.day-raid-time-toggle').click()
  // 한 줄 시간 줄: 내 시간 표시, 직업 아이콘, 참여(+) · 대기 버튼
  check('시간 줄: 내 시간은 색 띠와 글자', [await thursdayRow.evaluate((el) => el.classList.contains('is-mine')), await thursdayRow.locator('.my-slot-badge').innerText()], [true, '내 시간'])
  check('시간 줄: 펼치기 화살표 표시', await thursdayRow.locator('.day-raid-toggle-arrow').isVisible())
  check('시간 줄: 직업 아이콘 유지', await thursdayRow.locator('.day-raid-stack-icon').count(), 1)
  const sundayRow = page.locator('[id="day-raid-row-일-무스펠 / 보통 / 트라이-22:00"]')
  check('시간 줄: 리더 없음 글자', await sundayRow.locator('.slot-warn').innerText(), '리더 없음')
  check('시간 줄: 참여, 정원이 차면 대기', [
    await sundayRow.locator('.join-slot-button').innerText(),
    await page.locator('[id="day-raid-row-금-무스펠 / 보통 / 트라이-21:00"] .join-slot-button').innerText(),
    await thursdayRow.locator('.join-slot-button').count(),
  ], ['+ 참여', '+ 대기', 0])
  await pcTab(page, '파티')

  // 7. 나도 참여 (금 21:00 정원 초과 → 대기 신청, 토 21:00 → 참여)
  const satJoin = page.locator('[id="calendar-slot-토-21:00"] .join-slot-button')
  check('#7 캘린더 칸에 나도 참여 버튼', await satJoin.innerText(), '+ 나도 참여')
  check('#7 정원이 찬 칸은 대기 신청', await page.locator('[id="calendar-slot-금-21:00"] .join-slot-button').innerText(), '+ 대기 신청')
  check('#7 내가 이미 신청한 칸에는 버튼 없음', await page.locator('[id="calendar-slot-수-21:00"] .join-slot-button').count(), 0)
  check('#7 추천 카드에 버튼', (await page.locator('.recommend-item .join-slot-button').count()) >= 1)
  await satJoin.click()
  await page.waitForFunction(() => [...document.querySelectorAll('.toast-message')].some((t) => t.innerText.includes('신청했어요')))
  check('#7 누르면 그 칸이 내 시간으로', await page.locator('[id="calendar-slot-토-21:00"] .my-slot-badge').count(), 1)
  check('#7 신청 뒤 그 칸 버튼 사라짐', await page.locator('[id="calendar-slot-토-21:00"] .join-slot-button').count(), 0)
  await page.locator('.toast-action', { hasText: '취소' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('.toast-message')].some((t) => t.innerText.includes('신청을 취소')))
  check('#7 취소하면 원래대로', await page.locator('[id="calendar-slot-토-21:00"] .my-slot-badge').count(), 0)

  // 8. 이 인원으로 시작 (수 21:00: 나 + 파트너 2명)
  await pcTab(page, '이번 주')
  await page.locator('.next-raid-card .day-raid-rally-button').click()
  await page.locator('.save-confirm-modal .primary-button').click()
  await page.locator('.next-raid-status').waitFor()
  check('#8 호출 뒤 준비 1/3', await page.locator('.next-raid-status').innerText(), '준비 1/3명')
  check('#8 클리어는 아직 없음', await page.locator('[aria-label="21:00 클리어 O"]').count(), 0)
  const startButton = page.locator('.day-raid-rally-button', { hasText: '이 인원으로 시작' })
  check('#8 이 인원으로 시작 버튼', await startButton.count(), 1)
  await page.locator('.day-raid-summary-panel').screenshot({ path: join(out, 'pc-day.png') })
  console.log('INFO 시작버튼/카드', JSON.stringify(await startButton.evaluate((b) => { const r = b.getBoundingClientRect(); const c = b.closest('.day-raid-card').getBoundingClientRect(); const row = b.closest('.day-raid-run-row').getBoundingClientRect(); return { btn: [r.left, r.right, r.top, r.bottom].map(Math.round), card: [c.left, c.right].map(Math.round), row: [row.left, row.right].map(Math.round) } })))
  await page.locator('.toast').first().waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {})
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.click()))
  await startButton.click()
  check('#8 시작 확인 팝업', await page.locator('.save-confirm-modal h3').innerText(), '이 인원으로 시작할까요?')
  await page.locator('.save-confirm-modal .primary-button').click()
  await page.locator('[aria-label="21:00 클리어 O"]').first().waitFor()
  check('#8 시작하면 클리어 표시 가능', await page.locator('[aria-label="21:00 클리어 O"]').count(), 1)

  // 8. 대기 인원은 준비 집계에서 빠짐: 금 21:00 줄의 숫자
  const fridayRow = page.locator('[id="day-raid-row-금-무스펠 / 보통 / 트라이-21:00"]')
  check('#1 요일별 현황 인원 표기', await fridayRow.locator('.day-raid-time-count').innerText(), '20/20 · 대기 2')
  await fridayRow.locator('.day-raid-time-toggle').click()
  check('#1 펼치면 1공대 · 2공대 · 대기 구분', await fridayRow.locator('.day-raid-overflow-label').allInnerTexts(), ['1공대 (10/10)', '2공대 (10/10)', '대기 (신청 순)'])
  check('#1 2공대 사람은 1공대 다음에', (await fridayRow.locator('.day-raid-member .member-name-wrap > span:first-child').allInnerTexts()).slice(10, 20).sort(), Array.from({ length: 10 }, (_, i) => `레기온원${i + 11}`).sort())

  await page.screenshot({ path: join(out, 'pc-full.png'), fullPage: true })
  await context.close()
}

// ---------- 15. 대기 인원의 카드 ----------
{
  const me = sched(NICK, 0, { 수: ['21:00'] }, { id: 'mine', slotSignedAt: { '수|21:00': '2026-12-23T20:00:00+09:00' } })
  // 나보다 먼저 20명(1공대 + 2공대)이 신청했다.
  const others = Array.from({ length: 20 }, (_, i) => sched(`선착${i + 1}`, i, { 수: ['21:00'] }, { slotSignedAt: { '수|21:00': `2026-12-23T10:${String(i).padStart(2, '0')}:00+09:00` } }))
  const { page, context } = await open(LOCAL, { schedules: [me, ...others] })
  await login(page)
  check('#15 내가 대기면 대기 번호 표시', (await page.locator('.next-raid-card small').first().innerText()).includes('대기 1번'))
  await context.close()

  // 11번째로 신청했으면 2공대: 카드에 2공대 · A/B 파티를 함께 보여 주고, 준비 확인은 2공대 인원만 센다.
  const second = await open(LOCAL, { schedules: [me, ...others.slice(0, 10)] })
  await login(second.page)
  const secondSmall = await second.page.locator('.next-raid-card small').first().innerText()
  check('#15 2공대면 카드에 2공대 표시', /2공대 [AB]파티/.test(secondSmall))
  check('#15 2공대 인원 표기', secondSmall.includes('11/20'))
  // 요일별 현황: 1공대 줄은 내가 다룰 수 없어 숨기고, 내 공대(2공대) 줄에만 준비 확인 버튼
  const row = second.page.locator('[id="day-raid-row-수-무스펠 / 보통 / 트라이-21:00"]')
  check('#15 요일별 현황: 내 공대 줄만', [await row.locator('.day-raid-party-tag').allInnerTexts(), await row.locator('.day-raid-party-tag.is-mine').count()], [['2공대'], 1])
  check('#15 요일별 현황: 시간 줄에 내 공대', await row.locator('.my-slot-badge').innerText(), '내 시간 · 2공대')
  await second.page.locator('.next-raid-card .day-raid-rally-button').click()
  check('#15 2공대 준비 확인 팝업에 2공대', (await second.page.locator('.save-confirm-modal .save-confirm-nickname').innerText()).includes('2공대'))
  await second.page.locator('.save-confirm-modal .primary-button').click()
  await second.page.locator('.next-raid-status').waitFor()
  check('#15 2공대 준비는 2공대 인원만 (나 혼자라 바로 출발)', await second.page.locator('.next-raid-status').innerText(), '전원 준비 1/1명')
  const firstPartyRun = await second.page.evaluate(() => JSON.parse(localStorage.getItem('raid-calendar-raid-runs-v1')).map((run) => [run.party, run.rallyCheckins]))
  check('#15 2공대 기록은 따로 저장', firstPartyRun, [[2, [NICK]]])
  check('#15 접힌 줄 진행 표시 대신 내 공대 줄', await row.locator('.day-raid-run-label').first().innerText(), '전원 준비 1/1명')
  await row.locator('.day-raid-time-toggle').click()
  await row.screenshot({ path: join(out, 'pc-two-party-row.png') })
  await second.context.close()
}

// ---------- 11. 모바일 ----------
{
  const mine = sched(NICK, 0, { 금: ['21:00'], 토: ['21:00'], 일: ['21:00'] }, { id: 'mine' })
  const { page, context } = await open(LOCAL, { schedules: [...crowd, mine], viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  await login(page)
  check('모바일: 신청이 있으면 홈에서 시작', await page.locator('.mobile-tab.active span').innerText(), '홈')
  await page.locator('.mobile-tab', { hasText: '이번 주' }).tap()
  check('모바일: 이번 주 탭은 내 신청이 있는 요일부터', await page.locator('.day-raid-summary-panel .mobile-day-tab.active span').first().innerText(), '금')
  check('모바일: 이번 주 화면은 하루만 표시', await page.locator('.day-raid-card:visible').count(), 1)
  await page.locator('.mobile-tab', { hasText: '파티' }).tap()
  await page.waitForTimeout(200)
  const firstRow = await page.locator('.calendar-grid .time-label:visible').first().boundingBox()
  console.log(`INFO 모바일 주간 슬롯 첫 시간 줄 y=${Math.round(firstRow.y)} (수정 전 약 700)`)
  await page.screenshot({ path: join(out, 'm-calendar.png') })
  await page.locator('.mobile-tab', { hasText: '신청' }).tap()
  await page.waitForTimeout(200)
  const grid = await page.locator('.mobile-time-list').boundingBox()
  console.log(`INFO 모바일 시간표 시작 y=${Math.round(grid.y)} (수정 전 1273)`)
  check('#11 시간표가 수정 전(1273)보다 위', grid.y < 1100)
  await page.screenshot({ path: join(out, 'm-form.png') })

  // 터치: 같은 시간 다른 레이드도 고를 수 있고, 점과 설명으로 알려 준다.
  await pickTarget(page, '비탄의 설원', '보통', '트라이')
  await page.locator('.form-panel .mobile-day-tab', { hasText: '토' }).tap()
  const sameTime = page.locator('[aria-label="토요일 21:00"]')
  await sameTime.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  check('모바일: 같은 시간 다른 레이드 표시', [await page.locator('.mobile-time-button.has-other-raid').count(), await page.locator('.mobile-other-raid-hint').count()], [1, 1])
  await sameTime.tap({ force: true })
  check('모바일: 같은 시간 다른 레이드도 고를 수 있음', await sameTime.getAttribute('aria-pressed'), 'true')
  await page.screenshot({ path: join(out, 'm-same-time.png') })
  await sameTime.tap({ force: true })
  check('모바일: 다시 누르면 빠짐', await sameTime.getAttribute('aria-pressed'), 'false')

  // 내 신청 목록은 보기 전용: 스크롤하다 잘못 눌러 지워지지 않는다.
  check('모바일: 목록의 시간은 버튼이 아님', [await page.locator('.saved-slot-chip').count(), await page.locator('.saved-slot-day-label').count()], [0, 0])
  check('모바일: 목록에 시간 표시', (await page.locator('.saved-slot-tag').allInnerTexts()).includes('21:00'))
  const savedBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('raid-calendar-raid-schedules-v1')).find((e) => e.nickname === '테스트본캐').dayTimeSelection)
  await page.locator('.saved-slot-tag').first().tap()
  await page.locator('.saved-slot-day-tag').first().tap()
  check('모바일: 목록을 눌러도 안 지워짐', await page.evaluate(() => JSON.parse(localStorage.getItem('raid-calendar-raid-schedules-v1')).find((e) => e.nickname === '테스트본캐').dayTimeSelection), savedBefore)
  check('모바일: 목록 안내 문구', (await page.locator('.saved-schedule-hint').innerText()).includes('수정'))

  // 수정을 누르면 그 신청의 요일과 시간 버튼으로 간다.
  await page.locator('.mobile-day-tabs[data-section="form"] .mobile-day-tab', { hasText: '월' }).tap()
  await page.locator('.saved-schedule-edit').first().tap()
  check('모바일: 수정을 누르면 그 레이드로', (await page.locator('.target-summary strong').count()) + (await page.locator('[aria-label="레이드"] .chip.active').count()) >= 1)
  check('모바일: 수정을 누르면 신청이 있는 요일로', await page.locator('.mobile-day-tabs[data-section="form"] .mobile-day-tab.active span').first().innerText(), '금')
  await page.waitForTimeout(600)
  const pickerBox = await page.locator('#schedule-day-field').boundingBox()
  check('모바일: 수정을 누르면 시간 고르는 곳이 화면에 보임', pickerBox.y >= 0 && pickerBox.y < 300)
  await context.close()
}

// ---------- 모바일: 처음 쓰는 사람의 신청 흐름 ----------
{
  const blankMember = { ...memberRow, className: '', power: '', leadReady: '', attendance: '참' }
  const { page, context } = await open(LOCAL, { schedules: crowd, members: [blankMember], viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, showGuide: true })
  await login(page)

  // 첫 사용 안내
  check('모바일: 첫 로그인에 사용법 표시', await page.locator('.mobile-guide').count(), 1)
  await page.locator('.mobile-guide .primary-button').tap()
  check('모바일: 사용법 닫힘', await page.locator('.mobile-guide').count(), 0)
  check('모바일: 사용법을 봤다고 기억', await page.evaluate(() => localStorage.getItem('raid-calendar-mobile-guide-v1')), '1')
  // 메뉴의 '사용 가이드': 화면 그림에 번호를 붙이고 같은 번호로 설명하는 자세한 안내
  await page.locator('.mobile-menu-button').tap()
  await page.locator('.mobile-nav-actions button', { hasText: '사용 가이드' }).tap()
  check('모바일: 메뉴에서 사용 가이드 열기 (메뉴는 닫힘)', [await page.locator('.usage-guide').count(), await page.locator('.mobile-nav-drawer').count()], [1, 0])
  check('사용 가이드: 8개 장 + 자주 묻는 것, 바로가기도 같은 수', [await page.locator('.usage-guide .ug-chapter').count(), await page.locator('.usage-guide-nav button').count()], [9, 9])
  check('사용 가이드: 장마다 그림의 번호와 설명의 번호가 같음', await page.evaluate(() => [...document.querySelectorAll('.ug-sheet')].map((sheet) => {
    const pins = new Set([...sheet.querySelectorAll('.ug-figure .ug-pin')].map((el) => el.textContent))
    const steps = sheet.querySelectorAll('.ug-steps > li').length
    return pins.size === steps && [...pins].every((n) => Number(n) >= 1 && Number(n) <= steps)
  })), Array(8).fill(true))
  check('사용 가이드 모바일: 화면을 꽉 채우고 가로로 넘치지 않음', await page.evaluate(() => {
    const guide = document.querySelector('.usage-guide').getBoundingClientRect()
    const body = document.querySelector('.usage-guide-body')
    return [Math.round(guide.width) === window.innerWidth, Math.round(guide.height) === window.innerHeight, body.scrollWidth <= body.clientWidth]
  }), [true, true, true])
  check('사용 가이드 모바일: 누르는 칸은 44px 이상', await page.evaluate(() => [...document.querySelectorAll('.usage-guide-nav button, .usage-guide-close')].every((el) => el.getBoundingClientRect().height >= 44)), true)
  await page.screenshot({ path: join(out, 'm-guide.png') })
  await page.locator('.usage-guide-nav button', { hasText: '참여 확정' }).tap()
  await page.waitForFunction(() => document.querySelector('.usage-guide-nav button.active')?.innerText === '참여 확정')
  check('사용 가이드: 바로가기를 누르면 그 장으로 이동', await page.evaluate(() => {
    const body = document.querySelector('.usage-guide-body').getBoundingClientRect()
    const chapter = document.querySelector('[data-chapter="confirm"]').getBoundingClientRect()
    return Math.abs(chapter.top - body.top) < 60
  }), true)
  await page.screenshot({ path: join(out, 'm-guide-confirm.png') })
  await page.locator('.usage-guide-close').tap()
  check('사용 가이드: 닫기', await page.locator('.usage-guide').count(), 0)
  await page.reload()
  await login(page)
  check('모바일: 다음 로그인에는 사용법 안 나옴', await page.locator('.mobile-guide').count(), 0)

  // 탭 이름
  check('모바일: 탭 이름', await page.locator('.mobile-tab span').allInnerTexts(), ['홈', '이번 주', '파티', '신청', '인원'])
  check('모바일: 신청이 없으면 빈 카드 숨김', await page.locator('.next-raid-card:visible').count(), 0)
  check('모바일: 고칠 수 없는 닉네임 칸 없음', await page.locator('#nickname').count(), 0)
  check('모바일: 8열 시간표 대신 시간 버튼', [await page.locator('.time-pick-grid').count(), (await page.locator('.mobile-time-button').count()) > 0], [0, true])

  // 레이드를 고르기 전에 시간을 누르면 안내
  await page.locator('.form-panel .mobile-day-tab', { hasText: '금' }).tap()
  await page.locator('[aria-label="금요일 21:00"]').tap()
  check('모바일: 레이드 전에 시간을 누르면 안내', (await toastText(page)).includes('먼저 골라'))
  check('모바일: 그때는 선택되지 않음', await page.locator('[aria-label="금요일 21:00"]').getAttribute('aria-pressed'), 'false')

  await page.selectOption('#className', '검성')
  // 전투력은 직접 입력한다. 범위 밖이면 안내, 1000 이상은 숫자 뒤에 M을 붙인다.
  await page.fill('#power', '12')
  await page.locator('#power').blur()
  check('모바일: 전투력 범위 밖이면 안내', await page.locator('.field-error').count(), 1)
  check('모바일: 잘못 쓴 전투력은 지우지 않음', await page.inputValue('#power'), '12')
  await page.fill('#power', '1,250')
  await page.locator('#power').blur()
  check('모바일: 1000 이상은 숫자 그대로 M을 붙임', [await page.inputValue('#power'), await page.locator('.field-error').count()], ['1250M', 0])
  await page.fill('#power', '1200')
  await page.locator('#power').blur()
  check('모바일: 끝자리 0도 그대로', await page.inputValue('#power'), '1200M')
  await page.fill('#power', '750')
  await page.locator('#power').blur()
  check('모바일: 1000k 미만은 k로', await page.inputValue('#power'), '750k')
  await page.locator('[aria-label="리딩 여부"] button').first().tap()
  check('모바일: 1단계 완료 표시', await page.locator('.form-step-number').first().innerText(), '✓')
  // 무스펠 · 비탄의 설원 · 에라쿠스 유적 + 오픈 예정 2개
  check('모바일: 레이드를 다 고르기 전에는 펼침', await page.locator('[aria-label="레이드"] button').count(), 5)
  const beforeCollapse = await page.locator('.mobile-time-list').evaluate((el) => el.getBoundingClientRect().top + window.scrollY)
  await pickTarget(page)
  check('모바일: 2단계 완료 표시', await page.locator('.form-step-number').nth(1).innerText(), '✓')
  check('모바일: 다 고르면 한 줄로 접힘', await page.locator('.target-summary strong').innerText(), '무스펠 · 보통 · 트라이')
  const afterCollapse = await page.locator('.mobile-time-list').evaluate((el) => el.getBoundingClientRect().top + window.scrollY)
  console.log(`INFO 모바일 2단계 접기로 시간 버튼 이동 ${Math.round(beforeCollapse - afterCollapse)}px`)
  check('모바일: 접으면 시간 버튼이 위로', afterCollapse < beforeCollapse - 80)
  await page.locator('.target-summary button').tap()
  check('모바일: 변경을 누르면 펼침', await page.locator('[aria-label="난이도"] button').count(), 2)
  await page.locator('[aria-label="공략 방식"] button', { hasText: '반숙이상' }).tap()
  check('모바일: 고치는 중에는 접히지 않음', await page.locator('[aria-label="공략 방식"] button').count(), 2)
  await page.locator('[aria-label="공략 방식"] button', { hasText: '트라이' }).tap()
  await page.locator('#schedule-target-field .character-collapse-button').tap()
  check('모바일: 한 줄로 접기', await page.locator('.target-summary').count(), 1)

  // 시간 고르기
  check('모바일: 그 시간 신청 인원 표시', await page.locator('[aria-label="금요일 21:00"] small').innerText(), '22명 신청')
  await page.locator('[aria-label="금요일 21:00"]').tap()
  await page.locator('[aria-label="금요일 22:00"]').tap()
  check('모바일: 요일 탭에 고른 개수', await page.locator('.form-panel .mobile-day-tab.active .mobile-day-tab-count').innerText(), '2')
  check('모바일: 고른 시간 요약', (await page.locator('.mobile-time-summary').innerText()).includes('금 21:00, 22:00'))
  check('모바일: 저장 버튼에 개수', await page.locator('.member-actions .primary-button').innerText(), '시간 2개 저장하기')

  // 지난 시간 (수요일 20:30 기준 19:00은 지남)
  await page.locator('.form-panel .mobile-day-tab', { hasText: '수' }).tap()
  check('모바일: 지난 시간 표시', await page.locator('[aria-label="수요일 19:00"] small').innerText(), '지남')
  await page.locator('[aria-label="수요일 19:00"]').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await page.locator('[aria-label="수요일 19:00"]').tap({ force: true })
  check('모바일: 지난 시간은 안 골라짐', await page.locator('[aria-label="수요일 19:00"]').getAttribute('aria-pressed'), 'false')

  // 평일에는 낮시간 버튼이 없고, 공휴일에는 있다
  check('모바일: 평일에는 낮시간 버튼 없음', await page.locator('.field-label-row button', { hasText: '낮시간 보기' }).count(), 0)
  await page.locator('.form-panel .mobile-day-tab', { hasText: '금' }).tap()
  await page.locator('.field-label-row button', { hasText: '낮시간 보기' }).tap()
  check('모바일: 공휴일 낮시간 표시', await page.locator('[aria-label="금요일 12:00"]').count(), 1)

  // 저장 뒤 현황으로 이동
  await page.locator('.member-actions .primary-button').tap()
  await page.locator('.toast-action', { hasText: '현황 보기' }).tap()
  check('모바일: 저장 뒤 이번 주 화면으로', await page.locator('.mobile-tab.active span').innerText(), '이번 주')
  check('모바일: 내 시간 표시', await page.locator('[id="day-raid-row-금-무스펠 / 보통 / 트라이-22:00"] .my-slot-badge').count(), 1)
  await page.locator('[id="day-raid-row-금-무스펠 / 보통 / 트라이-21:00"] .day-raid-time-toggle').tap()
  check('모바일: 인원 펼치기', await page.locator('[id="day-raid-row-금-무스펠 / 보통 / 트라이-21:00"] .day-raid-members').count(), 1)

  // 파티 화면: 고르기 칸과 빈 시간 신청
  await page.locator('.mobile-tab', { hasText: '파티' }).tap()
  check('모바일: 탭 묶음 대신 고르기 칸', [await page.locator('.raid-tab-group').count(), await page.locator('.mobile-raid-select select').count()], [0, 2])
  await page.locator('.mobile-day-tabs[data-section="calendar"] .mobile-day-tab', { hasText: '토' }).tap()
  const vacantJoin = page.locator('[id="calendar-slot-토-19:00"] .join-slot-button')
  check('모바일: 빈 시간 신청 버튼', await vacantJoin.innerText(), '+ 신청')
  await vacantJoin.tap()
  await page.locator('[id="calendar-slot-토-19:00"] .my-slot-badge').waitFor()
  check('모바일: 빈 시간에 바로 신청', await page.locator('[id="calendar-slot-토-19:00"] .my-slot-badge').count(), 1)
  await page.selectOption('.mobile-raid-select select >> nth=0', '비탄의 설원 보통')
  check('모바일: 레이드를 바꾸면 그 레이드 시간표', await page.locator('[id="calendar-slot-토-19:00"] .my-slot-badge').count(), 0)
  await page.selectOption('.mobile-raid-select select >> nth=0', 'upcoming:ascension-fortress')
  check('모바일: 오픈 예정 레이드는 팝업만 띄우고 선택 유지', [
    await page.locator('.upcoming-raid-modal p').innerText(),
    await page.locator('.mobile-raid-select select >> nth=0').inputValue(),
  ], ['1/20일 오픈 예정입니다.', '비탄의 설원 보통'])
  await page.locator('.upcoming-raid-modal button', { hasText: '확인' }).tap()
  check('모바일: 확인을 누르면 팝업 닫힘', await page.locator('.upcoming-raid-modal').count(), 0)

  const overflowing = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  check('모바일: 가로 스크롤 없음', overflowing, false)
  await context.close()
}

// ---------- 모바일: 뒤로 가기, 저장됨, 추천 접기, 터치 크기, 같은 시간 복사 ----------
{
  const mine = sched(NICK, 0, { 금: ['21:00'], 토: ['22:00'] }, { id: 'mine', power: '700~800k' })
  const rallyRun = { weekStart: '2026-12-23', day: '금', time: '21:00', raidName: '무스펠', difficulty: '보통', mode: '트라이', rallyCalledBy: '레기온원2', rallyCalledAt: THIS_WEEK, rallyCheckins: ['레기온원2'], gatheredAt: null, cleared: null, clearedBy: null }
  const { page, context } = await open(LOCAL, {
    schedules: [...crowd, mine],
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    extraStorage: { 'raid-calendar-raid-runs-v1': JSON.stringify([rallyRun]) },
  })
  await login(page)
  const activeTab = () => page.locator('.mobile-tab.active span').innerText()

  // 홈: 신청이 있으면 홈에서 시작. 지금 할 일(준비 확인 요청)과 내 이번 주 일정이 있고, 다른 탭 위의 카드는 홈에서는 안 겹친다.
  check('모바일 홈: 신청이 있으면 홈에서 시작', await activeTab(), '홈')
  check('모바일 홈: 지금 할 일에 준비 확인 요청 카드, 내 이번 주 일정 2건', [
    await page.locator('.mobile-home .my-todo .next-raid-card').count(),
    await page.locator('.mobile-home .my-week-item').count(),
    await page.locator('.summary-grid').count(),
  ], [1, 2, 0])
  await page.screenshot({ path: join(out, 'm-home.png') })
  await page.locator('.mobile-tab', { hasText: '이번 주' }).tap()
  check('모바일: 급할 때(준비 확인 중)는 다른 탭 위에도 내 다음 레이드 카드', [await page.locator('.next-raid-card').count(), await page.locator('.mobile-home').count()], [1, 0])

  // 뒤로 가기
  check('뒤로 가기: 시작 탭', await activeTab(), '이번 주')
  await page.locator('.mobile-tab', { hasText: '파티' }).tap()
  await page.locator('.mobile-tab', { hasText: '인원' }).tap()
  await page.goBack()
  check('뒤로 가기: 이전 탭으로', await activeTab(), '파티')
  await page.goBack()
  check('뒤로 가기: 그 이전 탭으로', await activeTab(), '이번 주')
  check('뒤로 가기: 앱을 벗어나지 않음', await page.locator('.app-shell').count(), 1)

  await page.locator('.mobile-menu-button').tap()
  check('뒤로 가기: 메뉴 열림', await page.locator('.mobile-nav-drawer').count(), 1)
  await page.goBack()
  check('뒤로 가기: 메뉴가 닫힘', await page.locator('.mobile-nav-drawer').count(), 0)
  check('뒤로 가기: 메뉴를 닫아도 탭 유지', await activeTab(), '이번 주')

  await page.locator('.mobile-tab', { hasText: '파티' }).tap()
  await page.locator('.mobile-menu-button').tap()
  await page.locator('.mobile-nav-close').tap()
  await page.waitForTimeout(100)
  check('뒤로 가기: 버튼으로 닫으면 탭 유지', await activeTab(), '파티')
  await page.goBack()
  check('뒤로 가기: 버튼으로 닫은 뒤 한 번에 이전 탭으로', await activeTab(), '이번 주')

  await page.locator('.mobile-menu-button').tap()
  await page.locator('.mobile-nav-actions button', { hasText: '사용 가이드' }).tap()
  check('뒤로 가기: 메뉴에서 연 사용 가이드 표시', await page.locator('.usage-guide').count(), 1)
  await page.goBack()
  check('뒤로 가기: 사용 가이드가 닫힘', await page.locator('.usage-guide').count(), 0)

  // 추천 접기
  check('추천: 기본은 접힘', await page.locator('.recommend-list').count(), 0)
  check('추천: 접혀도 1순위 표시', (await page.locator('.recommend-toggle-preview').innerText()).startsWith('금 21:00'))
  await page.locator('.recommend-toggle').tap()
  check('추천: 누르면 펼침', await page.locator('.recommend-list').count(), 1)
  await page.locator('.recommend-toggle').tap()
  check('추천: 다시 접힘', await page.locator('.recommend-list').count(), 0)

  // 터치 크기와 입력칸 글자 크기를 네 탭에서 모두 잰다.
  await page.locator('.mobile-tab', { hasText: '신청' }).tap()
  await page.locator('.mobile-day-tabs[data-section="form"] .mobile-day-tab', { hasText: '금' }).tap()
  for (const name of ['홈', '신청', '이번 주', '파티', '인원']) {
    await page.locator('.mobile-tab', { hasText: name }).tap()
    await page.waitForTimeout(100)
    const small = await page.evaluate(() => {
      const found = new Set()
      document.querySelectorAll('button, select, a, [role="button"]').forEach((el) => {
        const rect = el.getBoundingClientRect()
        if (rect.width && rect.height && rect.height < 40) found.add(`${String(el.className || el.tagName).split(' ')[0]}:${Math.round(rect.height)}`)
      })
      return [...found]
    })
    check(`터치 크기 40px 이상: ${name}`, small, [])
    const smallInputs = await page.evaluate(() => [...document.querySelectorAll('input, select, textarea')]
      .filter((el) => el.offsetParent !== null && parseFloat(getComputedStyle(el).fontSize) < 16)
      .map((el) => el.id || el.tagName))
    check(`입력칸 글자 16px 이상: ${name}`, smallInputs, [])
  }

  // 저장됨 표시
  await page.locator('.mobile-tab', { hasText: '신청' }).tap()
  const saveButton = page.locator('.member-actions .primary-button')
  check('저장: 변경이 없으면 저장됨', await saveButton.innerText(), '✓ 저장됨')
  check('저장: 저장됨이면 누를 수 없음', await saveButton.isDisabled(), true)

  // 같은 시간 다른 요일에도 넣기 (금 21:00을 복사. 토 21:00 등 남은 요일로)
  await page.locator('.mobile-day-tabs[data-section="form"] .mobile-day-tab', { hasText: '금' }).tap()
  await page.locator('.mobile-copy-times').tap()
  check('복사: 안내', (await toastText(page)).includes('개 요일에 같은 시간을 넣었어요'))
  check('복사: 평일에 들어감', (await page.locator('.mobile-time-summary').innerText()).includes('목 21:00'))
  check('복사: 지났거나 없는 요일 제외 후 버튼이 저장으로', (await saveButton.innerText()).endsWith('저장하기'))
  await page.locator('.toast-action', { hasText: '되돌리기' }).tap()
  check('복사: 되돌리기', await saveButton.innerText(), '✓ 저장됨')
  await page.locator('[aria-label="금요일 22:00"]').tap()
  check('저장: 시간을 바꾸면 다시 저장 버튼', await saveButton.innerText(), '시간 3개 저장하기')
  await context.close()
}

// ---------- 모바일 로그인 화면 ----------
{
  const { page, context } = await open(LOCAL, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  check('로그인: 비밀번호 저장 권장', (await page.locator('.remember-hint').innerText()).includes('비밀번호 저장'))
  check('로그인: 기본은 꺼짐', await page.locator('#savePassword').isChecked(), false)
  await page.locator('#savePassword').check()
  check('로그인: 켜면 주의 문구로', (await page.locator('.remember-hint').innerText()).includes('개인 기기'))
  const subtitle = await page.locator('.login-subtitle').boundingBox()
  check('로그인: 설명이 두 줄 이하', subtitle.height <= 56)
  await context.close()
}

// ---------- 페이지 기본 설정 ----------
{
  const { page, context } = await open(LOCAL)
  check('언어 설정', await page.locator('html').getAttribute('lang'), 'ko')
  check('제목', await page.title(), '그루 성역스케줄')
  check('테마 색', Boolean(await page.locator('meta[name="theme-color"]').getAttribute('content')), true)
  const manifest = await page.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]')
    const data = await (await fetch(link.href)).json()
    const icons = await Promise.all(data.icons.map(async (icon) => (await fetch(icon.src)).ok))
    return { name: data.short_name, icons }
  })
  check('홈 화면 이름', manifest.name, '그루 성역스케줄')
  check('홈 화면 아이콘 파일', manifest.icons, [true, true])
  await context.close()
}

// ---------- 횟수 제한 레이드 (에라쿠스 유적 주 5회) ----------
{
  // 클리어 O 3번(1단계 2번 · 2단계 1번) + 클리어 X 1번(세지 않음) → 남은 2/5
  const erakus = (difficulty, sel, id) => sched(NICK, 0, sel, { id, raidName: '에라쿠스 유적', difficulty })
  // 클리어 명단(clearLog)을 남겨 둔다. 0/5가 되어 신청이 빠져도 차감한 횟수는 그대로여야 한다.
  const run = (difficulty, day, time, cleared) => ({
    weekStart: '2026-12-23', day, time, raidName: '에라쿠스 유적', difficulty, mode: '트라이', gatheredAt: THIS_WEEK, cleared,
    clearLog: cleared === 'O' ? [{ at: THIS_WEEK, by: NICK, members: [NICK] }] : [],
  })
  const runs = [
    run('1단계', '수', '19:00', 'O'),
    run('1단계', '목', '19:00', 'O'),
    run('2단계', '목', '21:00', 'O'),
    run('1단계', '금', '19:00', 'X'),
  ]
  const { page, context } = await open(LOCAL, {
    schedules: [
      erakus('1단계', { 수: ['19:00'], 목: ['19:00'], 금: ['19:00'] }, 'e1'),
      erakus('2단계', { 목: ['21:00'] }, 'e2'),
    ],
    extraStorage: { 'raid-calendar-raid-runs-v1': JSON.stringify(runs) },
  })
  await login(page)
  await pickTarget(page, '에라쿠스 유적', '1단계', '트라이')
  const panelText = () => page.locator('.entries-left-panel').innerText()
  check('횟수: 클리어 O만 1~3단계 합산', [(await panelText()).includes('2/5'), (await panelText()).includes('클리어 차감 3회')], [true, true])
  check('횟수: 레이드별 인원에도 남은 횟수', await page.locator('.member-day-summary:not(.clear-summary) .member-tag .entries-left-badge').allInnerTexts(), ['2/5', '2/5'])
  await page.locator('.day-raid-time-toggle').first().click()
  check('횟수: 펼친 파티 명단에도 남은 횟수', await page.locator('.day-raid-member .entries-left-badge').first().innerText(), '2/5')
  check('횟수: 파티 보기에도 남은 횟수', (await page.locator('.time-member-pill > .entries-left-badge').allInnerTexts()).includes('2/5'))

  // 버튼은 남은 횟수 기준: −1은 남은 횟수를 줄이고, +1은 되돌린다.
  await page.locator('.entries-adjust button', { hasText: '−1' }).click()
  // 0회가 되면 아직 시작하지 않은 신청(1단계 목 · 금 19:00, 2단계 목 21:00)이 빠지므로 한 번 확인한다. (지금: 수 20:30)
  await page.locator('.entries-adjust button', { hasText: '−1' }).click()
  const dropConfirm = await page.locator('.app-confirm-modal').innerText()
  await page.screenshot({ path: join(out, 'confirm-dialog.png') })
  check('횟수: 확인창은 앱 안 확인창 (휴대폰 기본 창 아님)', await page.locator('.app-confirm-ok').innerText(), '줄이기')
  await page.locator('.app-confirm-ok').click()
  check('횟수: 0이 되기 전에 신청이 빠진다고 확인', dropConfirm.includes('신청 3개가 일정표에서 자동으로 빠져요'))
  check('횟수: −1 두 번이면 0/5', [(await panelText()).includes('0/5'), (await panelText()).includes('직접 차감 2회')], [true, true])
  check('횟수: 0이면 −1 막힘', await page.locator('.entries-adjust button', { hasText: '−1' }).isDisabled(), true)
  const savedErakus = await page.evaluate(() => JSON.parse(localStorage.getItem('raid-calendar-raid-schedules-v1') ?? '[]')
    .filter((entry) => entry.raidName === '에라쿠스 유적')
    .map((entry) => [entry.difficulty, entry.dayTimeSelection]))
  check('횟수: 0/5면 이미 시작한 시간만 남기고 신청을 뺌', savedErakus, [['1단계', { 수: ['19:00'], 목: [], 금: [], 토: [], 일: [], 월: [], 화: [] }]])
  await page.locator('#schedule-target-field').screenshot({ path: join(out, 'pc-erakus-entries.png') })
  check('횟수: 신청 목록에 소진 표시', await page.locator('.saved-schedule-tag.tag-exhausted').count(), 1)
  const cell = page.locator('[aria-label="토요일 21:00"]')
  await cell.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await cell.click({ force: true })
  check('횟수: 다 쓰면 새 시간 막힘', [await cell.getAttribute('aria-pressed'), (await toastText(page)).includes('횟수(5회)를 다 써서')], ['false', true])
  check('횟수: 다 쓰면 바로 신청 버튼 숨김', await page.locator('.join-slot-button').count(), 0)

  await page.locator('.entries-adjust button', { hasText: '+1' }).click()
  check('횟수: +1이면 1/5로 복구', (await panelText()).includes('1/5'))
  await cell.click({ force: true })
  check('횟수: 남으면 다시 고를 수 있음', await cell.getAttribute('aria-pressed'), 'true')

  await page.reload()
  await login(page)
  await pickTarget(page, '에라쿠스 유적', '1단계', '트라이')
  check('횟수: 조정은 새로고침해도 유지', (await panelText()).includes('1/5'))

  await pickTarget(page, '무스펠', '보통', '트라이')
  check('횟수: 성역 레이드는 남은 횟수 칸 없음', await page.locator('.entries-left-panel').count(), 0)
  await context.close()
}

// ---------- 직접 배치: 리딩 가능자가 끌어서(모바일은 눌러서) 공대 · A/B · 대기를 옮긴다 ----------
{
  // 토 21:00에 12명: 나(리딩 가능)가 가장 먼저. 1공대는 나 + 배치원2~10, 2공대는 배치원11 · 12
  const crew = [
    sched(NICK, 0, { 토: ['21:00'] }, { id: 'mine', leadReady: 'O', slotSignedAt: { '토|21:00': '2026-12-23T09:00:00+09:00' } }),
    ...Array.from({ length: 11 }, (_, i) => sched(`배치원${i + 2}`, i + 1, { 토: ['21:00'] }, { id: `b${i}`, leadReady: 'X', slotSignedAt: { '토|21:00': `2026-12-23T10:${String(i).padStart(2, '0')}:00+09:00` } })),
  ]
  const others = Array.from({ length: 3 }, (_, i) => sched(`남의칸${i + 1}`, i, { 일: ['21:00'] }, { id: `o${i}`, leadReady: 'O' }))
  const { page, context } = await open(LOCAL, { schedules: [...crew, ...others] })
  await login(page)
  const slot = page.locator('[id="calendar-slot-토-21:00"]')
  const blockNames = (index) => slot.locator('.party-block').nth(index).locator('.member-name-wrap > span:first-child').allInnerTexts().then((list) => list.sort())
  const pill = (name) => slot.locator('.time-member-pill', { hasText: name })

  // 이번 주 화면: 내가 리딩 가능으로 신청한 시간대 카드 오른쪽 위에 '배치'
  const weekRow = page.locator('[id="day-raid-row-토-무스펠 / 보통 / 트라이-21:00"]')
  const weekButton = weekRow.locator('.day-raid-arrange-button')
  check('직접 배치: 이번 주 카드에 배치 버튼 (남의 칸에는 없음)', [await weekButton.count(), await page.locator('[id="day-raid-row-일-무스펠 / 보통 / 트라이-21:00"] .day-raid-arrange-button').count()], [1, 0])
  const [headBox, buttonBox] = [await weekRow.locator('.day-raid-time-head').boundingBox(), await weekButton.boundingBox()]
  check('직접 배치: 배치 버튼은 카드 오른쪽 위', [Math.abs(headBox.x + headBox.width - (buttonBox.x + buttonBox.width)) <= 2, Math.abs(headBox.y - buttonBox.y) <= 2], [true, true])
  await weekButton.click()
  check('직접 배치: 누르면 아래 파티 표 그 칸에서 바로 배치 바꾸기', [
    await page.locator('.pc-tab.active').innerText(),
    await slot.evaluate((el) => el.classList.contains('is-arranging')),
    await slot.locator('.party-waiting.is-drop-target').count(),
  ], ['이번 주', true, 1])
  check('직접 배치: 파티 칸에도 배치 버튼 (남의 칸에는 없음)', await page.locator('[id="calendar-slot-일-21:00"] .slot-arrange-button').count(), 0)

  // 끌어서 다른 사람 위에 놓으면 서로 자리가 바뀐다.
  await pill('배치원11').dragTo(pill('배치원2'))
  await page.waitForFunction(() => [...document.querySelectorAll('[id="calendar-slot-토-21:00"] .party-block')][0]?.innerText.includes('배치원11'))
  check('직접 배치: 끌어서 놓으면 서로 자리 바꿈', [(await blockNames(0)).includes('배치원11'), (await blockNames(1)).includes('배치원2')], [true, true])
  // 꽉 찬 파티 열에 놓으면 안내만 한다.
  await pill('배치원12').dragTo(slot.locator('.party-block').nth(0).locator('.party-column').nth(0).locator('.party-label'))
  check('직접 배치: 꽉 찬 자리는 안내', (await toastText(page)).includes('꽉 찼어요'))
  // 눌러서 고른 뒤 대기를 누르면 대기로 간다.
  await pill('배치원12').click()
  check('직접 배치: 누르면 고른 표시', await pill('배치원12').getAttribute('aria-pressed'), 'true')
  await slot.locator('.party-waiting.is-drop-target').click()
  await page.waitForFunction(() => document.querySelector('[id="calendar-slot-토-21:00"] .party-waiting')?.innerText.includes('배치원12'))
  check('직접 배치: 고른 뒤 대기를 누르면 대기로', [(await blockNames(1)).includes('배치원12'), await slot.locator('.party-waiting').innerText().then((t) => t.includes('배치원12'))], [false, true])
  await slot.locator('.slot-arrange-button', { hasText: '완료' }).click()
  check('직접 배치: 완료하면 직접 배치 표시', [await slot.locator('.slot-manual-badge').innerText(), await slot.locator('.party-waiting').innerText()], ['직접 배치', '대기 1명: 배치원12'])
  check('직접 배치: 대기로 옮긴 사람은 인원 표기에서 대기로', await slot.locator('.slot-count').innerText(), '11/20 · 대기 1')
  await slot.screenshot({ path: join(out, 'pc-arranged-slot.png') })

  // 새로고침해도 유지되고, 이번 주 화면 · 준비 확인 인원도 같은 배치를 따른다.
  await page.reload()
  await login(page)
  await pcTab(page, '파티')
  check('직접 배치: 새로고침해도 유지', [(await blockNames(0)).includes('배치원11'), (await blockNames(1)).sort(), await slot.locator('.party-waiting').innerText()], [true, ['배치원2'], '대기 1명: 배치원12'])
  await pcTab(page, '이번 주')
  const row = page.locator('[id="day-raid-row-토-무스펠 / 보통 / 트라이-21:00"]')
  await row.locator('.day-raid-time-toggle').click()
  check('직접 배치: 이번 주 화면도 같은 배치', await row.locator('.day-raid-overflow-label').allInnerTexts(), ['1공대 (10/10)', '2공대 (1/10)', '대기 (신청 순)'])

  // 자동 배치로 돌리면 신청순
  await pcTab(page, '파티')
  await slot.locator('.slot-arrange-button').click()
  await slot.locator('.slot-arrange-button', { hasText: '자동 배치로' }).click()
  await slot.locator('.slot-arrange-button', { hasText: '완료' }).click()
  await page.waitForFunction(() => !document.querySelector('[id="calendar-slot-토-21:00"] .party-waiting'))
  check('직접 배치: 자동 배치로 돌리면 신청순', [(await blockNames(1)).sort(), await slot.locator('.slot-manual-badge').count()], [['배치원11', '배치원12'], 0])
  await context.close()
}

// ---------- 모바일 직접 배치: 이번 주 카드 안에서 바로 눌러서 옮긴다 ----------
{
  const crew = [
    sched(NICK, 0, { 토: ['21:00'] }, { id: 'mine', leadReady: 'O', slotSignedAt: { '토|21:00': '2026-12-23T09:00:00+09:00' } }),
    ...Array.from({ length: 11 }, (_, i) => sched(`배치원${i + 2}`, i + 1, { 토: ['21:00'] }, { id: `b${i}`, leadReady: 'X', slotSignedAt: { '토|21:00': `2026-12-23T10:${String(i).padStart(2, '0')}:00+09:00` } })),
  ]
  const { page, context } = await open(LOCAL, { schedules: crew, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  await login(page)
  await page.locator('.mobile-tab', { hasText: '이번 주' }).tap()
  await page.locator('.day-raid-summary-panel .mobile-day-tab', { hasText: '토' }).first().tap()
  const row = page.locator('[id="day-raid-row-토-무스펠 / 보통 / 트라이-21:00"]')
  await row.locator('.day-raid-arrange-button').tap()
  check('모바일 배치: 탭을 바꾸지 않고 카드 안에 보드', [
    await page.locator('.mobile-tab.active span').innerText(),
    await row.locator('.day-raid-arrange-board .party-block-label').allInnerTexts(),
    await row.locator('.day-raid-arrange-board .party-column').count(),
  ], ['이번 주', ['1공대', '2공대'], 4])
  check('모바일 배치: 카드 안에서는 이름이 잘리지 않음', await row.locator('.day-raid-arrange-board .member-name-wrap > span:first-child').evaluateAll((names) => names.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.innerText)), [])
  const boardPill = (name) => row.locator('.day-raid-arrange-board .time-member-pill', { hasText: name })
  await boardPill('배치원12').tap()
  check('모바일 배치: 고르면 놓을 곳 강조', [await boardPill('배치원12').getAttribute('aria-pressed'), await row.locator('.is-drop-target.is-ready').count()], ['true', 5])
  await row.locator('.day-raid-arrange-board .party-waiting.is-drop-target').tap()
  await page.waitForFunction(() => document.querySelector('[id="day-raid-row-토-무스펠 / 보통 / 트라이-21:00"] .party-waiting')?.innerText.includes('배치원12'))
  check('모바일 배치: 대기 칸 이름표와 사람이 줄을 나눔', (await row.locator('.day-raid-arrange-board .party-waiting').innerText()).split('\n')[0], '대기')
  const bar = await row.locator('.slot-arrange-bar').boundingBox()
  const tabbar = await page.locator('.mobile-tabbar').boundingBox()
  check('모바일 배치: 완료 버튼 줄은 하단 탭 위에 보임', bar.y + bar.height <= tabbar.y + 1 && bar.y >= 0)
  await page.screenshot({ path: join(out, 'm-arrange-in-card.png') })
  await row.locator('.slot-arrange-button', { hasText: '완료' }).tap()
  check('모바일 배치: 완료하면 보드를 닫고 배치는 유지', [await row.locator('.day-raid-arrange-board').count(), await row.locator('.day-raid-time-count').innerText()], [0, '11/20 · 대기 1'])
  await context.close()
}

// ---------- 파티 안 순서: 다른 직업 → 호법성(4번째) → 치유성(5번째) ----------
{
  const order = ['치유성', '호법성', '검성', '수호성', '궁성', '치유성', '호법성', '살성', '마도성', '정령성']
  const team = order.map((className, i) => sched(`순서${i + 1}`, i, { 금: ['22:00'] }, { id: `q${i}`, className, leadReady: i === 0 ? 'O' : 'X' }))
  const { page, context } = await open(LOCAL, { schedules: team })
  await login(page)
  await pcTab(page, '파티')
  const columns = await page.locator('[id="calendar-slot-금-22:00"] .party-column').evaluateAll((cols) => cols.map((col) => [...col.querySelectorAll('img.nickname-icon')].map((img) => img.alt)))
  check('파티 순서: 두 파티 모두 5명', columns.map((col) => col.length), [5, 5])
  check('파티 순서: 호법성 4번째 · 치유성 5번째 (리딩 가능한 치유성도 맨 뒤)', columns.map((col) => [col[3], col[4]]), [['호법성', '치유성'], ['호법성', '치유성']])
  await context.close()

  // 전투력만 보면 호법성 둘이 한 파티로 가는 게 가장 고르지만(1800 : 1800), 호법성을 먼저 양쪽에 나눈다.
  const supports = [['호법A', '호법성', '900'], ['호법B', '호법성', '900'], ['검성원', '검성', '100'], ['궁성원', '궁성', '1700']]
    .map(([name, className, power], i) => sched(name, i, { 금: ['23:00'] }, { id: `s${i}`, className, power, leadReady: 'X' }))
  const split = await open(LOCAL, { schedules: supports })
  await login(split.page)
  await pcTab(split.page, '파티')
  check('파티 나누기: 호법성도 양쪽에 하나씩', await split.page.locator('[id="calendar-slot-금-23:00"] .party-column').evaluateAll((cols) => cols.map((col) => col.querySelectorAll('img.nickname-icon[alt="호법성"]').length)), [1, 1])
  await split.context.close()
}

// ---------- 초월(에라쿠스 유적)은 5인 1파티 ----------
{
  // 토 21:00에 12명: 앞의 5명이 1파티, 그다음 5명이 2파티, 2명은 대기
  const party = Array.from({ length: 12 }, (_, i) => sched(`초월원${i + 1}`, i, { 토: ['21:00'] }, {
    id: `p${i}`,
    raidName: '에라쿠스 유적',
    difficulty: '1단계',
    slotSignedAt: { '토|21:00': `2026-12-23T10:${String(i).padStart(2, '0')}:00+09:00` },
  }))
  const { page, context } = await open(LOCAL, { schedules: party })
  await login(page)
  await pickTarget(page, '에라쿠스 유적', '1단계', '트라이')
  const slot = page.locator('[id="calendar-slot-토-21:00"]')
  check('초월: 캘린더 칸 인원은 5명 × 2파티 기준', await slot.locator('.slot-count').innerText(), '10/10 · 대기 2')
  check('초월: 파티마다 A/B 없이 한 줄 (열 이름 대신 1파티 · 2파티 이름표)', [await slot.locator('.party-column').count(), await slot.locator('.party-label').count()], [2, 0])
  check('초월: 6번째부터 2파티', [
    await slot.locator('.party-block-label').allInnerTexts(),
    (await slot.locator('.party-block').nth(1).locator('.member-name-wrap > span:first-child').allInnerTexts()).sort(),
  ], [['1파티', '2파티'], ['초월원10', '초월원6', '초월원7', '초월원8', '초월원9']])
  check('초월: 11번째부터 대기', await slot.locator('.party-waiting').innerText(), '대기 2명: 초월원11, 초월원12')
  check('초월: 요일별 현황도 5명 × 2파티', (await page.locator('.day-raid-time-count').allInnerTexts()).includes('10/10 · 대기 2'))
  check('초월: 추천 시간도 5명이면 출발 가능', (await page.locator('.recommend-status').allInnerTexts()).includes('출발 가능'))
  await pcTab(page, '파티')
  await slot.scrollIntoViewIfNeeded()
  await slot.screenshot({ path: join(out, 'pc-erakus-party.png') })
  await context.close()
}

// ---------- 에라쿠스: 한 번 출발해 여러 번 클리어 + 이번 주 클리어 목록 ----------
for (const device of ['pc', 'mobile']) {
  const isPhone = device === 'mobile'
  const crew = [NICK, '원정2', '원정3', '원정4', '원정5']
  const schedules = [
    ...crew.map((name, i) => sched(name, i, { 수: ['20:00'] }, { id: `c${i}`, raidName: '에라쿠스 유적', difficulty: '1단계', slotSignedAt: { '수|20:00': `2026-12-23T10:0${i}:00+09:00` } })),
    ...['무스A', '무스B'].map((name, i) => sched(name, i, { 수: ['19:00'] }, { id: `mm${i}` })),
  ]
  const base = { weekStart: '2026-12-23', mode: '트라이', rallyCalledBy: NICK, rallyCalledAt: THIS_WEEK, gatheredAt: THIS_WEEK, clearedBy: null }
  const runs = [
    // 원정5는 준비하지 않은 채 시작했다.
    { ...base, day: '수', time: '20:00', raidName: '에라쿠스 유적', difficulty: '1단계', rallyCheckins: crew.slice(0, 4), cleared: null },
    { ...base, day: '수', time: '19:00', raidName: '무스펠', difficulty: '보통', rallyCheckins: ['무스A'], cleared: 'O', clearLog: [{ at: THIS_WEEK, by: '무스A', members: ['무스A'] }] },
  ]
  // 원정2는 이미 3회를 써서 2/5
  const adjustments = [{ weekStart: '2026-12-23', nickname: '원정2', raidName: '에라쿠스 유적', adjustment: 3 }]
  const { page, context } = await open(LOCAL, {
    schedules,
    extraStorage: { 'raid-calendar-raid-runs-v1': JSON.stringify(runs), 'raid-calendar-entry-adjustments-v1': JSON.stringify(adjustments) },
    ...(isPhone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {}),
  })
  await login(page)
  // 모바일은 신청이 있으면 홈에서 시작하므로 이번 주 탭으로 간다.
  if (isPhone) await page.locator('.mobile-tab', { hasText: '이번 주' }).tap()
  const press = (locator) => (isPhone ? locator.tap() : locator.click())
  const row = page.locator('[id="day-raid-row-수-에라쿠스 유적 / 1단계 / 트라이-20:00"]')
  const add = row.locator('[aria-label="20:00 클리어 1회 추가"]')
  const entries = () => row.locator('.day-raid-clear-entry').evaluateAll((items) => Object.fromEntries(items.map((item) => [item.firstChild.textContent, item.querySelector('.entries-left-badge').innerText])))
  const label = () => row.locator('.day-raid-clear-count .day-raid-run-label').innerText()
  const waitLabel = (text) => page.waitForFunction((value) => document.querySelector('.day-raid-clear-count .day-raid-run-label')?.innerText === value, text)

  check(`${device} 클리어: 출발하면 0회와 사람별 남은 횟수`, [await label(), await entries()], ['클리어 0회', { [NICK]: '5/5', 원정2: '2/5', 원정3: '5/5', 원정4: '5/5', 원정5: '5/5' }])
  // 시작한 시간대 표시: 5명 중 4명만 출발
  check(`${device} 출발: 일부만 갔으면 전원 준비가 아니라 출발 4/5`, [await row.locator('.day-raid-rally .day-raid-run-label').innerText(), await page.locator('.next-raid-status').innerText()], ['출발 4/5명', '출발 4/5명'])
  // 내 다음 레이드 카드에서도 같은 클리어 버튼
  const cardAdd = page.locator('.next-raid-card [aria-label="내 다음 레이드 20:00 클리어 1회 추가"]')
  await press(cardAdd)
  await waitLabel('클리어 1회')
  check(`${device} 다음 레이드 카드: 클리어와 내 남은 횟수`, [await label(), (await page.locator('.next-raid-left').innerText()).replace(/\s+/g, ' ')], ['클리어 1회', '내 남은 횟수 4/5'])
  if (isPhone) {
    const box = await cardAdd.boundingBox()
    check('모바일 다음 레이드 카드: 큰 버튼이 첫 화면에', [box.height >= 48, box.width >= 120, box.y < 400], [true, true, true])
    const toastBox = await page.locator('.toast').last().boundingBox()
    check('모바일 알림: 한 줄 높이', toastBox.height <= 64)
    await page.screenshot({ path: join(out, 'mobile-clear-card.png') })
  } else {
    await page.screenshot({ path: join(out, 'pc-clear-card.png') })
  }
  await press(page.locator('.next-raid-card [aria-label="내 다음 레이드 20:00 클리어 1회 되돌리기"]'))
  await waitLabel('클리어 0회')

  // 출발 인원 고치기: 원정5를 넣었다가 뺀다.
  await press(row.locator('.day-raid-rally-button', { hasText: '출발 인원' }))
  check(`${device} 출발 인원: 준비한 사람이 골라져 있음`, await page.locator('.depart-option').evaluateAll((items) => items.map((item) => [item.querySelector('.depart-option-name').innerText, item.querySelector('input').checked])), [[NICK, true], ['원정2', true], ['원정3', true], ['원정4', true], ['원정5', false]])
  check(`${device} 출발 인원: 남은 횟수도 함께`, await page.locator('.depart-option .entries-left-badge').count(), 5)
  await page.locator('.save-confirm-modal').screenshot({ path: join(out, `${device}-depart.png`) })
  for (const name of [NICK, '원정2', '원정3', '원정4']) await press(page.locator('.depart-option', { hasText: name }))
  check(`${device} 출발 인원: 아무도 안 고르면 못 바꿈`, await page.locator('.save-confirm-modal .primary-button').isDisabled(), true)
  for (const name of [NICK, '원정2', '원정3', '원정4', '원정5']) await press(page.locator('.depart-option', { hasText: name }))
  await press(page.locator('.save-confirm-modal .primary-button'))
  check(`${device} 출발 인원: 모두 고르면 전원 준비 5/5`, await row.locator('.day-raid-rally .day-raid-run-label').innerText(), '전원 준비 5/5명')
  await press(row.locator('.day-raid-rally-button', { hasText: '출발 인원' }))
  await press(page.locator('.depart-option', { hasText: '원정5' }))
  await press(page.locator('.save-confirm-modal .primary-button'))
  check(`${device} 출발 인원: 빼면 다시 출발 4/5`, await row.locator('.day-raid-rally .day-raid-run-label').innerText(), '출발 4/5명')

  check(`${device} 클리어: 실패 X는 클리어가 없을 때만`, await row.locator('[aria-label="20:00 클리어 X"]').count(), 1)
  await press(add)
  await waitLabel('클리어 1회')
  check(`${device} 클리어: 누르면 출발한 사람만 1회 차감`, await entries(), { [NICK]: '4/5', 원정2: '1/5', 원정3: '4/5', 원정4: '4/5', 원정5: '5/5' })
  check(`${device} 클리어: 차감 안내`, [(await toastText(page)).includes('1회씩 차감'), (await toastText(page)).includes(`${NICK} 4/5`)], [true, !isPhone])
  check(`${device} 클리어: 차감된 사람 강조 · 출발 안 한 사람 흐리게`, [await row.locator('.day-raid-clear-entry.is-charged').count(), await row.locator('.day-raid-clear-entry.is-absent').count()], [4, 1])
  check(`${device} 클리어: 클리어가 있으면 X 숨김`, await row.locator('[aria-label="20:00 클리어 X"]').count(), 0)
  await press(page.locator('.toast-action', { hasText: '되돌리기' }))
  await waitLabel('클리어 0회')
  check(`${device} 클리어: 알림에서 되돌리면 횟수 복구`, (await entries())[NICK], '5/5')
  await press(add)
  await waitLabel('클리어 1회')

  // 원정2가 1/5 → 0/5가 되는 클리어는 디스코드 알림이 가므로 확인한다.
  await press(add)
  check(`${device} 클리어: 마지막 1회를 쓰면 확인 창`, [await page.locator('.save-confirm-modal h3').innerText(), (await page.locator('.save-confirm-modal p').innerText()).includes('원정2님이 이번 주 횟수를 모두')], ['클리어 1회를 추가할까요?', true])
  await press(page.locator('.save-confirm-modal .primary-button'))
  await waitLabel('클리어 2회')
  check(`${device} 클리어: 0/5`, [(await entries()).원정2, (await entries())[NICK]], ['0/5', '3/5'])
  await press(add)
  await waitLabel('클리어 3회')
  check(`${device} 클리어: 0회인 사람은 더 차감하지 않음`, [(await entries()).원정2, (await entries())[NICK]], ['0/5', '2/5'])
  check(`${device} 클리어: 카드 밖으로 넘치지 않음`, await row.evaluate((el) => {
    const card = el.closest('.day-raid-card').getBoundingClientRect()
    return [...el.querySelectorAll('.day-raid-clear-count, .day-raid-clear-entry')].every((item) => item.getBoundingClientRect().right <= card.right + 1)
  }))
  await page.locator('.day-raid-summary-panel').screenshot({ path: join(out, `${device}-clear-day.png`) })

  // 이번 주 클리어 목록
  if (isPhone) {
    await page.locator('.mobile-tab', { hasText: '인원' }).tap()
    check('모바일 인원 탭: 처음에는 신청 인원', [await page.locator('.clear-summary').count(), await page.locator('.member-day-summary:visible').count()], [0, 1])
    check('모바일 인원 탭: 클리어 건수', await page.locator('.members-view-tab', { hasText: '이번 주 클리어' }).locator('.members-view-count').innerText(), '2')
    await page.locator('.members-view-tab', { hasText: '이번 주 클리어' }).tap()
    check('모바일 인원 탭: 클리어만 보기', await page.locator('.member-day-summary:visible h3').allInnerTexts().then((list) => list.map((text) => text.split(/\s*\d/)[0].trim())), ['이번 주 클리어'])
  }
  if (!isPhone) {
    check('PC 탭: 클리어 건수', await page.locator('.pc-tab', { hasText: '클리어' }).locator('.members-view-count').innerText(), '2')
    await pcTab(page, '클리어')
    check('PC 탭: 클리어만 보임', await page.locator('.member-day-summary:visible').count(), 1)
  }
  const summary = page.locator('.clear-summary')
  check(`${device} 목록: 이번 주 기간 표시`, (await summary.locator('h3 small').innerText()), '12/23 ~ 12/29')
  check(`${device} 목록: 진행 현황 (적게 남은 사람부터)`, [
    (await summary.locator('.clear-progress-card .weekday-title').innerText()).includes('5회 완료 1명 · 진행 중 3명'),
    await summary.locator('.clear-progress-card .clear-person-name').allInnerTexts(),
    await summary.locator('.clear-progress-card .clear-done-badge').count(),
  ], [true, ['원정2', '원정3', '원정4', NICK], 1])
  check(`${device} 목록: 시간대별 클리어 (이른 시간부터)`, (await summary.locator('.clear-run-card .weekday-title small').allInnerTexts()), ['수요일 19:00 · 1명', '수요일 20:00 · 클리어 3회 · 4명'])
  check(`${device} 목록: 다른 레이드도 클리어한 사람만`, await summary.locator('.clear-run-card').first().locator('.clear-person-name').allInnerTexts(), ['무스A'])
  check(`${device} 목록: 사람별 이번 출발 횟수`, await summary.locator('.clear-run-card').nth(1).locator('.clear-person').allInnerTexts().then((list) => list.map((text) => text.replace(/\s+/g, ' ')).sort()), [`${NICK} ×3`, '원정2 ×2', '원정3 ×3', '원정4 ×3'].sort())
  await summary.screenshot({ path: join(out, `${device}-clear-summary.png`) })

  if (isPhone) {
    await page.locator('.mobile-tab', { hasText: '이번 주' }).tap()
    check('모바일 클리어: 버튼 높이 40px 이상', await row.locator('.day-raid-clear-count button').evaluateAll((items) => items.every((item) => item.getBoundingClientRect().height >= 40)))
    await page.screenshot({ path: join(out, 'mobile-clear-screen.png'), fullPage: true })
  }

  // 새로고침해도 기록이 남는다. 신청을 지워도 차감은 그대로다.
  await page.evaluate((nick) => {
    const key = 'raid-calendar-raid-schedules-v1'
    localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key)).filter((entry) => entry.nickname !== nick)))
  }, '원정3')
  await page.reload()
  await login(page)
  if (isPhone) {
    await page.locator('.mobile-tab', { hasText: '인원' }).tap()
    await page.locator('.members-view-tab', { hasText: '이번 주 클리어' }).tap()
  } else {
    await pcTab(page, '클리어')
  }
  check(`${device} 목록: 신청을 지운 사람도 기록 유지`, (await page.locator('.clear-progress-card .clear-person', { hasText: '원정3' }).innerText()).includes('2/5'))
  await context.close()
}

// ---------- 이 인원으로 시작: 갈 사람 고르기 (대기자 대신 넣기) + 같은 시간 겹친 신청 정리 ----------
for (const device of ['pc', 'mobile']) {
  const isPhone = device === 'mobile'
  const erakus = [NICK, '출발2', '출발3', '출발4', '출발5', '대기6'].map((name, i) => sched(name, i, { 수: ['20:00'] }, { id: `d${i}`, raidName: '에라쿠스 유적', difficulty: '1단계', slotSignedAt: { '수|20:00': `2026-12-23T10:0${i}:00+09:00` } }))
  const other = sched(NICK, 0, { 수: ['20:00'], 토: ['21:00'] }, { id: 'other', difficulty: '어려움', mode: '반숙이상' })
  const run = { weekStart: '2026-12-23', day: '수', time: '20:00', raidName: '에라쿠스 유적', difficulty: '1단계', mode: '트라이', rallyCalledBy: NICK, rallyCalledAt: THIS_WEEK, rallyCheckins: [NICK, '출발2'], gatheredAt: null, cleared: null, clearedBy: null }
  const { page, context } = await open(LOCAL, {
    schedules: [...erakus, other],
    extraStorage: { 'raid-calendar-raid-runs-v1': JSON.stringify([run]) },
    ...(isPhone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {}),
  })
  await login(page)
  const press = (locator) => (isPhone ? locator.tap() : locator.click())
  // 모바일은 신청이 있으면 홈에서 시작하므로 이번 주 탭으로 간다.
  if (isPhone) await press(page.locator('.mobile-tab', { hasText: '이번 주' }))
  const row = page.locator('[id="day-raid-row-수-에라쿠스 유적 / 1단계 / 트라이-20:00"]')
  check(`${device} 겹침 정리: 출발 전에는 묻지 않음`, await page.locator('.overlap-notice').count(), 0)
  await press(row.locator('.day-raid-rally-button', { hasText: '이 인원으로 시작' }))
  // 6번째(대기6)는 2파티다. 1파티 출발 인원으로 대신 고를 수 있다.
  check(`${device} 시작: 2파티 사람까지 고를 수 있고 준비한 사람이 골라져 있음`, [
    await page.locator('.depart-option').evaluateAll((items) => items.filter((item) => item.querySelector('input').checked).map((item) => item.querySelector('.depart-option-name').innerText)),
    await page.locator('.depart-option', { hasText: '대기6' }).locator('small').innerText(),
  ], [[NICK, '출발2'], '2파티'])
  for (const name of ['출발3', '출발4', '출발5', '대기6']) await press(page.locator('.depart-option', { hasText: name }))
  check(`${device} 시작: 정원보다 많으면 못 시작`, [await page.locator('.save-confirm-modal .primary-button').isDisabled(), (await page.locator('.depart-count').innerText()).includes('정원보다 많아요')], [true, true])
  await press(page.locator('.depart-option', { hasText: '출발5' }))
  await press(page.locator('.save-confirm-modal .primary-button'))
  await row.locator('.day-raid-clear-count').waitFor()
  check(`${device} 시작: 2파티 사람을 넣어 5명 출발`, await row.locator('.day-raid-rally .day-raid-run-label').first().innerText(), '출발 5/5명')
  await press(row.locator('[aria-label="20:00 1파티 클리어 1회 추가"]'))
  await page.waitForFunction(() => document.querySelector('.day-raid-clear-count .day-raid-run-label')?.innerText === '클리어 1회')
  check(`${device} 시작: 고른 사람만 차감`, await row.locator('.day-raid-clear-entry').evaluateAll((items) => Object.fromEntries(items.map((item) => [item.firstChild.textContent, item.querySelector('.entries-left-badge').innerText]))), { [NICK]: '4/5', 출발2: '4/5', 출발3: '4/5', 출발4: '4/5', 출발5: '5/5', 대기6: '4/5' })

  // 같은 시간 무스펠 신청을 뺄지 묻는다. (모바일은 홈의 지금 할 일에 뜬다)
  if (isPhone) await press(page.locator('.mobile-tab', { hasText: '홈' }))
  check(`${device} 겹침 정리: 출발하면 같은 시간 다른 신청을 물음`, (await page.locator('.overlap-notice p').innerText()).includes('무스펠 어려움 반숙이상'))
  check(`${device} 다음 레이드 카드: 같은 시간이면 출발한 레이드 먼저`, (await page.locator('.next-raid-card strong').first().innerText()).includes('에라쿠스 유적 1단계'))
  await page.locator('.overlap-notice').screenshot({ path: join(out, `${device}-overlap.png`) })
  const otherSlots = () => page.evaluate((nick) => JSON.parse(localStorage.getItem('raid-calendar-raid-schedules-v1')).find((e) => e.nickname === nick && e.raidName === '무스펠').dayTimeSelection, NICK)
  await press(page.locator('.overlap-notice button', { hasText: '신청 빼기' }))
  await page.waitForFunction(() => !document.querySelector('.overlap-notice'))
  check(`${device} 겹침 정리: 그 시간만 빠지고 다른 시간은 그대로`, await otherSlots().then((s) => [s['수'], s['토']]), [[], ['21:00']])
  await press(page.locator('.toast-action', { hasText: '되돌리기' }).last())
  await page.locator('.overlap-notice').waitFor()
  check(`${device} 겹침 정리: 되돌리기`, await otherSlots().then((s) => s['수']), ['20:00'])
  await press(page.locator('.overlap-notice button', { hasText: '그대로 두기' }))
  check(`${device} 겹침 정리: 그대로 두면 사라짐`, [await page.locator('.overlap-notice').count(), (await otherSlots())['수']], [0, ['20:00']])
  await page.reload()
  await login(page)
  check(`${device} 겹침 정리: 새로고침해도 다시 묻지 않음`, await page.locator('.overlap-notice').count(), 0)
  await context.close()
}

// ---------- PC 배치: 클리어 목록 위치, 빈 시간 줄, 요일 카드 폭 ----------
{
  const erakusRun = { weekStart: '2026-12-23', day: '수', time: '19:00', raidName: '무스펠', difficulty: '보통', mode: '트라이', rallyCalledBy: NICK, rallyCalledAt: THIS_WEEK, gatheredAt: THIS_WEEK, rallyCheckins: ['무스A'], cleared: 'O', clearedBy: '무스A', clearLog: [{ at: THIS_WEEK, by: '무스A', members: ['무스A'] }] }
  const lastWeekRun = { ...erakusRun, weekStart: '2026-12-16', clearLog: [{ at: THIS_WEEK, by: '지난주', members: ['지난주사람'] }] }
  const { page, context } = await open(LOCAL, { schedules: [...crowd, sched('무스A', 1, { 수: ['19:00'] }, { id: 'ma' })], extraStorage: { 'raid-calendar-raid-runs-v1': JSON.stringify([erakusRun, lastWeekRun]) } })
  await login(page)
  await pickTarget(page)
  await pcTab(page, '클리어')
  check('PC 배치: 클리어 목록은 이번 주만', await page.locator('.clear-summary .clear-person-name').allInnerTexts(), ['무스A'])
  await pcTab(page, '인원')
  check('PC 탭: 인원은 신청 인원만', await page.locator('.member-day-summary:visible h3').allInnerTexts(), ['레이드별 신청 인원'])
  await pcTab(page, '파티')
  const heights = await page.locator('[id="calendar-slot-토-22:00"], [id="calendar-slot-토-21:00"]').evaluateAll((cells) => Object.fromEntries(cells.map((cell) => [cell.id, Math.round(cell.getBoundingClientRect().height)])))
  check('PC 배치: 신청 없는 시간 줄은 얇게', heights['calendar-slot-토-22:00'] <= 40)
  check('PC 배치: 신청 있는 시간 줄은 그대로', heights['calendar-slot-토-21:00'] > 100)
  check('PC 배치: 낮시간 보기 버튼 크기', await page.locator('.slot-legend .small-toggle').evaluate((el) => el.getBoundingClientRect().width < 130 && el.getBoundingClientRect().height < 40))
  await pcTab(page, '이번 주')
  check('PC 배치: 급하지 않으면 위쪽은 한 줄', [await page.locator('.summary-strip').count(), await page.locator('.next-raid-card').count(), await page.locator('.summary-strip').evaluate((el) => el.getBoundingClientRect().height <= 52)], [1, 0, true])
  const widths = await page.locator('.day-raid-card').evaluateAll((cards) => cards.map((card) => [card.querySelector('.day-raid-header').innerText.slice(0, 1), Math.round(card.getBoundingClientRect().width), Math.round(card.getBoundingClientRect().top)]))
  const widthOf = (day) => widths.find(([name]) => name === day)[1]
  check('PC 배치: 신청 있는 요일이 더 넓음', widthOf('금') > widthOf('토') + 40)
  check('PC 배치: 요일 카드는 한 줄', new Set(widths.map(([, , y]) => y)).size, 1)
  await page.locator('[id="day-raid-row-금-무스펠 / 보통 / 트라이-21:00"] .day-raid-time-toggle').click()
  check('PC 배치: 요일 카드 안의 인원 수 · 닉네임이 넘치지 않음', await page.locator('.day-raid-card').evaluateAll((cards) => cards.flatMap((card) => {
    const right = card.getBoundingClientRect().right
    return [...card.querySelectorAll('.day-raid-time-tag, .day-raid-member')].filter((el) => el.getBoundingClientRect().right > right).map((el) => el.innerText)
  })), [])
  check('PC 배치: 상단 닉네임이 잘리지 않음', await page.locator('.user-badge-name').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await page.screenshot({ path: join(out, 'pc-layout.png'), fullPage: true })
  await context.close()

  // 모든 요일에 신청이 있어도 한 줄에 들어가고 넘치지 않는다.
  const full = await open(LOCAL, { schedules: Array.from({ length: 12 }, (_, i) => sched(i === 0 ? '일곱글자닉네임' : `꽉찬${i}`, i, { 수: ['22:00'], 목: ['21:00'], 금: ['21:00'], 토: ['21:00'], 일: ['21:00'], 월: ['21:00'], 화: ['21:00'] }, { id: `f${i}` })) })
  await login(full.page)
  const cards = await full.page.locator('.day-raid-card').evaluateAll((list) => list.map((card) => ({
    top: Math.round(card.getBoundingClientRect().top),
    over: [...card.querySelectorAll('.day-raid-time-tag, .join-slot-button, .day-raid-icon-stack')].some((el) => el.getBoundingClientRect().right > card.getBoundingClientRect().right),
  })))
  check('PC 배치: 참여 버튼이 시간 · 아이콘과 겹치지 않음', await full.page.locator('.day-raid-time-head').evaluateAll((heads) => heads.filter((head) => {
    const button = head.querySelector('.join-slot-button')?.getBoundingClientRect()
    return button && [...head.querySelectorAll('.day-raid-time-tag, .slot-warn, .my-slot-badge, .day-raid-icon-stack, .day-raid-toggle-arrow')].some((el) => {
      const rect = el.getBoundingClientRect()
      return rect.width > 0 && rect.right > button.left + 1 && rect.left < button.right && rect.bottom > button.top + 1 && rect.top < button.bottom - 1
    })
  }).length), 0)
  check('PC 배치: 모든 요일에 신청이 있어도 한 줄 · 넘침 없음', [new Set(cards.map((card) => card.top)).size, cards.some((card) => card.over)], [1, false])
  await full.page.locator('.day-raid-summary-panel').screenshot({ path: join(out, 'pc-layout-full-week.png') })
  await full.context.close()
}

// ---------- 모바일 배치: 신청 한 줄 요약, 파티 탭 빈 시간 접기 ----------
{
  const mine = sched(NICK, 0, { 금: ['21:00'] }, { id: 'mine', power: '700~800k' })
  const { page, context } = await open(LOCAL, { schedules: [...crowd, mine], viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  await login(page)
  // 홈: 리셋까지 남은 시간과 내 이번 주 일정. (급하지 않을 때는 다른 탭 위에 요약 줄 · 카드를 띄우지 않는다)
  check('모바일 홈: 리셋 · 내 일정', [(await page.locator('.mobile-home-reset').innerText()).includes('6일 3시간 후'), (await page.locator('.mobile-home .my-week-item').first().innerText()).includes('금 21:00 무스펠 보통')], [true, true])
  await page.locator('.mobile-tab', { hasText: '신청' }).tap()
  check('모바일 배치: 급하지 않으면 신청 화면 위에 요약 줄 · 카드 없음', [await page.locator('.summary-strip').count(), await page.locator('.next-raid-card').count()], [0, 0])
  const firstTime = await page.locator('.mobile-time-button').first().boundingBox()
  const tabbar = await page.locator('.mobile-tabbar').boundingBox()
  check('모바일 배치: 시간 버튼이 첫 화면에', firstTime.y + firstTime.height <= tabbar.y)
  console.log(`INFO 모바일 첫 시간 버튼 y=${Math.round(firstTime.y)} (수정 전 862), 하단 탭 y=${Math.round(tabbar.y)}`)
  await page.screenshot({ path: join(out, 'm-form-compact.png') })
  await page.locator('.mobile-tab', { hasText: '홈' }).tap()
  await page.locator('.mobile-home .my-week-item').first().tap()
  check('모바일 홈: 내 일정을 누르면 이번 주 화면의 그 시간이 펼쳐짐', [await page.locator('.mobile-tab.active span').innerText(), await page.locator('[id="day-raid-row-금-무스펠 / 보통 / 트라이-21:00"]').evaluate((el) => el.classList.contains('expanded'))], ['이번 주', true])

  await page.locator('.mobile-tab', { hasText: '파티' }).tap()
  await page.locator('.mobile-day-tabs[data-section="calendar"] .mobile-day-tab', { hasText: '금' }).tap()
  const visibleTimes = () => page.locator('.calendar-grid .time-label:visible').allInnerTexts()
  check('모바일 파티: 신청 있는 시간만 먼저', await visibleTimes(), ['21:00'])
  const toggle = page.locator('.vacant-times-toggle')
  check('모바일 파티: 빈 시간 더 보기', (await toggle.innerText()).startsWith('빈 시간 7개 더 보기'))
  await page.screenshot({ path: join(out, 'm-party-compact.png') })
  await toggle.tap()
  check('모바일 파티: 펼치면 시간 순서대로 모두', await visibleTimes(), ['17:00', '18:00', '19:00', '20:00', '21:00', '22:00', '23:00', '24:00'])
  await toggle.tap()
  await page.locator('.mobile-day-tabs[data-section="calendar"] .mobile-day-tab', { hasText: '일' }).tap()
  check('모바일 파티: 신청이 없는 요일은 빈 시간을 바로 보여 줌', [(await visibleTimes()).length > 5, await toggle.count()], [true, 0])
  await context.close()
}

// ---------- 남이 클리어를 눌러 내 횟수가 차감되면 안내 (가짜 Supabase) ----------
{
  const toRow = (e) => ({ id: e.id, nickname: e.nickname, raid_name: e.raidName, difficulty: e.difficulty, mode: e.mode, days: e.days, times: e.times, day_time_selection: e.dayTimeSelection, attendance: e.attendance, class_name: e.className, power: e.power, lead_ready: e.leadReady, updated_at: e.updatedAt })
  const rows = [NICK, '원정2'].map((name, i) => toRow(sched(name, i, { 수: ['20:00'] }, { id: `w${i}`, raidName: '에라쿠스 유적', difficulty: '1단계' })))
  const clear = (by) => ({ at: THIS_WEEK, by, members: [NICK, '원정2'] })
  const runRow = { week_start: '2026-12-23', day: '수', time: '20:00', raid_name: '에라쿠스 유적', difficulty: '1단계', mode: '트라이', rally_called_by: NICK, rally_called_at: THIS_WEEK, rally_checkins: [NICK, '원정2'], gathered_at: THIS_WEEK, cleared: 'O', cleared_by: '원정2', clear_log: [clear('원정2')], clear_finished: [] }
  const state = { run: runRow }
  const routes = (context) => context.route(`${FAKE_SUPABASE}/**`, async (route) => {
    const url = route.request().url()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    let body = url.includes('nickname=eq') ? 'null' : '[]'
    if (url.includes('/rpc/member_login')) body = '"ok"'
    else if (url.includes('/rest/v1/raid_schedules')) body = JSON.stringify(rows)
    else if (url.includes('/rest/v1/raid_runs')) body = JSON.stringify([state.run])
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body })
  })
  const { page, context } = await open(REMOTE, { routes, members: [], extraStorage: { 'raid-calendar-login-v1': NICK, 'raid-calendar-saved-password-v1': PW } })
  await page.waitForSelector('.day-raid-clear-count')
  check('차감 안내: 처음 불러온 기록은 알리지 않음', (await toastText(page)).includes('남은 횟수'), false)
  const refocus = async (minutes) => {
    await page.clock.setFixedTime(new Date(new Date(NOW).getTime() + minutes * 60000))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  }
  state.run = { ...runRow, clear_log: [clear('원정2'), clear('원정2')] }
  await refocus(1)
  await page.waitForFunction(() => [...document.querySelectorAll('.toast-message')].some((t) => t.innerText.includes('남은 횟수')), null, { timeout: 4000 }).catch(() => {})
  check('차감 안내: 남이 누르면 내 남은 횟수 안내', (await toastText(page)).includes(`에라쿠스 유적 클리어 2회! ${NICK} 남은 횟수 3/5`))
  await context.close()
}

// ---------- 오류 문구: 인터넷이 끊기면 서버 원문 대신 한국어 안내 + 다시 시도 (가짜 Supabase) ----------
{
  const toRow = (e) => ({ id: e.id, nickname: e.nickname, raid_name: e.raidName, difficulty: e.difficulty, mode: e.mode, days: e.days, times: e.times, day_time_selection: e.dayTimeSelection, attendance: e.attendance, class_name: e.className, power: e.power, lead_ready: e.leadReady, updated_at: e.updatedAt })
  const rows = [NICK, '원정2'].map((name, i) => toRow(sched(name, i, { 수: ['20:00'] }, { id: `n${i}`, raidName: '에라쿠스 유적', difficulty: '1단계' })))
  const runRow = { week_start: '2026-12-23', day: '수', time: '20:00', raid_name: '에라쿠스 유적', difficulty: '1단계', mode: '트라이', rally_called_by: NICK, rally_called_at: THIS_WEEK, rally_checkins: [NICK, '원정2'], gathered_at: THIS_WEEK, cleared: null, cleared_by: null, clear_log: [], clear_finished: [], clear_dropped: [] }
  const cleared = { ...runRow, cleared: 'O', cleared_by: NICK, clear_log: [{ at: THIS_WEEK, by: NICK, members: [NICK, '원정2'] }] }
  const requests = []
  const routes = (context) => context.route(`${FAKE_SUPABASE}/**`, async (route) => {
    const url = route.request().url()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    let body = url.includes('nickname=eq') ? 'null' : '[]'
    if (url.includes('/rpc/member_login')) body = '"ok"'
    else if (url.includes('/rpc/member_raid_clear_count')) {
      requests.push(route.request().postDataJSON())
      // 처음 한 번은 인터넷이 끊긴 것처럼 실패시킨다.
      if (requests.length === 1) return route.abort('internetdisconnected')
      body = JSON.stringify({ run: cleared, notified: true, dropped: [] })
    } else if (url.includes('/rest/v1/raid_schedules')) body = JSON.stringify(rows)
    else if (url.includes('/rest/v1/raid_runs')) body = JSON.stringify([runRow])
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body })
  })
  const { page, context } = await open(REMOTE, { routes, members: [], extraStorage: { 'raid-calendar-login-v1': NICK, 'raid-calendar-saved-password-v1': PW } })
  const addButton = page.locator('[aria-label="20:00 클리어 1회 추가"]:visible').first()
  await addButton.waitFor()
  await addButton.click()
  const failToast = page.locator('.toast', { hasText: '클리어를 저장하지 못했어요' })
  await failToast.waitFor({ timeout: 4000 })
  const failText = await failToast.innerText()
  check('오류 문구: 인터넷이 끊겼다고 한국어로 안내', failText.includes('인터넷 연결이 끊긴 것 같아요'))
  check('오류 문구: 서버 영어 원문은 보이지 않음', /fetch|error|TypeError/i.test(failText), false)
  await page.waitForTimeout(500)
  await failToast.screenshot({ path: join(out, 'pc-error-retry.png') })
  await failToast.locator('.toast-action', { hasText: '다시 시도' }).click()
  for (let tries = 0; tries < 30 && requests.length < 2; tries += 1) await page.waitForTimeout(100)
  check('오류 문구: 다시 시도는 같은 요청을 한 번 더 (화면에 보인 횟수 그대로)', requests.map((request) => [request.p_action, request.p_expected_count]), [['add', 0], ['add', 0]])
  await context.close()
}

// ---------- 에라쿠스: 클리어로 0/5가 되면 그 시간대와 남은 신청이 일정표에서 빠짐 (가짜 Supabase, PC · 모바일) ----------
for (const device of ['pc', 'mobile']) {
  const isPhone = device === 'mobile'
  const toRow = (e) => ({ id: e.id, nickname: e.nickname, raid_name: e.raidName, difficulty: e.difficulty, mode: e.mode, days: e.days, times: e.times, day_time_selection: e.dayTimeSelection, attendance: e.attendance, class_name: e.className, power: e.power, lead_ready: e.leadReady, updated_at: e.updatedAt })
  const mine = toRow(sched(NICK, 0, { 수: ['20:00'], 목: ['21:00'] }, { id: 'x0', raidName: '에라쿠스 유적', difficulty: '1단계' }))
  const other = toRow(sched('원정2', 1, { 수: ['20:00'] }, { id: 'x1', raidName: '에라쿠스 유적', difficulty: '1단계' }))
  const runRow = { week_start: '2026-12-23', day: '수', time: '20:00', raid_name: '에라쿠스 유적', difficulty: '1단계', mode: '트라이', rally_called_by: NICK, rally_called_at: THIS_WEEK, rally_checkins: [NICK, '원정2'], gathered_at: THIS_WEEK, cleared: null, cleared_by: null, clear_log: [], clear_finished: [], clear_dropped: [] }
  const cleared = { ...runRow, cleared: 'O', cleared_by: NICK, clear_log: [{ at: THIS_WEEK, by: NICK, members: [NICK, '원정2'] }], clear_finished: [NICK], clear_dropped: [NICK] }
  const requests = []
  const routes = (context) => context.route(`${FAKE_SUPABASE}/**`, async (route) => {
    const url = route.request().url()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    let body = url.includes('nickname=eq') ? 'null' : '[]'
    if (url.includes('/rpc/member_login')) body = '"ok"'
    else if (url.includes('/rpc/member_raid_clear_count')) {
      requests.push(route.request().postDataJSON())
      body = JSON.stringify({ run: cleared, notified: true, dropped: [NICK] })
    } else if (url.includes('/rest/v1/raid_entry_adjustments')) body = JSON.stringify([{ week_start: '2026-12-23', nickname: NICK, raid_name: '에라쿠스 유적', adjustment: 4 }])
    else if (url.includes('/rest/v1/raid_schedules')) body = JSON.stringify([mine, other])
    else if (url.includes('/rest/v1/raid_runs')) body = JSON.stringify([runRow])
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body })
  })
  const { page, context } = await open(REMOTE, {
    routes,
    members: [],
    extraStorage: { 'raid-calendar-login-v1': NICK, 'raid-calendar-saved-password-v1': PW },
    ...(isPhone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {}),
  })
  const press = (locator) => (isPhone ? locator.tap() : locator.click())
  // 모바일은 신청이 있으면 홈에서 시작하므로 이번 주 탭으로 간다.
  if (isPhone) {
    await page.waitForSelector('.app-shell')
    await press(page.locator('.mobile-tab', { hasText: '이번 주' }))
  }
  const addButton = page.locator('[aria-label="20:00 클리어 1회 추가"]:visible').first()
  await addButton.waitFor()
  await page.screenshot({ path: join(out, `${device}-drop-before.png`) })
  await press(addButton)
  await page.screenshot({ path: join(out, `${device}-drop-confirm.png`) })
  check(`${device} 0/5 정리: 확인 팝업에 신청이 빠진다고 안내`, (await page.locator('.save-confirm-modal').innerText()).includes('이 시간대와 아직 시작하지 않은 에라쿠스 유적 신청은 일정표에서 자동으로 빠져요'))
  await press(page.locator('.save-confirm-modal .primary-button'))
  await page.waitForFunction(() => [...document.querySelectorAll('.toast-message')].some((t) => t.innerText.includes('일정표에서 뺐어요') || t.innerText.includes('신청 정리')), null, { timeout: 4000 }).catch(() => {})
  check(`${device} 0/5 정리: 클리어 요청은 한 번`, requests.map((request) => request.p_action), ['add'])
  await page.screenshot({ path: join(out, `${device}-drop-after.png`) })
  check(`${device} 0/5 정리: 알림에 신청을 뺐다고 안내`, (await toastText(page)).includes(isPhone ? '다 쓴 사람 신청 정리' : `${NICK}님은 이번 주 횟수를 다 써서 에라쿠스 유적 신청을 일정표에서 뺐어요`))
  check(`${device} 0/5 정리: 내 에라쿠스 신청이 목록에서 빠짐`, await page.locator('.saved-schedule-tag', { hasText: '에라쿠스' }).count(), 0)
  check(`${device} 0/5 정리: 신청이 빠져도 출발했으니 클리어 버튼은 그대로`, [await addButton.count(), await addButton.isDisabled()], [1, false])
  await context.close()
}

// ---------- 에라쿠스: 다른 사람이 먼저 클리어를 누른 경우 (가짜 Supabase) ----------
{
  const toRow = (e) => ({ id: e.id, nickname: e.nickname, raid_name: e.raidName, difficulty: e.difficulty, mode: e.mode, days: e.days, times: e.times, day_time_selection: e.dayTimeSelection, attendance: e.attendance, class_name: e.className, power: e.power, lead_ready: e.leadReady, updated_at: e.updatedAt })
  const rows = [NICK, '원정2'].map((name, i) => toRow(sched(name, i, { 수: ['20:00'] }, { id: `r${i}`, raidName: '에라쿠스 유적', difficulty: '1단계' })))
  const runRow = { week_start: '2026-12-23', day: '수', time: '20:00', raid_name: '에라쿠스 유적', difficulty: '1단계', mode: '트라이', rally_called_by: NICK, rally_called_at: THIS_WEEK, rally_checkins: [NICK, '원정2'], gathered_at: THIS_WEEK, cleared: null, cleared_by: null, clear_log: [], clear_finished: [] }
  const oneClear = { ...runRow, cleared: 'O', cleared_by: '원정2', clear_log: [{ at: THIS_WEEK, by: '원정2', members: [NICK, '원정2'] }] }
  const requests = []
  const routes = (context) => context.route(`${FAKE_SUPABASE}/**`, async (route) => {
    const url = route.request().url()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    let body = url.includes('nickname=eq') ? 'null' : '[]'
    if (url.includes('/rpc/member_login')) body = '"ok"'
    else if (url.includes('/rpc/member_raid_clear_count')) {
      requests.push(route.request().postDataJSON())
      body = JSON.stringify(requests.length === 1
        ? { error: 'clear_changed', run: oneClear }
        : { run: { ...oneClear, clear_log: [...oneClear.clear_log, { at: THIS_WEEK, by: NICK, members: [NICK, '원정2'] }] }, notified: false })
    } else if (url.includes('/rest/v1/raid_schedules')) body = JSON.stringify(rows)
    else if (url.includes('/rest/v1/raid_runs')) body = JSON.stringify([runRow])
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body })
  })
  const { page, context } = await open(REMOTE, { routes, members: [], extraStorage: { 'raid-calendar-login-v1': NICK, 'raid-calendar-saved-password-v1': PW } })
  await page.waitForSelector('[aria-label="20:00 클리어 1회 추가"]')
  const waitLabel = (text) => page.waitForFunction((value) => document.querySelector('.day-raid-clear-count .day-raid-run-label')?.innerText === value, text)
  await page.locator('[aria-label="20:00 클리어 1회 추가"]').click()
  await waitLabel('클리어 1회')
  check('동시 클리어: 먼저 누른 사람 것으로 맞추고 안내', (await toastText(page)).includes('다른 사람이 클리어 횟수를 바꿨어요'))
  await page.locator('[aria-label="20:00 클리어 1회 추가"]').click()
  await waitLabel('클리어 2회')
  check('동시 클리어: 화면의 횟수를 함께 보냄', requests.map((request) => [request.p_action, request.p_expected_count]), [['add', 0], ['add', 1]])
  check('동시 클리어: 남은 횟수', await page.locator('.day-raid-clear-entry .entries-left-badge').allInnerTexts(), ['3/5', '3/5'])
  await context.close()
}

// ---------- 같은 시간에 다른 레이드 함께 신청 ----------
{
  // 금 20:00에 무스펠 어려움 반숙이상(10인 × 2공대, 21명)과 에라쿠스 1단계(5인 × 2파티, 11명). 같은 사람 11명이 양쪽에 있다.
  const muspel = Array.from({ length: 21 }, (_, i) => sched(`겹침${i + 1}`, i, { 금: ['20:00'] }, {
    id: `dm${i}`, difficulty: '어려움', mode: '반숙이상',
    slotSignedAt: { '금|20:00': `2026-12-23T10:${String(i).padStart(2, '0')}:00+09:00` },
  }))
  const erakus = Array.from({ length: 11 }, (_, i) => sched(`겹침${i + 1}`, i, { 금: ['20:00'] }, {
    id: `de${i}`, raidName: '에라쿠스 유적', difficulty: '1단계', mode: '트라이',
    slotSignedAt: { '금|20:00': `2026-12-23T11:${String(i).padStart(2, '0')}:00+09:00` },
  }))
  const { page, context } = await open(LOCAL, { schedules: [...muspel, ...erakus] })
  await login(page)
  const slot = page.locator('[id="calendar-slot-금-20:00"]')
  const names = () => slot.locator('.party-column .member-name-wrap > span:first-child').allInnerTexts().then((list) => list.sort())

  // 무스펠: 10인 A/B 두 파티 × 2공대, 21번째는 대기
  await pcTab(page, '파티')
  await pickTarget(page, '무스펠', '어려움', '반숙이상')
  check('겹침: 무스펠은 10명 × 2공대 정원', await slot.locator('.slot-count').innerText(), '20/20 · 대기 1')
  check('겹침: 무스펠은 공대마다 A/B 5명씩', await slot.locator('.party-column').evaluateAll((cols) => cols.map((c) => c.querySelectorAll('.time-member-pill').length)), [5, 5, 5, 5])
  check('겹침: 무스펠 대기', await slot.locator('.party-waiting').innerText(), '대기 1명: 겹침21')
  await slot.scrollIntoViewIfNeeded()
  await slot.screenshot({ path: join(out, 'pc-same-time-muspel.png') })

  // 신청 저장 → 같은 시간 에라쿠스도 이어서 저장
  await page.locator('[aria-label="금요일 20:00"]').click()
  await page.locator('.member-actions .primary-button').click()
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((el) => el.innerText.includes('저장했어요')))
  await pickTarget(page, '에라쿠스 유적', '1단계', '트라이')
  check('겹침: 에라쿠스는 5명 × 2파티 정원', await slot.locator('.slot-count').innerText(), '10/10 · 대기 1')
  check('겹침: 에라쿠스는 파티마다 한 줄 5명', [await slot.locator('.party-column').count(), await names()], [2, Array.from({ length: 10 }, (_, i) => `겹침${i + 1}`).sort()])
  check('겹침: 에라쿠스 대기', await slot.locator('.party-waiting').innerText(), '대기 1명: 겹침11')
  await slot.screenshot({ path: join(out, 'pc-same-time-erakus.png') })
  check('겹침: 다른 레이드 신청이 있어도 바로 신청 버튼', await slot.locator('.join-slot-button').innerText(), '+ 대기 신청')
  const cell = page.locator('[aria-label="금요일 20:00"]')
  check('겹침: 시간표 칸에 점', (await cell.getAttribute('class')).includes('has-other-raid'))
  await page.locator('#schedule-day-field').screenshot({ path: join(out, 'pc-same-time-form.png') })
  await slot.locator('.join-slot-button').click()
  await page.waitForFunction(() => [...document.querySelectorAll('.toast-message')].some((t) => t.innerText.includes('신청했어요')))
  const saved = await page.evaluate((nick) => JSON.parse(localStorage.getItem('raid-calendar-raid-schedules-v1'))
    .filter((e) => e.nickname === nick && e.dayTimeSelection['금'].includes('20:00'))
    .map((e) => `${e.raidName} ${e.difficulty} ${e.mode}`).sort(), NICK)
  check('겹침: 같은 시간 두 레이드 모두 저장', saved, ['무스펠 어려움 반숙이상', '에라쿠스 유적 1단계 트라이'])
  check('겹침: 신청한 레이드에는 버튼 없음', await slot.locator('.join-slot-button').count(), 0)

  // 요일별 현황 · 내 다음 레이드
  const dayCount = (key) => page.locator(`[id="day-raid-row-금-${key}-20:00"] .day-raid-time-count`).innerText()
  check('겹침: 요일별 현황도 레이드별 정원', [await dayCount('무스펠 / 어려움 / 반숙이상'), await dayCount('에라쿠스 유적 / 1단계 / 트라이')], ['20/20 · 대기 2', '10/10 · 대기 2'])
  await pcTab(page, '이번 주')
  const card = await page.locator('.summary-strip').innerText()
  check('겹침: 내 다음 레이드에 둘 다', [card.includes('무스펠 어려움'), card.includes('에라쿠스 유적 1단계')], [true, true])
  await page.locator('.day-raid-summary-panel').screenshot({ path: join(out, 'pc-same-time-day.png') })
  await context.close()
}

// ---------- 본캐 · 부캐의 같은 레이드 같은 시간은 계속 막음 (가짜 Supabase) ----------
{
  const alt = '테스트부캐'
  const toRow = (e) => ({ id: e.id, nickname: e.nickname, raid_name: e.raidName, difficulty: e.difficulty, mode: e.mode, days: e.days, times: e.times, day_time_selection: e.dayTimeSelection, attendance: e.attendance, class_name: e.className, power: e.power, lead_ready: e.leadReady, updated_at: e.updatedAt })
  const rows = [toRow(sched(alt, 1, { 토: ['21:00'] }, { id: 'alt-row' }))]
  const routes = (context) => context.route(`${FAKE_SUPABASE}/**`, async (route) => {
    const url = route.request().url()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const body = url.includes('/rpc/member_login') ? '"ok"'
      : url.includes('/rest/v1/raid_schedules') ? JSON.stringify(rows)
        : url.includes('member_alts') ? JSON.stringify([{ alt_nickname: alt, owner_nickname: NICK }])
          : url.includes('nickname=eq') ? 'null' : '[]'
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body })
  })
  const { page, context } = await open(REMOTE, { routes, members: [], extraStorage: { 'raid-calendar-login-v1': NICK, 'raid-calendar-saved-password-v1': PW } })
  await page.waitForSelector('.app-shell')
  await pcTab(page, '파티')
  await page.waitForSelector('[id="calendar-slot-토-21:00"] .time-member-pill')
  await pickTarget(page)
  const cell = page.locator('[aria-label="토요일 21:00"]')
  await cell.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await cell.click({ force: true })
  check('#14 부캐가 같은 레이드로 신청한 시간은 막고 이유 표시', [
    await cell.getAttribute('aria-pressed'),
    (await toastText(page)).includes('다른 캐릭터로 이미 신청한 시간'),
  ], ['false', true])
  check('부캐가 같은 레이드로 신청한 칸에는 바로 신청 버튼 없음', await page.locator('[id="calendar-slot-토-21:00"] .join-slot-button').count(), 0)
  await pickTarget(page, '무스펠', '어려움', '트라이')
  await cell.click({ force: true })
  check('부캐와 다른 레이드면 같은 시간도 고를 수 있음', await cell.getAttribute('aria-pressed'), 'true')
  await context.close()
}

// ---------- 오픈 전 미리 신청 (루드라 챌린지, 12/2 오픈 · 전투력 1.2M 이상) ----------
{
  // 2026-11-30(월) 20:30: 오픈 전 주. 수~일은 이번 주에 이미 지난 시간이라 오픈하는 주의 시간으로 받는다.
  // 다른 사람이 토 21:00에 미리 신청해 둔 상태로 시작한다.
  const otherRudra = sched('먼저신청', 0, { 토: ['21:00'] }, {
    raidName: '루드라 챌린지', difficulty: '일반', power: '1300M', updatedAt: '2026-11-30T10:00:00+09:00',
    slotSignedAt: { '토|21:00': '2026-11-30T10:00:00+09:00' },
  })
  const { page, context } = await open(LOCAL, { now: '2026-11-30T20:30:00+09:00', schedules: [otherRudra] })
  await login(page)
  const rudraChip = page.locator('[aria-label="레이드"] button', { hasText: '루드라 챌린지' })
  check('미리 신청: 버튼에 오픈 날짜', (await rudraChip.innerText()).includes('12/2 오픈'))
  await rudraChip.click()
  check('미리 신청: 고르면 확인 팝업', [
    await page.locator('.pre-open-confirm-modal p').innerText(),
    await page.locator('[aria-label="레이드"] .chip.active').count(),
  ], ['루드라 챌린지는 12/2일 부터 시작됩니다.\n그럼에도 신청하시겠습니까?', 0])
  await page.locator('.pre-open-confirm-modal').screenshot({ path: join(out, 'pc-preopen-confirm.png') })
  await page.locator('.pre-open-confirm-modal button', { hasText: '취소' }).click()
  check('미리 신청: 취소하면 고르지 않음', [await page.locator('.pre-open-confirm-modal').count(), await page.locator('[aria-label="레이드"] .chip.active').count()], [0, 0])
  await rudraChip.click()
  await page.locator('.pre-open-confirm-modal button', { hasText: '신청하기' }).click()
  check('미리 신청: 신청하기를 누르면 고르고 난이도는 바로 채움', [
    await page.locator('[aria-label="레이드"] .chip.active').count(),
    await page.locator('[aria-label="난이도"] button').allInnerTexts(),
    await page.locator('[aria-label="난이도"] button.active').count(),
  ], [1, ['일반'], 1])
  check('미리 신청: 입장 조건과 모자란 전투력 안내', [
    await page.locator('.raid-requirement').innerText(),
    (await page.locator('.raid-requirement').getAttribute('class')).includes('is-warn'),
  ], ['입장 조건: 전투력 1.2M 이상 · 지금 전투력(700~800k)으로는 신청할 수 없어요', true])
  await page.locator('[aria-label="공략 방식"] button', { hasText: '트라이' }).click()
  const wed = page.locator('[aria-label="수요일 20:00"]')
  const mon = page.locator('[aria-label="월요일 22:00"]')
  check('미리 신청: 지난 수요일은 고를 수 있고 월요일은 막음', [
    (await wed.getAttribute('class')).includes('is-blocked'),
    (await mon.getAttribute('class')).includes('is-blocked'),
  ], [false, true])
  await mon.click({ force: true })
  check('미리 신청: 월 · 화를 누르면 이유 알림', (await toastText(page)).includes('수~일 시간만 미리 신청'))
  await wed.click()
  check('미리 신청: 수요일 고름', await wed.getAttribute('aria-pressed'), 'true')
  await page.locator('#schedule-day-field').screenshot({ path: join(out, 'pc-preopen-form.png') })
  await page.locator('.member-actions .primary-button').click()
  check('미리 신청: 전투력이 모자라면 저장 막음', (await toastText(page)).includes('전투력 1.2M 이상만 신청할 수 있어요'))
  check('미리 신청: 막히면 저장 안 됨', await page.evaluate((nick) => JSON.parse(localStorage.getItem('raid-calendar-raid-schedules-v1')).filter((e) => e.raidName === '루드라 챌린지' && e.nickname === nick).length, NICK), 0)
  await page.locator('.character-summary button').click()
  await page.fill('#power', '1250')
  await page.locator('#power').blur()
  check('미리 신청: 전투력을 올리면 경고 사라짐', (await page.locator('.raid-requirement').getAttribute('class')).includes('is-warn'), false)
  await page.locator('.member-actions .primary-button').click()
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((el) => el.innerText.includes('저장했어요')))
  const savedRudra = await page.evaluate((nick) => JSON.parse(localStorage.getItem('raid-calendar-raid-schedules-v1')).filter((e) => e.raidName === '루드라 챌린지' && e.nickname === nick), NICK)
  check('미리 신청: 수요일 20시로 저장', savedRudra.map((e) => [e.difficulty, e.mode, e.dayTimeSelection['수'], e.power]), [['일반', '트라이', ['20:00'], '1250M']])
  check('미리 신청: 저장된 신청이 이번 주 일정에 다음 레이드로 뜨지 않음', (await page.locator('.summary-strip').innerText()).includes('루드라'), false)

  // 요일별 현황: 이번 주 칸에는 없고, 다음 주 파티 표로 가는 바로가기만 있다.
  await pcTab(page, '이번 주')
  check('미리 신청: 요일별 현황 지난 요일에 루드라 없음', await page.locator('.day-raid-summary-grid').innerText().then((text) => text.includes('루드라')), false)
  check('미리 신청: 요일별 현황에 바로가기', (await page.locator('.pre-open-shortcut').innerText()).replace(/\s+/g, ' '), '루드라 챌린지 미리 신청 2명 12/2 오픈 · 다음 주 파티 보기 ›')
  await page.locator('[aria-label="레이드"] button', { hasText: '무스펠' }).click()
  await page.locator('.raid-tab', { hasText: '무스펠 보통' }).click()
  await page.locator('.pre-open-shortcut').click()

  // 파티 표: 루드라 탭은 다음 주(12/2 ~ 12/8) 날짜, 수~일은 바로 신청, 월 · 화는 막음
  check('미리 신청: 바로가기를 누르면 루드라 탭', (await page.locator('.raid-tab.active').innerText()).startsWith('루드라 챌린지'))
  check('미리 신청: 파티 표는 다음 주 날짜', [
    await page.locator('.calendar-grid .day-header strong').allInnerTexts(),
    await page.locator('.calendar-grid .day-header.is-today').count(),
    (await page.locator('.pre-open-party-hint').innerText()).includes('다음 주(12/2 ~ 12/8)'),
  ], [['2일', '3일', '4일', '5일', '6일', '7일', '8일'], 0, true])
  const satSlot = page.locator('[id="calendar-slot-토-21:00"]')
  check('미리 신청: 지난 토요일 칸도 흐리지 않고 바로 신청 버튼', [(await satSlot.getAttribute('class')).includes('is-past'), await satSlot.locator('.join-slot-button').count()], [false, 1])
  check('미리 신청: 월요일 칸은 막음', (await page.locator('[id="calendar-slot-월-21:00"]').getAttribute('class')).includes('is-past'))
  check('미리 신청: 미리 신청 칸은 배치 버튼 없음', await page.locator('[id="calendar-slot-토-21:00"] .slot-arrange-button').count(), 0)
  await page.locator('.calendar-grid').screenshot({ path: join(out, 'pc-preopen-party.png') })
  await satSlot.locator('.join-slot-button').click()
  check('미리 신청: 바로 신청도 확인 팝업', await page.locator('.pre-open-confirm-modal p').innerText(), '루드라 챌린지는 12/2일 부터 시작됩니다.\n그럼에도 신청하시겠습니까?')
  await page.locator('.pre-open-confirm-modal button', { hasText: '신청하기' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('.toast-message')].some((t) => t.innerText.includes('신청했어요')))
  check('미리 신청: 바로 신청하면 토 21:00 추가', await page.evaluate((nick) => JSON.parse(localStorage.getItem('raid-calendar-raid-schedules-v1'))
    .find((e) => e.nickname === nick && e.raidName === '루드라 챌린지').dayTimeSelection['토'], NICK), ['21:00'])
  await context.close()
}

// ---------- 설원 · 무스펠: 클리어(O)하면 클리어한 사람의 같은 난이도 남은 신청이 빠짐 ----------
{
  // 수 20:00 설원 보통 트라이: 나 · 설원B는 준비 완료(출발), 설원C는 준비 안 함. 지금(수 20:30) 전원 준비까지 끝난 상태.
  const SN = { raidName: '비탄의 설원', difficulty: '보통', mode: '트라이' }
  const mine = sched(NICK, 0, { 수: ['20:00'], 금: ['21:00'] }, { ...SN, id: 'sn-me', slotSignedAt: { '수|20:00': '2026-12-23T10:00:00+09:00' } })
  const mineHalf = sched(NICK, 0, { 토: ['20:00'] }, { ...SN, id: 'sn-me-half', mode: '반숙이상' })
  const mineHard = sched(NICK, 0, { 토: ['21:00'] }, { ...SN, id: 'sn-me-hard', difficulty: '어려움' })
  const partner = sched('설원B', 1, { 수: ['20:00'], 금: ['21:00'] }, { ...SN, id: 'sn-b', slotSignedAt: { '수|20:00': '2026-12-23T10:01:00+09:00' } })
  const stayed = sched('설원C', 2, { 수: ['20:00'], 금: ['21:00'] }, { ...SN, id: 'sn-c', slotSignedAt: { '수|20:00': '2026-12-23T10:02:00+09:00' } })
  const run = { weekStart: '2026-12-23', day: '수', time: '20:00', ...SN, rallyCalledBy: NICK, rallyCalledAt: THIS_WEEK, rallyCheckins: [NICK, '설원B'], gatheredAt: THIS_WEEK, cleared: null, clearedBy: null }
  const { page, context } = await open(LOCAL, {
    schedules: [mine, mineHalf, mineHard, partner, stayed],
    extraStorage: { 'raid-calendar-raid-runs-v1': JSON.stringify([run]) },
  })
  await login(page)
  const row = page.locator('[id="day-raid-row-수-비탄의 설원 / 보통 / 트라이-20:00"]')
  await row.locator('[aria-label="20:00 클리어 O"]').click()
  check('설원 클리어: 확인 팝업에 신청이 빠진다는 안내', (await page.locator('.save-confirm-modal p').innerText()).includes('아직 시작하지 않은 비탄의 설원 보통 신청은 일정표에서 자동으로 빠져요'))
  await page.locator('.save-confirm-modal .primary-button').click()
  await page.waitForFunction(() => [...document.querySelectorAll('.toast-message')].some((t) => t.innerText.includes('일정표에서 뺐어요')))
  check('설원 클리어: 빠진 사람 알림', (await toastText(page)).includes(`${NICK}, 설원B님의 남은 비탄의 설원 보통 신청을 일정표에서 뺐어요.`))
  const saved = await page.evaluate(() => Object.fromEntries(JSON.parse(localStorage.getItem('raid-calendar-raid-schedules-v1'))
    .map((e) => [`${e.nickname} ${e.difficulty} ${e.mode}`, Object.fromEntries(Object.entries(e.dayTimeSelection).filter(([, times]) => times.length))])))
  check('설원 클리어: 클리어한 시간대만 남고 금요일 신청은 빠짐 (나 · 설원B)', [saved[`${NICK} 보통 트라이`], saved['설원B 보통 트라이']], [{ 수: ['20:00'] }, { 수: ['20:00'] }])
  check('설원 클리어: 같은 난이도 다른 공략 방식(반숙이상)도 빠짐', saved[`${NICK} 보통 반숙이상`] ?? null, null)
  check('설원 클리어: 다른 난이도(어려움)는 그대로', saved[`${NICK} 어려움 트라이`], { 토: ['21:00'] })
  check('설원 클리어: 준비 안 한(출발 안 한) 설원C는 그대로', saved['설원C 보통 트라이'], { 수: ['20:00'], 금: ['21:00'] })
  check('설원 클리어: 클리어한 시간대 줄은 그대로 보임', await row.count(), 1)
  await context.close()
}

// ---------- 참여 확정 · 일정 변경 ----------
{
  // 2026-12-04(금) 15:00
  //   일 21:00 · 22:00: 금 13:00 ~ 금 24:00(토 00:00) 확정을 받는 중
  //   월 21:00: 토 13:00부터라 아직 전
  //   금 21:00: 수 13:00 ~ 목 24:00이라 이미 마감 (시작 전이라 일정 변경은 가능)
  const WEEK = '2026-12-02T10:00:00+09:00'
  const mine = sched(NICK, 0, { 금: ['21:00'], 일: ['21:00', '22:00'], 월: ['21:00'] }, { id: 'cf-me', updatedAt: WEEK, slotSignedAt: { '일|21:00': '2026-12-02T10:00:00+09:00' } })
  const others = ['확정A', '확정B', '미확정C'].map((name, i) => sched(name, i + 1, { 일: ['21:00'] }, {
    id: `cf-${i}`, updatedAt: WEEK, slotSignedAt: { '일|21:00': `2026-12-02T10:0${i + 1}:00+09:00` },
  }))
  const slotOf = (nickname, day, status) => ({ weekStart: '2026-12-02', day, time: '21:00', raidName: '무스펠', difficulty: '보통', mode: '트라이', nickname, status })
  const statuses = [slotOf('확정A', '일', 'confirmed'), slotOf('확정B', '일', 'confirmed'), slotOf('변경D', '일', 'changed')]
  // 예전 버전이 남긴 위반 기록(noShows · lateChange)이 저장돼 있어도 화면에는 나오지 않아야 한다. (일정 위반은 없앴다)
  const thuRun = { weekStart: '2026-12-02', day: '목', time: '21:00', raidName: '무스펠', difficulty: '보통', mode: '트라이', party: 1, rallyCalledBy: '확정A', rallyCalledAt: WEEK, rallyCheckins: ['확정A'], gatheredAt: WEEK, cleared: null, clearedBy: null, noShows: ['미확정C'] }
  const { page, context } = await open(LOCAL, {
    now: '2026-12-04T15:00:00+09:00',
    schedules: [mine, ...others],
    extraStorage: { 'raid-calendar-slot-status-v1': JSON.stringify(statuses), 'raid-calendar-raid-runs-v1': JSON.stringify([thuRun]) },
  })
  await login(page)
  const pendingItems = () => page.locator('.confirm-needed-item .confirm-needed-slot').allInnerTexts().then((list) => list.map((text) => text.replace(/\s+/g, ' ')))
  check('확정: 받는 중인 내 시간대만 위에 (월요일은 아직, 금요일은 마감)', await pendingItems(), ['일 21:00 무스펠 보통 · 트라이 · 금 24:00까지', '일 22:00 무스펠 보통 · 트라이 · 금 24:00까지'])
  check('내 파티 일정 변경 알림: 같은 시간대의 다른 사람 변경', (await page.locator('.party-change-item .party-change-slot').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ')), ['일 21:00 무스펠 보통 · 트라이 · 변경D님 일정 변경 · 지금 4/10'])
  await page.locator('.party-change-notice').screenshot({ path: join(out, 'pc-party-change.png') })
  await page.locator('.party-change-item button', { hasText: '확인' }).click()
  check('내 파티 일정 변경 알림: 확인하면 사라지고 기억', [await page.locator('.party-change-notice').count(), await page.evaluate(() => JSON.parse(localStorage.getItem('raid-calendar-change-seen-v1')).length)], [0, 1])
  const sunRow = page.locator('[id="day-raid-row-일-무스펠 / 보통 / 트라이-21:00"]')
  check('확정: 시간 줄에 확정 인원', await sunRow.locator('.slot-confirm-count').innerText(), '참여 확정 2/4')
  check('확정: 내 시간 줄에 확정 버튼과 마감 시각', [await sunRow.locator('.slot-confirm-state').innerText(), await sunRow.locator('.slot-confirm-bar button').allInnerTexts()], ['참여 확정 필요 · 금 24:00까지', ['참여 확정', '일정 변경']])
  check('확정: 일정 변경한 사람 줄', (await sunRow.locator('.slot-changed').innerText()).replace(/\s+/g, ' '), '일정 변경 1명 변경D')
  const friRow = page.locator('[id="day-raid-row-금-무스펠 / 보통 / 트라이-21:00"]')
  check('마감 뒤: 미확정 표시와 일정 변경 버튼만', [await friRow.locator('.slot-confirm-state').innerText(), await friRow.locator('.slot-confirm-bar button').allInnerTexts()], ['미확정 · 확정 마감', ['일정 변경']])
  await sunRow.locator('.day-raid-time-toggle').click()
  check('확정: 펼친 명단에 확정 · 미확정', await sunRow.locator('.day-raid-member .confirm-tag').allInnerTexts(), ['미확정', '확정', '확정', '미확정'])
  await pcTab(page, '파티')
  await pickTarget(page)
  const sunCell = page.locator('[id="calendar-slot-일-21:00"]')
  check('확정: 파티 표 이름에 ✓ (확정 2명), 나머지는 미확정', [await sunCell.locator('.time-member-pill.is-confirmed').count(), await sunCell.locator('.time-member-pill.is-unconfirmed').count()], [2, 2])
  check('확정: 파티 표 칸에도 확정 인원 · 일정 변경 줄', [await sunCell.locator('.slot-confirm-count').innerText(), (await sunCell.locator('.slot-changed').innerText()).includes('변경D')], ['참여 확정 2/4', true])
  check('확정: 아직 받기 전인 월요일 칸은 표시 없음', await page.locator('[id="calendar-slot-월-21:00"] .slot-confirm-count').count(), 0)
  await page.locator('.confirm-needed').screenshot({ path: join(out, 'pc-confirm-needed.png') })
  await sunCell.screenshot({ path: join(out, 'pc-confirm-cell.png') })

  await page.locator('.confirm-needed-item', { hasText: '일 21:00' }).locator('button', { hasText: '참여 확정' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('.toast-message')].some((t) => t.innerText.includes('참여를 확정했어요')))
  check('확정: 누르면 위 목록에서 빠지고 3/4', [(await pendingItems()).length, await sunCell.locator('.slot-confirm-count').innerText()], [1, '참여 확정 3/4'])
  check('확정: 이 브라우저에 저장', await page.evaluate((nick) => JSON.parse(localStorage.getItem('raid-calendar-slot-status-v1')).some((s) => s.nickname === nick && s.day === '일' && s.status === 'confirmed'), NICK), true)

  await page.locator('.confirm-needed-item', { hasText: '일 22:00' }).locator('button', { hasText: '일정 변경' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('.toast-message')].some((t) => t.innerText.includes('빠졌어요')))
  const mySel = () => page.evaluate((nick) => JSON.parse(localStorage.getItem('raid-calendar-raid-schedules-v1')).find((e) => e.nickname === nick)?.dayTimeSelection, NICK)
  check('일정 변경: 그 시간만 내 신청에서 빠짐', [(await mySel())['일'], (await mySel())['금']], [['21:00'], ['21:00']])
  check('일정 변경: 그 칸의 일정 변경 줄에 이름', (await page.locator('[id="calendar-slot-일-22:00"] .slot-changed').innerText()).includes(NICK))
  await page.locator('.toast-action', { hasText: '되돌리기' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('.toast-message')].some((t) => t.innerText.includes('일정 변경을 되돌렸어요')))
  check('일정 변경 되돌리기: 신청이 다시 들어가고 줄에서 빠짐', [(await mySel())['일'], await page.locator('[id="calendar-slot-일-22:00"] .slot-changed').count()], [['21:00', '22:00'], 0])

  // 마감 뒤(금 22:00은 목 24:00 마감) 새로 신청하면 자동 확정
  check('일정 위반 없앰: 예전 노쇼 기록이 있어도 이름 옆에 표시 없음', [await sunCell.locator('.time-member-pill', { hasText: '미확정C' }).count(), await page.locator('.violation-badge').count()], [1, 0])
  await page.locator('[aria-label="금요일 22:00"]').click()
  await page.locator('.member-actions .primary-button').click()
  await page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((el) => el.innerText.includes('저장했어요')))
  check('마감 뒤 신청은 자동 확정', await page.evaluate((nick) => JSON.parse(localStorage.getItem('raid-calendar-slot-status-v1')).some((s) => s.nickname === nick && s.day === '금' && s.time === '22:00' && s.status === 'confirmed'), NICK), true)
  await pcTab(page, '이번 주')
  const fri22Row = page.locator('[id="day-raid-row-금-무스펠 / 보통 / 트라이-22:00"]')
  check('자동 확정: 내 시간 줄에 확정됨 · 일정 변경만', [await fri22Row.locator('.slot-confirm-state').innerText(), await fri22Row.locator('.slot-confirm-bar button').allInnerTexts()], ['✓ 참여 확정', ['일정 변경']])
  await fri22Row.locator('.slot-change-button').click()
  await page.waitForFunction(() => [...document.querySelectorAll('.toast-message')].some((t) => t.innerText.includes('빠졌어요')))
  check('확정 후 마감 뒤 일정 변경: 묻지 않고 바로 변경', [await page.locator('.late-change-modal').count(), await page.evaluate((nick) => JSON.parse(localStorage.getItem('raid-calendar-slot-status-v1')).some((s) => s.nickname === nick && s.day === '금' && s.time === '22:00' && s.status === 'changed'), NICK)], [0, true])
  check('확정 후 일정 변경: 위반으로 저장하지 않음', await page.evaluate((nick) => JSON.parse(localStorage.getItem('raid-calendar-slot-status-v1')).some((s) => s.nickname === nick && 'lateChange' in s), NICK), false)
  check('확정 후 일정 변경: 이름 옆에 위반 표시 없음', [await sunRow.locator('.day-raid-member', { hasText: NICK }).count(), await page.locator('.violation-badge').count()], [1, 0])
  await pcTab(page, '클리어')
  check('클리어 탭: 일정 위반 목록 없음', [await page.locator('.clear-summary').count(), await page.locator('.violation-summary').count(), await page.locator('.violation-list').count()], [1, 0, 0])
  await context.close()

  // 초기화 직후(수 · 목 레이드): 수 00:00부터 시작 2시간 전까지
  const early = await open(LOCAL, { now: '2026-12-02T10:00:00+09:00', schedules: [sched(NICK, 0, { 목: ['21:00'] }, { id: 'cf-early', updatedAt: '2026-12-02T09:00:00+09:00' })] })
  await login(early.page)
  check('수 · 목 레이드: 수요일 아침에도 확정, 시작 2시간 전 마감', (await early.page.locator('.confirm-needed-item .confirm-needed-slot').innerText()).replace(/\s+/g, ' '), '목 21:00 무스펠 보통 · 트라이 · 목 19:00까지')
  await early.context.close()
}

// ---------- PC는 기존 방식 유지 ----------
{
  const { page, context } = await open(LOCAL, { schedules: [...crowd, sched(NICK, 0, { 토: ['22:00'] }, { id: 'mine' })], showGuide: true })
  check('PC: 로그인 화면에 휴대폰 안내 없음', await page.locator('.remember-hint').count(), 0)
  await login(page)
  check('PC: 사용법 팝업 없음', await page.locator('.mobile-guide').count(), 0)
  // PC: 앱 이름 옆의 '사용 가이드' 버튼과 도움말(?) 안의 링크로 연다. 그림 옆에 번호 설명이 나란히 보인다.
  check('PC: 사용 가이드 버튼은 앱 이름(그루 성역스케줄) 바로 옆', await page.evaluate(() => {
    const button = document.querySelector('.usage-guide-open')
    const title = document.querySelector('.topbar h1').getBoundingClientRect()
    const rect = button.getBoundingClientRect()
    return Boolean(button.closest('.topbar-title')) && rect.left >= title.right && rect.left - title.right < 40 && !button.closest('.user-header-actions')
  }), true)
  await page.locator('.usage-guide-open').click()
  check('PC: 상단 버튼으로 사용 가이드 열기', await page.locator('.usage-guide').count(), 1)
  check('PC 사용 가이드: 그림과 설명이 나란히', await page.evaluate(() => {
    const sheet = document.querySelector('.ug-sheet')
    const figure = sheet.querySelector('.ug-figure').getBoundingClientRect()
    const steps = sheet.querySelector('.ug-steps').getBoundingClientRect()
    return steps.left >= figure.right && Math.abs(steps.top - figure.top) < 4
  }), true)
  check('PC 사용 가이드: 직업 아이콘이 깨지지 않음', await page.evaluate(() => [...document.querySelectorAll('.usage-guide img')].every((img) => img.complete && img.naturalWidth > 0)), true)
  await page.locator('.usage-guide').screenshot({ path: join(out, 'pc-guide.png') })
  await page.locator('.usage-guide-nav button', { hasText: '준비 확인' }).click()
  await page.waitForFunction(() => document.querySelector('.usage-guide-nav button.active')?.innerText === '준비 확인')
  await page.locator('.usage-guide').screenshot({ path: join(out, 'pc-guide-rally.png') })
  await page.keyboard.press('Escape')
  check('PC 사용 가이드: Esc로 닫힘', await page.locator('.usage-guide').count(), 0)
  check('PC: 글 도움말(?) 버튼은 없앰 (사용 가이드로 대신)', await page.locator('button', { hasText: /^\?$/ }).count(), 0)
  await page.locator('.usage-guide-open').click()
  check('PC: 다시 열기', await page.locator('.usage-guide').count(), 1)
  await page.locator('.usage-guide-done').click()
  check('PC 사용 가이드: 맨 아래 닫기 버튼', await page.locator('.usage-guide').count(), 0)
  check('PC: 레이드 선택은 접지 않음', [await page.locator('.target-summary').count(), await page.locator('[aria-label="레이드"] button').count()], [0, 5])
  // 초월 레이드는 난이도가 1~3단계. 성역 레이드로 돌아가면 난이도를 다시 고르게 비운다.
  await page.locator('[aria-label="레이드"] button', { hasText: '에라쿠스 유적' }).click()
  check('PC: 초월 레이드는 1~3단계', [
    await page.locator('[aria-label="난이도"] button').allInnerTexts(),
    await page.locator('[aria-label="난이도"] button.active').count(),
  ], [['1단계', '2단계', '3단계'], 0])
  check('PC: 1~3단계는 난이도를 한 줄 전체로', await page.locator('.two-column.is-stacked [aria-label="난이도"]').count(), 1)
  await page.locator('[aria-label="난이도"]').screenshot({ path: join(out, 'pc-erakus-difficulty.png') })
  await page.locator('[aria-label="난이도"] button', { hasText: '2단계' }).click()
  check('PC: 초월 레이드를 고르면 시간표도 그 탭', (await page.locator('.raid-tab.active').innerText()).startsWith('에라쿠스 유적 2단계'))
  await page.locator('[aria-label="레이드"] button', { hasText: '무스펠' }).click()
  check('PC: 성역 레이드로 바꾸면 난이도 비움', [
    await page.locator('[aria-label="난이도"] button').allInnerTexts(),
    await page.locator('[aria-label="난이도"] button.active').count(),
  ], [['보통', '어려움'], 0])
  await pickTarget(page)
  await page.locator('[aria-label="레이드"] .chip.upcoming', { hasText: '승천의 요새' }).click()
  check('PC: 오픈 예정 레이드는 가운데 팝업으로 날짜 알림', [
    await page.locator('.save-confirm-backdrop .upcoming-raid-modal p').innerText(),
    await page.locator('[aria-label="레이드"] .chip.upcoming.active').count(),
  ], ['1/20일 오픈 예정입니다.', 0])
  await page.locator('.upcoming-raid-modal button', { hasText: '확인' }).click()
  check('PC: 확인을 누르면 팝업 닫힘', await page.locator('.upcoming-raid-modal').count(), 0)
  // 오픈한 뒤(12/23)의 루드라 챌린지는 확인 팝업 없이 바로 고른다.
  await page.locator('[aria-label="레이드"] button', { hasText: '루드라 챌린지' }).click()
  check('PC: 오픈한 루드라 챌린지는 팝업 없이 고르고 난이도 채움', [
    await page.locator('.save-confirm-backdrop').count(),
    await page.locator('[aria-label="난이도"] button.active').allInnerTexts(),
    (await page.locator('[aria-label="레이드"] button', { hasText: '루드라 챌린지' }).innerText()).includes('오픈'),
  ], [0, ['일반'], false])
  await pickTarget(page)
  await pcTab(page, '파티')
  await page.locator('.raid-tab.upcoming', { hasText: '승천의 요새' }).click()
  check('PC: 레이드 탭에서도 오픈 날짜 팝업', await page.locator('.upcoming-raid-modal p').innerText(), '1/20일 오픈 예정입니다.')
  await page.keyboard.press('Escape')
  check('PC: Esc로 팝업 닫힘', await page.locator('.upcoming-raid-modal').count(), 0)
  check('PC: 목록의 시간 칩은 눌러 지우기 유지', [(await page.locator('.saved-slot-chip').count()) > 0, await page.locator('.saved-slot-tag').count()], [true, 0])
  const pcHistory = await page.evaluate(() => history.length)
  await page.locator('.saved-schedule-clear').count()
  check('PC: 추천 목록은 항상 펼침', [await page.locator('.recommend-list').count(), await page.locator('.recommend-toggle').count()], [1, 0])
  check('PC: 하단 탭 대신 위쪽 탭 (파티 표는 이번 주 아래)', [await page.locator('.pc-tab').allInnerTexts(), await page.locator('.mobile-tabbar').isVisible()], [['이번 주', '클리어', '인원'], false])
  check('PC: 뒤로 가기 기록을 건드리지 않음', await page.evaluate(() => history.length), pcHistory)
  check('PC: 칸 시간표 유지', [await page.locator('.time-pick-grid').count(), await page.locator('.mobile-time-list').count()], [1, 0])
  check('PC: 레이드 탭 유지', [await page.locator('.raid-tab-group').count(), await page.locator('.mobile-raid-select').count()], [1, 0])
  check('PC: 빈 칸에는 신청 버튼 없음', await page.locator('[id="calendar-slot-토-19:00"] .join-slot-button').count(), 0)
  await pcTab(page, '이번 주')
  check('PC: 요일 7개 카드 표시', await page.locator('.day-raid-card:visible').count(), 7)
  await context.close()
}

// ---------- 2, 10, SQL 실행 전 호환 (가짜 Supabase) ----------
{
  const toRow = (e) => ({ id: e.id, nickname: e.nickname, raid_name: e.raidName, difficulty: e.difficulty, mode: e.mode, days: e.days, times: e.times, day_time_selection: e.dayTimeSelection, attendance: e.attendance, class_name: e.className, power: e.power, lead_ready: e.leadReady, updated_at: e.updatedAt, ...(e.slotSignedAt ? { slot_signed_at: e.slotSignedAt } : {}) })
  const state = { failing: true, rows: crowd.map((e) => { const { slotSignedAt: _ignored, ...rest } = e; return toRow(rest) }) }
  let socketRoute = null
  const topics = {}

  const routes = async (context) => {
    await context.route(`${FAKE_SUPABASE}/**`, async (route) => {
      const url = route.request().url()
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
      if (url.includes('/rpc/member_login')) return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: '"ok"' })
      if (state.failing && url.includes('/rest/v1/raid_schedules')) return route.fulfill({ status: 500, headers: cors, contentType: 'application/json', body: '{"message":"down"}' })
      if (url.includes('/rest/v1/raid_schedules')) return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(state.rows) })
      return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: url.includes('member_alts') ? '[]' : url.includes('nickname=eq') ? 'null' : '[]' })
    })
    await context.routeWebSocket(/fake-supabase\.test\/realtime/, (ws) => {
      socketRoute = ws
      ws.onMessage((raw) => {
        const message = JSON.parse(raw)
        const [joinRef, ref, topic, event, payload] = Array.isArray(message) ? message : [message.join_ref, message.ref, message.topic, message.event, message.payload]
        const reply = (body) => ws.send(Array.isArray(message) ? JSON.stringify([joinRef, ref, topic, 'phx_reply', body]) : JSON.stringify({ topic, event: 'phx_reply', ref, payload: body }))
        if (event === 'phx_join') {
          const bindings = (payload.config?.postgres_changes ?? []).map((binding, index) => ({ ...binding, id: index + 1 }))
          topics[topic] = { bindings, array: Array.isArray(message), joinRef }
          reply({ status: 'ok', response: { postgres_changes: bindings } })
        } else {
          reply({ status: 'ok', response: {} })
        }
      })
    })
  }

  const { page, context } = await open(REMOTE, { routes, members: [], extraStorage: { 'raid-calendar-login-v1': NICK, 'raid-calendar-saved-password-v1': PW } })
  await page.waitForSelector('.app-shell')
  await page.waitForSelector('.data-load-banner', { timeout: 5000 }).catch(() => {})
  check('#10 불러오기 실패 배너', await page.locator('.data-load-banner').count(), 1)
  const emptyTexts = await page.locator('.day-raid-card .empty-role').allInnerTexts()
  check('#10 실패 시 신청 없음으로 보이지 않음', emptyTexts.includes('신청 인원 없음'), false)
  check('#10 실패 문구', emptyTexts.includes('불러오지 못했어요'))

  state.failing = false
  await page.locator('.data-load-banner button').click()
  await pcTab(page, '파티')
  await page.waitForSelector('[id="calendar-slot-금-21:00"] .party-waiting')
  check('#10 다시 불러오면 배너 사라짐', await page.locator('.data-load-banner').count(), 0)
  // slot_signed_at 컬럼이 없는 응답: 먼저 저장한(updated_at이 이른) 사람이 앞. crowd는 번호가 클수록 먼저 저장.
  check('SQL 실행 전에도 동작 (마지막 저장 순)', await page.locator('[id="calendar-slot-금-21:00"] .party-waiting').innerText(), '대기 2명: 레기온원2, 일곱글자닉네임')

  // 2. 실시간 삭제 이벤트: new={} old={id}
  await page.waitForTimeout(300)
  const topic = Object.keys(topics).find((name) => name.includes('raid-schedules-live'))
  check('#2 실시간 채널 구독', Boolean(topic))
  const info = topics[topic]
  const data = { type: 'DELETE', schema: 'public', table: 'raid_schedules', commit_timestamp: new Date().toISOString(), errors: null, columns: [{ name: 'id', type: 'uuid' }], old_record: { id: crowd[0].id }, record: {} }
  const payload = { ids: info.bindings.map((binding) => binding.id), data }
  const beforeCount = await page.locator('[id="calendar-slot-금-21:00"] .slot-count').innerText()
  socketRoute.send(info.array ? JSON.stringify([info.joinRef, null, topic, 'postgres_changes', payload]) : JSON.stringify({ topic, event: 'postgres_changes', ref: null, payload }))
  await page.waitForFunction(() => document.querySelector('[id="calendar-slot-금-21:00"] .slot-count')?.innerText === '20/20 · 대기 1', null, { timeout: 3000 }).catch(() => {})
  check('#2 다른 사람의 삭제가 바로 반영', [beforeCount, await page.locator('[id="calendar-slot-금-21:00"] .slot-count').innerText()], ['20/20 · 대기 2', '20/20 · 대기 1'])

  // 10. 돌아왔을 때 다시 불러오기 (30초 제한을 넘긴 뒤 focus)
  state.rows = state.rows.slice(0, 5)
  await page.clock.setFixedTime(new Date(new Date(NOW).getTime() + 60000))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.waitForFunction(() => document.querySelector('[id="calendar-slot-금-21:00"] .slot-count')?.innerText === '5/10', null, { timeout: 3000 }).catch(() => {})
  check('#10 앱으로 돌아오면 최신 현황', await page.locator('[id="calendar-slot-금-21:00"] .slot-count').innerText(), '5/10')

  // 대기에서 정원으로 올라오면 앱에서 바로 알림
  const promoteRows = [
    ...Array.from({ length: 20 }, (_, i) => toRow(sched(`선착${i + 1}`, i, { 금: ['21:00'] }, { id: `p-${i}`, slotSignedAt: { '금|21:00': `2026-12-23T10:${String(i).padStart(2, '0')}:00+09:00` } }))),
    toRow(sched(NICK, 1, { 금: ['21:00'] }, { id: 'p-me', slotSignedAt: { '금|21:00': '2026-12-23T11:00:00+09:00' } })),
  ]
  state.rows = promoteRows
  await page.clock.setFixedTime(new Date(new Date(NOW).getTime() + 120000))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.waitForFunction(() => document.querySelector('.summary-strip-next')?.innerText.includes('대기 1번'), null, { timeout: 3000 }).catch(() => {})
  check('내가 대기 1번', (await page.locator('.summary-strip-next').innerText()).includes('대기 1번'))
  const promoteData = { ...data, old_record: { id: 'p-0' }, commit_timestamp: new Date().toISOString() }
  const promotePayload = { ids: info.bindings.map((binding) => binding.id), data: promoteData }
  socketRoute.send(info.array ? JSON.stringify([info.joinRef, null, topic, 'postgres_changes', promotePayload]) : JSON.stringify({ topic, event: 'postgres_changes', ref: null, payload: promotePayload }))
  await page.waitForFunction(() => [...document.querySelectorAll('.toast-message')].some((t) => t.innerText.includes('정원으로 올라왔어요')), null, { timeout: 3000 }).catch(() => {})
  check('대기에서 정원으로 올라오면 앱 알림', (await toastText(page)).includes('정원으로 올라왔어요'))
  await context.close()
}

// ---------- 준비 확인 멈춤 해소 ----------
{
  const mine = sched(NICK, 0, { 수: ['21:00'] }, { id: 'mine' })
  const partner = sched('파트너1', 1, { 수: ['21:00'] })
  const run = { weekStart: '2026-12-23', day: '수', time: '21:00', raidName: '무스펠', difficulty: '보통', mode: '트라이', rallyCalledBy: NICK, rallyCalledAt: THIS_WEEK, rallyCheckins: [NICK, '파트너1'], gatheredAt: null, cleared: null, clearedBy: null }
  const { page, context } = await open(LOCAL, { schedules: [mine, partner], extraStorage: { 'raid-calendar-raid-runs-v1': JSON.stringify([run]) } })
  await login(page)
  check('미준비자가 신청을 지워 2/2인데 전원 준비가 아닌 상태', await page.locator('.next-raid-status').innerText(), '준비 2/2명')
  const startButton = page.locator('.day-raid-rally-button', { hasText: '이 인원으로 시작' })
  check('이 상태에서도 시작 버튼 표시', await startButton.count(), 1)
  await startButton.click()
  await page.locator('.save-confirm-modal .primary-button').click()
  await page.locator('[aria-label="21:00 클리어 O"]').first().waitFor()
  check('시작하면 클리어 표시 가능', await page.locator('[aria-label="21:00 클리어 O"]').count(), 1)
  await context.close()
}

// ---------- 심야 ----------
{
  const lateRaid = sched(NICK, 0, { 수: ['21:00'], 목: ['23:00'] }, { id: 'mine' })
  const night = await open(LOCAL, { schedules: [lateRaid], now: '2026-12-25T00:30:00+09:00' })
  await login(night.page)
  const cardClass = (page, label) => page.locator('.day-raid-card', { hasText: label }).getAttribute('class')
  check('자정 뒤 새벽에는 전날 카드를 접지 않음', (await cardClass(night.page, '목요일')).includes('is-collapsed'), false)
  check('그 전날 카드는 접힘', (await cardClass(night.page, '수요일')).includes('is-collapsed'))
  check('오늘 표시는 실제 오늘', (await night.page.locator('.day-raid-card.is-today').innerText()).startsWith('금요일'))
  await night.context.close()

  const morning = await open(LOCAL, { schedules: [lateRaid], now: '2026-12-25T07:00:00+09:00' })
  await login(morning.page)
  check('오전 6시가 지나면 전날 카드도 접힘', (await cardClass(morning.page, '목요일')).includes('is-collapsed'))
  await morning.context.close()

  // 리셋 뒤 지난주 화요일 레이드 마무리
  const tuesdayRuns = [
    sched(NICK, 0, { 화: ['23:00'] }, { id: 'tue-a' }),
    sched(NICK, 0, { 화: ['22:00'] }, { id: 'tue-b', raidName: '비탄의 설원' }),
    sched(NICK, 0, { 화: ['20:00'] }, { id: 'tue-c', mode: '반숙이상' }),
  ]
  const baseRun = { weekStart: '2026-12-23', day: '화', difficulty: '보통', mode: '트라이', rallyCalledBy: NICK, rallyCalledAt: THIS_WEEK, rallyCheckins: [NICK], cleared: null, clearedBy: null }
  const runs = [
    { ...baseRun, time: '23:00', raidName: '무스펠', gatheredAt: THIS_WEEK },
    { ...baseRun, time: '22:00', raidName: '비탄의 설원', gatheredAt: null },
  ]
  const resetNight = await open(LOCAL, { schedules: tuesdayRuns, now: '2026-12-30T00:30:00+09:00', extraStorage: { 'raid-calendar-raid-runs-v1': JSON.stringify(runs) } })
  await login(resetNight.page)
  check('리셋 뒤 지난주 화요일 레이드 표시', await resetNight.page.locator('.last-week-raids li').count(), 2)
  await resetNight.page.locator('[aria-label="지난주 화요일 23:00 클리어 O"]').click()
  await resetNight.page.locator('.save-confirm-modal .primary-button').click()
  await resetNight.page.waitForFunction(() => document.querySelector('[aria-label="지난주 화요일 23:00 클리어 O"]')?.getAttribute('aria-pressed') === 'true')
  const storedRuns = await resetNight.page.evaluate(() => JSON.parse(localStorage.getItem('raid-calendar-raid-runs-v1')))
  check('지난주 레이드에 클리어 저장', storedRuns.find((r) => r.time === '23:00').cleared, 'O')
  await resetNight.page.locator('.last-week-raids .day-raid-rally-button').click()
  await resetNight.page.locator('.save-confirm-modal .primary-button').click()
  await resetNight.page.locator('[aria-label="지난주 화요일 22:00 클리어 O"]').waitFor()
  check('전원 준비 전이던 지난주 레이드도 시작 후 클리어 가능', await resetNight.page.locator('[aria-label="지난주 화요일 22:00 클리어 O"]').count(), 1)
  await resetNight.context.close()

  const afterGrace = await open(LOCAL, { schedules: tuesdayRuns, now: '2026-12-30T06:30:00+09:00', extraStorage: { 'raid-calendar-raid-runs-v1': JSON.stringify(runs) } })
  await login(afterGrace.page)
  check('오전 6시가 지나면 지난주 표시 사라짐', await afterGrace.page.locator('.last-week-raids').count(), 0)
  await afterGrace.context.close()
}

// ---------- 삭제 되돌리기 순서 유지, 유령 신청 ----------
{
  const first = sched(NICK, 0, { 금: ['21:00'] }, { id: 'mine', slotSignedAt: { '금|21:00': '2026-12-23T09:00:00+09:00' } })
  const { page, context } = await open(LOCAL, { schedules: [first, ...crowd] })
  await login(page)
  const waiting = () => page.locator('[id="calendar-slot-금-21:00"] .party-waiting').innerText()
  check('삭제 전 대기 3명', await waiting(), '대기 3명: 레기온원20, 레기온원21, 레기온원22')
  await page.locator('.saved-schedule-delete').click()
  await page.locator('.toast-action', { hasText: '되돌리기' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('.toast-message')].some((t) => t.innerText.includes('되돌렸어요')))
  check('삭제를 되돌리면 원래 순서', await waiting(), '대기 3명: 레기온원20, 레기온원21, 레기온원22')
  await context.close()

  const ghost = { ...memberRow, id: 'ghost', nickname: '유령', days: ['토'], times: ['20:00'], attendance: '참', updatedAt: THIS_WEEK }
  const ghostPage = await open(LOCAL, { members: [memberRow, ghost] })
  await login(ghostPage.page)
  check('members의 옛 시간은 신청으로 안 나옴', await ghostPage.page.locator('[id="calendar-slot-토-20:00"] .slot-count').count(), 0)
  await ghostPage.context.close()
}

// ---------- PC 화면 (개편 설계서 P-01): 왼쪽(지금 할 일 · 내 일정 · 신청) → 가운데 이번 주(간단히) → 오른쪽 시간대 상세(처음부터 열려 있고 닫기로 접음) ----------
{
  const FRI_SLOT = '[id="week-slot-금-무스펠 / 보통 / 트라이-21:00"]'
  const SAT22_SLOT = '[id="week-slot-토-무스펠 / 보통 / 트라이-22:00"]'
  const toast = (page, text) => page.waitForFunction((t) => [...document.querySelectorAll('.toast-message')].some((el) => el.innerText.includes(t)), text)
  const columns = (page) => page.evaluate(() => {
    const [my, center, side] = ['.my-column', '.calendar-panel', '.side-column'].map((selector) => document.querySelector(selector).getBoundingClientRect())
    return { inRow: my.right <= center.left && center.right <= side.left && Math.abs(my.top - center.top) < 4 && Math.abs(side.top - center.top) < 4, center: Math.round(center.width) }
  })
  // 수요일 20:30. 금 21:00은 수 13:00부터 확정을 받는 중이고, 토요일은 목 13:00부터라 아직 받기 전이다.
  const mine = sched(NICK, 0, { 금: ['21:00'], 토: ['21:00'] }, { id: 'pc3-me', slotSignedAt: { '금|21:00': '2026-12-23T08:00:00+09:00' } })
  const partner = sched('파트너', 1, { 토: ['21:00', '22:00'] }, { id: 'pc3-partner' })
  // 저장해 둔 설정 없이 시작한다 (처음 온 PC와 같은 상태). 보통 노트북 폭인 1440px.
  const { page, context } = await open(LOCAL, { schedules: [mine, partner, ...crowd], sidePanel: null })
  await login(page)

  check('PC: 내 칸 → 가운데 → 오른쪽 칸이 왼쪽부터 나란히 (1440px)', (await columns(page)).inRow, true)
  check('PC: 가로로 넘치지 않음', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  check('오른쪽 칸: 처음부터 열려 있고 내 일정 · 상세, 닫기 버튼이 있음', [
    await page.locator('.side-body').isVisible(),
    await page.locator('.side-title').innerText(),
    (await page.locator('.side-close-button').innerText()).includes('닫기'),
    await page.locator('.side-open-button').count(),
  ], [true, '내 일정 · 상세', true, 0])
  check('오른쪽 칸 순서: 지금 할 일 → 내 이번 주 일정 → 시간대 상세', await page.evaluate(() => {
    const [todo, week, slot] = ['.side-column .my-todo', '.side-column .my-schedule', '.side-column .side-slot'].map((selector) => document.querySelector(selector)?.getBoundingClientRect())
    return Boolean(todo && week && slot) && todo.bottom <= week.top && week.bottom <= slot.top
  }), true)
  check('왼쪽 칸(신청)은 스크롤 없이 한 화면에 다 보임 (1440×900)', await page.evaluate(() => {
    const column = document.querySelector('.my-column')
    const rect = column.getBoundingClientRect()
    return column.scrollHeight <= column.clientHeight + 1 && rect.top >= 0 && rect.bottom <= window.innerHeight
  }), true)
  check('오른쪽 칸: 내 가장 가까운 레이드를 보여 줌', await page.locator('.side-slot-head strong').innerText(), '금요일 12/25 · 21:00')
  check('오른쪽 칸: 진행 단계, 확정을 받는 중이면 확정이 지금 단계', [await page.locator('ol.slot-stages li').allInnerTexts(), await page.locator('ol.slot-stages li.is-current').innerText()], [['확정', '준비 확인', '출발', '클리어'], '확정'])
  check('오른쪽 칸: 공대 · A/B 배치에 이름이 보임', (await page.locator('.side-party .time-member-pill').count()) >= 20, true)
  check('오른쪽 칸: 확정 버튼과 이 시간 신청 빼기', [await page.locator('.side-slot .slot-confirm-bar button').allInnerTexts(), await page.locator('.side-leave-button').innerText()], [['참여 확정', '일정 변경'], '이 시간 신청 빼기'])
  check('신청 폼은 왼쪽 칸에, 가운데보다 왼쪽에 있음', await page.evaluate(() => {
    const form = document.querySelector('.form-panel')
    const center = document.querySelector('.calendar-panel').getBoundingClientRect()
    return Boolean(form.closest('.my-column')) && form.getBoundingClientRect().right <= center.left
  }), true)
  check('간단히 보기: 골라 둔 레이드는 한 줄로, 내 신청 목록은 접혀 있음', [
    (await page.locator('.my-column .target-summary strong').innerText()).replace(/\s+/g, ' '),
    await page.locator('.my-column .saved-schedule-item').count(),
    await page.locator('.saved-schedule-toggle').innerText(),
  ], ['무스펠 · 보통 · 트라이', 0, '보기 ▾'])
  check('오른쪽 칸에는 신청 폼이 없음', await page.locator('.side-column .form-panel').count(), 0)
  check('가운데: 작은 칸으로 된 화면만 보임 (자세한 요일 카드 · 큰 파티 표는 숨김)', [
    await page.locator('.week-compact').isVisible(),
    await page.locator('.party-compact').isVisible(),
    await page.locator('.day-raid-summary-panel').isVisible(),
    await page.locator('.calendar-grid').isVisible(),
  ], [true, true, false, false])
  check('가운데: 요일 일곱 칸이 한 줄, 오늘은 수요일', [
    await page.evaluate(() => new Set([...document.querySelectorAll('.week-compact-day')].map((el) => Math.round(el.getBoundingClientRect().top))).size),
    await page.locator('.week-compact-day').count(),
    (await page.locator('.week-compact-day.is-today .week-compact-day-head').innerText()).replace(/\s+/g, ' '),
  ], [1, 7, '수오늘 12/23'])
  check('가운데: 오른쪽 칸에 펼친 시간대만 표시', [await page.locator('.week-compact-slot.is-selected').count(), await page.locator(FRI_SLOT).evaluate((el) => el.classList.contains('is-selected'))], [1, true])
  check('가운데: 레이드 묶음 제목 아래 작은 칸에 공략 방식 · 시간 · 인원 · 내 시간', [
    await page.locator(FRI_SLOT).locator('xpath=..').locator('.week-compact-bundle-title').innerText(),
    (await page.locator(FRI_SLOT).innerText()).replace(/\s+/g, ' '),
  ], ['무스펠 보통', '트라이 21:00 20/20 · 대기 3 내 시간'])
  check('가운데: 파티 표는 인원 수만, 펼친 칸을 표시', [await page.locator('[id="party-cell-금-21:00"]').innerText(), await page.locator('.party-compact-cell.is-selected').count(), await page.locator('[id="party-cell-토-22:00"]').innerText()], ['20/20 · 대기 3', 1, '1/10'])
  check('오른쪽 칸: 지금 할 일(확정 1건)', [await page.locator('.side-column .my-todo h2').innerText(), await page.locator('.my-count').innerText(), await page.locator('.my-todo .confirm-needed-item').count()], ['지금 할 일', '1', 1])
  check('오른쪽 칸: 내 이번 주 일정을 가까운 순서로, 상태와 함께', (await page.locator('.my-week-item').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ')), [
    '금 21:00 무스펠 보통 트라이 20/20 · 대기 3 · 1공대 A파티 미확정 확정 준비 확인 출발 클리어',
    '토 21:00 무스펠 보통 트라이 2/10 · A파티 목 13:00부터 확정',
  ])
  check('상단: 리셋까지 남은 시간', (await page.locator('.topbar-reset').innerText()).replace(/\s+/g, ' '), '리셋 6일 3시간 후')
  check('누르는 칸은 높이 44px 이상 (작은 칸 · 내 일정)', await page.evaluate(() => [...document.querySelectorAll('.week-compact-slot, .my-week-item')].every((el) => el.getBoundingClientRect().height >= 44)), true)
  await page.screenshot({ path: join(out, 'pc3-open.png') })

  // 오른쪽 칸 안에서 휠로 끝까지 내리면 페이지도 이어서 내려가 칸의 맨 아래까지 화면에 들어온다.
  // (2026-12-02 '내 일정 · 상세' 스크롤 문제: 칸이 상단 줄 아래에서 시작해 맨 아래가 화면 밖에 남았다)
  const sideBox = await page.locator('.side-column').boundingBox()
  await page.mouse.move(sideBox.x + sideBox.width / 2, 600)
  for (let i = 0; i < 30; i += 1) {
    await page.mouse.wheel(0, 200)
    await page.waitForTimeout(30)
  }
  await page.waitForTimeout(300)
  check('오른쪽 칸: 휠로 끝까지 내리면 페이지도 이어서 내려가 칸 맨 아래가 보임', await page.evaluate(() => {
    const side = document.querySelector('.side-column')
    return [side.scrollTop >= side.scrollHeight - side.clientHeight - 1, side.getBoundingClientRect().bottom <= window.innerHeight + 1]
  }), [true, true])
  await page.evaluate(() => {
    window.scrollTo(0, 0)
    document.querySelector('.side-column').scrollTop = 0
  })

  // 오른쪽 칸에서 바로 참여 확정
  await page.locator('.side-slot .slot-confirm-bar button', { hasText: '참여 확정' }).click()
  await toast(page, '참여를 확정했어요')
  check('오른쪽 칸에서 참여 확정: 지금 할 일에서 사라지고 내 일정에 확정함', [
    await page.locator('.my-todo .confirm-needed-item').count(),
    await page.locator('.my-empty').first().innerText(),
    await page.locator('.my-week-item').first().locator('.my-week-status').innerText(),
  ], [0, '지금 할 일이 없어요.', '확정함'])

  // 가운데의 작은 칸 · 파티 표 칸 · 왼쪽 내 일정을 누르면 오른쪽 칸이 그 시간대로 바뀐다
  await page.locator(SAT22_SLOT).click()
  check('작은 칸을 누르면 오른쪽 칸에 그 시간대', [await page.locator('.side-slot-head strong').innerText(), await page.locator(SAT22_SLOT).evaluate((el) => el.classList.contains('is-selected')), await page.locator('.week-compact-slot.is-selected').count()], ['토요일 12/26 · 22:00', true, 1])
  check('신청하지 않은 시간대: 오른쪽 칸에 참여 버튼, 신청 빼기는 없음', [await page.locator('.side-slot .join-slot-button').innerText(), await page.locator('.side-leave-button').count()], ['+ 참여', 0])
  await page.locator('[id="party-cell-금-21:00"]').click()
  check('파티 표 칸을 누르면 오른쪽 칸에 그 시간대', await page.locator('.side-slot-head strong').innerText(), '금요일 12/25 · 21:00')
  await page.locator('.my-week-item', { hasText: '토 21:00' }).click()
  check('내 일정을 누르면 오른쪽 칸에 그 시간대', [await page.locator('.side-slot-head strong').innerText(), await page.locator('.my-week-item.is-selected').count()], ['토요일 12/26 · 21:00', 1])
  check('오른쪽 칸: 옆으로 스크롤되지 않음', await page.evaluate(() => {
    const side = document.querySelector('.side-column')
    return side.scrollWidth <= side.clientWidth
  }), true)
  await page.locator('.side-party .party-column + .party-column .time-member-pill').first().hover()
  await page.waitForTimeout(250)
  check('오른쪽 칸: B 파티 이름의 설명도 칸 안에 뜸', await page.evaluate(() => {
    const side = document.querySelector('.side-column').getBoundingClientRect()
    const tip = [...document.querySelectorAll('.side-party .member-hover-tooltip')].find((el) => getComputedStyle(el).visibility === 'visible')
    const rect = tip?.getBoundingClientRect()
    return Boolean(rect) && rect.left >= side.left && rect.right <= side.right
  }), true)

  // 이 시간 신청 빼기 → 되돌리기
  await page.locator('.side-leave-button').click()
  await toast(page, '시간을 삭제했어요')
  check('이 시간 신청 빼기: 내 일정에서 빠짐', await page.locator('.my-week-item').count(), 1)
  await page.locator('.toast-action', { hasText: '되돌리기' }).click()
  await toast(page, '되돌렸어요')
  check('신청 빼기 되돌리기: 내 일정에 다시 나옴', await page.locator('.my-week-item').count(), 2)

  // 닫기: 칸이 접히고 가운데가 넓어지며, 다시 여는 버튼이 남는다
  const widthOpen = (await columns(page)).center
  await page.locator('.side-close-button').click()
  check('닫기: 오른쪽 칸이 접히고 다시 여는 버튼이 남음', [await page.locator('.side-body').count() > 0, (await page.locator('.side-open-button').innerText()).replace(/\s+/g, ' ')], [false, '‹ 상세 열기'])
  check('닫기: 가운데가 넓어짐', (await columns(page)).center > widthOpen + 250, true)
  check('닫은 상태를 이 기기에 기억', await page.evaluate(() => JSON.parse(localStorage.getItem('raid-calendar-side-panel-v1')).open), false)
  check('닫으면 지금 할 일이 왼쪽 칸 맨 위로 옮겨 옴', [await page.locator('.my-column .my-todo').count(), await page.locator('.my-todo').count()], [1, 1])
  await page.screenshot({ path: join(out, 'pc3-closed.png') })
  await page.reload()
  await login(page)
  check('다시 접속해도 닫힌 채로', [await page.locator('.side-body').count() > 0, await page.locator('.side-open-button').count()], [false, 1])
  await page.locator(SAT22_SLOT).click()
  check('닫힌 채로 작은 칸을 누르면 오른쪽 칸이 다시 열림', [await page.locator('.side-body').isVisible(), await page.locator('.side-slot-head strong').innerText()], [true, '토요일 12/26 · 22:00'])
  await page.locator('.side-close-button').click()
  await page.locator('.side-open-button').click()
  check('상세 열기 버튼으로 다시 열기', [await page.locator('.side-body').isVisible(), await page.locator('.side-open-button').count(), await page.evaluate(() => JSON.parse(localStorage.getItem('raid-calendar-side-panel-v1')).open)], [true, 0, true])

  // 신청은 왼쪽 칸에서 한다. 오른쪽 칸에는 '+ 신청 추가' 같은 신청 버튼을 두지 않는다. (왼쪽 칸이 늘 보여서 필요 없다)
  check('오른쪽 칸에 신청 추가 버튼 없음', await page.locator('.side-column button', { hasText: '신청 추가' }).count(), 0)
  await page.locator('.saved-schedule-toggle').click()
  check('내 신청 목록 보기: 펼치면 수정 · 삭제가 보임', [await page.locator('.my-column .form-panel .saved-schedule-item').count(), await page.locator('.saved-schedule-toggle').innerText()], [1, '접기 ▴'])
  await page.locator('.saved-schedule-toggle').click()
  // 골라 둔 레이드는 '변경'으로 펼치고, 고르는 동안에는 접히지 않으며, '한 줄로 접기'로 다시 접는다
  await page.locator('.my-column .target-summary button', { hasText: '변경' }).click()
  await page.locator('[aria-label="공략 방식"] button', { hasText: '반숙이상' }).click()
  check('신청할 레이드: 고치는 동안에는 펼친 채로', await page.locator('[aria-label="레이드"] button').count(), 5)
  await page.locator('[aria-label="공략 방식"] button', { hasText: '트라이' }).click()
  await page.locator('.character-collapse-button', { hasText: '한 줄로 접기' }).click()
  check('신청할 레이드: 한 줄로 접기', (await page.locator('.my-column .target-summary strong').innerText()).replace(/\s+/g, ' '), '무스펠 · 보통 · 트라이')
  await page.screenshot({ path: join(out, 'pc3-form.png') })

  // 자세히 보기: 가운데에서 이름까지 펼쳐 보는 예전 화면으로 바꿀 수 있고, 고른 것을 기억한다
  await page.locator('.pc-view-toggle').click()
  check('자세히 보기: 요일 카드와 큰 파티 표가 보이고 작은 칸은 없음', [
    await page.locator('.day-raid-summary-panel').isVisible(),
    await page.locator('.calendar-grid').isVisible(),
    await page.locator('.week-compact').count(),
    await page.locator('.pc-view-toggle').innerText(),
    await page.evaluate(() => JSON.parse(localStorage.getItem('raid-calendar-side-panel-v1')).view),
  ], [true, true, 0, '간단히 보기', 'full'])
  await page.locator('.pc-view-toggle').click()
  check('간단히 보기로 돌아오기', [await page.locator('.week-compact').isVisible(), await page.locator('.day-raid-summary-panel').isVisible()], [true, false])
  await context.close()

  // 좁은 PC(1280px)에서도 세 칸이 나란히, 넓은 PC(1920px)에서도 같다
  for (const width of [1280, 1920]) {
    const sized = await open(LOCAL, { schedules: [mine, partner, ...crowd], viewport: { width, height: 900 }, sidePanel: null })
    await login(sized.page)
    check(`${width}px: 세 칸이 나란히 · 가로로 넘치지 않음 · 요일 일곱 칸 한 줄`, [
      (await columns(sized.page)).inRow,
      await sized.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      await sized.page.evaluate(() => new Set([...document.querySelectorAll('.week-compact-day')].map((el) => Math.round(el.getBoundingClientRect().top))).size),
    ], [true, true, 1])
    check(`${width}px: 주간 레이드 파티의 공략 방식(트라이 · 반숙이상)은 레이드 탭 아래 따로 한 줄`, await sized.page.evaluate(() => {
      const raid = document.querySelector('[aria-label="레이드 고르기"]').getBoundingClientRect()
      const mode = document.querySelector('.party-compact-modes').getBoundingClientRect()
      return [mode.top >= raid.bottom, document.querySelector('.party-compact-modes-label').innerText]
    }), [true, '공략 방식'])
    await sized.page.screenshot({ path: join(out, `pc3-${width}.png`) })
    await sized.context.close()
  }

  // 요일별 현황: 같은 레이드 · 난이도는 한 묶음, 트라이 · 반숙이상은 줄마다 배지로 구분 (2026-12-01 사용자 결정)
  // 금요일에 무스펠 보통 트라이(21:00)와 반숙이상(21:00 · 22:00), 에라쿠스 유적 1단계 트라이(20:00)가 함께 있다.
  {
    const halfA = sched('반숙러1', 1, { 금: ['21:00', '22:00'] }, { id: 'half-a', mode: '반숙이상' })
    const halfB = sched('반숙러2', 2, { 금: ['21:00'] }, { id: 'half-b', mode: '반숙이상' })
    const erakus = sched('에라쿠스러', 3, { 금: ['20:00'] }, { id: 'erakus-a', raidName: '에라쿠스 유적', difficulty: '1단계' })
    // 나도 금 21:00에 트라이와 반숙이상을 함께 신청했다. (같은 시간 다른 레이드 조합은 된다)
    const mineHalf = sched(NICK, 0, { 금: ['21:00'] }, { id: 'mine-half', mode: '반숙이상' })
    const modeSchedules = [mine, mineHalf, halfA, halfB, erakus]
    // 요일 칸 하나의 [묶음 제목, [줄마다 '배지 시간']] 목록. 시간은 줄 id의 끝(HH:MM)에서 읽는다.
    const bundlesOf = (page, dayCard, bundleSelector, titleSelector, rowSelector) => page.evaluate(({ dayCard, bundleSelector, titleSelector, rowSelector }) => (
      [...document.querySelectorAll(`${dayCard} ${bundleSelector}`)].map((bundle) => [
        bundle.querySelector(titleSelector).innerText.replace(/\s+/g, ' ').trim(),
        [...bundle.querySelectorAll(rowSelector)].map((row) => `${row.querySelector('.mode-badge')?.innerText ?? '-'} ${row.id.slice(-5)}`),
      ])
    ), { dayCard, bundleSelector, titleSelector, rowSelector })
    const byTitle = (bundles) => [...bundles].sort(([a], [b]) => a.localeCompare(b))
    // 간단히 보기는 묶음을 가장 이른 시간 순서로 둔다. (자세히 보기 · 모바일은 묶음 순서를 따로 정하지 않아 제목 순으로 비교)
    const expected = [
      ['에라쿠스 유적 1단계', ['트라이 20:00']],
      ['무스펠 보통', ['트라이 21:00', '반숙이상 21:00', '반숙이상 22:00']],
    ]

    const pc = await open(LOCAL, { schedules: modeSchedules, sidePanel: null })
    await login(pc.page)
    check('간단히 보기: 레이드로 묶고 줄마다 공략 방식 (트라이 → 반숙이상)', await bundlesOf(pc.page, '.week-compact-day:nth-child(3)', '.week-compact-bundle', '.week-compact-bundle-title', '.week-compact-slot'), expected)
    check('간단히 보기: 두 방식의 배지 색이 다름', await pc.page.evaluate(() => {
      const [tryBadge, halfBadge] = ['.mode-badge.is-try', '.mode-badge.is-half'].map((selector) => getComputedStyle(document.querySelector(`.week-compact ${selector}`)).color)
      return tryBadge !== halfBadge
    }), true)
    check('간단히 보기: 누르는 칸은 높이 44px 이상', await pc.page.evaluate(() => [...document.querySelectorAll('.week-compact-slot')].every((el) => el.getBoundingClientRect().height >= 44)), true)
    check('내 이번 주 일정에도 공략 방식 배지 (같은 시간 트라이 · 반숙이상 구분)', (await pc.page.locator('.side-column .my-week-title').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim()).sort(), [
      '금 21:00 무스펠 보통 반숙이상',
      '금 21:00 무스펠 보통 트라이',
      '토 21:00 무스펠 보통 트라이',
    ])
    await pc.page.locator('.week-compact').screenshot({ path: join(out, 'pc-mode-compact.png') })
    await pc.page.locator('.pc-view-toggle').click()
    check('자세히 보기: 레이드로 묶고 줄마다 공략 방식', byTitle(await bundlesOf(pc.page, '.day-raid-card:nth-child(3)', '.day-raid-bundle', ':scope > strong', '.day-raid-time-row')), byTitle(expected))
    await pc.page.locator('.day-raid-summary-panel').screenshot({ path: join(out, 'pc-mode-full.png') })
    await pc.context.close()

    const phone = await open(LOCAL, { schedules: modeSchedules, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    await login(phone.page)
    await phone.page.locator('.mobile-tab', { hasText: '이번 주' }).tap()
    await phone.page.locator('.mobile-day-tabs[data-section="day"] .mobile-day-tab', { hasText: '금' }).tap()
    check('모바일 이번 주: 레이드로 묶고 줄마다 공략 방식', byTitle(await bundlesOf(phone.page, '.day-raid-card:nth-child(3)', '.day-raid-bundle', ':scope > strong', '.day-raid-time-row')), byTitle(expected))
    check('모바일: 공략 방식 배지 글자 12px 이상', await phone.page.evaluate(() => [...document.querySelectorAll('.mode-badge')].filter((el) => el.offsetParent).every((el) => parseFloat(getComputedStyle(el).fontSize) >= 12)), true)
    await phone.page.screenshot({ path: join(out, 'm-mode-day.png') })
    await phone.context.close()
  }

  // 이번 주 신청이 없는 사람: 왼쪽에 신청 폼이 바로 보이고, 오른쪽 칸은 사람이 가장 많이 모인 시간을 보여 준다
  const blank = await open(LOCAL, { schedules: crowd, sidePanel: null })
  await login(blank.page)
  check('신청이 없으면 왼쪽 신청 폼이 보이고 오른쪽은 가장 모인 시간', [await blank.page.locator('.my-column .form-panel').isVisible(), await blank.page.locator('.side-slot-head strong').innerText()], [true, '금요일 12/25 · 21:00'])
  check('신청이 없으면 할 일도 내 일정도 비어 있음', await blank.page.locator('.my-empty').allInnerTexts(), ['지금 할 일이 없어요.', '이번 주 남은 신청이 없어요. 왼쪽 내 레이드 신청에서 시간을 골라 주세요.'])
  await blank.context.close()

  // 세 칸이 안 들어가는 폭(1100px): 왼쪽(신청)은 그대로, 오른쪽에 시간대 상세가 위 · 이번 주 현황이 아래
  const narrow = await open(LOCAL, { schedules: [mine, partner, ...crowd], viewport: { width: 1100, height: 900 }, sidePanel: null })
  await login(narrow.page)
  check('1100px: 왼쪽 칸 오른쪽에 상세가 위, 현황이 아래', await narrow.page.evaluate(() => {
    const [my, center, side] = ['.my-column', '.calendar-panel', '.side-column'].map((selector) => document.querySelector(selector).getBoundingClientRect())
    return my.right <= side.left && my.right <= center.left && side.bottom <= center.top + 1 && document.documentElement.scrollWidth <= window.innerWidth
  }), true)
  await narrow.page.locator(SAT22_SLOT).click()
  await narrow.page.waitForFunction(() => document.querySelector('.side-slot').getBoundingClientRect().top >= -1)
  check('1100px: 아래의 칸을 누르면 위의 상세가 화면에 들어오도록 올라감', [await narrow.page.locator('.side-slot-head strong').innerText(), await narrow.page.evaluate(() => document.querySelector('.side-slot').getBoundingClientRect().top < window.innerHeight)], ['토요일 12/26 · 22:00', true])
  await narrow.context.close()
}

// ---------- 관리자 대신 처리 (2026-12-02 사용자 결정: 상단 '관리자' → 따로 화면, 사람을 고른 뒤 그 사람 신청을 처리) ----------
{
  const ADMINS = { 'raid-calendar-admins-v1': JSON.stringify([NICK]) }
  const mine = sched(NICK, 0, { 토: ['21:00'] }, { id: 'adm-me' })
  // 수요일 20:30: 금 21:00은 확정을 받는 중이다.
  const target = sched('대상원', 1, { 금: ['21:00'] }, { id: 'adm-target', power: '700~800k' })
  const waitToast = (page, text) => page.waitForFunction((t) => [...document.querySelectorAll('.toast-message')].some((el) => el.innerText.includes(t)), text)
  const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('raid-calendar-raid-schedules-v1')))
  const selectionOf = async (page, nickname, mode = '트라이') => Object.fromEntries(Object.entries((await stored(page)).find((entry) => entry.nickname === nickname && entry.mode === mode)?.dayTimeSelection ?? {}).filter(([, times]) => times.length > 0))
  const topbarHeight = (page) => page.evaluate(() => Math.round(document.querySelector('.topbar').getBoundingClientRect().height))

  // 관리자가 아니면 버튼이 없다 (1280px: 상단 높이를 비교하려고 좁은 PC로 본다)
  const plain = await open(LOCAL, { schedules: [mine, target], viewport: { width: 1280, height: 900 }, sidePanel: null })
  await login(plain.page)
  const plainTopbar = await topbarHeight(plain.page)
  check('관리자가 아니면 관리자 버튼 없음', await plain.page.locator('.admin-open-button').count(), 0)
  await plain.context.close()

  const { page, context } = await open(LOCAL, { schedules: [mine, target], viewport: { width: 1280, height: 900 }, sidePanel: null, extraStorage: ADMINS })
  await login(page)
  await page.locator('.admin-open-button').waitFor()
  check('관리자: 상단에 관리자 버튼, 상단은 그대로 한 줄 (1280px)', [await page.locator('.admin-open-button').innerText(), await topbarHeight(page)], ['관리자', plainTopbar])
  await page.locator('.admin-open-button').click()
  const panel = page.locator('.admin-panel')
  check('관리자 화면: 이번 주 신청이 있는 사람이 먼저', [await panel.isVisible(), (await panel.locator('.admin-person > span').allInnerTexts()).slice(0, 2).sort()], [true, ['대상원', NICK].sort()])
  check('관리 기록: 로컬 모드는 남기지 않는다고 알림', (await panel.locator('section', { has: page.locator('#admin-log-title') }).innerText()).includes('관리 기록은 Supabase에 연결했을 때만 남아요.'), true)
  await panel.locator('.admin-person', { hasText: '대상원' }).click()
  const slotRow = panel.locator('.admin-slot').first()
  const slotText = (await slotRow.innerText()).replace(/\s+/g, ' ')
  check('고른 사람의 신청: 시간 · 레이드 · 방식 · 상태와 버튼', [
    slotText.startsWith('금 21:00 무스펠 보통 트라이'),
    slotText.includes('미확정 · 확정 받는 중'),
    await slotRow.locator('button').allInnerTexts(),
  ], [true, true, ['참여 확정', '일정 변경', '옮기기', '빼기']])
  check('저장된 캐릭터 정보를 보여 줌', (await panel.locator('.admin-character').innerText()).includes('검성 · 700~800k · 리딩 불가'), true)
  check('관리자 화면: 누르는 칸은 44px 이상', await page.evaluate(() => [...document.querySelectorAll('.admin-panel button, .admin-panel select, .admin-panel input')].every((el) => el.getBoundingClientRect().height >= 44)), true)

  await slotRow.locator('button', { hasText: '참여 확정' }).click()
  await waitToast(page, '참여를 확정했어요')
  check('대신 참여 확정: 상태가 확정함, 확정 취소 버튼', [(await slotRow.locator('.admin-slot-state').innerText()).includes('확정함'), await slotRow.locator('button', { hasText: '확정 취소' }).count()], [true, 1])
  check('대신 참여 확정: 대상원 이름으로 저장', (await page.evaluate(() => JSON.parse(localStorage.getItem('raid-calendar-slot-status-v1') ?? '[]'))).some((item) => item.nickname === '대상원' && item.status === 'confirmed'), true)

  await slotRow.locator('button', { hasText: '옮기기' }).click()
  await slotRow.locator('.admin-move select').first().selectOption('토')
  await slotRow.locator('.admin-move select').nth(1).selectOption('22:00')
  await slotRow.locator('button', { hasText: '옮기기 확인' }).click()
  await waitToast(page, '로 옮겼어요')
  check('옮기기: 금 21:00 → 토 22:00', await selectionOf(page, '대상원'), { 토: ['22:00'] })
  await page.locator('.toast', { hasText: '로 옮겼어요' }).locator('.toast-action').click()
  await waitToast(page, '옮기기를 되돌렸어요')
  check('옮기기 되돌리기: 다시 금 21:00', await selectionOf(page, '대상원'), { 금: ['21:00'] })

  // 앱을 안 쓰는 사람: 이름을 적고 대신 신청
  await panel.locator('.admin-search input').fill('새회원')
  await panel.locator('.admin-new-person').click()
  const form = panel.locator('.admin-signup')
  const field = (name) => form.locator('.admin-field', { hasText: name }).locator('select, input')
  await field('공략 방식').selectOption('반숙이상')
  await field('요일').selectOption('토')
  await field('시간').selectOption('21:00')
  await form.locator('button[type="submit"]').click()
  check('대신 신청: 직업을 고르지 않으면 안내', await form.locator('.admin-error').innerText(), '직업을 골라 주세요.')
  await field('직업').selectOption('궁성')
  await field('전투력').fill('820')
  await form.locator('button[type="submit"]').click()
  await waitToast(page, '새회원 대신 무스펠 보통 반숙이상 토요일 21:00 신청했어요')
  check('대신 신청: 새회원 이름으로 저장되고 목록에 보임', [await selectionOf(page, '새회원', '반숙이상'), (await panel.locator('.admin-slot').first().innerText()).replace(/\s+/g, ' ').startsWith('토 21:00 무스펠 보통 반숙이상')], [{ 토: ['21:00'] }, true])
  await page.locator('.toast', { hasText: '새회원 대신' }).locator('.toast-action').click()
  await waitToast(page, '대신 신청을 취소했어요')
  check('대신 신청 취소: 넣은 시간이 빠짐', [await selectionOf(page, '새회원', '반숙이상'), await panel.locator('.admin-slot').count()], [{}, 0])
  await form.locator('button[type="submit"]').click()
  await page.waitForFunction(() => document.querySelectorAll('.admin-slot').length === 1)
  await field('요일').selectOption('수')
  await field('시간').selectOption('19:00')
  await form.locator('button[type="submit"]').click()
  await waitToast(page, '이미 지났거나')
  check('대신 신청도 같은 규칙: 지난 시간은 안 됨', await selectionOf(page, '새회원', '반숙이상'), { 토: ['21:00'] })
  await page.screenshot({ path: join(out, 'pc-admin.png') })

  // 빼기 → 되돌리기, 모두 빼기
  await panel.locator('.admin-slot').first().locator('button', { hasText: '빼기' }).click()
  await waitToast(page, '새회원님을 토요일 21:00 무스펠 보통 반숙이상에서 뺐어요')
  check('빼기: 새회원의 신청이 빠짐', await panel.locator('.admin-slot').count(), 0)
  await page.locator('.toast', { hasText: '새회원님을' }).locator('.toast-action').click()
  await waitToast(page, '새회원님을 토요일 21:00 무스펠 보통 반숙이상에 다시 넣었어요')
  check('빼기 되돌리기: 다시 들어옴', await selectionOf(page, '새회원', '반숙이상'), { 토: ['21:00'] })
  // 확인창에서 Esc를 누르면 확인창만 닫히고 관리자 화면은 그대로다.
  await panel.locator('.admin-remove-all').click()
  await page.keyboard.press('Escape')
  check('확인창: Esc는 확인창만 닫음 (관리자 화면은 그대로, 빼지 않음)', [await page.locator('.app-confirm-modal').count(), await page.locator('.admin-panel').count(), (await stored(page)).some((entry) => entry.nickname === '새회원')], [0, 1, true])
  await panel.locator('.admin-remove-all').click()
  await page.locator('.app-confirm-ok', { hasText: '모두 빼기' }).click()
  await waitToast(page, '새회원의 신청을 모두 삭제했어요')
  check('모두 빼기: 새회원 신청 없음', (await stored(page)).filter((entry) => entry.nickname === '새회원').length, 0)

  // 계정: 비밀번호 초기화 (로컬 모드는 이 브라우저의 비밀번호만)
  await page.evaluate(() => {
    const credentials = JSON.parse(localStorage.getItem('raid-calendar-credentials-v1'))
    localStorage.setItem('raid-calendar-credentials-v1', JSON.stringify({ ...credentials, 대상원: { passwordHash: 'x', hintQuestion: '어릴 적 별명은?', hintAnswerHash: 'y' } }))
  })
  await panel.locator('.admin-search input').fill('대상')
  await panel.locator('.admin-person', { hasText: '대상원' }).click()
  await panel.locator('button', { hasText: '비밀번호 초기화' }).click()
  await page.locator('.app-confirm-ok', { hasText: '비밀번호 초기화' }).click()
  await waitToast(page, '대상원의 비밀번호를 초기화했어요')
  check('비밀번호 초기화: 대상원 비밀번호만 지움', Object.keys(await page.evaluate(() => JSON.parse(localStorage.getItem('raid-calendar-credentials-v1')))), [NICK])
  await panel.locator('.admin-close').click()
  check('닫기', await page.locator('.admin-panel').count(), 0)
  await context.close()

  // 휴대폰: 메뉴 ☰ 안에서 열고, 화면 전체를 쓴다
  const phone = await open(LOCAL, { schedules: [mine, target], viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, extraStorage: ADMINS })
  await login(phone.page)
  await phone.page.locator('.mobile-menu-button').tap()
  await phone.page.locator('.mobile-nav-drawer .admin-open-button').tap()
  await phone.page.locator('.admin-person', { hasText: '대상원' }).tap()
  check('모바일 관리자 화면: 화면 전체 · 가로 넘침 없음 · 본문 글자 15px', await phone.page.evaluate(() => {
    const panelRect = document.querySelector('.admin-panel').getBoundingClientRect()
    const body = document.querySelector('.admin-body')
    return [Math.round(panelRect.width), body.scrollWidth <= body.clientWidth, parseFloat(getComputedStyle(document.querySelector('.admin-panel')).fontSize)]
  }), [390, true, 15])
  check('모바일 관리자 화면: 보조 글자 12px 이상', await phone.page.evaluate(() => [...document.querySelectorAll('.admin-panel small, .admin-panel .admin-slot-state, .admin-panel .admin-field, .admin-panel .mode-badge')].every((el) => parseFloat(getComputedStyle(el).fontSize) >= 12)), true)
  await phone.page.screenshot({ path: join(out, 'm-admin.png') })
  // 확인창이 떠 있을 때 뒤로 가기는 확인창만 닫는다.
  await phone.page.locator('.admin-remove-all').tap()
  await phone.page.locator('.app-confirm-modal').waitFor()
  await phone.page.goBack()
  await phone.page.locator('.app-confirm-modal').waitFor({ state: 'detached' })
  check('모바일 확인창: 뒤로 가기는 확인창만 닫음 (관리자 화면은 그대로)', [await phone.page.locator('.app-confirm-modal').count(), await phone.page.locator('.admin-panel').count()], [0, 1])
  await phone.page.goBack()
  await phone.page.waitForFunction(() => !document.querySelector('.admin-panel'))
  check('모바일 관리자 화면: 뒤로 가기로 닫힘 (앱은 그대로)', [await phone.page.locator('.admin-panel').count(), await phone.page.locator('.app-shell').count()], [0, 1])
  await phone.context.close()
}

// ---------- 관리자: 명단의 이름 옆 '빼기'로 바로 빼기 (2026-12-02 사용자 결정) ----------
{
  const ADMINS = { 'raid-calendar-admins-v1': JSON.stringify([NICK]) }
  const mine = sched(NICK, 0, { 토: ['21:00'] }, { id: 'rm-me' })
  // 수요일 20:30: 수 19:00은 이미 시작했고(출발자만 출발), 금 21:00은 대상원까지 23명(대기 3명, 대상원은 가장 늦게 신청)이다.
  const target = sched('대상원', 1, { 수: ['19:00'], 금: ['21:00'] }, { id: 'rm-target', slotSignedAt: { '금|21:00': '2026-12-23T19:30:00+09:00' } })
  const departed = sched('출발자', 2, { 수: ['19:00'] }, { id: 'rm-departed' })
  const schedules = [mine, target, departed, ...crowd]
  const wedRun = { weekStart: '2026-12-23', day: '수', time: '19:00', raidName: '무스펠', difficulty: '보통', mode: '트라이', rallyCalledBy: '출발자', rallyCalledAt: THIS_WEEK, rallyCheckins: ['출발자'], gatheredAt: THIS_WEEK, cleared: null, clearedBy: null }
  const runsStorage = { 'raid-calendar-raid-runs-v1': JSON.stringify([wedRun]) }
  const FRI = '[id="week-slot-금-무스펠 / 보통 / 트라이-21:00"]'
  const WED = '[id="week-slot-수-무스펠 / 보통 / 트라이-19:00"]'
  const waitToast = (page, text) => page.waitForFunction((t) => [...document.querySelectorAll('.toast-message')].some((el) => el.innerText.includes(t)), text)
  const selectionOf = async (page, nickname) => Object.fromEntries(Object.entries((await page.evaluate(() => JSON.parse(localStorage.getItem('raid-calendar-raid-schedules-v1')))).find((entry) => entry.nickname === nickname)?.dayTimeSelection ?? {}).filter(([, times]) => times.length > 0))

  const plain = await open(LOCAL, { schedules, sidePanel: null, extraStorage: runsStorage })
  await login(plain.page)
  await plain.page.locator(FRI).click()
  check('관리자가 아니면 명단에 빼기 · 이름으로 추가 없음, 대기는 한 줄 글자 그대로', [await plain.page.locator('.admin-remove-button').count(), await plain.page.locator('.admin-slot-add').count(), (await plain.page.locator('.side-party .party-waiting').innerText()).startsWith('대기 3명:')], [0, 0, true])
  await plain.context.close()

  const { page, context } = await open(LOCAL, { schedules, sidePanel: null, extraStorage: { ...ADMINS, ...runsStorage } })
  await login(page)
  await page.locator(FRI).click()
  check('관리자: 시간대 상세 명단의 모든 이름 옆에 빼기 (대기 3명도 한 줄씩)', [await page.locator('.side-party .admin-remove-button').count(), await page.locator('.side-party .party-waiting.is-admin .admin-remove-button').count()], [23, 3])
  // 오른쪽 칸 안에는 숨은 명단(펼친 줄)이 있어서, 거기에 관리자 버튼이 두 벌 생기지 않는지도 본다. (모두 보이는 44px 이상이어야 함)
  check('관리자: 오른쪽 칸의 빼기 · 이름으로 추가 칸은 모두 보이고 44px 이상, 옆으로 넘치지 않음', await page.evaluate(() => {
    const side = document.querySelector('.side-column')
    return [...side.querySelectorAll('.admin-remove-button, .admin-slot-add input, .admin-slot-add button')].every((el) => el.getBoundingClientRect().height >= 44) && side.scrollWidth <= side.clientWidth
  }), true)

  // 이름으로 추가: 처음 보는 닉네임은 직업 · 전투력을 정해서, 이미 있는 사람은 저장된 정보로 넣는다.
  const addForm = page.locator('.side-party .admin-slot-add')
  await addForm.locator('input[aria-label="추가할 닉네임"]').fill('신규회원')
  await addForm.locator('button[type="submit"]').click()
  check('이름으로 추가: 처음 보는 닉네임은 직업을 먼저 고르게 함', await addForm.locator('.admin-error').innerText(), '처음 보는 닉네임이에요. 직업을 골라 주세요.')
  await addForm.locator('.admin-field', { hasText: '직업' }).locator('select').selectOption('권성')
  await addForm.locator('.admin-field', { hasText: '전투력' }).locator('input').fill('900')
  await addForm.locator('button[type="submit"]').click()
  await waitToast(page, '신규회원 대신 무스펠 보통 트라이 금요일 21:00 신청했어요')
  check('이름으로 추가: 신규회원이 금 21:00 대기로 들어가고 입력칸은 비워짐', [await selectionOf(page, '신규회원'), (await page.locator('.side-party .party-waiting.is-admin').innerText()).includes('신규회원'), await addForm.locator('input[aria-label="추가할 닉네임"]').inputValue()], [{ 금: ['21:00'] }, true, ''])
  await page.locator('.toast', { hasText: '신규회원 대신' }).locator('.toast-action').click()
  await waitToast(page, '대신 신청을 취소했어요')
  check('이름으로 추가 취소: 신규회원이 빠짐', await selectionOf(page, '신규회원'), {})
  await addForm.locator('input[aria-label="추가할 닉네임"]').fill('대상원')
  check('이름으로 추가: 아는 사람은 저장된 정보로', (await addForm.locator('.admin-note').innerText()).includes('(저장된 정보)로 넣어요'), true)
  await addForm.locator('button[type="submit"]').click()
  await waitToast(page, '대상원은 이미 금요일 21:00에 신청돼 있어요')
  await page.locator('.side-party .admin-removable', { hasText: '대상원' }).locator('.admin-remove-button').click()
  await waitToast(page, '대상원님을 금요일 21:00 무스펠 보통 트라이에서 뺐어요')
  check('빼기: 대상원의 금 21:00만 빠지고 수 19:00은 그대로, 대기는 2명', [await selectionOf(page, '대상원'), await page.locator('.side-party .admin-removable', { hasText: '대상원' }).count(), await page.locator('.side-party .party-waiting.is-admin .admin-remove-button').count()], [{ 수: ['19:00'] }, 0, 2])
  await page.screenshot({ path: join(out, 'pc-admin-remove.png') })
  await page.locator('.toast', { hasText: '대상원님을' }).locator('.toast-action').click()
  await waitToast(page, '대상원님을 금요일 21:00 무스펠 보통 트라이에 다시 넣었어요')
  check('빼기 되돌리기: 다시 들어오고 신청 순서도 그대로 (대기 3번째)', [await selectionOf(page, '대상원'), (await page.locator('.side-party .party-waiting.is-admin .time-member-pill').last().innerText()).includes('대상원')], [{ 수: ['19:00'], 금: ['21:00'] }, true])
  // 시작한 시간: 출발한 사람은 뺄 수 없고, 출발하지 않은 사람만 빼며 '출발 안 함'으로 알린다. 이름으로 추가는 없다.
  await page.locator(WED).click()
  check('시작한 시간: 출발하지 않은 사람에게만 빼기, 이름으로 추가 없음', [
    await page.locator('.side-slot-head strong').innerText(),
    await page.locator('.side-party .admin-remove-button').count(),
    await page.locator('.side-party .admin-removable', { hasText: '출발자' }).count(),
    await page.locator('.side-party .admin-slot-add').count(),
  ], ['수요일 12/23 · 19:00', 1, 0, 0])
  await page.locator('.side-party .admin-removable', { hasText: '대상원' }).locator('.admin-remove-button').click()
  await waitToast(page, "출발하지 않은 대상원님을 수요일 19:00 무스펠 보통 트라이에서 뺐어요. 관리 기록에 '출발 안 함'으로 남겨요.")
  check('출발 안 함으로 빼기: 대상원의 수 19:00이 빠짐', await selectionOf(page, '대상원'), { 금: ['21:00'] })
  await context.close()

  // 휴대폰: 이번 주 탭에서 줄을 펼치면 이름 옆에 빼기
  const phone = await open(LOCAL, { schedules, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, extraStorage: { ...ADMINS, ...runsStorage } })
  await login(phone.page)
  await phone.page.locator('.mobile-tab', { hasText: '이번 주' }).tap()
  await phone.page.locator('.mobile-day-tabs[data-section="day"] .mobile-day-tab', { hasText: '금' }).tap()
  const row = phone.page.locator('[id="day-raid-row-금-무스펠 / 보통 / 트라이-21:00"]')
  await row.locator('.day-raid-time-toggle').tap()
  check('모바일 이번 주: 펼친 명단의 이름 옆에 빼기, 아래에 이름으로 추가, 가로로 넘치지 않음', [
    await row.locator('.day-raid-members .admin-remove-button').count(),
    await row.locator('.admin-slot-add').count(),
    await phone.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    await row.evaluate((el) => [...el.querySelectorAll('.admin-remove-button, .admin-slot-add input, .admin-slot-add button')].every((item) => item.getBoundingClientRect().height >= 44)),
  ], [23, 1, true, true])
  await row.locator('.admin-removable', { hasText: '대상원' }).locator('.admin-remove-button').tap()
  await waitToast(phone.page, '대상원님을 금요일 21:00')
  check('모바일: 빼기', await selectionOf(phone.page, '대상원'), { 수: ['19:00'] })
  await row.locator('.admin-removable').first().scrollIntoViewIfNeeded()
  await phone.page.screenshot({ path: join(out, 'm-admin-remove.png') })
  await phone.context.close()
}

// ---------- 관리자 대신 처리: Supabase 모드는 관리자 비밀번호로 admin_act · admin_account를 부른다 (가짜 Supabase) ----------
{
  const toRow = (e) => ({ id: e.id, nickname: e.nickname, raid_name: e.raidName, difficulty: e.difficulty, mode: e.mode, days: e.days, times: e.times, day_time_selection: e.dayTimeSelection, attendance: e.attendance, class_name: e.className, power: e.power, lead_ready: e.leadReady, updated_at: e.updatedAt })
  const targetRow = toRow(sched('대상원', 1, { 금: ['21:00'] }, { id: 'adm-remote' }))
  const calls = []
  const routes = (context) => context.route(`${FAKE_SUPABASE}/**`, async (route) => {
    const url = route.request().url()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const rpcName = url.includes('/rpc/') ? url.split('/rpc/')[1].split('?')[0] : ''
    if (rpcName) calls.push({ name: rpcName, params: route.request().postDataJSON() })
    let body = url.includes('nickname=eq') ? 'null' : '[]'
    if (rpcName === 'member_login') body = '"ok"'
    else if (rpcName === 'member_is_admin') body = 'true'
    else if (rpcName === 'admin_act') body = JSON.stringify({ statuses: [{ week_start: '2026-12-23', day: '금', time: '21:00', raid_name: '무스펠', difficulty: '보통', mode: '트라이', nickname: '대상원', status: 'confirmed' }] })
    else if (rpcName === 'admin_account') body = '"ok"'
    else if (rpcName === 'admin_recent_actions') body = JSON.stringify({ actions: [
      { id: 3, admin_nickname: NICK, target_nickname: '노쇼원', action: 'member_delete_schedule', params: { p_nickname: '노쇼원', p_raid_name: '무스펠', p_difficulty: '보통', p_mode: '트라이', p_admin_slot: { day: '수', time: '19:00' }, p_admin_reason: 'no_show' }, result: { ok: true }, created_at: '2026-12-23T20:20:00+09:00' },
      { id: 2, admin_nickname: NICK, target_nickname: '대상원', action: 'member_set_slot_status', params: { p_nickname: '대상원', p_day: '금', p_time: '21:00', p_raid_name: '무스펠', p_difficulty: '보통', p_mode: '트라이', p_action: 'confirm' }, result: { ok: true }, created_at: '2026-12-23T20:10:00+09:00' },
      { id: 1, admin_nickname: NICK, target_nickname: '대상원', action: 'member_save_schedule', params: { p_nickname: '대상원', p_schedule: { raid_name: '무스펠', difficulty: '보통', mode: '반숙이상', day_time_selection: { 토: ['21:00'] } } }, result: { error: 'time_conflict' }, created_at: '2026-12-23T20:05:00+09:00' },
    ] })
    else if (rpcName === 'admin_delete_actions') body = JSON.stringify({ deleted: 1 })
    else if (url.includes('/rest/v1/raid_schedules')) body = JSON.stringify([targetRow])
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body })
  })
  const { page, context } = await open(REMOTE, { routes, members: [], extraStorage: { 'raid-calendar-login-v1': NICK, 'raid-calendar-saved-password-v1': PW } })
  await page.locator('.admin-open-button').click()
  await page.locator('.admin-log li').first().waitFor()
  check('이번 주 관리 기록: 시각 · 누가 → 누구 · 무엇을, 출발 안 함 · 안 된 일은 까닭', (await page.locator('.admin-log li').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim()), [
    `12/23(수) 20:20 ${NICK} → 노쇼원 · 수 19:00 무스펠 보통 트라이 빼기 · 출발 안 함 지우기`,
    `12/23(수) 20:10 ${NICK} → 대상원 · 금 21:00 무스펠 보통 트라이 참여 확정 지우기`,
    `12/23(수) 20:05 ${NICK} → 대상원 · 무스펠 보통 반숙이상 신청 저장 (토 21:00) 안 됨 · 같은 레이드를 같은 시간에 신청한 다른 캐릭터가 있어요. 지우기`,
  ])
  // 관리 기록 지우기: 한 건 · 모두 (지우기 전에 묻는다)
  await page.locator('.admin-log li').first().locator('.admin-log-delete').click()
  await page.locator('.app-confirm-ok', { hasText: '지우기' }).click()
  for (let tries = 0; tries < 30 && !calls.some((call) => call.name === 'admin_delete_actions'); tries += 1) await page.waitForTimeout(100)
  await page.locator('.admin-log-clear').click()
  await page.locator('.app-confirm-ok', { hasText: '지우기' }).click()
  for (let tries = 0; tries < 30 && calls.filter((call) => call.name === 'admin_delete_actions').length < 2; tries += 1) await page.waitForTimeout(100)
  check('관리 기록 지우기: 한 건은 그 번호로, 모두 지우기는 번호 없이 (관리자 비밀번호로)', calls.filter((call) => call.name === 'admin_delete_actions').map((call) => [call.params.p_ids, call.params.p_admin_password === PW]), [[[3], true], [null, true]])
  await page.locator('section', { has: page.locator('#admin-log-title') }).screenshot({ path: join(out, 'pc-admin-log.png') })
  const logCalls = () => calls.filter((call) => call.name === 'admin_recent_actions')
  check('관리 기록은 관리자 비밀번호로 불러옴', [logCalls()[0]?.params.p_admin_nickname, logCalls()[0]?.params.p_admin_password === PW], [NICK, true])
  await page.locator('.admin-person', { hasText: '대상원' }).click()
  await page.locator('.admin-slot button', { hasText: '참여 확정' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('.toast-message')].some((el) => el.innerText.includes('참여를 확정했어요')))
  const act = calls.find((call) => call.name === 'admin_act')
  check('Supabase: 대신 처리는 admin_act로 (관리자 비밀번호, 대상 이름, 대상 비밀번호 없음)', [
    act?.params.p_admin_nickname,
    act?.params.p_admin_password === PW,
    act?.params.p_action,
    act?.params.p_params.p_nickname,
    'p_password' in (act?.params.p_params ?? {}),
    calls.some((call) => call.name === 'member_set_slot_status'),
  ], [NICK, true, 'member_set_slot_status', '대상원', false, false])
  for (let tries = 0; tries < 30 && logCalls().length < 2; tries += 1) await page.waitForTimeout(100)
  check('대신 처리를 하면 관리 기록을 다시 불러옴', logCalls().length >= 2, true)
  await page.locator('.admin-panel button', { hasText: '잠금 풀기' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('.toast-message')].some((el) => el.innerText.includes('잠금을 풀었어요')))
  const account = calls.find((call) => call.name === 'admin_account')
  check('Supabase: 잠금 풀기는 admin_account로', [account?.params.p_action, account?.params.p_nickname, account?.params.p_admin_password === PW], ['unlock', '대상원', true])
  await context.close()
}


// ---------- 쉽게 쓰기: 모두 참여 확정 · 접힌 줄 이름 · 모집 글 공유 · 공유 링크 · 캘린더에 넣기 · 할 일이 없을 때 · 파티 탭 고르기 한 줄 ----------
{
  // 지금(수 20:30) 목 21:00 · 금 21:00은 참여 확정을 받는 중이다. 금 21:00은 4/10, 토 22:00은 리더 없이 1/10.
  const mine = sched(NICK, 0, { 목: ['21:00'], 금: ['21:00'] }, { id: 'easy-mine' })
  const others = ['함께1', '함께2', '함께3'].map((name, i) => sched(name, i + 1, { 금: ['21:00'] }, { id: `easy-${i}` }))
  const lonely = sched('혼자원', 1, { 토: ['22:00'] }, { id: 'easy-lonely' })
  const schedules = [mine, ...others, lonely]
  const rowOf = (page, day, time) => page.locator(`[id="day-raid-row-${day}-무스펠 / 보통 / 트라이-${time}"]`)
  const toastHas = (page, text) => page.waitForFunction((t) => [...document.querySelectorAll('.toast-message')].some((el) => el.innerText.includes(t)), text)

  // PC: 모두 참여 확정
  const { page, context } = await open(LOCAL, { schedules })
  await login(page)
  const allButton = page.locator('.confirm-all-button')
  check('모두 참여 확정: 2건이면 한 번에 누르는 버튼', await allButton.innerText(), '2건 모두 참여 확정')
  check('모두 참여 확정: 하나씩 누르는 버튼도 그대로', await page.locator('.confirm-needed-item .primary-button', { hasText: '참여 확정' }).count(), 2)
  await allButton.click()
  await toastHas(page, '2건 모두 참여를 확정했어요')
  check('모두 참여 확정: 두 건 모두 할 일에서 사라짐', [await page.locator('.confirm-needed').count(), await allButton.count()], [0, 0])

  // 접힌 줄: 직업 아이콘 옆에 이름 (리딩 가능이 앞)
  const fri = rowOf(page, '금', '21:00')
  const names = await fri.locator('.day-raid-stack-names').innerText()
  check('접힌 줄: 이름 두 명 + 외 N명', [names.startsWith(`${NICK}, `), names.endsWith(' 외 2명')], [true, true])

  // 모집 글 공유: 사람이 모자란 시간을 펼치면 보이고, PC는 글을 복사한다.
  await page.evaluate(() => {
    window.__copied = ''
    Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async (text) => { window.__copied = text } })
  })
  await fri.locator('.day-raid-time-toggle').click()
  check('모집 글: 모자란 인원 안내', await fri.locator('.slot-share-why').innerText(), '6명 더 있으면 출발할 수 있어요')
  await page.screenshot({ path: join(out, 'pc-easy-share.png') })
  await fri.locator('.slot-share-button').click()
  await toastHas(page, '모집 글을 복사했어요')
  const copied = (await page.evaluate(() => window.__copied)).split('\n')
  check('모집 글: 날짜 · 시간 · 레이드, 인원 · 리딩, 모자란 수', copied.slice(0, 3), ['[그루 성역스케줄] 금요일(12/25) 21:00 무스펠 보통 트라이', '지금 4/10 · 리딩 가능 1명', '6명 더 모여요.'])
  check('모집 글: 그 시간으로 바로 가는 링크', decodeURIComponent(copied[3] ?? ''), '같이 가실 분은 여기서 + 참여: http://localhost:5199/?slot=2026-12-23|금|21:00|무스펠|보통|트라이')

  await context.close()

  // 캘린더에 넣기 (오른쪽 칸의 내 이번 주 일정): 이번 주 남은 내 레이드 2개, 30분 전 알림
  const calendar = await open(LOCAL, { schedules, sidePanel: { open: true, view: 'compact' } })
  await login(calendar.page)
  const [download] = await Promise.all([calendar.page.waitForEvent('download'), calendar.page.locator('.my-week-calendar').click()])
  const ics = readFileSync(await download.path(), 'utf8')
  check('캘린더: 파일 이름', download.suggestedFilename(), '그루-레이드-2026-12-23.ics')
  check('캘린더: 레이드 2개 · 각각 30분 전 알림', [(ics.match(/BEGIN:VEVENT/g) ?? []).length, (ics.match(/TRIGGER:-PT30M/g) ?? []).length], [2, 2])
  check('캘린더: 금 21:00은 한국 시각 그대로 (UTC 12:00)', [ics.includes('DTSTART:20261225T120000Z'), ics.includes('SUMMARY:[레이드] 무스펠 보통 트라이')], [true, true])
  await toastHas(calendar.page, '캘린더 파일로 받았어요')
  await calendar.context.close()

  // PC: 모집 글 링크로 들어오면 로그인 뒤 오른쪽 칸에 그 시간대를 열고, 주소에서 링크를 지운다.
  const link = (week, day, time) => `${LOCAL}?slot=${encodeURIComponent([week, day, time, '무스펠', '보통', '트라이'].join('|'))}`
  const linked = await open(link('2026-12-23', '토', '22:00'), { schedules })
  await login(linked.page)
  await linked.page.locator('.side-slot-head strong', { hasText: '토요일 12/26 · 22:00' }).waitFor({ timeout: 4000 })
  check('링크: PC는 오른쪽 칸에 그 시간대', await linked.page.locator('.side-slot-head strong').innerText(), '토요일 12/26 · 22:00')
  check('링크: 주소에서 지움', linked.page.url().includes('slot='), false)
  check('링크: 리더 없는 시간의 모집 글 안내', await linked.page.locator('.side-slot .slot-share-why').innerText(), '9명 더 있으면 출발할 수 있어요 · 리더 없음')
  await linked.context.close()

  const oldLink = await open(link('2026-12-16', '토', '22:00'), { schedules })
  await login(oldLink.page)
  await toastHas(oldLink.page, '지난주 모집 글이에요')
  check('링크: 지난주 글이면 안내만', oldLink.page.url().includes('slot='), false)
  await oldLink.context.close()

  // 휴대폰: 링크로 들어오면 이번 주 탭에서 그 줄을 펼친다. 공유는 휴대폰 공유 창으로.
  const phoneOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
  const phone = await open(link('2026-12-23', '토', '22:00'), { schedules, ...phoneOptions })
  await login(phone.page)
  const sat = rowOf(phone.page, '토', '22:00')
  await sat.locator('.slot-share-button').waitFor({ timeout: 4000 })
  check('링크: 휴대폰은 이번 주 탭에서 그 줄이 펼쳐짐', [await phone.page.locator('.app-shell').getAttribute('data-mobile-section'), await sat.getAttribute('class').then((c) => c.includes('expanded'))], ['day', true])
  await phone.page.evaluate(() => {
    window.__shared = ''
    navigator.share = async (data) => { window.__shared = data.text }
  })
  await sat.locator('.slot-share-button').scrollIntoViewIfNeeded()
  await phone.page.screenshot({ path: join(out, 'm-easy-share.png') })
  await sat.locator('.slot-share-button').tap()
  await phone.page.waitForFunction(() => window.__shared.length > 0)
  check('모집 글: 휴대폰은 공유 창으로 (리더 없음이면 리딩 가능 환영)', (await phone.page.evaluate(() => window.__shared)).includes('9명 더 모여요. 리딩 가능하신 분 환영해요.'))

  // 파티 탭: 레이드 · 공략 방식 고르기가 한 줄
  await phone.page.locator('.mobile-tab', { hasText: '파티' }).tap()
  const [raidBox, modeBox] = await Promise.all(['레이드', '공략 방식'].map((label) => phone.page.locator(`.mobile-raid-select [aria-label="${label}"]`).boundingBox()))
  check('파티 탭: 레이드 · 공략 방식 고르기가 한 줄, 높이 44px 이상', [Math.round(raidBox.y) === Math.round(modeBox.y), raidBox.height >= 44, modeBox.height >= 44], [true, true, true])
  check('파티 탭: 방식 고르기는 이름만', await phone.page.locator('.mobile-raid-select [aria-label="공략 방식"] option').allInnerTexts(), ['트라이', '반숙이상'])
  await phone.page.screenshot({ path: join(out, 'm-party-selects.png') })
  await phone.context.close()

  // 휴대폰 홈: 할 일이 없으면 사람이 모자란 시간과 + 참여
  const quiet = sched(NICK, 0, { 일: ['21:00'] }, { id: 'easy-quiet' })
  const home = await open(LOCAL, { schedules: [quiet, ...others, lonely], ...phoneOptions })
  await login(home.page)
  const suggest = home.page.locator('.todo-suggest-item')
  await suggest.first().waitFor({ timeout: 4000 })
  check('할 일 없음: 사람이 모자란 시간 2곳까지', await suggest.count(), 2)
  check('할 일 없음: 시간 · 인원 · 리더 · 모자란 수', (await suggest.first().innerText()).replace(/\s+/g, ' ').includes('금 21:00 무스펠 보통 트라이 3/10 · 리더 없음 · 모집 중 · 7명 더'))
  await home.page.screenshot({ path: join(out, 'm-easy-home-suggest.png') })
  await suggest.first().locator('.join-slot-button').tap()
  await home.page.waitForFunction(() => JSON.parse(localStorage.getItem('raid-calendar-raid-schedules-v1')).some((entry) => entry.nickname === '테스트본캐' && (entry.dayTimeSelection?.금 ?? []).includes('21:00')))
  check('할 일 없음: + 참여로 그 자리에서 신청 (탭은 그대로 홈)', await home.page.locator('.app-shell').getAttribute('data-mobile-section'), 'home')
  await home.context.close()

  // PC 오른쪽 칸에는 신청 버튼을 두지 않으므로 할 일이 없어도 + 참여는 나오지 않는다.
  const pcQuiet = await open(LOCAL, { schedules: [quiet, ...others, lonely] })
  await login(pcQuiet.page)
  check('할 일 없음: PC는 한 줄 안내만', [await pcQuiet.page.locator('.todo-suggest').count(), (await pcQuiet.page.locator('.my-todo .my-empty').innerText()).includes('지금 할 일이 없어요')], [0, true])
  await pcQuiet.context.close()
}

// ---------- 건의함: 익명으로 보내고, 관리자는 건의함에서 보고, 쓴 사람은 내 건의에서 상태를 봄 ----------
{
  const ADMINS = { 'raid-calendar-admins-v1': JSON.stringify([NICK]) }
  const BODY = '파티 표 글자가 작아서 잘 안 보여요. 조금 키워 주세요.'
  const { page, context } = await open(LOCAL, { viewport: { width: 1280, height: 900 }, extraStorage: ADMINS })
  await login(page)
  await page.locator('.admin-open-button').waitFor()
  check('건의함: 상단은 1280px에서도 한 줄 (건의하기 · 관리자 함께)', await page.evaluate(() => Math.round(document.querySelector('.topbar').getBoundingClientRect().height) < 90))
  await page.locator('.topbar .suggestion-open-button').click()
  const dialog = page.locator('.suggestion-modal')
  check('건의하기: 이름 없이 전해진다고 안내, 처음엔 보낸 건의 없음', [(await dialog.locator('.suggestion-desc').innerText()).includes('이름 없이'), await dialog.locator('.suggestion-empty').innerText()], [true, '아직 보낸 건의가 없어요.'])
  await dialog.locator('.suggestion-input').fill('좋아요')
  check('건의하기: 5글자보다 짧으면 보내기 막힘', await dialog.locator('.suggestion-send').isDisabled(), true)
  await dialog.locator('.suggestion-input').fill(BODY)
  await dialog.locator('.suggestion-send').click()
  await dialog.locator('.suggestion-notice').waitFor()
  check('건의하기: 보내면 내 건의에 받음으로', [await dialog.locator('.suggestion-item .suggestion-status').innerText(), await dialog.locator('.suggestion-item .suggestion-body').innerText(), await dialog.locator('.suggestion-input').inputValue()], ['받음', BODY, ''])
  await page.screenshot({ path: join(out, 'pc-suggestion.png') })
  check('익명: 저장된 건의에 이름이 없음', await page.evaluate((nick) => !localStorage.getItem('raid-calendar-suggestions-v1').includes(nick), NICK), true)
  await page.keyboard.press('Escape')
  check('건의하기: Esc로 닫힘', await dialog.count(), 0)

  // 관리자: 다시 들어오면 '관리자' 버튼에 새 건의 수, 건의함을 열면 읽음으로
  await page.reload()
  if (await page.locator('#loginNickname').count()) await login(page)
  await page.locator('.admin-open-button .admin-new-count').waitFor({ timeout: 4000 })
  check('관리자 버튼: 새 건의 수', [await page.locator('.admin-open-button .admin-new-count').innerText(), await page.locator('.admin-open-button').getAttribute('title')], ['1', '새 건의 1건'])
  await page.locator('.admin-open-button').click()
  const box = page.locator('.admin-suggestions')
  check('건의함: 처음엔 접혀 있고 새 건의 수만', [await box.locator('.admin-suggestion').count(), await box.locator('.admin-suggestion-new').innerText()], [0, '새 건의 1건'])
  await box.locator('button', { hasText: '건의 보기' }).click()
  await box.locator('.admin-suggestion').first().waitFor()
  check('건의함: 글과 새 건의 표시 (이름 없음)', [await box.locator('.admin-suggestion-status').innerText(), await box.locator('.admin-suggestion-body').innerText(), (await box.innerText()).includes(NICK)], ['새 건의', BODY, false])
  check('건의함: 열면 새 건의 수가 사라짐', await box.locator('.admin-suggestion-new').count(), 0)
  await box.locator('.admin-suggestion button', { hasText: '반영함' }).click()
  await box.locator('.admin-suggestion-status', { hasText: '반영함' }).waitFor()
  await box.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(out, 'pc-admin-suggestion.png') })
  await page.locator('.admin-close').click()
  check('관리자 화면을 닫아도 새 건의 수는 다시 안 붙음 (읽었으니)', await page.locator('.admin-open-button .admin-new-count').count(), 0)

  // 쓴 사람: 내 건의에서 반영함으로 보임
  await page.locator('.topbar .suggestion-open-button').click()
  await dialog.locator('.suggestion-item .suggestion-status', { hasText: '반영함' }).waitFor({ timeout: 4000 })
  check('내 건의: 관리자가 반영함으로 바꾸면 그대로 보임', await dialog.locator('.suggestion-item .suggestion-status').innerText(), '반영함')
  await dialog.locator('.suggestion-close').click()

  // 관리자: 지우기는 먼저 묻는다
  await page.locator('.admin-open-button').click()
  await box.locator('button', { hasText: '건의 보기' }).click()
  await box.locator('.admin-suggestion-delete').click()
  check('건의 지우기: 먼저 물음', await page.locator('.app-confirm-modal h3').innerText(), '이 건의를 지울까요?')
  await page.locator('.app-confirm-ok', { hasText: '지우기' }).click()
  await box.locator('.admin-empty', { hasText: '아직 온 건의가 없어요.' }).waitFor()
  check('건의 지우기: 목록에서 사라짐', await box.locator('.admin-suggestion').count(), 0)
  await context.close()

  // 휴대폰: 메뉴(☰)에서 열고, 뒤로 가기로 닫음 (앱은 그대로)
  const phone = await open(LOCAL, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  await login(phone.page)
  await phone.page.locator('.mobile-menu-button').tap()
  await phone.page.locator('.mobile-nav-drawer .suggestion-open-button').tap()
  await phone.page.locator('.suggestion-modal').waitFor()
  check('휴대폰 건의하기: 글 상자 16px (아이폰 확대 막기) · 보내기 높이 44px 이상', await phone.page.evaluate(() => [
    parseFloat(getComputedStyle(document.querySelector('.suggestion-input')).fontSize),
    document.querySelector('.suggestion-send').getBoundingClientRect().height >= 44,
  ]), [16, true])
  await phone.page.locator('.suggestion-input').fill('모바일에서도 건의를 보내 봐요.')
  await phone.page.screenshot({ path: join(out, 'm-suggestion.png') })
  await phone.page.goBack()
  await phone.page.locator('.suggestion-modal').waitFor({ state: 'detached' })
  check('휴대폰 건의하기: 뒤로 가기로 닫힘 (앱은 그대로)', [await phone.page.locator('.suggestion-modal').count(), await phone.page.locator('.app-shell').count()], [0, 1])
  await phone.context.close()
}

await browser.close()
console.log(failures ? `\n실패 ${failures}건` : '\n모두 통과')
process.exit(failures ? 1 : 0)
