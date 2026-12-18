// 그룹웨어 텍스트 붙여넣기 — 그룹웨어 의뢰 화면의 글을 복사해 붙여넣으면 제목을 찾아 의뢰서 칸을 채운다.
import { useState } from 'react'
import { Button, Dialog, Textarea, toast } from '@/ui'
import { parseGroupwareText, type FieldKey } from './groupware'

const HINT = '등록자부터 대량등록까지 텍스트를 복사후 붙여넣으세요'

/** [코드등록 요청 보내기] 옆에 두는 글자 모양 버튼 + 작은 안내 */
export function GroupwareTextImport({ onRead }: { onRead: (read: Partial<Record<FieldKey, string>>) => void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const apply = (t: string) => {
    const read = parseGroupwareText(t)
    if (!Object.keys(read).length) return toast.warn(`그룹웨어 의뢰 화면의 글이 아니에요. ${HINT}.`)
    onRead(read)
    setText('')
    setOpen(false)
  }
  return (
    <>
      <span className="flex flex-col leading-tight">
        <button type="button" className="self-start text-sm text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-brand" onClick={() => setOpen(true)}>
          그룹웨어 텍스트 붙여넣기
        </button>
        <span className="text-[11px] text-muted">{HINT}</span>
      </span>
      <Dialog open={open} onClose={() => setOpen(false)} title="그룹웨어 텍스트 붙여넣기" size="sm">
        <div className="flex flex-col gap-2 p-5">
          <p className="text-xs text-muted">{HINT}</p>
          <Textarea
            aria-label="그룹웨어 의뢰 화면 텍스트"
            autoFocus
            rows={8}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              const t = e.clipboardData.getData('text/plain')
              if (!t) return
              e.preventDefault()
              setText(t)
              apply(t)
            }}
            placeholder={'등록자\n홍길동 디자이너\n…\n대량등록'}
            className="text-sm"
          />
          <div className="flex justify-end">
            <Button size="sm" variant="primary" disabled={!text.trim()} onClick={() => apply(text)}>
              입력하기
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  )
}
