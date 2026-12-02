// 사용 가이드: 화면 그림에 번호를 붙이고, 같은 번호로 설명하는 설계도 모양의 도움말.
// 화면이나 버튼 이름을 바꾸면 이 파일의 그림과 설명도 함께 고친다.
import { useEffect, useRef, useState } from 'react'
import { getClassIconPath } from '../../lib/schedule'
import { ModeBadge } from '../../components/common'
import './usage-guide.css'

// 그림 위의 번호표
function Pin({ n }) {
  return <i className="ug-pin" aria-hidden="true">{n}</i>
}

// 그림 속 사람 한 줄 (직업 아이콘 + 이름 + 표시)
function Person({ className, name, children }) {
  return (
    <span className="ug-person">
      <img src={getClassIconPath(className)} alt="" width="18" height="18" />
      <span>{name}</span>
      {children}
    </span>
  )
}

const DAYS = ['수', '목', '금', '토', '일', '월', '화']

function DayStrip({ active }) {
  return (
    <div className="ug-days">
      {DAYS.map((day) => (
        <span key={day} className={day === active ? 'is-on' : undefined}>{day}</span>
      ))}
    </div>
  )
}

// 장마다: 그림(figure) + 번호 설명(steps) + 알아 두기(notes)
const CHAPTERS = [
  {
    id: 'flow',
    nav: '한눈에 보기',
    title: '한 주는 이렇게 흘러가요',
    lead: '한 주는 수요일 0시에 새로 시작해요. 아래 다섯 가지만 순서대로 하면 돼요.',
    figure: (
      <>
        <ol className="ug-flow">
          <li><strong>신청</strong><span>갈 수 있는 시간을 골라 저장</span></li>
          <li><strong>참여 확정</strong><span>이틀 전 13시 ~ 전날 0시</span></li>
          <li><strong>준비 확인</strong><span>시작 1시간 전부터</span></li>
          <li><strong>출발</strong><span>모두 준비되면</span></li>
          <li><strong>클리어</strong><span>끝난 뒤 기록</span></li>
        </ol>
        <div className="ug-card">
          <span className="ug-caption">휴대폰 화면 아래의 탭</span>
          <div className="ug-tabbar is-five">
            <span className="is-on"><Pin n={1} />홈</span>
            <span><Pin n={2} />이번 주</span>
            <span><Pin n={3} />파티</span>
            <span><Pin n={4} />신청</span>
            <span><Pin n={5} />인원</span>
          </div>
        </div>
        <div className="ug-card">
          <Pin n={6} />
          <div className="ug-row"><strong>성역스케줄</strong><span className="ug-btn">☰ 메뉴</span></div>
        </div>
      </>
    ),
    steps: [
      ['홈', '지금 할 일(참여 확정 · 준비 완료 · 클리어 · 일정 변경 알림)과 내 이번 주 일정이 한곳에 있어요. 일정을 누르면 그 시간으로 가요. 내 이번 주 일정의 캘린더에 넣기를 누르면 이번 주 레이드가 휴대폰 캘린더에 들어가고, 시작 30분 전에 캘린더가 알려 줘요.'],
      ['이번 주', '요일별로 누가 오는지 보고, 사람이 모인 시간에 바로 참여해요. 시간 줄을 누르면 인원과 버튼이 펼쳐져요.'],
      ['파티', '시간마다 A · B 파티가 어떻게 나뉘는지 봐요.'],
      ['신청', '레이드를 고르고 갈 수 있는 시간을 눌러 저장해요.'],
      ['인원', '이번 주에 클리어한 사람과, 레이드별로 누가 신청했는지 봐요.'],
      ['메뉴', '사용 가이드, 건의하기, 비밀번호 변경, 부캐 관리, 로그아웃이 있어요.'],
    ],
    notes: [
      'PC에서는 왼쪽에 신청, 가운데에 이번 주 현황 · 파티 표, 오른쪽에 지금 할 일 · 내 이번 주 일정 · 시간대 상세가 함께 보여요. 사용 가이드와 건의하기는 왼쪽 위 앱 이름 옆에 있어요.',
      '휴대폰은 이번 주에 이미 신청했다면 홈에서, 아직 신청이 없으면 신청 화면에서 시작해요.',
      '휴대폰 홈에 지금 할 일이 없으면 사람이 모자란 시간이 두 곳까지 나와요. 그 자리에서 + 참여를 누를 수 있어요.',
      '준비 확인이 시작됐거나 레이드가 진행 중이면, 홈이 아닌 탭에서도 화면 맨 위에 그 레이드의 버튼이 떠요.',
    ],
  },
  {
    id: 'signup',
    nav: '신청하기',
    title: '레이드 신청하기',
    lead: '신청 탭에서 위에서 아래로 세 가지를 정하고 저장해요.',
    figure: (
      <>
        <div className="ug-card">
          <Pin n={1} />
          <span className="ug-caption">내 캐릭터</span>
          <div className="ug-row">
            <Person className="수호성" name="새벽바람"><span className="ug-muted">수호성 · 850k · 리딩 가능</span></Person>
            <span className="ug-btn">정보 수정</span>
          </div>
        </div>
        <div className="ug-card">
          <Pin n={2} />
          <span className="ug-caption">신청할 레이드</span>
          <div className="ug-row"><strong>무스펠 · 보통 · 트라이</strong><span className="ug-btn">변경</span></div>
        </div>
        <div className="ug-card">
          <Pin n={3} />
          <span className="ug-caption">요일 · 시간</span>
          <DayStrip active="토" />
          <div className="ug-times">
            <span>20:00</span><span className="is-on">✓ 21:00</span><span>22:00</span>
            <span>23:00</span><span>24:00</span>
          </div>
        </div>
        <div className="ug-card">
          <Pin n={4} />
          <span className="ug-btn is-primary is-wide">시간 1개 저장하기</span>
        </div>
        <div className="ug-card">
          <Pin n={5} />
          <span className="ug-caption">내 신청 목록</span>
          <div className="ug-row"><span><strong>무스펠 보통</strong> <span className="ug-muted">토 21:00</span></span><span className="ug-btns"><span className="ug-btn">수정</span><span className="ug-btn">삭제</span></span></div>
        </div>
      </>
    ),
    steps: [
      ['내 캐릭터', '직업, 전투력, 리딩 여부를 정해요. 한 번 정하면 계속 쓰여요. 부캐가 있으면 여기서 신청할 캐릭터를 골라요.'],
      ['신청할 레이드', '레이드, 난이도, 공략 방식(트라이 · 반숙이상)을 골라요.'],
      ['요일 · 시간', '갈 수 있는 시간을 모두 눌러요. PC에서는 끌어서 여러 칸을 고를 수 있고, 요일이나 시간 머리를 누르면 그 줄 전체가 골라져요. 24:00은 그 요일 밤 12시예요.'],
      ['저장하기', '눌러야 반영돼요. 고른 시간을 모두 빼면 버튼이 신청 삭제로 바뀌어요.'],
      ['내 신청 목록', '저장한 신청을 고치거나 지워요. 지운 직후에는 알림에 되돌리기가 떠요.'],
    ],
    notes: [
      '요일 · 시간은 레이드 · 난이도 · 공략 방식 조합마다 따로 저장돼요. 같은 시간에 다른 레이드도 함께 신청할 수 있어요.',
      '수요일 리셋 뒤에는 지난 신청 불러오기로 지난주 신청을 골라 다시 등록할 수 있어요.',
      '에라쿠스 유적은 캐릭터마다 일주일에 5번까지 들어갈 수 있어요. 루드라 챌린지는 전투력 1.2M 이상이어야 신청돼요.',
    ],
  },
  {
    id: 'join',
    nav: '참여하기',
    title: '사람이 모인 시간에 참여하기',
    lead: '이번 주 탭에서 누가 언제 가는지 보고, 마음에 드는 시간에 바로 들어가요.',
    figure: (
      <>
        <div className="ug-card">
          <Pin n={1} />
          <div className="ug-row"><span><span className="ug-caption">추천 시간</span> <strong>토 21:00</strong> · <span className="ug-ok">출발 가능</span></span><span className="ug-muted">3곳 보기 ▾</span></div>
        </div>
        <div className="ug-card">
          <Pin n={2} />
          <div className="ug-row"><DayStrip active="토" /></div>
          <div className="ug-row"><strong>12/5 (토)</strong><span className="ug-btn"><Pin n={5} />내 레이드만</span></div>
        </div>
        <div className="ug-card">
          <span className="ug-caption">무스펠 보통</span>
          <div className="ug-line">
            <Pin n={3} />
            <span><ModeBadge mode="트라이" /> <strong>21:00</strong> <span className="ug-ok">9/10</span> ▾ <span className="ug-muted">새벽바람, 달빛검 외 7명</span></span>
            <span className="ug-chip is-me">내 시간</span>
          </div>
          <div className="ug-line">
            <span><ModeBadge mode="반숙이상" /> <strong>22:00</strong> 4/10 · <span className="ug-muted">리더 없음</span></span>
            <span className="ug-btn is-join"><Pin n={4} />+ 참여</span>
          </div>
          <div className="ug-line">
            <span className="ug-muted">6명 더 있으면 출발할 수 있어요 · 리더 없음</span>
            <span className="ug-btn"><Pin n={6} />모집 글 공유</span>
          </div>
        </div>
      </>
    ),
    steps: [
      ['추천 시간', '사람이 많이 모인 시간 세 곳이에요. 정원이 차고 리딩 가능한 사람이 있으면 출발 가능으로 나와요. 누르면 그 시간으로 이동해요.'],
      ['요일', '보고 싶은 요일을 눌러요. 지난 요일은 접혀 있어요.'],
      ['시간 줄', '같은 레이드 · 난이도끼리 묶여 있고, 줄 앞에 트라이 · 반숙이상이 적혀 있어요. 접혀 있어도 시간 · 인원과 이름 두 명(외 몇 명)이 보이고, 누르면 펼쳐져서 누가 신청했는지, 누가 리딩 가능한지 다 보여요.'],
      ['+ 참여', '누르면 그 시간에 바로 신청돼요. 잘못 눌렀으면 곧바로 뜨는 알림에서 취소를 눌러요.'],
      ['내 레이드만', '내가 신청한 시간만 골라서 봐요.'],
      ['모집 글 공유', '사람이나 리더가 모자란 시간을 펼치면 나와요. 휴대폰은 공유 창이 열려 디스코드를 고르면 되고, PC는 글이 복사돼서 디스코드 채팅에 붙여 넣으면 돼요. 글 속 링크를 누른 사람은 그 시간이 펼쳐진 화면으로 바로 와요.'],
    ],
    notes: [
      '시간마다 먼저 신청한 10명이 1공대, 그다음 10명이 2공대예요. 2공대까지 다 차면 대기이고, 버튼이 + 대기로 바뀌어요. 앞사람이 빠지면 순서대로 올라가요.',
      '에라쿠스 유적은 5명이 1파티, 그다음 5명이 2파티예요.',
      '시간을 다시 저장해도 신청 순서는 그대로예요.',
    ],
  },
  {
    id: 'confirm',
    nav: '참여 확정',
    title: '참여 확정과 일정 변경',
    lead: '레이드가 가까워지면 정말 갈 사람인지 확정을 받아요. 못 가게 됐으면 일정 변경으로 자리를 넘겨요.',
    figure: (
      <>
        <div className="ug-card is-alert">
          <Pin n={1} />
          <strong>참여 확정이 필요해요 <span className="ug-warn">2건</span></strong>
          <span className="ug-btn is-primary is-wide"><Pin n={6} />2건 모두 참여 확정</span>
          <span>토 21:00 무스펠 보통 · 트라이 · <span className="ug-warn">목 24:00까지</span></span>
          <div className="ug-btns">
            <span className="ug-btn is-primary"><Pin n={2} />참여 확정</span>
            <span className="ug-btn"><Pin n={3} />일정 변경</span>
          </div>
          <span>토 22:00 비탄의 설원 보통 · 반숙이상 · <span className="ug-warn">목 24:00까지</span></span>
        </div>
        <div className="ug-card">
          <Pin n={4} />
          <span className="ug-caption">21:00 · 참여 확정 2/3</span>
          <Person className="수호성" name="새벽바람"><span className="ug-chip is-ok">확정</span></Person>
          <Person className="검성" name="달빛검"><span className="ug-chip is-ok">확정</span></Person>
          <Person className="치유성" name="은하치유"><span className="ug-chip">미확정</span></Person>
        </div>
        <div className="ug-card">
          <Pin n={5} />
          <span><span className="ug-caption">일정 변경 1명</span> 밤비살성</span>
        </div>
      </>
    ),
    steps: [
      ['확정이 필요한 시간', '확정을 받는 동안, 내가 신청한 시간이 마감 시각과 함께 맨 위에 나와요. (휴대폰은 홈, PC는 오른쪽의 지금 할 일)'],
      ['참여 확정', '갈 거면 눌러요. 명단의 내 이름에 확정이 붙어요. 마감 전에는 다시 눌러 취소할 수 있어요.'],
      ['일정 변경', '다른 시간에 가게 됐거나 못 가게 됐으면 눌러요. 그 시간 신청에서 빠지고 대기자가 올라와요. 잘못 눌렀으면 알림의 되돌리기를 눌러요.'],
      ['확정 · 미확정', '명단에서 누가 확정했는지 보여요. 확정하지 않아도 자리는 그대로이고 미확정으로만 보여요.'],
      ['일정 변경 줄', '일정 변경으로 빠진 사람의 이름이 그 시간에 남아서, 누가 빠졌는지 알 수 있어요.'],
      ['모두 참여 확정', '확정할 시간이 2건 이상이면 나와요. 한 번에 모두 확정해요. 하나만 확정하려면 그 줄의 참여 확정을 눌러요.'],
    ],
    notes: [
      '확정은 레이드 이틀 전 13시부터 전날 0시까지 받아요. 예를 들어 토요일 레이드는 목요일 13시부터 목요일 밤 12시까지예요.',
      '수요일 · 목요일 레이드는 수요일 0시부터 시작 2시간 전까지 받아요.',
      '확정 마감 뒤에 새로 신청한 시간은 바로 확정으로 들어가요.',
      '일정 변경은 레이드가 시작하기 전까지 누를 수 있어요.',
    ],
  },
  {
    id: 'rally',
    nav: '준비 확인',
    title: '준비 확인하고 출발하기',
    lead: '시작 1시간 전부터 버튼이 나와요. 휴대폰은 홈의 지금 할 일과 이번 주 탭의 내 시간 줄, PC는 오른쪽의 지금 할 일과 시간대 상세에 있어요.',
    figure: (
      <>
        <div className="ug-card">
          <strong>토요일 21:00 · 무스펠 보통 트라이</strong>
          <span className="ug-muted">40분 후 · 9/10 · 리딩 가능 2명</span>
          <span className="ug-btn is-primary"><Pin n={1} />📣 준비 확인</span>
        </div>
        <div className="ug-card">
          <div className="ug-row"><span className="ug-warn">준비 3/9명</span><span className="ug-btn is-primary"><Pin n={2} />✓ 준비 완료</span></div>
          <span className="ug-muted">아직 6명 · 달빛검, 은하치유 …</span>
        </div>
        <div className="ug-card">
          <div className="ug-btns">
            <span className="ug-btn"><Pin n={3} />▶ 이 인원으로 시작</span>
            <span className="ug-btn"><Pin n={5} />📣 다시 알림</span>
          </div>
        </div>
        <div className="ug-card">
          <div className="ug-row"><span className="ug-ok">출발 8/9</span><span className="ug-btn"><Pin n={4} />출발 인원</span></div>
        </div>
      </>
    ),
    steps: [
      ['준비 확인', '시작 1시간 전부터, 그 시간에 신청한 사람이면 누구나 누를 수 있어요. 누르면 같은 시간 사람들에게 디스코드로 알림이 가요.'],
      ['준비 완료', '각자 눌러요. 정원에 든 사람이 모두 누르면 전원 준비가 돼요. 아직 안 누른 사람의 이름이 아래에 보여요.'],
      ['이 인원으로 시작', '다 모이지 않았어도 지금 모인 사람으로 출발할 때 눌러요. 실제로 갈 사람을 골라서 시작해요.'],
      ['출발 인원', '출발한 뒤에 실제로 간 사람을 고쳐요. 대신 들어온 사람을 넣을 수도 있어요.'],
      ['다시 알림', '디스코드로 한 번 더 알려요. 준비 확인을 잘못 시작했으면 확인 취소(×)로 없던 일로 해요.'],
    ],
    notes: [
      '버튼은 내가 신청한 시간에만 보여요. 남의 시간은 준비 중, 출발, 클리어 같은 진행 상태만 보여요.',
      '2공대(2파티)가 있으면 준비 확인, 출발, 클리어를 공대마다 따로 해요.',
    ],
  },
  {
    id: 'clear',
    nav: '클리어',
    title: '클리어 기록하기',
    lead: '출발한 뒤에 클리어 버튼이 나와요. 레이드에 따라 누르는 방법이 달라요.',
    figure: (
      <>
        <div className="ug-card">
          <span className="ug-caption">비탄의 설원 · 무스펠</span>
          <div className="ug-row">
            <span className="ug-ok">전원 준비 10/10명</span>
            <span className="ug-btns"><span className="ug-muted">클리어</span><span className="ug-btn is-round"><Pin n={1} />○</span><span className="ug-btn is-round">✕</span></span>
          </div>
        </div>
        <div className="ug-card">
          <span className="ug-caption">에라쿠스 유적</span>
          <div className="ug-row">
            <span className="ug-ok">클리어 2회</span>
            <span className="ug-btns"><span className="ug-btn is-primary"><Pin n={2} />+1 클리어</span><span className="ug-btn"><Pin n={3} />되돌리기</span></span>
          </div>
          <div className="ug-row">
            <span className="ug-caption"><Pin n={4} />남은 횟수</span>
            <span className="ug-btns"><span className="ug-chip is-me">새벽바람 3/5</span><span className="ug-chip">달빛검 1/5</span></span>
          </div>
        </div>
      </>
    ),
    steps: [
      ['클리어 ○ · ✕', '비탄의 설원과 무스펠은 깼으면 ○, 못 깼으면 ✕를 눌러요. ○를 누르면 클리어한 사람의 이번 주 같은 난이도 신청 중 아직 시작하지 않은 시간이 일정에서 자동으로 빠지고, 그 자리는 대기자가 채워요.'],
      ['+1 클리어', '에라쿠스 유적은 클리어할 때마다 눌러요. 준비 완료를 누른 사람이 1회씩 차감돼요.'],
      ['되돌리기', '잘못 눌렀으면 눌러요. 차감한 횟수도 함께 돌아와요.'],
      ['남은 횟수', '에라쿠스 유적은 캐릭터마다 일주일에 5번이에요. 다 쓰면(0/5) 아직 시작하지 않은 에라쿠스 신청이 일정에서 자동으로 빠져요.'],
    ],
    notes: [
      '이번 주에 누가 클리어했는지는 인원 탭(PC는 클리어 탭)에서 볼 수 있어요. 수요일 0시에 새로 시작해요.',
      '레기온 밖에서 따로 돌았거나 잘못 차감됐으면, 신청 탭에서 에라쿠스 유적을 고른 뒤 이번 주 남은 횟수의 −1 · +1로 맞춰요.',
    ],
  },
  {
    id: 'party',
    nav: '파티 · 배치',
    title: '파티 표 보기와 배치 바꾸기',
    lead: '파티 탭에서 시간마다 파티가 어떻게 나뉘는지 봐요. 리딩 가능한 사람은 배치를 손볼 수 있어요.',
    figure: (
      <>
        <div className="ug-card">
          <Pin n={1} />
          <div className="ug-btns"><span className="ug-chip is-me">무스펠 보통 12</span><span className="ug-chip">무스펠 어려움 0</span></div>
          <div className="ug-btns"><span className="ug-caption">공략 방식</span><span className="ug-chip is-me">트라이 12</span><span className="ug-chip">반숙이상 0</span></div>
        </div>
        <div className="ug-card">
          <div className="ug-row"><span><strong>21:00</strong> <span className="ug-ok">10/10 · 대기 2</span></span><span className="ug-btn is-join"><Pin n={4} />⇄ 배치</span></div>
          <div className="ug-cols">
            <div>
              <span className="ug-caption"><Pin n={2} />1공대 A</span>
              <Person className="수호성" name="새벽바람"><i className="ug-ring" title="리딩 가능"><Pin n={3} /></i></Person>
              <Person className="검성" name="달빛검" />
              <Person className="치유성" name="은하치유" />
            </div>
            <div>
              <span className="ug-caption">1공대 B</span>
              <Person className="수호성" name="바위수호"><i className="ug-ring" title="리딩 가능" /></Person>
              <Person className="궁성" name="솔잎궁" />
              <Person className="호법성" name="하늘호법" />
            </div>
          </div>
          <span className="ug-muted">2공대 2/10 · 구름마도, 별정령</span>
        </div>
      </>
    ),
    steps: [
      ['레이드 고르기', '레이드 · 난이도를 고르고 공략 방식(트라이 · 반숙이상)을 골라요. PC는 공략 방식이 그 아래 줄에, 휴대폰은 같은 줄 오른쪽에 있어요. 레이드 옆의 숫자는 신청한 사람 수예요.'],
      ['A · B 파티', '한 공대는 5명씩 A · B 두 파티예요. 리딩 가능한 사람과 치유성을 양쪽에 나누고, 전투력이 비슷해지도록 자동으로 나눠요.'],
      ['리딩 표시', '이름 옆의 빨간 동그라미가 리딩 가능한 사람이에요.'],
      ['배치', '그 시간에 리딩 가능으로 신청한 사람에게만 보여요. 누른 뒤 사람을 다른 공대, A · B, 대기로 옮기고 완료를 누르면 모두에게 같은 배치로 보여요.'],
    ],
    notes: [
      '배치를 바꿀 때 PC에서는 사람을 끌어서 옮기고, 휴대폰에서는 사람을 누른 다음 옮길 자리를 눌러요.',
      '준비 확인과 클리어 인원도 바꾼 배치를 따라요.',
    ],
  },
  {
    id: 'account',
    nav: '부캐 · 비밀번호',
    title: '부캐 관리와 비밀번호',
    lead: '휴대폰은 오른쪽 위의 메뉴(☰)에서, PC는 화면 오른쪽 위의 버튼에서 열어요.',
    figure: (
      <>
        <div className="ug-card">
          <div className="ug-row"><strong>새벽바람</strong><span className="ug-muted">메뉴</span></div>
          <span className="ug-btn is-wide">사용 가이드</span>
          <span className="ug-btn is-wide"><Pin n={2} />비밀번호 변경</span>
          <span className="ug-btn is-wide"><Pin n={1} />부캐 관리</span>
          <span className="ug-btn is-wide">로그아웃</span>
        </div>
        <div className="ug-card">
          <Pin n={3} />
          <span className="ug-caption">로그인 화면</span>
          <span className="ug-link">비밀번호를 잊으셨나요?</span>
        </div>
      </>
    ),
    steps: [
      ['부캐 관리', '부캐 닉네임을 넣어 본캐에 연결해요. 부캐로 비밀번호를 정해 둔 적이 있으면 그 비밀번호도 넣어요. 연결하면 본캐로 로그인한 채 신청 탭에서 캐릭터를 골라 부캐 신청도 할 수 있어요.'],
      ['비밀번호 변경', '지금 비밀번호와 새 비밀번호를 넣어요. 비밀번호는 숫자 4자리 이상이에요.'],
      ['비밀번호를 잊었을 때', '로그인 화면에서 비밀번호를 잊으셨나요?를 눌러요. 처음에 정해 둔 찾기 질문에 답하면 새 비밀번호를 정할 수 있어요.'],
    ],
    notes: [
      '본캐와 부캐는 같은 레이드를 같은 요일 · 시간에 함께 신청할 수 없어요.',
      '찾기 질문을 정하지 않았다면 레기온 운영진에게 비밀번호 초기화를 부탁해 주세요.',
    ],
  },
]

