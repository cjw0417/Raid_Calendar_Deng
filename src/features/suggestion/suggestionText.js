// 건의함 글자: 상태 이름 · 날짜 (건의하기 창과 관리자 화면이 함께 쓴다)

// 쓴 사람에게 보이는 상태 이름 (관리자 화면은 'new'를 '새 건의'로 적는다)
export const SUGGESTION_STATUS_LABELS = {
  new: '받음',
  read: '읽음',
  done: '반영함',
  declined: '안 하기로 함',
}

// 'YYYY-MM-DD' → 'M/D'
export const formatSuggestionDate = (value) => {
  const [, month, day] = String(value ?? '').split('-')
  return month && day ? `${Number(month)}/${Number(day)}` : ''
}
