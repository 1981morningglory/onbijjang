// 발주요청서(온비팀전용) — 담당자가 발주서를 입력하면 웹에서 열기·엑셀 다운로드. 발주 기록은 양식 1행 항목대로 정렬.
import clsx from 'clsx'
import { ArrowDown, ArrowUp, ArrowUpDown, CalendarClock, Copy, Eye, LayoutDashboard, FilePlus2, FileSpreadsheet, FileUp, History, Pencil, Plus, Printer, RotateCcw, Save, Search, Trash2, TriangleAlert, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '@/lib/api'
import { downloadBlob } from '@/lib/files'
import { Badge, Button, Callout, Checkbox, Dialog, Dropzone, EmptyState, Field, IconButton, Select, Spinner, Tabs, Textarea, TextInput, toast } from '@/ui'
import { buildListExcel, buildRequestsExcel } from './excel'
import {
  amount,
  amountSum,
  autoMonths,
  blankItem,
  copyRequest,
  effPrice,
  emptyItem,
  flatten,
  fmt,
  kstToday,
  LIST_COLS,
  matchRow,
  monthLabel,
  monthShort,
  newRequest,
  NOTE_OPTIONS,
  parseSheet,
  pct,
  priceMismatch,
  qtySum,
  sortRows,
  totals,
  type ListKey,
  type Note,
  type PoItem,
  type PoRequest,
} from './logic'
import { Dashboard } from './Dashboard'
import { Hi } from './Hi'
import { printElement, Sheet } from './Sheet'

interface Me {
  id: string | null
  name: string
  staff: boolean
}
type View = 'dash' | 'list' | 'edit'
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const errText = (e: unknown) => (e instanceof Error ? e.message : '처리하지 못했습니다.')

export default function PoReqTool() {
  const [list, setList] = useState<PoRequest[] | null>(null)
  const [me, setMe] = useState<Me | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<View>('dash')
  const [open, setOpen] = useState<PoRequest | null>(null)
  const [monthsOf, setMonthsOf] = useState<PoRequest | null>(null)
  const replace = (r: PoRequest) => setList((l) => (l ? l.map((x) => (x.id === r.id ? r : x)) : l))
  const [draft, setDraft] = useState<PoRequest | null>(null)
  const load = useCallback(() => {
    api<{ requests: PoRequest[]; me: Me }>('/poreq')
      .then((r) => {
        setList(r.requests)
        setMe(r.me)
        setError(null)
      })
      .catch((e) => setError(errText(e)))
  }, [])
  useEffect(load, [load])

  const startNew = () => {
    setDraft(newRequest(me?.name ?? ''))
    setView('edit')
  }
  const edit = (r: PoRequest) => {
    setDraft(structuredClone(r))
    setView('edit')
  }
  const [copyOf, setCopyOf] = useState<PoRequest | null>(null)
  const again = (r: PoRequest) => setCopyOf(r)

  if (error) return <Callout tone="warn" title="발주요청서를 열 수 없습니다">{error}</Callout>
  if (!list || !me)
    return (
      <div className="flex items-center gap-2 py-16 text-muted">
        <Spinner /> 불러오는 중
      </div>
    )
  return (
    <div className="flex flex-col gap-5">
      <Tabs<View>
        label="발주요청서"
        value={view}
        onValue={(v) => (v === 'edit' && !draft ? startNew() : setView(v))}
        tabs={[
          { value: 'dash', label: '입고 대시보드', icon: LayoutDashboard },
          { value: 'list', label: `발주 기록 ${list.length}건`, icon: History },
          { value: 'edit', label: draft?.id ? '발주서 고치는 중' : '새 발주서', icon: FilePlus2 },
        ]}
      />
      {view === 'dash' ? (
        <Dashboard list={list} onOpen={setOpen} onMonths={setMonthsOf} onCopy={again} />
      ) : view === 'list' ? (
        <ListView list={list} me={me} onNew={startNew} onEdit={edit} onAgain={again} onMonths={setMonthsOf} onChanged={load} />
      ) : (
        draft && (
          <Editor
            key={draft.id || 'new'}
            initial={draft}
            all={list}
            onCancel={() => {
              setDraft(null)
              setView('list')
            }}
            onSaved={(r) => {
              setList((l) => (l ? (l.some((x) => x.id === r.id) ? l.map((x) => (x.id === r.id ? r : x)) : [...l, r]) : l))
              setDraft(null)
              setView('list')
            }}
          />
        )
      )}
      {open && <SheetDialog r={open} onClose={() => setOpen(null)} onEdit={() => (setOpen(null), edit(open))} />}
      {copyOf && (
        <CopyDialog
          r={copyOf}
          me={me}
          onClose={() => setCopyOf(null)}
          onSaved={(r) => {
            setList((l) => (l ? [...l, r] : l))
            setCopyOf(null)
            setView('list')
          }}
          onEdit={(d) => {
            setCopyOf(null)
            setDraft(d)
            setView('edit')
          }}
        />
      )}
      {monthsOf && (
        <MonthsDialog
          r={monthsOf}
          onClose={() => setMonthsOf(null)}
          onSaved={(r) => {
            replace(r)
            setMonthsOf(null)
          }}
        />
      )}
    </div>
  )
}

/** 복사해서 새로 저장: 모든 내용은 같고 이름·작성일자·입고요청 월만 바꿔 목록에 하나 더 */
function CopyDialog({ r, me, onClose, onSaved, onEdit }: { r: PoRequest; me: Me; onClose: () => void; onSaved: (r: PoRequest) => void; onEdit: (d: PoRequest) => void }) {
  const [title, setTitle] = useState(r.title)
  const [date, setDate] = useState(kstToday())
  const [months, setMonths] = useState<PoRequest['months']>(autoMonths(kstToday()))
  const [manual, setManual] = useState(false)
  const [keepQty, setKeepQty] = useState(true)
  const [busy, setBusy] = useState(false)
  const draft = () => copyRequest(structuredClone(r), me.name, kstToday(), { title, writtenDate: date, months, keepQty })
  const onDate = (d: string) => {
    setDate(d)
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && !manual) setMonths(autoMonths(d))
  }
  const save = async () => {
    setBusy(true)
    try {
      const d = draft()
      const res = await api<{ request: PoRequest }>('/poreq', { method: 'POST', body: { request: { ...d, items: d.items.filter((it) => !blankItem(it)) } } })
      toast.success(`‘${res.request.title}’(${res.request.writtenDate})로 새로 저장했습니다.`)
      onSaved(res.request)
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
      size="md"
      title={`복사해서 새로 저장 · ${r.title}`}
      footer={
        <>
          <Button variant="ghost" className="mr-auto" onClick={onClose}>
            취소
          </Button>
          <Button icon={Pencil} onClick={() => onEdit(draft())}>
            더 고쳐서 저장
          </Button>
          <Button variant="primary" icon={Save} loading={busy} disabled={!/^\d{4}-\d{2}-\d{2}$/.test(date)} onClick={() => void save()}>
            새로 저장
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-ink-2">
          품목·출고가·바코드·비고 등 <b>모든 내용을 그대로</b> 복사해 발주 기록에 하나 더 저장합니다. 원래 발주서({r.writtenDate})는 그대로 남습니다.
        </p>
        <Field label="새 발주서 이름" hint="같은 이름으로 둬도 됩니다(작성일자로 구분)">
          {(id) => <TextInput id={id} value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} />}
        </Field>
        <Field label="작성일자">{(id) => <TextInput id={id} type="date" value={date} onChange={(e) => onDate(e.target.value)} />}</Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-ink">입고요청 월</span>
          <div className="flex flex-wrap gap-2">
            {months.map((m, i) => (
              <input
                key={i}
                type="month"
                aria-label={`새 발주서 입고요청 ${i + 1}번째 달`}
                value={m}
                onChange={(e) => {
                  if (!e.target.value) return
                  setMonths(months.map((x, k) => (k === i ? e.target.value : x)) as PoRequest['months'])
                  setManual(true)
                }}
                className={clsx(cellCls, 'w-40')}
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={RotateCcw} onClick={() => (setMonths(autoMonths(date)), setManual(false))}>
              작성일 기준 자동({autoMonths(date).map(monthShort).join('·')})
            </Button>
            <Button size="sm" onClick={() => (setMonths([...r.months] as PoRequest['months']), setManual(true))}>
              원래 달 그대로({r.months.map(monthShort).join('·')})
            </Button>
          </div>
        </div>
        <Checkbox checked={keepQty} onChange={setKeepQty} label="수량도 그대로 복사(끄면 수량은 비우고 새로 넣기)" />
      </div>
    </Dialog>
  )
}

/** 입고요청 월만 바로 바꾸기(작성자가 일정이 바뀌면 고친다) */
function MonthsDialog({ r, onClose, onSaved }: { r: PoRequest; onClose: () => void; onSaved: (r: PoRequest) => void }) {
  const [months, setMonths] = useState<PoRequest['months']>([...r.months] as PoRequest['months'])
  const [busy, setBusy] = useState(false)
  const auto = autoMonths(r.writtenDate)
  const qtyOf = (i: number) => r.items.reduce((s, it) => s + (it.qty[i] || 0), 0)
  const save = async () => {
    setBusy(true)
    try {
      const res = await api<{ request: PoRequest }>(`/poreq/${r.id}/months`, { method: 'PATCH', body: { months } })
      toast.success('입고요청 월을 바꿨습니다.')
      onSaved(res.request)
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
      size="md"
      title={`입고요청 월 바꾸기 · ${r.title}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            취소
          </Button>
          <Button variant="primary" icon={Save} loading={busy} onClick={() => void save()}>
            저장
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-ink-2">
          작성일자 {r.writtenDate} · 작성자 {r.author}. 입고 일정이 바뀌면 달을 고쳐 주세요. 수량은 그대로 두고 달만 바뀝니다.
        </p>
        {months.map((m, i) => (
          <label key={i} className="flex flex-wrap items-center gap-3 text-sm">
            <span className="w-20 font-semibold text-ink-2">{i + 1}번째 달</span>
            <input
              type="month"
              aria-label={`입고요청 ${i + 1}번째 달`}
              value={m}
              onChange={(e) => e.target.value && setMonths(months.map((x, k) => (k === i ? e.target.value : x)) as PoRequest['months'])}
              className={clsx(cellCls, 'w-44', m !== auto[i] && 'border-accent')}
            />
            <span className="num text-xs text-muted">수량 {fmt(qtyOf(i))}</span>
          </label>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" icon={RotateCcw} onClick={() => setMonths(auto)}>
            자동으로({auto.map(monthShort).join('·')})
          </Button>
          {new Set(months).size < 3 && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-warn">
              <TriangleAlert className="size-3.5" aria-hidden /> 같은 달이 겹칩니다(그 달 수량은 합쳐서 셉니다)
            </span>
          )}
        </div>
      </div>
    </Dialog>
  )
}

// ── 발주 기록(품목 한 줄씩, 양식 1행 항목대로 정렬) ─────────
function ListView({ list, me, onNew, onEdit, onAgain, onMonths, onChanged }: { list: PoRequest[]; me: Me; onNew: () => void; onEdit: (r: PoRequest) => void; onAgain: (r: PoRequest) => void; onMonths: (r: PoRequest) => void; onChanged: () => void }) {
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<{ key: ListKey; dir: 1 | -1 }>({ key: 'writtenDate', dir: -1 })
  const [open, setOpen] = useState<PoRequest | null>(null)
  const [importing, setImporting] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const rows = useMemo(() => sortRows(flatten(list).filter((r) => matchRow(r, q)), sort.key, sort.dir), [list, q, sort])
  const reqs = useMemo(() => [...new Map(rows.map((r) => [r.req.id, r.req])).values()], [rows])
  const toggle = (key: ListKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'writtenDate' ? -1 : 1 }))
  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label)
    try {
      await fn()
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setBusy(null)
    }
  }
  const excelOne = (r: PoRequest) =>
    run(`x:${r.id}`, async () => {
      const x = await buildRequestsExcel([r])
      downloadBlob(new Blob([x.data], { type: XLSX_TYPE }), x.filename)
    })
  const remove = (r: PoRequest) => {
    if (!confirm(`‘${r.title}’(${r.writtenDate}) 발주서를 지울까요? 되돌릴 수 없습니다.`)) return
    void run(`d:${r.id}`, async () => {
      await api(`/poreq/${r.id}`, { method: 'DELETE' })
      toast.success('발주서를 지웠습니다.')
      onChanged()
    })
  }
  const canDelete = (r: PoRequest) => me.staff || (!!r.createdBy?.id && r.createdBy.id === me.id)

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <TextInput type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="코드 앞·뒤 숫자, 품명 일부(예: 수정테이프), 바코드, 발주서 이름으로 찾기" aria-label="발주 기록 찾기" className="pl-9!" />
        </label>
        <Button variant="primary" icon={Plus} onClick={onNew}>
          새 발주서
        </Button>
        <Button icon={FileUp} onClick={() => setImporting(true)}>
          양식 파일 가져오기
        </Button>
        <Button icon={FileSpreadsheet} disabled={!rows.length} loading={busy === 'list'} onClick={() => void run('list', async () => downloadBlob(new Blob([await buildListExcel(rows)], { type: XLSX_TYPE }), `발주기록_${new Date().toISOString().slice(0, 10)}.xlsx`))}>
          목록 엑셀
        </Button>
        <Button
          icon={FileSpreadsheet}
          disabled={!reqs.length}
          loading={busy === 'all'}
          onClick={() =>
            void run('all', async () => {
              const x = await buildRequestsExcel(reqs)
              downloadBlob(new Blob([x.data], { type: XLSX_TYPE }), x.filename)
            })
          }
        >
          발주서 묶음 엑셀(탭별)
        </Button>
      </div>
      <p className="text-xs text-muted">
        발주서 <b className="text-ink-2">{reqs.length}</b>건 · 품목 <b className="text-ink-2">{rows.length}</b>줄. 맨 위 칸 이름을 누르면 오름차순·내림차순으로 정렬합니다. ‘발주서 묶음 엑셀’은 지금 찾은 발주서를 원래 양식처럼 탭별로 담습니다.
      </p>
      {!list.length ? (
        <EmptyState icon={FilePlus2} title="아직 발주 기록이 없습니다" className="py-14">
          [새 발주서]로 작성하거나, 기존 발주요청서 엑셀(.xls)을 [양식 파일 가져오기]로 올리면 탭마다 발주서 한 건으로 목록에 들어옵니다.
        </EmptyState>
      ) : (
        <div className="max-h-[70dvh] overflow-auto rounded-xl border border-line bg-surface">
          <table className="w-max min-w-full text-sm">
            <thead className="sticky top-0 z-10 bg-paper text-left text-xs text-muted shadow-[0_1px_0_var(--color-line)]">
              <tr>
                {LIST_COLS.map((c) => (
                  <th key={c.key} className={clsx('px-2 py-2 font-semibold whitespace-nowrap', 'num' in c && 'text-right')} aria-sort={sort.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
                    <button type="button" className="inline-flex items-center gap-0.5 hover:text-ink" onClick={() => toggle(c.key)} title="눌러서 정렬">
                      {c.label}
                      {sort.key === c.key ? sort.dir === 1 ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden /> : <ArrowUpDown className="size-3 opacity-40" aria-hidden />}
                    </button>
                  </th>
                ))}
                <th className="sticky right-0 bg-paper px-2 py-2 text-right font-semibold">관리</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ key, req, item }) => (
                <tr key={key} className="border-t border-line/70 hover:bg-paper/60">
                  <td className="num px-2 py-1.5 whitespace-nowrap text-ink-2">{req.writtenDate}</td>
                  <td className="max-w-40 truncate px-2 py-1.5 font-semibold text-ink" title={req.title}>
                    <button type="button" className="hover:underline" onClick={() => setOpen(req)}>
                      <Hi text={req.title} q={q} />
                    </button>
                  </td>
                  <td className="num px-2 py-1.5 whitespace-nowrap">
                    <Hi text={item.code} q={q} />
                  </td>
                  <td className="num px-2 py-1.5 text-right">{pct(item.rate1)}</td>
                  <td className="num px-2 py-1.5 text-right">{pct(item.rate2)}</td>
                  <td className={clsx('num px-2 py-1.5 text-right', priceMismatch(item) && 'text-warn')} title={priceMismatch(item) ? '소비자가 × 출고율1 과 다른 출고가입니다' : undefined}>
                    {fmt(effPrice(item))}
                  </td>
                  <td className="num px-2 py-1.5 text-right">{fmt(item.retail)}</td>
                  <td className="max-w-64 truncate px-2 py-1.5" title={item.name}>
                    <Hi text={item.name} q={q} />
                  </td>
                  <td className="num px-2 py-1.5 text-right">{item.pack ?? ''}</td>
                  <td className="max-w-48 truncate px-2 py-1.5" title={item.online}>
                    {item.online}
                  </td>
                  <td className="px-2 py-1.5 whitespace-nowrap">
                    <span className="flex gap-1">
                      {req.months.map((m, i) => (
                        <span key={i} className={clsx('num rounded-md px-1.5 py-0.5 text-xs', item.qty[i] ? 'bg-brand-soft text-brand-ink' : 'bg-sunken text-faint')}>
                          {monthLabel(m, req.writtenDate)} {item.qty[i] ? fmt(item.qty[i]) : '-'}
                        </span>
                      ))}
                    </span>
                  </td>
                  <td className="num px-2 py-1.5 text-right font-semibold">{fmt(qtySum(item))}</td>
                  <td className="num px-2 py-1.5 text-right">{fmt(amountSum(item))}</td>
                  <td className="max-w-56 px-2 py-1.5 text-xs" title={item.memo || undefined}>
                    {item.note && <Badge tone="brand">{item.note}</Badge>}
                    {item.memo && <span className="ml-1 text-muted">{item.memo}</span>}
                  </td>
                  <td className="num px-2 py-1.5 text-xs whitespace-nowrap">
                    <Hi text={item.barcode} q={q} />
                  </td>
                  <td className="num px-2 py-1.5 text-xs whitespace-nowrap">{item.logiBarcode}</td>
                  <td className="px-2 py-1.5 text-xs whitespace-nowrap text-muted">{req.author}</td>
                  <td className="sticky right-0 bg-surface px-1 py-1">
                    <span className="flex justify-end">
                      <IconButton icon={Eye} label="웹에서 열기" size="sm" onClick={() => setOpen(req)} />
                      <IconButton icon={FileSpreadsheet} label="엑셀 다운로드" size="sm" disabled={busy === `x:${req.id}`} onClick={() => void excelOne(req)} />
                      <IconButton icon={CalendarClock} label="입고요청 월 바꾸기" size="sm" onClick={() => onMonths(req)} />
                      <IconButton icon={Pencil} label="고치기" size="sm" onClick={() => onEdit(req)} />
                      <IconButton icon={Copy} label="복사해서 새로 저장(입고 날짜만 바꾸기)" size="sm" onClick={() => onAgain(req)} />
                      {canDelete(req) && <IconButton icon={Trash2} label="지우기" size="sm" onClick={() => remove(req)} />}
                    </span>
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={LIST_COLS.length + 1} className="px-4 py-10 text-center text-muted">
                    맞는 발주 기록이 없습니다.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {open && <SheetDialog r={open} onClose={() => setOpen(null)} onEdit={() => (setOpen(null), onEdit(open))} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} onDone={() => (setImporting(false), onChanged())} />}
    </div>
  )
}

/** 웹에서 열기: 원래 양식 모양 + 인쇄·엑셀 */
function SheetDialog({ r, onClose, onEdit }: { r: PoRequest; onClose: () => void; onEdit: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  const excel = async () => {
    setBusy(true)
    try {
      const x = await buildRequestsExcel([r])
      downloadBlob(new Blob([x.data], { type: XLSX_TYPE }), x.filename)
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
      size="full"
      title={`발주요청서 · ${r.title}`}
      footer={
        <>
          <Button icon={Pencil} className="mr-auto" onClick={onEdit}>
            고치기
          </Button>
          <Button icon={Printer} onClick={() => box.current && printElement(box.current.firstElementChild as HTMLElement, r.title)}>
            인쇄
          </Button>
          <Button variant="primary" icon={FileSpreadsheet} loading={busy} onClick={() => void excel()}>
            엑셀 다운로드
          </Button>
        </>
      }
    >
      <div ref={box} className="overflow-x-auto rounded-md border border-line">
        <Sheet r={r} />
      </div>
    </Dialog>
  )
}

// ── 숫자 칸(입력 중 글자를 그대로 두고, 맞는 숫자일 때만 반영) ─────
function NumCell({ value, onChange, scale = 1, label, placeholder, className }: { value: number | null; onChange: (v: number | null) => void; scale?: number; label: string; placeholder?: string; className?: string }) {
  const shown = (v: number | null) => (v == null ? '' : String(Math.round(v * scale * 1e6) / 1e6))
  const [text, setText] = useState(shown(value))
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setText(shown(value))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      value={text}
      placeholder={placeholder}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false
        setText(shown(value))
      }}
      onChange={(e) => {
        const t = e.target.value
        setText(t)
        const c = t.replace(/[,\s%원]/g, '')
        if (c === '') return onChange(null)
        const x = Number(c)
        if (Number.isFinite(x)) onChange(x / scale)
      }}
      className={clsx('h-8 w-full rounded-md border border-line-strong bg-surface px-2 text-right text-sm tabular-nums outline-none placeholder:text-faint focus:border-brand', className)}
    />
  )
}
const cellCls = 'h-8 w-full rounded-md border border-line-strong bg-surface px-2 text-sm outline-none placeholder:text-faint focus:border-brand'

// ── 작성·고치기 ─────────────────────────────────────────
function Editor({ initial, all, onCancel, onSaved }: { initial: PoRequest; all: PoRequest[]; onCancel: () => void; onSaved: (r: PoRequest) => void }) {
  const [r, setR] = useState<PoRequest>(initial)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(false)
  const patch = (p: Partial<PoRequest>) => setR((x) => ({ ...x, ...p }))
  const setItem = (i: number, p: Partial<PoItem>) => setR((x) => ({ ...x, items: x.items.map((it, k) => (k === i ? { ...it, ...p } : it)) }))
  // 지난 발주서의 품목(코드 → 가장 최근 것) — 코드를 넣으면 나머지를 채운다
  const known = useMemo(() => {
    const m = new Map<string, PoItem>()
    for (const q of [...all].sort((a, b) => a.writtenDate.localeCompare(b.writtenDate))) for (const it of q.items) if (it.code) m.set(it.code.trim(), it)
    return m
  }, [all])
  const onCode = (i: number, code: string) => {
    const hit = known.get(code.trim())
    const cur = r.items[i]
    if (hit && !cur.name.trim()) setItem(i, { ...hit, code, qty: cur.qty, note: hit.note, memo: '' })
    else setItem(i, { code })
  }
  const onDate = (d: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return patch({ writtenDate: d })
    patch(r.monthsManual ? { writtenDate: d } : { writtenDate: d, months: autoMonths(d) })
  }
  const T = totals(r.items)
  const save = async () => {
    const body = { ...r, items: r.items.filter((it) => !blankItem(it)) }
    if (!body.items.length) return toast.error('품목을 한 줄 이상 적어 주세요.')
    setBusy(true)
    try {
      const res = r.id ? await api<{ request: PoRequest }>(`/poreq/${r.id}`, { method: 'PUT', body: { request: body } }) : await api<{ request: PoRequest }>('/poreq', { method: 'POST', body: { request: body } })
      toast.success(r.id ? '발주서를 고쳤습니다.' : '발주서를 저장했습니다.')
      onSaved(res.request)
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setBusy(false)
    }
  }
  const auto = autoMonths(r.writtenDate)
  const [saveAs, setSaveAs] = useState<string | null>(null)
  const saveAsNew = async () => {
    const body = { ...r, id: '', title: (saveAs ?? '').trim() || r.title, items: r.items.filter((it) => !blankItem(it)) }
    if (!body.items.length) return toast.error('품목을 한 줄 이상 적어 주세요.')
    setBusy(true)
    try {
      const res = await api<{ request: PoRequest }>('/poreq', { method: 'POST', body: { request: body } })
      toast.success(`‘${res.request.title}’ 새 발주서로 저장했습니다. 원래 발주서는 그대로입니다.`)
      setSaveAs(null)
      onSaved(res.request)
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <section className="grid gap-3 rounded-xl border border-line bg-surface p-4 shadow-1 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="발주서 이름(엑셀 탭 이름)" hint="비우면 첫 품목 이름으로">
          {(id) => <TextInput id={id} value={r.title} maxLength={60} onChange={(e) => patch({ title: e.target.value })} placeholder="예: 빅지퍼봉제필통" />}
        </Field>
        <Field label="작성일자">{(id) => <TextInput id={id} type="date" value={r.writtenDate} onChange={(e) => onDate(e.target.value)} />}</Field>
        <Field label="작성자">{(id) => <TextInput id={id} value={r.author} maxLength={60} onChange={(e) => patch({ author: e.target.value })} placeholder="예: 홍길동 책임" />}</Field>
        <Field label="발신부서">{(id) => <TextInput id={id} value={r.dept} maxLength={60} onChange={(e) => patch({ dept: e.target.value })} />}</Field>
        <Field label="디자인 연구소">{(id) => <TextInput id={id} value={r.designContact} maxLength={60} onChange={(e) => patch({ designContact: e.target.value })} />}</Field>
        <Field label="메모(양식 머리말 아래 상자)" className="sm:col-span-2 lg:col-span-3">
          {(id) => <Textarea id={id} value={r.memo} maxLength={1000} onChange={(e) => patch({ memo: e.target.value })} placeholder="예: 2025.04.30 까지 사용 예상 물량 ( 판매량 근거 등)" className="min-h-16!" />}
        </Field>
      </section>

      <section className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-4 shadow-1">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 basis-60">
            <h3 className="text-base font-bold text-ink">입고요청 월</h3>
            <p className="text-xs text-muted">작성일 기준 2개월 뒤부터 세 달이 자동으로 들어갑니다. 달을 눌러 바꿀 수 있습니다.</p>
          </div>
          {r.months.map((m, i) => (
            <label key={i} className="flex flex-col gap-1 text-xs font-semibold text-ink-2">
              {i + 1}번째 달
              <input
                type="month"
                aria-label={`입고요청 ${i + 1}번째 달`}
                value={m}
                onChange={(e) => e.target.value && patch({ months: r.months.map((x, k) => (k === i ? e.target.value : x)) as PoRequest['months'], monthsManual: true })}
                className={clsx(cellCls, 'w-40', m !== auto[i] && 'border-accent')}
              />
            </label>
          ))}
          {r.monthsManual && (
            <Button size="sm" icon={RotateCcw} onClick={() => patch({ months: auto, monthsManual: false })}>
              자동으로({auto.map(monthShort).join('·')})
            </Button>
          )}
          {new Set(r.months).size < 3 && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-warn">
              <TriangleAlert className="size-3.5" aria-hidden /> 같은 달이 겹칩니다
            </span>
          )}
        </div>
      </section>

      <section className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-4 shadow-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-bold text-ink">품목</h3>
          <p className="text-xs text-muted">CODE-ARTNO를 넣으면 지난 발주서의 같은 품목 정보가 채워집니다. 출고가를 비우면 소비자가 × 출고율1 로 계산합니다. 금액은 천원 단위입니다.</p>
        </div>
        <datalist id="poreq-codes">
          {[...known.entries()].map(([c, it]) => (
            <option key={c} value={c}>
              {it.name}
            </option>
          ))}
        </datalist>
        <div className="overflow-x-auto">
          <table className="w-max min-w-full text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>
                {['CODE-ARTNO', '출고율1(%)', '출고율2(%)', '출고가', '소비자가', '품명(전산)', '입수', '온라인비즈니스팀 상품명'].map((h) => (
                  <th key={h} className="px-1 py-1.5 font-semibold whitespace-nowrap">
                    {h}
                  </th>
                ))}
                {r.months.map((m, i) => (
                  <th key={i} className="px-1 py-1.5 text-right font-semibold whitespace-nowrap">
                    {monthLabel(m, r.writtenDate)} 수량 / 금액
                  </th>
                ))}
                <th className="px-1 py-1.5 text-right font-semibold">수량계</th>
                <th className="px-1 py-1.5 text-right font-semibold">금액계</th>
                <th className="px-1 py-1.5 font-semibold">비고</th>
                <th className="px-1 py-1.5 font-semibold">상품바코드</th>
                <th className="px-1 py-1.5 font-semibold">물류바코드</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {r.items.map((it, i) => {
                const p = effPrice(it)
                return (
                  <tr key={i} className="border-t border-line/60 align-top">
                    <td className="w-32 px-1 py-1">
                      <input aria-label={`${i + 1}번 CODE-ARTNO`} list="poreq-codes" value={it.code} onChange={(e) => onCode(i, e.target.value)} className={clsx(cellCls, 'num')} placeholder="77000-00000" />
                    </td>
                    <td className="w-20 px-1 py-1">
                      <NumCell label={`${i + 1}번 출고율1`} value={it.rate1} scale={100} onChange={(v) => setItem(i, { rate1: v })} />
                    </td>
                    <td className="w-20 px-1 py-1">
                      <NumCell label={`${i + 1}번 출고율2`} value={it.rate2} scale={100} onChange={(v) => setItem(i, { rate2: v })} />
                    </td>
                    <td className="w-24 px-1 py-1">
                      <NumCell label={`${i + 1}번 출고가`} value={it.price} placeholder={p != null ? fmt(p) : '자동'} onChange={(v) => setItem(i, { price: v })} className={clsx(priceMismatch(it) && 'border-warn')} />
                    </td>
                    <td className="w-24 px-1 py-1">
                      <NumCell label={`${i + 1}번 소비자가`} value={it.retail} onChange={(v) => setItem(i, { retail: v })} />
                    </td>
                    <td className="w-72 px-1 py-1">
                      <input aria-label={`${i + 1}번 품명`} value={it.name} maxLength={200} onChange={(e) => setItem(i, { name: e.target.value })} className={cellCls} />
                    </td>
                    <td className="w-16 px-1 py-1">
                      <NumCell label={`${i + 1}번 입수`} value={it.pack} onChange={(v) => setItem(i, { pack: v })} />
                    </td>
                    <td className="w-52 px-1 py-1">
                      <input aria-label={`${i + 1}번 온라인 상품명`} value={it.online} maxLength={200} onChange={(e) => setItem(i, { online: e.target.value })} className={cellCls} />
                    </td>
                    {[0, 1, 2].map((k) => (
                      <td key={k} className="w-28 px-1 py-1">
                        <NumCell label={`${i + 1}번 ${monthShort(r.months[k])} 수량`} value={it.qty[k]} onChange={(v) => setItem(i, { qty: it.qty.map((x, j) => (j === k ? v : x)) as PoItem['qty'] })} />
                        <span className="num block px-1 pt-0.5 text-right text-2xs text-muted">{it.qty[k] ? `${fmt(amount(it.qty[k], p))}천원` : ''}</span>
                      </td>
                    ))}
                    <td className="num w-20 px-1 py-2.5 text-right font-semibold">{fmt(qtySum(it))}</td>
                    <td className="num w-20 px-1 py-2.5 text-right">{fmt(amountSum(it))}</td>
                    <td className="w-48 px-1 py-1">
                      <Select<Note>
                        aria-label={`${i + 1}번 비고`}
                        value={it.note}
                        onValue={(note) => setItem(i, { note })}
                        options={[{ value: '', label: '비고 없음' }, ...NOTE_OPTIONS.map((o) => ({ value: o, label: o }))]}
                        className="h-8! text-sm!"
                      />
                      <input aria-label={`${i + 1}번 비고 메모`} value={it.memo} maxLength={300} onChange={(e) => setItem(i, { memo: e.target.value })} placeholder="메모(선택)" className={clsx(cellCls, 'mt-1 h-7 text-xs')} />
                    </td>
                    <td className="w-36 px-1 py-1">
                      <input aria-label={`${i + 1}번 상품바코드`} value={it.barcode} maxLength={40} onChange={(e) => setItem(i, { barcode: e.target.value.trim() })} className={clsx(cellCls, 'num')} />
                    </td>
                    <td className="w-32 px-1 py-1">
                      <input aria-label={`${i + 1}번 물류바코드`} value={it.logiBarcode} maxLength={40} onChange={(e) => setItem(i, { logiBarcode: e.target.value })} className={clsx(cellCls, 'num')} />
                    </td>
                    <td className="px-1 py-1">
                      <IconButton icon={X} label={`${i + 1}번 줄 빼기`} size="sm" disabled={r.items.length === 1} onClick={() => patch({ items: r.items.filter((_, k) => k !== i) })} />
                    </td>
                  </tr>
                )
              })}
              <tr className="border-t-2 border-line font-bold">
                <td colSpan={8} className="px-1 py-2 text-right text-ink-2">
                  총계
                </td>
                {[0, 1, 2].map((k) => (
                  <td key={k} className="num px-1 py-2 text-right">
                    {fmt(T.q[k])}
                    <span className="block text-2xs font-normal text-muted">{T.a[k] ? `${fmt(T.a[k])}천원` : ''}</span>
                  </td>
                ))}
                <td className="num px-1 py-2 text-right">{fmt(T.qty)}</td>
                <td className="num px-1 py-2 text-right">{fmt(T.amt)}</td>
                <td colSpan={4} />
              </tr>
            </tbody>
          </table>
        </div>
        <Button size="sm" icon={Plus} className="self-start" onClick={() => patch({ items: [...r.items, emptyItem()] })}>
          품목 줄 추가
        </Button>
      </section>

      <div className="flex flex-wrap gap-2">
        <Button variant="primary" icon={Save} loading={busy} onClick={() => void save()}>
          저장
        </Button>
        {r.id && (
          <Button icon={Copy} disabled={busy} onClick={() => setSaveAs(initial.title === r.title ? `${r.title} (사본)` : r.title)}>
            다른 이름으로 저장(새 발주서)
          </Button>
        )}
        <Button icon={Eye} onClick={() => setPreview(true)}>
          양식으로 미리 보기
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          취소
        </Button>
      </div>
      {saveAs !== null && (
        <Dialog
          open
          onClose={() => setSaveAs(null)}
          size="sm"
          title="다른 이름으로 저장"
          footer={
            <>
              <Button variant="ghost" onClick={() => setSaveAs(null)}>
                취소
              </Button>
              <Button variant="primary" icon={Save} loading={busy} onClick={() => void saveAsNew()}>
                새 발주서로 저장
              </Button>
            </>
          }
        >
          <Field label="새 발주서 이름" hint="지금 화면 내용(작성일자·입고요청 월·수량 포함)이 새 발주서로 저장되고, 원래 발주서는 바뀌지 않습니다.">
            {(id) => <TextInput id={id} value={saveAs} maxLength={60} autoFocus onChange={(e) => setSaveAs(e.target.value)} />}
          </Field>
        </Dialog>
      )}
      {preview && (
        <Dialog open onClose={() => setPreview(false)} size="full" title="양식으로 미리 보기(저장 전)">
          <div className="overflow-x-auto rounded-md border border-line">
            <Sheet r={{ ...r, items: r.items.filter((it) => !blankItem(it)) }} />
          </div>
        </Dialog>
      )}
    </div>
  )
}

// ── 기존 양식 파일 가져오기(탭 = 발주서 한 건) ───────────────
function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [found, setFound] = useState<{ name: string; list: PoRequest[]; skipped: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const read = async (f: File) => {
    try {
      const XLSX = await import('xlsx')
      const wb = XLSX.read(await f.arrayBuffer(), { cellDates: false })
      const list: PoRequest[] = []
      const skipped: string[] = []
      for (const name of wb.SheetNames) {
        const rows = XLSX.utils.sheet_to_json<Array<string | number | null>>(wb.Sheets[name], { header: 1, raw: true, defval: null })
        const r = parseSheet(name, rows)
        if (r && r.items.length) list.push(r)
        else skipped.push(name)
      }
      setFound({ name: f.name, list, skipped })
      if (!list.length) toast.error('이 파일에서 발주요청서 모양의 탭을 찾지 못했습니다. 1행 머리글에 CODE-ARTNO 가 있는 양식인지 확인해 주세요.')
    } catch (e) {
      toast.error(`파일을 읽지 못했습니다: ${errText(e)}`)
    }
  }
  const save = async () => {
    if (!found) return
    setBusy(true)
    try {
      const r = await api<{ added: number; skipped: number; bad: string[] }>('/poreq/import', { method: 'POST', body: { requests: found.list } })
      toast.success(`발주서 ${r.added}건을 가져왔습니다.${r.skipped ? ` 이미 있는 ${r.skipped}건은 건너뛰었습니다.` : ''}`)
      if (r.bad.length) toast.warn(`가져오지 못한 탭: ${r.bad.slice(0, 3).join(' / ')}`)
      onDone()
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
      size="xl"
      title="양식 파일 가져오기"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            닫기
          </Button>
          <Button variant="primary" icon={FileUp} loading={busy} disabled={!!found && !found.list.length} onClick={() => (found ? void save() : picker.current?.click())}>
            {found ? `${found.list.length}건 가져오기` : '파일 고르기'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-ink-2">기존 발주요청서 엑셀(.xls·.xlsx)을 고르세요. 탭 하나가 발주서 한 건이 됩니다. 같은 발주서(이름·작성일자·첫 품목 코드가 같음)는 다시 넣지 않습니다.</p>
        <Dropzone
          compact={Boolean(found)}
          accept=".xls,.xlsx"
          multiple={false}
          paste={false}
          icon={FileUp}
          title={found ? `다른 파일 고르기 (지금: ${found.name})` : '[파일 선택]을 눌러 발주요청서 엑셀을 고르거나, 이 칸에 파일을 끌어다 놓으세요'}
          hint={found ? undefined : '.xls · .xlsx (예: 발주요청서.xls)'}
          onFiles={(f) => f[0] && void read(f[0])}
        />
        {/* [가져오기]를 파일 없이 눌렀을 때 여는 파일 고르기 */}
        <input ref={picker} type="file" accept=".xls,.xlsx" aria-label="양식 파일" className="hidden" onChange={(e) => e.target.files?.[0] && void read(e.target.files[0])} />
        {found && (
          <>
            <p className="text-sm">
              <b>{found.name}</b>: 발주서 <b>{found.list.length}</b>건, 품목 <b>{found.list.reduce((s, r) => s + r.items.length, 0)}</b>줄
              {found.skipped.length > 0 && <span className="text-muted"> · 발주서 모양이 아니라 뺀 탭: {found.skipped.join(', ')}</span>}
            </p>
            <div className="max-h-[50dvh] overflow-auto rounded-md border border-line">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-paper text-left text-xs text-muted">
                  <tr>
                    <th className="px-2 py-1.5">탭(발주서)</th>
                    <th className="px-2 py-1.5">작성일자</th>
                    <th className="px-2 py-1.5">입고요청 월</th>
                    <th className="px-2 py-1.5 text-right">품목</th>
                    <th className="px-2 py-1.5">확인할 점</th>
                  </tr>
                </thead>
                <tbody>
                  {found.list.map((r) => {
                    const warn = [new Set(r.months).size < 3 ? '입고요청 월이 겹침' : '', r.items.some(priceMismatch) ? '출고가 ≠ 소비자가×출고율1' : ''].filter(Boolean)
                    return (
                      <tr key={r.title} className="border-t border-line/60">
                        <td className="px-2 py-1.5 font-semibold">{r.title}</td>
                        <td className="num px-2 py-1.5">{r.writtenDate}</td>
                        <td className="px-2 py-1.5 text-xs">{r.months.map((m) => monthLabel(m, r.writtenDate)).join(' · ')}</td>
                        <td className="num px-2 py-1.5 text-right">{r.items.length}</td>
                        <td className="px-2 py-1.5 text-xs text-warn">{warn.join(', ')}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Dialog>
  )
}