// 자주 묻는 것
const FAQ = [
  ['정원이 찼는데 신청하면 어떻게 되나요?', '2공대(2파티)로 들어가고, 2공대도 차면 대기예요. 앞사람이 빠지면 신청한 순서대로 올라가요.'],
  ['참여 확정을 못 눌렀어요.', '자리는 그대로예요. 명단에 미확정으로만 보여요. 마감 전이라면 지금 눌러도 돼요.'],
  ['잘못 눌렀어요.', '참여, 일정 변경, 삭제, +1 클리어는 누른 직후 뜨는 알림에서 되돌리기(취소)를 누르면 돼요. 알림은 8초쯤 떠 있어요.'],
  ['저장했는데 파티 표에 안 보여요.', '저장하기를 눌렀는지, 파티 탭에서 같은 레이드 · 난이도 · 공략 방식을 골랐는지 확인해 주세요.'],
  ['지난주와 똑같이 신청하고 싶어요.', '수요일 리셋 뒤 신청 탭 위쪽에 지난 신청 불러오기가 떠요. 다시 등록할 신청을 골라 불러오면 돼요.'],
  ['관리자에게 건의하고 싶어요.', '휴대폰은 메뉴(☰), PC는 왼쪽 위의 건의하기에서 보내요. 이름은 남지 않아서 관리자도 누가 썼는지 몰라요. 보낸 건의가 읽음 · 반영함 · 안 하기로 함 중 어떻게 됐는지는 그 기기의 건의하기 아래 내 건의에서 봐요. (다른 기기에서는 안 보여요)'],
  ['앱처럼 쓰고 싶어요.', '휴대폰 브라우저 메뉴의 홈 화면에 추가를 누르면 아이콘이 생기고 앱처럼 열려요.'],
  ['직접 누르기 어려워요. 비밀번호와 찾기 답도 다 잊었어요.', '관리자(조댕)에게 부탁하면 대신 신청 · 빼기 · 옮기기, 참여 확정 · 일정 변경 · 준비 완료, 비밀번호 초기화를 해 줘요. 직접 누른 것과 똑같이 처리돼요.'],
]

