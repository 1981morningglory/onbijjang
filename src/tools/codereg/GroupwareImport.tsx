// 그룹웨어 이미지등록의뢰 — 그룹웨어 의뢰 화면 캡처를 붙여넣으면 글자를 읽어 의뢰서 칸을 채운다(브라우저 안에서, 외부 AI 없이).
import { ClipboardPaste, ImagePlus, TextCursorInput } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { makeCanvas } from '@/lib/image'
import { Button, Dialog, Spinner, Textarea, toast } from '@/ui'
import { parseGroupwareText, type FieldKey } from './groupware'

export interface GroupwareRead {
  read: Partial<Record<FieldKey, string>>
  /** 붙여넣은 캡처(확인용 미리보기). 텍스트로 붙여넣었으면 없음 */
  image?: string
}

async function readImage(file: Blob, onProgress: (s: string) => void): Promise<Partial<Record<FieldKey, string>>> {
  const { browserEngine, readGroupware } = await import('./gwOcr')
  const bmp = await createImageBitmap(file)
  const { engine, close } = await browserEngine(onProgress)
  try {
    onProgress('글자 읽는 중')
    const { read } = await readGroupware(bmp, engine, makeCanvas, (done, total) => onProgress(`글자 읽는 중 ${done}/${total}칸`))
    return read
  } finally {
    bmp.close()
    void close()
  }
}

export function GroupwareImport({ onRead }: { onRead: (r: GroupwareRead) => void }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const run = async (file: Blob) => {
    if (busy) return
    if (!file.type.startsWith('image/')) return toast.warn('이미지를 붙여넣어 주세요.')
    setBusy('글자 인식 준비 중')
    try {
      const read = await readImage(file, setBusy)
      if (!Object.keys(read).length) return toast.error('그룹웨어 의뢰 화면에서 읽은 칸이 없어요. 제목(제품명·C/T 등)이 보이게 캡처해 주세요.')
      onRead({ read, image: URL.createObjectURL(file) })
      setOpen(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy('')
    }
  }

  // 창이 열려 있는 동안 어디서든 Ctrl+V 로 받는다
  useEffect(() => {
    if (!open) return
    const onPaste = (e: ClipboardEvent) => {
      const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'))
      const file = item?.getAsFile()
      if (!file) return toast.warn('클립보드에 이미지가 없어요. 화면을 캡처(복사)한 뒤 붙여넣어 주세요.')
      e.preventDefault()
      void run(file)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  })

  return (
    <>
      <Button size="sm" variant="ghost" icon={ImagePlus} className="h-7 px-2 text-xs text-muted" onClick={() => setOpen(true)}>
        그룹웨어 이미지등록의뢰
      </Button>
      <Dialog open={open} onClose={() => !busy && setOpen(false)} title="그룹웨어 이미지등록의뢰" size="sm">
        <div className="flex flex-col gap-3 p-5">
          <div
            tabIndex={0}
            role="button"
            aria-label="여기를 누르고 Ctrl+V 로 캡처 이미지 붙여넣기"
            className="flex min-h-32 flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-line-strong bg-sunken px-4 py-6 text-center text-sm text-ink-2 outline-none focus:border-brand"
          >
            {busy ? (
              <>
                <Spinner className="size-5" />
                <span>{busy}</span>
              </>
            ) : (
              <>
                <ClipboardPaste className="size-6 text-muted" aria-hidden />
                <span>
                  그룹웨어 의뢰 화면을 캡처한 뒤 <b>Ctrl+V</b> 로 붙여넣으세요.
                </span>
                <button type="button" className="text-xs text-brand underline" onClick={() => fileRef.current?.click()}>
                  또는 이미지 파일 고르기
                </button>
              </>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void run(f)
            }}
          />
          <p className="text-xs text-muted">읽은 내용은 의뢰서 칸에 그대로 채워져요. 글자 인식이라 틀릴 수 있으니 확인한 뒤 요청을 보내 주세요. 캡처는 화면 배율 100% 이상에서 해 주세요.</p>
        </div>
      </Dialog>
    </>
  )
}

/** 그룹웨어 텍스트 붙여넣기 — 화면 글을 복사해 붙여넣으면 제목을 찾아 그대로 채운다(글자 인식 없이 정확) */
export function GroupwareTextImport({ onRead }: { onRead: (r: GroupwareRead) => void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const apply = (t: string) => {
    const read = parseGroupwareText(t)
    if (!Object.keys(read).length) return toast.warn('그룹웨어 의뢰 화면의 글이 아니에요. 등록자부터 대량등록까지 복사해 붙여넣어 주세요.')
    onRead({ read })
    setText('')
    setOpen(false)
  }
  return (
    <>
      <Button size="sm" variant="ghost" icon={TextCursorInput} className="h-7 px-2 text-xs text-muted" onClick={() => setOpen(true)}>
        그룹웨어 텍스트 붙여넣기
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="그룹웨어 텍스트 붙여넣기" size="sm">
        <div className="flex flex-col gap-2 p-5">
          <p className="text-xs text-muted">등록자부터 대량등록까지 텍스트를 복사후 붙여넣으세요</p>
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
