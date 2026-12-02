// 휴대폰 기본 확인창(window.confirm) 대신 쓰는 앱 안의 확인창.
// request: { title, message, confirmLabel, cancelLabel, copyText } · onAnswer(true | false)
// cancelLabel이 null이면 버튼 하나만 둔다. copyText가 있으면 직접 복사할 수 있게 글 상자에 보여 준다(복사가 막힌 기기용).
// 바깥을 누르면 '취소'로 본다. Esc · 휴대폰 뒤로 가기는 App의 closeTopPopup이 맨 위 팝업인 이 창부터 닫는다.
import './confirm-dialog.css'

export default function ConfirmDialog({ request, onAnswer }) {
  const hasCancel = request.cancelLabel !== null

  return (
    <div className="save-confirm-backdrop app-confirm-backdrop" onClick={() => onAnswer(false)}>
      <div
        className="save-confirm-modal app-confirm-modal"
        role="alertdialog"
        aria-modal="true"
        aria-label={request.title}
        onClick={(event) => event.stopPropagation()}
      >
        <h3>{request.title}</h3>
        {request.message && <p>{request.message}</p>}
        {request.copyText && (
          <textarea
            className="app-confirm-copy"
            readOnly
            value={request.copyText}
            aria-label="복사할 글"
            onFocus={(event) => event.target.select()}
          />
        )}
        <div className={`save-confirm-actions ${hasCancel ? '' : 'is-single'}`}>
          {hasCancel && (
            <button type="button" className="secondary-button app-confirm-cancel" onClick={() => onAnswer(false)}>
              {request.cancelLabel ?? '취소'}
            </button>
          )}
          <button type="button" className="primary-button app-confirm-ok" autoFocus onClick={() => onAnswer(true)}>
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