export default function UsageGuide({ onClose }) {
  const [activeId, setActiveId] = useState(CHAPTERS[0].id)
  const bodyRef = useRef(null)
  const closeRef = useRef(null)

  // 열리면 닫기 버튼에 초점을 둬서 키보드로 바로 닫을 수 있게 한다.
  useEffect(() => {
    closeRef.current?.focus()
  }, [])

  const goTo = (id) => {
    setActiveId(id)
    bodyRef.current?.querySelector(`[data-chapter="${id}"]`)?.scrollIntoView({ block: 'start' })
  }

  // 읽고 있는 장을 위쪽 바로가기에 표시한다.
  const handleScroll = () => {
    const body = bodyRef.current

    if (!body) {
      return
    }

    const top = body.getBoundingClientRect().top + 24
    let current = CHAPTERS[0].id

    body.querySelectorAll('[data-chapter]').forEach((section) => {
      if (section.getBoundingClientRect().top <= top) {
        current = section.dataset.chapter
      }
    })

    setActiveId((prev) => (prev === current ? prev : current))
  }

  return (
    <div className="usage-guide-backdrop" onClick={onClose}>
      <div className="usage-guide" role="dialog" aria-modal="true" aria-label="사용 가이드" onClick={(event) => event.stopPropagation()}>
        <header className="usage-guide-head">
          <div>
            <h2>사용 가이드</h2>
            <p>그림의 번호와 설명의 번호가 같아요.</p>
          </div>
          <button type="button" className="usage-guide-close" ref={closeRef} onClick={onClose}>
            닫기
          </button>
        </header>

        <nav className="usage-guide-nav" aria-label="가이드 바로가기">
          {[...CHAPTERS, { id: 'faq', nav: '자주 묻는 것' }].map((chapter) => (
            <button
              key={chapter.id}
              type="button"
              className={activeId === chapter.id ? 'active' : undefined}
              aria-current={activeId === chapter.id ? 'true' : undefined}
              onClick={() => goTo(chapter.id)}
            >
              {chapter.nav}
            </button>
          ))}
        </nav>

        <div className="usage-guide-body" ref={bodyRef} onScroll={handleScroll}>
          {CHAPTERS.map((chapter, index) => (
            <section key={chapter.id} className="ug-chapter" data-chapter={chapter.id}>
              <div className="ug-chapter-head">
                <span className="ug-chapter-no">{index + 1} / {CHAPTERS.length + 1}</span>
                <h3>{chapter.title}</h3>
                <p className="ug-lead">{chapter.lead}</p>
              </div>
              <div className="ug-sheet">
                <div className="ug-figure" aria-hidden="true">{chapter.figure}</div>
                <ol className="ug-steps">
                  {chapter.steps.map(([name, text], stepIndex) => (
                    <li key={name}>
                      <i className="ug-num">{stepIndex + 1}</i>
                      <div><strong>{name}</strong>{text}</div>
                    </li>
                  ))}
                </ol>
              </div>
              <div className="ug-notes">
                <strong>알아 두면 좋아요</strong>
                <ul>
                  {chapter.notes.map((note) => <li key={note}>{note}</li>)}
                </ul>
              </div>
            </section>
          ))}

          <section className="ug-chapter" data-chapter="faq">
            <div className="ug-chapter-head">
              <span className="ug-chapter-no">{CHAPTERS.length + 1} / {CHAPTERS.length + 1}</span>
              <h3>자주 묻는 것</h3>
            </div>
            <dl className="ug-faq">
              {FAQ.map(([question, answer]) => (
                <div key={question}>
                  <dt>{question}</dt>
                  <dd>{answer}</dd>
                </div>
              ))}
            </dl>
          </section>

          <button type="button" className="usage-guide-done" onClick={onClose}>
            가이드 닫기
          </button>
        </div>
      </div>
    </div>
  )
}
