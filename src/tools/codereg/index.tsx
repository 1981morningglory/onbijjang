// 코드등록 — 제품코드등록의뢰. 담당자가 품번 앞 5자리와 필수 항목을 채워 의뢰하면, 서버가 뒤 5자리(아트번호)를 겹치지 않게 발행한다.
// 발행된 의뢰서는 [ERP 붙여넣기용 복사]로 ERP 코드등록 그리드에 그대로 붙여 넣는다(드롭다운·체크박스·숨은 칸까지 ERP 복사본과 같은 모양).
import clsx from 'clsx'
import { BookOpenCheck, CheckCheck, ClipboardCopy, Copy, Download, FilePlus2, List, Pencil, RotateCcw, Save, Search, Settings, Stamp, XCircle } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from '@/lib/api'
import { downloadBlob } from '@/lib/files'
import { Badge, Button, Callout, Checkbox, Dialog, EmptyState, Field, NumberInput, Segmented, Select, Spinner, Tabs, Textarea, TextInput, toast } from '@/ui'
import { Hi } from '../poreq/Hi'
import {
  barcodeOf,
  blankRequest,
  calcOutPrice,
  erpText,
  inputOf,
  labelOf,
  matches,
  NO_GRADE,
  OPTIONS,
  partNo,
  STATE_LABEL,
  type CodeRequest,
  type CodeRequestInput,
  type CodeSettings,
  type CodeState,
  type OptionKey,
} from './logic'

interface Me {
  id: string | null
  name: string
  staff: boolean
}
interface Data {
  requests: CodeRequest[]
  settings: CodeSettings
  me: Me
}
type View = 'list' | 'form' | 'settings'
const errText = (e: unknown) => (e instanceof Error ? e.message : '처리하지 못했습니다.')
const fmt = (n: number | null | undefined) => (n == null ? '' : n.toLocaleString('ko-KR'))
const day = (iso: string) => (iso ? new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(0, 10) : '')
const TONE: Record<CodeState, 'brand' | 'warn' | 'neutral'> = { issued: 'warn', done: 'brand', cancelled: 'neutral' }

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // 오래된 브라우저·권한 거절 때
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  }
}

export default function CodeRegTool() {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<View>('list')
  const [editing, setEditing] = useState<{ id: string | null; input: CodeRequestInput } | null>(null)
  const [open, setOpen] = useState<CodeRequest | null>(null)
  const load = useCallback(() => {
    api<Data>('/codereg')
      .then((d) => {
        setData(d)
        setError(null)
      })
      .catch((e) => setError(errText(e)))
  }, [])
  useEffect(load, [load])

  const merge = (rs: CodeRequest[]) =>
    setData((d) => {
      if (!d) return d
      const map = new Map(rs.map((r) => [r.id, r]))
      const known = new Set(d.requests.map((r) => r.id))
      return { ...d, requests: [...d.requests.map((r) => map.get(r.id) ?? r), ...rs.filter((r) => !known.has(r.id))] }
    })
  const startNew = (from?: CodeRequest) => {
    setEditing({ id: null, input: from ? inputOf(from) : blankRequest() })
    setView('form')
  }
  const startEdit = (r: CodeRequest) => {
    setEditing({ id: r.id, input: inputOf(r) })
    setOpen(null)
    setView('form')
  }

  if (error && !data) return <Callout tone="danger" title="코드등록을 불러오지 못했습니다">{error}</Callout>
  if (!data)
    return (
      <div className="flex items-center gap-2 py-16 text-muted">
        <Spinner /> 불러오는 중
      </div>
    )
  const tabs = [
    { value: 'list' as const, label: '의뢰 목록', icon: List },
    { value: 'form' as const, label: editing?.id ? '의뢰서 고치기' : '제품코드등록의뢰', icon: FilePlus2 },
    ...(data.me.staff ? [{ value: 'settings' as const, label: '설정', icon: Settings }] : []),
  ]
  return (
    <div className="flex flex-col gap-4">
      <Tabs<View>
        label="코드등록"
        value={view}
        onValue={(v) => {
          if (v === 'form' && !editing) setEditing({ id: null, input: blankRequest() })
          setView(v)
        }}
        tabs={tabs}
      />
      {view === 'list' && <ListView data={data} onOpen={setOpen} onNew={() => startNew()} onMerge={merge} />}
      {view === 'form' && editing && (
        <FormView
          key={editing.id ?? 'new'}
          data={data}
          editing={editing}
          onCancel={() => {
            setEditing(null)
            setView('list')
          }}
          onSaved={(r, isNew) => {
            merge([r])
            setEditing(null)
            setView('list')
            setOpen(r)
            if (isNew) toast.success(`품번 ${partNo(r)} 발행했습니다.`)
            else toast.success('의뢰서를 고쳤습니다.')
            load()
          }}
        />
      )}
      {view === 'settings' && data.me.staff && <SettingsView data={data} onData={setData} />}
      {open && (
        <DetailDialog
          r={data.requests.find((x) => x.id === open.id) ?? open}
          data={data}
          onClose={() => setOpen(null)}
          onEdit={startEdit}
          onCopyNew={(r) => {
            setOpen(null)
            startNew(r)
          }}
          onMerge={merge}
        />
      )}
    </div>
  )
}

