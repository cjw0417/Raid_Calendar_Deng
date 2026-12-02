// 건의하기 (익명, 2026-12-02 사용자 결정)
// 이름은 저장하지 않고, 보낸 건의의 처리 상태는 보낸 기기의 '내 건의'에서만 보인다. (supabase_suggestions.sql)
// submit(body) → { suggestion } | { error }, loadMine() → { suggestions } | { error }
// Esc · 휴대폰 뒤로 가기는 App의 closeTopPopup이 닫는다.
import { useEffect, useState } from 'react'
import { describeAuthResult, describeError, SUGGESTION_MAX_LENGTH } from '../../lib/memberApi'
import { SUGGESTION_STATUS_LABELS, formatSuggestionDate } from './suggestionText'
import './suggestion.css'

export default function SuggestionDialog({ submit, loadMine, onClose }) {
  const [body, setBody] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [sending, setSending] = useState(false)
  // 내 건의: { state: 'loading' | 'ready' | 'error', items }
  const [mine, setMine] = useState({ state: 'loading', items: [] })

  useEffect(() => {
    let alive = true

    loadMine()
      .then((result) => {
        if (alive) {
          setMine(result?.suggestions ? { state: 'ready', items: result.suggestions } : { state: 'error', items: [] })
        }
      })
      .catch((loadError) => {
        console.error(loadError)
        if (alive) {
          setMine({ state: 'error', items: [] })
        }
      })

    return () => {
      alive = false
    }
  }, [loadMine])

  const handleSubmit = async (event) => {
    event.preventDefault()

    if (sending) {
      return
    }

    setSending(true)
    setError('')
    setNotice('')

    try {
      const result = await submit(body)

      if (result?.error) {
        setError(describeAuthResult(result.error))
        return
      }

      setBody('')
      setNotice('보냈어요. 관리자가 읽으면 아래 내 건의에 읽음으로 바뀌어요.')
      setMine((prev) => ({ state: 'ready', items: [result.suggestion, ...prev.items] }))
    } catch (submitError) {
      setError(`보내지 못했어요. ${describeError(submitError)}`)
    } finally {
      setSending(false)
    }
  }

  const length = body.trim().length

  return (
    <div className="save-confirm-backdrop" onClick={onClose}>
      <form
        className="save-confirm-modal suggestion-modal"
        role="dialog"
        aria-modal="true"
        aria-label="건의하기"
        onClick={(event) => event.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="suggestion-head">
          <h3>건의하기</h3>
          <button type="button" className="secondary-button suggestion-close" onClick={onClose}>닫기</button>
        </div>
        <p className="suggestion-desc">
          불편한 점이나 바라는 점을 적어 주세요. <strong>이름 없이</strong> 관리자에게 전해져서, 관리자도 누가 썼는지 알 수 없어요.
        </p>
        <textarea
          className="suggestion-input"
          value={body}
          maxLength={SUGGESTION_MAX_LENGTH}
          placeholder="예: 파티 표 글자가 작아서 잘 안 보여요."
          aria-label="건의 내용"
          onChange={(event) => {
            setBody(event.target.value)
            setError('')
            setNotice('')
          }}
        />
        <div className="suggestion-row">
          <span className="suggestion-count">{length} / {SUGGESTION_MAX_LENGTH}자</span>
          <button type="submit" className="primary-button suggestion-send" disabled={sending || length < 5}>
            {sending ? '보내는 중…' : '보내기'}
          </button>
        </div>
        {error && <p className="suggestion-error" role="alert">{error}</p>}
        {notice && <p className="suggestion-notice" role="status">{notice}</p>}

        <section className="suggestion-mine" aria-labelledby="suggestion-mine-title">
          <h4 id="suggestion-mine-title">내 건의</h4>
          <p className="suggestion-mine-hint">이 기기에서 보낸 건의만 보여요. 관리자가 읽거나 반영하면 상태가 바뀌어요.</p>
          {mine.state === 'loading' && <p className="suggestion-empty">불러오는 중…</p>}
          {mine.state === 'error' && <p className="suggestion-empty">내 건의를 불러오지 못했어요. 창을 닫았다가 다시 열어 주세요.</p>}
          {mine.state === 'ready' && mine.items.length === 0 && <p className="suggestion-empty">아직 보낸 건의가 없어요.</p>}
          {mine.state === 'ready' && mine.items.length > 0 && (
            <ul className="suggestion-list">
              {mine.items.map((item) => (
                <li key={item.id} className="suggestion-item">
                  <div className="suggestion-item-head">
                    <span className={`suggestion-status is-${item.status}`}>{SUGGESTION_STATUS_LABELS[item.status] ?? item.status}</span>
                    <span className="suggestion-date">{formatSuggestionDate(item.createdOn)}</span>
                  </div>
                  <p className="suggestion-body">{item.body}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </form>
    </div>
  )
}
