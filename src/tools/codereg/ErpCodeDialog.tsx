// ERP 복사 전에 모르는 코드(담당자 사번·품목분류)를 채우는 창. 비운 채 붙이면 ERP가 그 칸을 지운다.
import { useState } from 'react'
import { ClipboardCopy } from 'lucide-react'
import { api } from '@/lib/api'
import { Button, Callout, Dialog, Field, Textarea, TextInput, toast } from '@/ui'
import { bareName, erpGaps, parseErpRows } from './erpCodes'
import type { CodeRequest, CodeSettings, ErpLayout } from './logic'

export function ErpCodeDialog<D extends { settings: CodeSettings }>({
  list,
  settings,
  layout,
  onData,
  onCopy,
  onClose,
}: {
  list: CodeRequest[]
  settings: CodeSettings
  layout: ErpLayout
  onData: (d: D) => void
  onCopy: (s: CodeSettings) => void
  onClose: () => void
}) {
  const [ids, setIds] = useState<Record<string, string>>({})
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const gaps = erpGaps(list, settings)
  const left = gaps.people.length + gaps.prefixes.length
  const save = async (body: { people?: Record<string, string>; classes?: ReturnType<typeof parseErpRows>['classes'] }) => {
    setBusy(true)
    try {
      const d = await api<D>('/codereg/codes', { method: 'POST', body })
      onData(d)
      const g = erpGaps(list, d.settings)
      if (g.people.length + g.prefixes.length) toast.info('저장했습니다. 아직 모르는 코드가 남아 있습니다.')
      else toast.success('코드를 모두 채웠습니다. [ERP 복사]를 눌러 주세요.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '저장하지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }
  const read = (t: string) => {
    const got = parseErpRows(t, layout)
    if (!got.rows) return toast.warn('ERP 품목 줄을 찾지 못했습니다. ERP 코드등록 화면에서 품목 줄 전체를 골라 Ctrl+C 한 뒤 붙여 넣어 주세요.')
    if (!Object.keys(got.people).length && !Object.keys(got.classes).length) return toast.warn('이 줄에도 담당자·품목분류 코드가 비어 있습니다. 정상으로 저장된 다른 품목 줄을 복사해 주세요.')
    setText('')
    void save({ people: got.people, classes: got.classes })
  }
  const typed = Object.fromEntries(gaps.people.filter((n) => /^\d{4,12}$/.test(ids[n] ?? '')).map((n) => [bareName(n), ids[n]]))
  return (
    <Dialog
      open
      onClose={onClose}
      title={left ? 'ERP에서 지워질 칸이 있습니다' : 'ERP 코드를 모두 채웠습니다'}
      footer={
        <>
          {left > 0 && (
            <Button variant="ghost" onClick={() => onCopy(settings)}>
              그래도 복사
            </Button>
          )}
          <Button variant="primary" icon={ClipboardCopy} disabled={left > 0 || busy} onClick={() => onCopy(settings)}>
            ERP 복사
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {left > 0 ? (
          <Callout tone="warn" title="아래 코드를 몰라서 글자만 들어갑니다">
            <ul className="list-disc space-y-0.5 pl-4 text-sm">
              {gaps.people.length > 0 && <li>담당자 사번: {gaps.people.join(', ')}</li>}
              {gaps.prefixes.length > 0 && <li>품목분류1 코드: 품번 앞자리 {gaps.prefixes.join(', ')}</li>}
            </ul>
            <p className="mt-1 text-sm">코드 없이 붙이면 처음에는 보이다가 ERP가 저장할 때 지웁니다. 한 번만 채우면 다음부터는 자동으로 들어갑니다.</p>
          </Callout>
        ) : (
          <Callout tone="success">담당자 사번과 품목분류1 코드가 함께 복사됩니다.</Callout>
        )}
        {left > 0 && (
          <Field label="ERP 품목 줄 붙여넣기" hint={`ERP 코드등록 화면에서 정상으로 저장된 품목 줄 전체를 Ctrl+C 한 뒤 여기에 Ctrl+V 하세요.${gaps.prefixes.length ? ` 품번이 ${[...new Set(gaps.prefixes.map((p) => p[0]))].join(', ')}(으)로 시작하는 품목이어야 합니다.` : ''} 여러 줄도 됩니다.`}>
            {(id) => (
              <Textarea
                id={id}
                rows={3}
                value={text}
                disabled={busy}
                onChange={(e) => setText(e.target.value)}
                onPaste={(e) => {
                  const t = e.clipboardData.getData('text/plain')
                  if (!t) return
                  e.preventDefault()
                  read(t)
                }}
                className="text-xs"
              />
            )}
          </Field>
        )}
        {gaps.people.length > 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-xs font-semibold text-ink-2">담당자는 사번을 직접 적어도 됩니다</p>
            {gaps.people.map((n) => (
              <label key={n} className="flex items-center gap-2 text-sm">
                <span className="w-32 shrink-0 truncate">{n}</span>
                <TextInput inputMode="numeric" maxLength={12} aria-label={`${n} 사번`} placeholder="사번" value={ids[n] ?? ''} onChange={(e) => setIds((p) => ({ ...p, [n]: e.target.value.replace(/\D/g, '') }))} className="num" />
              </label>
            ))}
            <div>
              <Button size="sm" loading={busy} disabled={!Object.keys(typed).length} onClick={() => save({ people: typed })}>
                사번 저장
              </Button>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  )
}