// ── 목록 ──────────────────────────────────────────────
type Filter = 'all' | CodeState
function ListView({ data, onOpen, onNew, onMerge }: { data: Data; onOpen: (r: CodeRequest) => void; onNew: () => void; onMerge: (rs: CodeRequest[]) => void }) {
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('issued')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [copied, setCopied] = useState<CodeRequest[] | null>(null)
  const rows = useMemo(
    () =>
      data.requests
        .filter((r) => (filter === 'all' || r.state === filter) && matches(r, q))
        .sort((a, b) => b.serial.localeCompare(a.serial)),
    [data.requests, filter, q],
  )
  const count = (s: CodeState) => data.requests.filter((r) => r.state === s).length
  const sel = rows.filter((r) => picked.has(r.id))
  const allOn = rows.length > 0 && rows.every((r) => picked.has(r.id))
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const copySel = async () => {
    const list = sel.filter((r) => r.state !== 'cancelled')
    if (!list.length) return toast.warn('복사할 의뢰서를 골라 주세요(취소된 의뢰서는 뺍니다).')
    const { text } = erpText(list, data.settings)
    if (await copyText(text)) setCopied(list)
    else toast.error('클립보드에 넣지 못했습니다. [텍스트 파일 받기]를 써 주세요.')
  }

  return (
    <div className="flex flex-col gap-3">
      {!data.settings.upcoming && (
        <Callout tone="warn" title="아직 발행을 시작할 수 없습니다">
          {data.me.staff ? '[설정] 탭에서 다음 일련번호를 정해 주세요. ERP 자료를 붙여 넣으면 이미 쓴 번호를 배워 그다음 번호를 알려 드립니다.' : '스탭 이상이 [설정] 탭에서 다음 일련번호를 정해야 의뢰(발행)할 수 있습니다.'}
        </Callout>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden />
          <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="품번·제품명·문서번호·의뢰자 일부로 찾기" className="pl-9" aria-label="찾기" />
        </div>
        <Segmented<Filter>
          label="상태"
          value={filter}
          onValue={setFilter}
          options={[
            { value: 'issued', label: `ERP 대기 ${count('issued')}` },
            { value: 'done', label: `등록완료 ${count('done')}` },
            { value: 'cancelled', label: `취소 ${count('cancelled')}` },
            { value: 'all', label: '전체' },
          ]}
        />
        <Button variant="primary" icon={FilePlus2} onClick={onNew}>
          새 의뢰
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button icon={ClipboardCopy} onClick={copySel} disabled={!sel.length}>
          ERP 붙여넣기용 복사{sel.length ? ` (${sel.length})` : ''}
        </Button>
        <Button
          variant="ghost"
          icon={Download}
          disabled={!sel.length}
          onClick={() => {
            const { text } = erpText(sel.filter((r) => r.state !== 'cancelled'), data.settings)
            downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), `ERP코드등록_${day(new Date().toISOString())}.txt`)
          }}
        >
          텍스트 파일 받기
        </Button>
        <span className="text-xs text-muted">
          다음 발행 번호: <b className="num text-ink-2">{data.settings.upcoming ? String(data.settings.upcoming).padStart(5, '0') : '미정'}</b>
        </span>
      </div>
      {!data.requests.length ? (
        <EmptyState icon={FilePlus2} title="아직 의뢰서가 없습니다" className="py-14">
          [새 의뢰]에서 품번 앞 5자리와 빨간 필수 항목을 채우면 뒤 5자리 일련번호가 발행됩니다.
        </EmptyState>
      ) : (
        <div className="max-h-[70dvh] overflow-auto rounded-xl border border-line bg-surface">
          <table className="w-max min-w-full text-sm">
            <thead className="sticky top-0 z-10 bg-paper text-left text-xs text-muted shadow-[0_1px_0_var(--color-line)]">
              <tr>
                <th className="px-2 py-2">
                  <Checkbox checked={allOn} onChange={(v) => setPicked(v ? new Set(rows.map((r) => r.id)) : new Set())} label={<span className="sr-only">모두 고르기</span>} />
                </th>
                {['상태', '품번', '제품명', '소비자가', '출고율(1)', '용도', '자산구분', '등급', '의뢰자', '의뢰일', '문서번호'].map((h) => (
                  <th key={h} className="px-2 py-2 font-semibold whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={clsx('border-t border-line/70 hover:bg-paper/60', r.state === 'cancelled' && 'text-faint line-through')}>
                  <td className="px-2 py-1.5">
                    <Checkbox checked={picked.has(r.id)} onChange={() => toggle(r.id)} label={<span className="sr-only">{partNo(r)} 고르기</span>} />
                  </td>
                  <td className="px-2 py-1.5">
                    <Badge tone={TONE[r.state]}>{STATE_LABEL[r.state]}</Badge>
                  </td>
                  <td className="num px-2 py-1.5 font-semibold whitespace-nowrap">
                    <Hi text={partNo(r)} q={q} />
                  </td>
                  <td className="max-w-72 truncate px-2 py-1.5" title={r.name}>
                    <button type="button" className="font-semibold text-ink hover:underline" onClick={() => onOpen(r)}>
                      <Hi text={r.name} q={q} />
                    </button>
                  </td>
                  <td className="num px-2 py-1.5 text-right">{fmt(r.price)}</td>
                  <td className="num px-2 py-1.5 text-right">{r.outRate1 ?? ''}%</td>
                  <td className="px-2 py-1.5 whitespace-nowrap">{labelOf('usage', r.usage)}</td>
                  <td className="px-2 py-1.5 whitespace-nowrap">{labelOf('asset', r.asset)}</td>
                  <td className="px-2 py-1.5 whitespace-nowrap">{labelOf('grade', r.grade)}</td>
                  <td className="px-2 py-1.5 whitespace-nowrap">{r.createdBy?.name}</td>
                  <td className="num px-2 py-1.5 whitespace-nowrap">{day(r.createdAt)}</td>
                  <td className="num px-2 py-1.5 whitespace-nowrap text-muted">{r.docNo}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <p className="px-3 py-6 text-center text-sm text-muted">조건에 맞는 의뢰서가 없습니다.</p>}
        </div>
      )}
      {copied && (
        <CopiedDialog
          list={copied}
          data={data}
          onClose={() => setCopied(null)}
          onDone={(rs) => {
            onMerge(rs)
            setPicked(new Set())
            setCopied(null)
          }}
        />
      )}
    </div>
  )
}

/** 복사한 뒤: ERP 에 붙이는 방법·주의할 점, 스탭은 등록완료 표시까지 */
function CopiedDialog({ list, data, onClose, onDone }: { list: CodeRequest[]; data: Data; onClose: () => void; onDone: (rs: CodeRequest[]) => void }) {
  const { warnings } = erpText(list, data.settings)
  const [busy, setBusy] = useState(false)
  const waiting = list.filter((r) => r.state === 'issued')
  const markDone = async () => {
    setBusy(true)
    try {
      const r = await api<{ requests: CodeRequest[] }>('/codereg/state', { method: 'PATCH', body: { ids: waiting.map((x) => x.id), state: 'done' } })
      toast.success(`${r.requests.length}건을 ERP 등록완료로 표시했습니다.`)
      onDone(r.requests)
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${list.length}건을 복사했습니다`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            닫기
          </Button>
          {data.me.staff && waiting.length > 0 && (
            <Button variant="primary" icon={CheckCheck} loading={busy} onClick={markDone}>
              ERP에 저장했어요 — 등록완료로 표시
            </Button>
          )}
        </>
      }
    >
      <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink-2">
        <li>
          ERP 코드등록 화면에서 <b>행 추가</b>로 빈 행을 {list.length}개 만듭니다.
        </li>
        <li>
          첫 빈 행의 <b>‘選’(체크박스) 칸</b>을 클릭하고 <b>Ctrl+V</b>를 누릅니다.
        </li>
        <li>품번·품명·드롭다운 칸이 제자리에 들어갔는지 확인하고 ERP에서 저장합니다.</li>
      </ol>
      {warnings.length > 0 && (
        <Callout tone="warn" title="ERP에서 직접 확인할 칸" className="mt-3">
          <ul className="list-disc space-y-0.5 pl-4 text-sm">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Callout>
      )}
    </Dialog>
  )
}

// ── 상세 ──────────────────────────────────────────────
function DetailDialog({ r, data, onClose, onEdit, onCopyNew, onMerge }: { r: CodeRequest; data: Data; onClose: () => void; onEdit: (r: CodeRequest) => void; onCopyNew: (r: CodeRequest) => void; onMerge: (rs: CodeRequest[]) => void }) {
  const mine = !!r.createdBy?.id && r.createdBy.id === data.me.id
  const canEdit = data.me.staff || (mine && r.state !== 'done')
  const [busy, setBusy] = useState(false)
  const setState = async (state: CodeState) => {
    if (state === 'cancelled' && !confirm(`${partNo(r)} 의뢰를 취소할까요? 발행된 일련번호 ${r.serial}은(는) 다시 쓰지 않습니다.`)) return
    setBusy(true)
    try {
      const out = await api<{ requests: CodeRequest[] }>('/codereg/state', { method: 'PATCH', body: { ids: [r.id], state } })
      onMerge(out.requests)
      toast.success(state === 'cancelled' ? '의뢰를 취소했습니다.' : state === 'done' ? 'ERP 등록완료로 표시했습니다.' : 'ERP 대기로 되돌렸습니다.')
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setBusy(false)
    }
  }
  const copyOne = async () => {
    const { text, warnings } = erpText([r], data.settings)
    if (await copyText(text)) {
      toast.success('ERP 붙여넣기용으로 복사했습니다. 빈 행의 ‘選’ 칸을 누르고 Ctrl+V 하세요.')
      if (warnings.length) toast.warn(warnings.join(' / '))
    } else toast.error('클립보드에 넣지 못했습니다.')
  }
  const cell = (label: string, value: ReactNode, req = false) => (
    <div className="flex flex-col gap-0.5 border-b border-line/70 py-2">
      <span className={clsx('text-xs', req ? 'font-semibold text-danger' : 'text-muted')}>{label}</span>
      <span className="min-h-5 text-sm text-ink">{value || <span className="text-faint">—</span>}</span>
    </div>
  )
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={
        <span className="flex items-center gap-2">
          <Badge tone={TONE[r.state]}>{STATE_LABEL[r.state]}</Badge>
          {r.name}
        </span>
      }
      footer={
        <div className="flex w-full flex-wrap items-center gap-2">
          {r.state !== 'cancelled' && (
            <Button icon={ClipboardCopy} onClick={copyOne}>
              ERP 붙여넣기용 복사
            </Button>
          )}
          <Button variant="ghost" icon={Copy} onClick={() => onCopyNew(r)}>
            복사해서 새 의뢰
          </Button>
          {canEdit && r.state !== 'cancelled' && (
            <Button variant="ghost" icon={Pencil} onClick={() => onEdit(r)}>
              고치기
            </Button>
          )}
          <span className="flex-1" />
          {data.me.staff && r.state === 'issued' && (
            <Button variant="ghost" icon={CheckCheck} loading={busy} onClick={() => setState('done')}>
              등록완료 표시
            </Button>
          )}
          {data.me.staff && r.state === 'done' && (
            <Button variant="ghost" icon={RotateCcw} loading={busy} onClick={() => setState('issued')}>
              ERP 대기로
            </Button>
          )}
          {(data.me.staff || mine) && r.state === 'issued' && (
            <Button variant="ghost" icon={XCircle} loading={busy} onClick={() => setState('cancelled')}>
              의뢰 취소
            </Button>
          )}
          {(data.me.staff || mine) && r.state === 'cancelled' && (
            <Button variant="ghost" icon={RotateCcw} loading={busy} onClick={() => setState('issued')}>
              취소 되돌리기
            </Button>
          )}
        </div>
      }
    >
      <p className="mb-3 text-xs text-muted">
        문서번호 {r.docNo} · 의뢰 {r.createdBy?.name} {day(r.createdAt)}
        {r.updatedAt !== r.createdAt && ` · 고침 ${r.updatedBy?.name} ${day(r.updatedAt)}`}
        {r.stateBy && r.state !== 'issued' && ` · ${STATE_LABEL[r.state]} ${r.stateBy.name} ${day(r.stateAt ?? '')}`}
      </p>
      <div className="mb-3 rounded-lg border border-brand/30 bg-brand-soft px-4 py-3">
        <span className="text-xs font-semibold text-brand-ink">품번</span>
        <p className="num font-display text-2xl text-brand-ink">{partNo(r)}</p>
      </div>
      <div className="grid gap-x-6 sm:grid-cols-3">
        {cell('제품명', r.name, true)}
        {cell('기존제품코드', r.oldCode)}
        {cell('C/T', fmt(r.ct), true)}
        {cell('I/B', fmt(r.ib))}
        {cell('플라스틱무게(g)', r.plasticG ?? '')}
        {cell('소비자가', fmt(r.price), true)}
        {cell('출고율(1)', r.outRate1 != null ? `${r.outRate1}%` : '', true)}
        {cell('출고가(1)', fmt(r.outPrice1), true)}
        {cell('실출고율(2)', r.realRate2 != null ? `${r.realRate2}%` : '', true)}
        {cell('제품생산구분', r.production, true)}
        {cell('원산지구분', labelOf('origin', r.origin), true)}
        {cell('MOQ', fmt(r.moq))}
        {cell('물류바코드', r.logiBarcode)}
        {cell('용도', labelOf('usage', r.usage), true)}
        {cell('자산구분', labelOf('asset', r.asset), true)}
        {cell('등급', labelOf('grade', r.grade), true)}
        {cell('생산담당자', r.prodManager)}
        {cell('영업담당자', r.salesManager)}
        {cell('개발담당자', r.devManager)}
      </div>
      {cell('제품코드 내용', <span className="whitespace-pre-wrap">{r.memo}</span>)}
      <details className="mt-3 rounded-lg border border-line bg-paper/50 px-3 py-2 text-sm">
        <summary className="cursor-pointer font-semibold text-ink-2">ERP 추가 항목</summary>
        <div className="grid gap-x-6 sm:grid-cols-3">
          {cell('관리사업장', labelOf('site', r.erp.site))}
          {cell('상태', labelOf('status', r.erp.status))}
          {cell('규격(바코드번호)', barcodeOf(r, data.settings))}
          {cell('판매등급', r.erp.salesGrade)}
          {cell('영문명', r.erp.engName)}
          {cell('영문약명', r.erp.engShort)}
          {cell('구매판단기준', labelOf('purchase', r.erp.purchase))}
          {cell('불출구분', labelOf('issue', r.erp.issue))}
          {cell('부가세 구분', labelOf('vat', r.erp.vat))}
        </div>
      </details>
    </Dialog>
  )
}

// ── 의뢰서 작성 ───────────────────────────────────────
const opts = (key: OptionKey, placeholder = '선택해 주세요') => [{ value: '', label: placeholder }, ...OPTIONS[key].map(([label, value]) => ({ value, label }))]
const Req = ({ children }: { children: ReactNode }) => (
  <span className="text-danger">
    {children}
    <span aria-hidden> *</span>
    <span className="sr-only"> (필수)</span>
  </span>
)

function FormView({ data, editing, onCancel, onSaved }: { data: Data; editing: { id: string | null; input: CodeRequestInput }; onCancel: () => void; onSaved: (r: CodeRequest, isNew: boolean) => void }) {
  const [f, setF] = useState<CodeRequestInput>(editing.input)
  const [autoPrice, setAutoPrice] = useState(editing.input.outPrice1 == null || editing.input.outPrice1 === calcOutPrice(editing.input.price, editing.input.outRate1))
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const set = <K extends keyof CodeRequestInput>(k: K, v: CodeRequestInput[K]) =>
    setF((p) => {
      const n = { ...p, [k]: v }
      if (autoPrice && (k === 'price' || k === 'outRate1')) n.outPrice1 = calcOutPrice(n.price, n.outRate1)
      return n
    })
  const setErp = <K extends keyof CodeRequestInput['erp']>(k: K, v: CodeRequestInput['erp'][K]) => setF((p) => ({ ...p, erp: { ...p.erp, [k]: v } }))
  const people = Object.keys(data.settings.people).sort((a, b) => a.localeCompare(b, 'ko'))
  const cls = /^\d{5}$/.test(f.prefix) ? data.settings.classes[f.prefix] : undefined

  const missing: Partial<Record<keyof CodeRequestInput, boolean>> = {
    prefix: !/^\d{5}$/.test(f.prefix),
    name: !f.name.trim(),
    ct: !f.ct,
    price: !f.price,
    outRate1: f.outRate1 == null,
    outPrice1: f.outPrice1 == null,
    realRate2: f.realRate2 == null,
    production: !f.production,
    origin: !f.origin,
    usage: !f.usage,
    asset: !f.asset,
    grade: !f.grade,
  }
  const bad = (k: keyof CodeRequestInput) => (tried && missing[k] ? '채워 주세요' : undefined)
  const missCount = Object.values(missing).filter(Boolean).length
  const priceOff = f.outPrice1 != null && calcOutPrice(f.price, f.outRate1) != null && Math.abs(f.outPrice1 - (calcOutPrice(f.price, f.outRate1) ?? 0)) >= 1

  const submit = async () => {
    setTried(true)
    if (missCount) return toast.warn(`빨간 필수 항목 ${missCount}개를 채워 주세요.`)
    setBusy(true)
    try {
      const out = editing.id
        ? await api<{ request: CodeRequest }>(`/codereg/item/${editing.id}`, { method: 'PUT', body: { request: f } })
        : await api<{ request: CodeRequest }>('/codereg', { method: 'POST', body: { request: f } })
      onSaved(out.request, !editing.id)
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setBusy(false)
    }
  }
  const serialNote = editing.id ? '일련번호는 그대로입니다' : data.settings.upcoming ? `의뢰하면 ${String(data.settings.upcoming).padStart(5, '0')}번 무렵이 발행됩니다` : '아직 발행 번호가 정해지지 않았습니다'

  return (
    <div className="flex flex-col gap-5">
      <Callout tone="info">
        <b className="text-danger">빨간 제목</b>은 필수, 검은 제목은 선택입니다. 필수 항목을 다 채워야 품번 뒤 5자리(아트번호)가 발행됩니다. 발행된 번호는 다른 품목과 절대 겹치지 않고, 의뢰를 취소해도 다시 쓰지 않습니다.
      </Callout>

      <section className="grid gap-4 rounded-xl border border-line bg-surface p-4 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
        <Field label={<Req>품번 앞 5자리(제품 종류)</Req>} error={bad('prefix') && '숫자 5자리로 적어 주세요'} hint={cls ? `품목분류: ${cls.names.join(' › ')}` : f.prefix.length === 5 ? 'ERP에서 배운 품목분류가 없습니다(ERP에서 직접 고르면 됩니다)' : undefined}>
          {(id) => <TextInput id={id} inputMode="numeric" maxLength={5} value={f.prefix} onChange={(e) => set('prefix', e.target.value.replace(/\D/g, '').slice(0, 5))} placeholder="예: 12001" className="num text-lg" aria-invalid={!!bad('prefix')} />}
        </Field>
        <span className="hidden pb-2 text-2xl text-faint sm:block">-</span>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-ink-2">뒤 5자리(일련번호)</span>
          <div className="num flex h-10 items-center rounded-md border border-dashed border-line-strong bg-sunken px-3 text-lg text-muted">{editing.id ? data.requests.find((r) => r.id === editing.id)?.serial : '발행 때 자동'}</div>
          <span className="text-xs text-muted">{serialNote}</span>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <Field label={<Req>제품명</Req>} error={bad('name')} className="sm:col-span-2">
          {(id) => <TextInput id={id} value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="예: 1200 원링SP노트 코넬식 노트" aria-invalid={!!bad('name')} />}
        </Field>
        <Field label="기존제품코드">{(id) => <TextInput id={id} value={f.oldCode} onChange={(e) => set('oldCode', e.target.value)} />}</Field>
        <Field label="제품코드 내용">{(id) => <TextInput id={id} value={f.memo} onChange={(e) => set('memo', e.target.value)} placeholder="참고할 내용(선택)" />}</Field>
      </section>

      <section className="grid gap-4 sm:grid-cols-3">
        <Field label={<Req>C/T</Req>} error={bad('ct')}>
          {(id) => <NumberInput id={id} value={f.ct} onValue={(v) => set('ct', v)} unit="개" aria-invalid={!!bad('ct')} />}
        </Field>
        <Field label="I/B">{(id) => <NumberInput id={id} value={f.ib} onValue={(v) => set('ib', v)} unit="개" />}</Field>
        <Field label="플라스틱무게(g)">{(id) => <NumberInput id={id} value={f.plasticG} onValue={(v) => set('plasticG', v)} unit="g" />}</Field>
        <Field label={<Req>소비자가</Req>} error={bad('price')}>
          {(id) => <NumberInput id={id} value={f.price} onValue={(v) => set('price', v)} unit="원" aria-invalid={!!bad('price')} />}
        </Field>
        <Field label={<Req>출고율(1)</Req>} error={bad('outRate1')}>
          {(id) => <NumberInput id={id} value={f.outRate1} onValue={(v) => set('outRate1', v)} unit="%" aria-invalid={!!bad('outRate1')} />}
        </Field>
        <Field label={<Req>출고가(1)</Req>} error={bad('outPrice1')} hint={priceOff ? <span className="text-warn">소비자가 × 출고율(1) = {fmt(calcOutPrice(f.price, f.outRate1))}원과 다릅니다</span> : autoPrice ? '소비자가 × 출고율(1)로 자동 계산(고쳐 써도 됩니다)' : undefined}>
          {(id) => (
            <NumberInput
              id={id}
              value={f.outPrice1}
              onValue={(v) => {
                setAutoPrice(v == null)
                setF((p) => ({ ...p, outPrice1: v ?? calcOutPrice(p.price, p.outRate1) }))
              }}
              unit="원"
              aria-invalid={!!bad('outPrice1')}
            />
          )}
        </Field>
        <Field label={<Req>실출고율(2)</Req>} error={bad('realRate2')}>
          {(id) => <NumberInput id={id} value={f.realRate2} onValue={(v) => set('realRate2', v)} unit="%" aria-invalid={!!bad('realRate2')} />}
        </Field>
        <Field label={<Req>제품생산구분</Req>} error={bad('production')}>
          {(id) => (
            <Select
              id={id}
              value={f.production}
              onValue={(v) => {
                set('production', v)
                if (v === '국내생산' && !f.origin) set('origin', 'KR')
              }}
              options={opts('production')}
              aria-invalid={!!bad('production')}
            />
          )}
        </Field>
        <Field label={<Req>원산지구분</Req>} error={bad('origin')}>
          {(id) => <Select id={id} value={f.origin} onValue={(v) => set('origin', v)} options={opts('origin')} aria-invalid={!!bad('origin')} />}
        </Field>
        <Field label="MOQ">{(id) => <NumberInput id={id} value={f.moq} onValue={(v) => set('moq', v)} unit="개" />}</Field>
        <Field label="물류바코드">{(id) => <TextInput id={id} inputMode="numeric" value={f.logiBarcode} onChange={(e) => set('logiBarcode', e.target.value)} />}</Field>
      </section>

      <section className="grid gap-4 sm:grid-cols-3">
        <Field label={<Req>용도</Req>} error={bad('usage')}>
          {(id) => <Select id={id} value={f.usage} onValue={(v) => set('usage', v)} options={opts('usage')} aria-invalid={!!bad('usage')} />}
        </Field>
        <Field label={<Req>자산구분</Req>} error={bad('asset')}>
          {(id) => <Select id={id} value={f.asset} onValue={(v) => set('asset', v)} options={opts('asset')} aria-invalid={!!bad('asset')} />}
        </Field>
        <Field label={<Req>등급</Req>} error={bad('grade')}>
          {(id) => <Select id={id} value={f.grade} onValue={(v) => set('grade', v)} options={[...opts('grade'), { value: NO_GRADE, label: '선택안함' }]} aria-invalid={!!bad('grade')} />}
        </Field>
        {(
          [
            ['prodManager', '생산담당자'],
            ['salesManager', '영업담당자'],
            ['devManager', '개발담당자'],
          ] as const
        ).map(([k, label]) => (
          <Field key={k} label={label} hint={f[k] && !data.settings.people[f[k]] ? '사번을 모르는 이름입니다(ERP에서 직접 고르면 됩니다)' : undefined}>
            {(id) => <TextInput id={id} list="codereg-people" value={f[k]} onChange={(e) => set(k, e.target.value)} placeholder="이름" />}
          </Field>
        ))}
        <datalist id="codereg-people">
          {people.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </section>

      <section className="rounded-xl border border-line bg-paper/50">
        <button type="button" className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-ink-2" aria-expanded={moreOpen} onClick={() => setMoreOpen((o) => !o)}>
          ERP 추가 항목(선택) — 관리사업장·물류바코드·판매등급·영문명 등
          <span className="text-xs font-normal text-muted">{moreOpen ? '접기' : '눌러서 펼치기'}</span>
        </button>
        {moreOpen && (
          <div className="grid gap-4 border-t border-line px-4 py-4 sm:grid-cols-3">
            <Field label="관리사업장">{(id) => <Select id={id} value={f.erp.site} onValue={(v) => setErp('site', v)} options={opts('site').slice(1)} />}</Field>
            <Field label="상태">{(id) => <Select id={id} value={f.erp.status} onValue={(v) => setErp('status', v)} options={opts('status').slice(1)} />}</Field>
            <Field label="규격(바코드번호)" hint={data.settings.barcodePrefix ? '비우면 바코드 앞자리 + 일련번호로 자동' : undefined}>
              {(id) => <TextInput id={id} inputMode="numeric" value={f.erp.barcode} onChange={(e) => setErp('barcode', e.target.value.replace(/\D/g, '').slice(0, 20))} />}
            </Field>
            <Field label="판매등급">{(id) => <TextInput id={id} value={f.erp.salesGrade} onChange={(e) => setErp('salesGrade', e.target.value)} />}</Field>
            <Field label="영문명">{(id) => <TextInput id={id} value={f.erp.engName} onChange={(e) => setErp('engName', e.target.value)} />}</Field>
            <Field label="영문약명">{(id) => <TextInput id={id} value={f.erp.engShort} onChange={(e) => setErp('engShort', e.target.value)} />}</Field>
            <Field label="구매판단기준">{(id) => <Select id={id} value={f.erp.purchase} onValue={(v) => setErp('purchase', v)} options={opts('purchase').slice(1)} />}</Field>
            <Field label="불출구분">{(id) => <Select id={id} value={f.erp.issue} onValue={(v) => setErp('issue', v)} options={opts('issue').slice(1)} />}</Field>
            <Field label="부가세 구분">{(id) => <Select id={id} value={f.erp.vat} onValue={(v) => setErp('vat', v)} options={opts('vat').slice(1)} />}</Field>
          </div>
        )}
      </section>

      <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-2 border-t border-line bg-paper/95 px-1 py-3 backdrop-blur">
        <Button variant="primary" size="lg" icon={editing.id ? Save : Stamp} loading={busy} onClick={submit}>
          {editing.id ? '고친 내용 저장' : '코드등록 의뢰(번호 발행)'}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          닫기
        </Button>
        {tried && missCount > 0 && <span className="text-sm text-danger">필수 항목 {missCount}개가 비어 있습니다.</span>}
      </div>
    </div>
  )
}

// ── 설정(스탭 이상) ───────────────────────────────────
function SettingsView({ data, onData }: { data: Data; onData: (d: Data) => void }) {
  const s = data.settings
  const [next, setNext] = useState<number | null>(s.nextSerial)
  const [prefix, setPrefix] = useState(s.barcodePrefix)
  const [peopleText, setPeopleText] = useState(() =>
    Object.entries(s.people)
      .sort(([a], [b]) => a.localeCompare(b, 'ko'))
      .map(([n, id]) => `${n} ${id}`)
      .join('\n'),
  )
  const [erp, setErp] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [learned, setLearned] = useState<string | null>(null)
  const suggest = Math.max(s.maxUsed, s.maxIssued) + 1
  const save = async (body: Record<string, unknown>, what: string) => {
    setBusy(what)
    try {
      const d = await api<Data>('/codereg/settings', { method: 'PUT', body })
      onData(d)
      toast.success('저장했습니다.')
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setBusy(null)
    }
  }
  const learn = async () => {
    setBusy('learn')
    try {
      const d = await api<Data & { learned: { rows: number; serials: number; classes: number; people: number; maxSerial: number; bumped: boolean } }>('/codereg/learn', { method: 'POST', body: { text: erp } })
      onData(d)
      const l = d.learned
      setLearned(`품목 ${l.rows}줄을 읽었습니다. 일련번호 ${l.serials}개(가장 큰 번호 ${String(l.maxSerial).padStart(5, '0')}) · 품목분류 ${l.classes}종 · 담당자 ${l.people}명을 배웠습니다.${l.bumped ? ` 다음 일련번호를 ${String(d.settings.nextSerial).padStart(5, '0')}(으)로 올렸습니다.` : ''}`)
      setErp('')
      setNext(d.settings.nextSerial)
      setPeopleText(
        Object.entries(d.settings.people)
          .sort(([a], [b]) => a.localeCompare(b, 'ko'))
          .map(([n, id]) => `${n} ${id}`)
          .join('\n'),
      )
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setBusy(null)
    }
  }
  const parsePeople = () => {
    const out: Record<string, string> = {}
    for (const line of peopleText.split('\n')) {
      const m = /^\s*(.+?)[\s,\t]+(\d{4,12})\s*$/.exec(line)
      if (m) out[m[1].trim()] = m[2]
    }
    return out
  }
  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
        <h3 className="flex items-center gap-2 font-semibold text-ink">
          <BookOpenCheck className="size-4 text-brand" aria-hidden /> ERP 자료로 배우기
        </h3>
        <p className="text-sm text-muted">
          ERP 코드등록 화면에서 기존 품목 행을 골라 복사(Ctrl+C)한 글을 그대로 붙여 넣으세요. 이미 쓴 일련번호(겹치지 않게 건너뜀), 품번 앞자리별 품목분류, 담당자 사번을 배웁니다. 많을수록 정확합니다. 배운 자료는 이 서버에만 저장됩니다.
        </p>
        <Textarea value={erp} onChange={(e) => setErp(e.target.value)} placeholder="여기에 ERP에서 복사한 글을 붙여 넣기(Ctrl+V)" className="num min-h-28 text-xs" aria-label="ERP 복사본" />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" icon={BookOpenCheck} loading={busy === 'learn'} disabled={!erp.trim()} onClick={learn}>
            배우기
          </Button>
          <span className="text-xs text-muted">
            지금까지: 쓴 번호 {s.usedCount.toLocaleString()}개(가장 큰 번호 {s.maxUsed ? String(s.maxUsed).padStart(5, '0') : '없음'}) · 품목분류 {Object.keys(s.classes).length}종 · 담당자 {Object.keys(s.people).length}명
          </span>
        </div>
        {learned && <Callout tone="success">{learned}</Callout>}
      </section>

      <section className="grid gap-4 rounded-xl border border-line bg-surface p-4 sm:grid-cols-2">
        <Field label="다음 일련번호(뒤 5자리)" hint={`이미 쓴 번호는 자동으로 건너뜁니다. 이 앱이 발행한 가장 큰 번호: ${s.maxIssued ? String(s.maxIssued).padStart(5, '0') : '없음'}${suggest > 1 ? ` · 권장: ${String(suggest).padStart(5, '0')}` : ''}`}>
          {(id) => (
            <div className="flex gap-2">
              <NumberInput id={id} value={next} onValue={setNext} />
              <Button loading={busy === 'next'} disabled={!next} onClick={() => save({ nextSerial: next }, 'next')}>
                저장
              </Button>
            </div>
          )}
        </Field>
        <Field label="바코드 앞자리(7자리)" hint="채우면 규격(바코드번호)을 앞자리 7 + 일련번호 5 + 검사 숫자로 자동으로 만듭니다. 비우면 만들지 않습니다.">
          {(id) => (
            <div className="flex gap-2">
              <TextInput id={id} inputMode="numeric" maxLength={7} value={prefix} onChange={(e) => setPrefix(e.target.value.replace(/\D/g, ''))} className="num" />
              <Button loading={busy === 'prefix'} onClick={() => save({ barcodePrefix: prefix }, 'prefix')}>
                저장
              </Button>
            </div>
          )}
        </Field>
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
        <Field label="담당자 이름과 사번" hint="한 줄에 ‘이름 사번’. ERP 붙여넣기 때 담당자 코드 칸에 사번을 넣습니다. ERP 자료로 배우면 자동으로 채워집니다.">
          {(id) => <Textarea id={id} value={peopleText} onChange={(e) => setPeopleText(e.target.value)} className="num min-h-32 text-sm" placeholder={'홍길동 10000001\n김담당 10000002'} />}
        </Field>
        <div>
          <Button loading={busy === 'people'} onClick={() => save({ people: parsePeople() }, 'people')}>
            담당자 저장
          </Button>
        </div>
      </section>

      {Object.keys(s.classes).length > 0 && (
        <details className="rounded-xl border border-line bg-surface px-4 py-3 text-sm">
          <summary className="cursor-pointer font-semibold text-ink-2">배운 품목분류 {Object.keys(s.classes).length}종</summary>
          <div className="mt-2 max-h-80 overflow-auto">
            <table className="w-full text-xs">
              <tbody>
                {Object.entries(s.classes)
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([p, c]) => (
                    <tr key={p} className="border-t border-line/70">
                      <td className="num px-2 py-1 font-semibold">{p}</td>
                      <td className="px-2 py-1">{c.names.join(' › ')}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  )
}
