// 코드등록 — 제품코드등록의뢰. 의뢰자는 품번 앞 5자리와 필수 항목을 채워 ‘등록요청’만 하고(요청 뒤에는 고칠 수 없음),
// 발행 담당자(관리자가 지정한 계정 + 전용 비밀번호로 입장)가 승인하면 뒤 5자리(아트번호)가 겹치지 않게 발행되어 ‘등록완료’가 된다.
// 승인된 의뢰서는 [ERP 붙여넣기용 복사]로 ERP 코드등록 그리드에 그대로 붙여 넣는다(드롭다운·체크박스·숨은 칸까지 ERP 복사본과 같은 모양).
import clsx from 'clsx'
import { CheckCheck, ClipboardCopy, Trash2, FileSpreadsheet, FileUp, Copy, Download, FilePlus2, KeyRound, List, LockKeyhole, LogOut, Pencil, RotateCcw, Save, Search, Send, Settings, ShieldCheck, Stamp, UserCog, XCircle } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from '@/lib/api'
import { downloadBlob } from '@/lib/files'
import { Badge, Button, Callout, Checkbox, Dialog, Dropzone, EmptyState, Field, NumberInput, Segmented, Select, Spinner, Tabs, Textarea, TextInput, toast } from '@/ui'
import { Hi } from '../poreq/Hi'
import { buildBulkTemplate, parseBulk, type BulkRow } from './bulk'
import { NextNumberBoard } from './DotBoard'
import { ErpCodeDialog } from './ErpCodeDialog'
import { erpGaps } from './erpCodes'
import { fillFrom } from './groupware'
import { GroupwareTextImport } from './GroupwareImport'
import type { FieldKey } from './groupware'
import { readLayoutFile } from './layout'
import {
  barcodeOf,
  blankRequest,
  calcOutPrice,
  defaultPriceOptions,
  erpText,
  GOODS,
  GOODS_RE,
  inputOf,
  priceText,
  type ErpLayout,
  type PriceOptions,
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
  /** 온비짱 관리자 — 발행 담당자 계정·전용 비밀번호를 정한다 */
  admin: boolean
  /** 관리자가 발행 담당자로 지정한 계정 */
  issuerAccount: boolean
  /** 지정된 계정이고 전용 비밀번호로 입장해 있음 — 이 앱 안에서 관리자 역할 */
  issuer: boolean
  /** 담당자·비밀번호가 정해져 있음 */
  ready: boolean
  /** 의뢰서 삭제(전체마스터·입장한 발행 담당자) */
  canDelete?: boolean
  /** 나의 ERP 환경(이 계정의 ERP 화면 칸 순서). 없으면 기본 배치 */
  layout?: MyLayout | null
}
interface Data {
  requests: CodeRequest[]
  settings: CodeSettings
  me: Me
}
type View = 'list' | 'form' | 'settings' | 'admin'
type MyLayout = ErpLayout & { codeFile?: string; codeAt?: string; priceFile?: string; priceAt?: string }
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const errText = (e: unknown) => (e instanceof Error ? e.message : '처리하지 못했습니다.')
const fmt = (n: number | null | undefined) => (n == null ? '' : n.toLocaleString('ko-KR'))
const day = (iso: string) => (iso ? new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(0, 10) : '')
const TONE: Record<CodeState, 'brand' | 'warn' | 'neutral'> = { requested: 'warn', done: 'brand', cancelled: 'neutral' }

/** 제품/상품 구분 — 색으로 한눈에 */
function KindBadge({ asset }: { asset: string }) {
  if (asset === GOODS) return <span className="inline-flex rounded-full bg-[#fde7c8] px-2 py-0.5 text-xs font-bold text-[#9a4b00]">상품</span>
  if (asset === '2') return <span className="inline-flex rounded-full bg-[#d9ecff] px-2 py-0.5 text-xs font-bold text-[#1d4f91]">제품</span>
  return <span className="text-xs text-muted">{labelOf('asset', asset)}</span>
}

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
  const [unlocking, setUnlocking] = useState(false)
  const load = useCallback(() => {
    api<Data>('/codereg')
      .then((d) => {
        setData(d)
        setError(null)
      })
      .catch((e) => setError(errText(e)))
  }, [])
  useEffect(load, [load])

  const merge = (rs: CodeRequest[], next?: { upcoming?: number | null; upcomingGoods?: string | null }) =>
    setData((d) => {
      if (!d) return d
      const map = new Map(rs.map((r) => [r.id, r]))
      const known = new Set(d.requests.map((r) => r.id))
      const settings =
        next && 'upcoming' in next
          ? {
              ...d.settings,
              upcoming: next.upcoming ?? null,
              upcomingGoods: next.upcomingGoods ?? null,
              // 발행 담당자 설정 칸도 바로 다음 번호로
              ...(d.settings.nextSerial !== undefined ? { nextSerial: next.upcoming ?? d.settings.nextSerial } : {}),
              ...(d.settings.nextGoods !== undefined ? { nextGoods: next.upcomingGoods ?? d.settings.nextGoods } : {}),
            }
          : d.settings
      return { ...d, settings, requests: [...d.requests.map((r) => map.get(r.id) ?? r), ...rs.filter((r) => !known.has(r.id))] }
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
  const me = data.me
  const tabs = [
    { value: 'form' as const, label: editing?.id ? '의뢰서 고치기' : '제품코드등록의뢰', icon: FilePlus2 },
    { value: 'list' as const, label: '의뢰 목록', icon: List },
    ...(me.issuer ? [{ value: 'settings' as const, label: '발행 설정', icon: Settings }] : []),
    ...(me.admin ? [{ value: 'admin' as const, label: '담당자 지정', icon: UserCog }] : []),
  ]
  const lock = async () => {
    await api('/codereg/lock', { method: 'POST' }).catch(() => {})
    if (view === 'settings' || editing?.id) {
      setEditing(null)
      setView('list')
    }
    toast.info('발행 담당자 모드에서 나왔습니다.')
    load()
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-2">
        <Tabs<View>
          label="코드등록"
          value={view}
          onValue={(v) => {
            if (v === 'form' && !editing) setEditing({ id: null, input: blankRequest() })
            setView(v)
          }}
          tabs={tabs}
          className="min-w-0 flex-1"
        />
        {me.issuer ? (
          <span className="flex items-center gap-1.5">
            <Badge tone="brand">
              <ShieldCheck className="mr-1 inline size-3.5" aria-hidden />
              발행 담당자 모드
            </Badge>
            <Button size="sm" variant="ghost" icon={LogOut} onClick={lock}>
              나가기
            </Button>
          </span>
        ) : (
          me.issuerAccount && (
            <Button size="sm" icon={KeyRound} onClick={() => setUnlocking(true)}>
              발행 담당자 입장
            </Button>
          )
        )}
      </div>
      {unlocking && (
        <UnlockDialog
          ready={me.ready}
          onClose={() => setUnlocking(false)}
          onDone={(d) => {
            setData(d)
            setUnlocking(false)
            toast.success('발행 담당자 모드로 들어왔습니다.')
          }}
        />
      )}
      {view === 'list' && <ListView data={data} onData={setData} onOpen={setOpen} onNew={() => startNew()} onMerge={merge} />}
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
            if (isNew) toast.success(me.issuer ? '등록요청을 보냈습니다. 열린 창의 [승인(번호 발행)]을 누르면 바로 품번이 나옵니다.' : '등록요청을 보냈습니다. 발행 담당자가 승인하면 품번이 나옵니다.')
            else toast.success('의뢰서를 고쳤습니다.')
            load()
          }}
        />
      )}
      {view === 'settings' && me.issuer && <SettingsView data={data} onData={setData} />}
      {view === 'admin' && me.admin && <AdminView />}
      {open && (
        <DetailDialog
          r={data.requests.find((x) => x.id === open.id) ?? open}
          data={data}
          onData={setData}
          onClose={() => setOpen(null)}
          onEdit={startEdit}
          onCopyNew={(r) => {
            setOpen(null)
            startNew(r)
          }}
          onMerge={merge}
          onRemoved={() => {
            setOpen(null)
            load()
          }}
          onReload={load}
        />
      )}
    </div>
  )
}

// ── 의뢰 목록(승인·코드등록 ERP·품목단가 ERP 복사를 한곳에서) ───
type Filter = 'all' | CodeState
const PRICE_KEY = 'codereg.price'
function loadPriceOptions(): PriceOptions {
  const base = defaultPriceOptions(day(new Date().toISOString()))
  try {
    const saved = JSON.parse(localStorage.getItem(PRICE_KEY) ?? 'null') as Partial<PriceOptions> | null
    return { ...base, currency: saved?.currency || base.currency, unit: saved?.unit || base.unit }
  } catch {
    return base
  }
}
function ListView({ data, onData, onOpen, onNew, onMerge }: { data: Data; onData: (d: Data) => void; onOpen: (r: CodeRequest) => void; onNew: () => void; onMerge: (rs: CodeRequest[], next?: { upcoming?: number | null; upcomingGoods?: string | null }) => void }) {
  const issuer = data.me.issuer
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [copied, setCopied] = useState<{ list: CodeRequest[]; approved: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [po, setPo] = useState<PriceOptions>(loadPriceOptions)
  const [done, setDone] = useState<Record<string, true>>({})
  const layout: ErpLayout = data.me.layout ?? {}
  /** 모르는 ERP 코드가 있으면 복사 전에 채우는 창 */
  const [gap, setGap] = useState<{ list: CodeRequest[]; go: (s: CodeSettings) => void } | null>(null)
  const withCodes = (list: CodeRequest[], go: (s: CodeSettings) => void) => {
    const g = erpGaps(list, data.settings)
    if (g.people.length || g.prefixes.length) setGap({ list, go })
    else go(data.settings)
  }
  const setOpt = <K extends keyof PriceOptions>(k: K, v: PriceOptions[K]) =>
    setPo((p) => {
      const n = { ...p, [k]: v }
      try {
        localStorage.setItem(PRICE_KEY, JSON.stringify({ currency: n.currency, unit: n.unit }))
      } catch {
        // 저장 못 해도 화면은 그대로
      }
      return n
    })
  const rows = useMemo(
    () =>
      data.requests
        .filter((r) => (filter === 'all' || r.state === filter) && matches(r, q))
        .sort((a, b) => (b.serial || '99999').localeCompare(a.serial || '99999') || b.createdAt.localeCompare(a.createdAt)),
    [data.requests, filter, q],
  )
  const count = (s: CodeState) => data.requests.filter((r) => r.state === s).length
  const sel = rows.filter((r) => picked.has(r.id))
  const selReq = sel.filter((r) => r.state === 'requested')
  const selDone = sel.filter((r) => r.state === 'done')
  const allOn = rows.length > 0 && rows.every((r) => picked.has(r.id))
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const mark = (list: CodeRequest[], kind: 'code' | 'price') => setDone((d) => ({ ...d, ...Object.fromEntries(list.map((r) => [`${kind}:${r.id}`, true as const])) }))
  const copyCode = async (list: CodeRequest[], s: CodeSettings, quiet = false) => {
    const { text, warnings } = erpText(list, s, layout)
    if (!(await copyText(text))) return toast.error('클립보드에 넣지 못했습니다. [텍스트 파일 받기]를 써 주세요.')
    mark(list, 'code')
    if (quiet) {
      toast.success(`${partNo(list[0])} 코드등록용으로 복사했습니다. ERP 코드등록 빈 행의 ‘選’ 칸을 누르고 Ctrl+V 하세요.`)
      if (warnings.length) toast.warn(warnings.join(' / '))
    } else setCopied({ list, approved: false })
  }
  const copyPrice = async (list: CodeRequest[]) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(po.start)) return toast.warn('품목단가 적용시작일을 골라 주세요.')
    if (!(await copyText(priceText(list, data.settings, po, layout)))) return toast.error('클립보드에 넣지 못했습니다.')
    mark(list, 'price')
    toast.success(`${list.length === 1 ? partNo(list[0]) : `${list.length}건`} 품목단가등록용으로 복사했습니다(적용시작일 ${po.start}). ERP 품목단가등록 빈 행의 ‘품명’ 칸을 누르고 Ctrl+V 하세요.`)
  }
  const approve = async (list: CodeRequest[] = selReq) => {
    if (!list.length) return
    const what = list.length === 1 ? `‘${list[0].name}’` : `등록요청 ${list.length}건`
    if (!confirm(`${what}을(를) 승인할까요? 품번 뒤 5자리가 발행되고 ‘등록완료’가 됩니다.`)) return
    setBusy(true)
    try {
      const out = await api<{ requests: CodeRequest[]; upcoming: number | null; upcomingGoods: string | null }>('/codereg/state', { method: 'PATCH', body: { ids: list.map((r) => r.id), state: 'done' } })
      onMerge(out.requests, out)
      if (filter === 'requested') setFilter('all')
      setPicked(new Set(out.requests.map((r) => r.id)))
      toast.success(`${out.requests.length}건 승인 — 품번 ${out.requests.map(partNo).join(', ')}. 같은 줄의 [코드등록]·[품목단가]로 ERP에 붙여 넣으세요.`)
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setBusy(false)
    }
  }
  const head = ['품번', '제품명', '바코드', '소비자가', '출고율(1)', '용도', '등급', '의뢰자', '의뢰일', '문서번호']

  return (
    <div className="flex flex-col gap-3">
      {!issuer && data.me.issuerAccount && (
        <Callout tone="warn" title="발행 담당자 계정입니다">
          승인(번호 발행)·수정·ERP 복사를 하려면 오른쪽 위 <b>[발행 담당자 입장]</b>을 누르고 전용 비밀번호를 넣어 주세요. 자기가 올린 의뢰서도 입장한 뒤 바로 승인할 수 있습니다.
        </Callout>
      )}
      {!issuer && !data.me.issuerAccount && (
        <Callout tone="info">
          등록요청을 보낸 뒤에는 직접 고칠 수 없습니다. 고칠 곳이 있으면 <b>코드발행 담당자에게 연락</b>해 주세요. 담당자가 승인하면 품번 뒤 5자리가 나오고 ‘등록완료’로 바뀝니다.
        </Callout>
      )}
      {issuer && (!data.settings.upcoming || !data.settings.upcomingGoods) && (
        <Callout tone="warn" title={`아직 ${!data.settings.upcoming && !data.settings.upcomingGoods ? '제품·상품' : !data.settings.upcoming ? '제품' : '상품'} 승인(번호 발행)을 할 수 없습니다`}>
          [발행 설정] 탭에서 다음 일련번호(ERP에 마지막으로 쓴 번호 + 1)를 정해 주세요. 제품은 숫자 5자리(예: 23015), 상품은 알파벳 1자리 + 숫자 4자리(예: O2961)입니다.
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
            { value: 'all', label: `전체 ${data.requests.length}` },
            { value: 'requested', label: `등록요청중 ${count('requested')}` },
            { value: 'done', label: `등록완료 ${count('done')}` },
            { value: 'cancelled', label: `반려·취소 ${count('cancelled')}` },
          ]}
        />
        <Button variant="primary" icon={FilePlus2} onClick={onNew}>
          새 의뢰
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {issuer && <NextNumberBoard product={data.settings.upcoming ? String(data.settings.upcoming).padStart(5, '0') : null} goods={data.settings.upcomingGoods ?? null} />}
        <Button icon={FileUp} onClick={() => setBulkOpen(true)} className="border-brand/50! bg-brand-soft! font-bold text-brand-ink! hover:border-brand!">
          대량등록
        </Button>
        <Button
          icon={Download}
          onClick={async () => {
            try {
              downloadBlob(new Blob([await buildBulkTemplate()], { type: XLSX_TYPE }), '코드등록_대량등록_양식.xlsx')
            } catch (e) {
              toast.error(errText(e))
            }
          }}
        >
          대량등록 양식 받기
        </Button>
        <span className="text-xs text-muted">양식에 여러 품목을 적어 [대량등록]으로 올리면 한꺼번에 등록요청됩니다.</span>
      </div>
      {issuer && (
        <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-ink-2">체크한 것 한꺼번에</span>
            <Button size="sm" variant="primary" icon={Stamp} loading={busy} onClick={() => approve()} disabled={!selReq.length}>
              승인{selReq.length ? ` ${selReq.length}건` : ''}
            </Button>
            <Button size="sm" icon={ClipboardCopy} onClick={() => withCodes(selDone, (s) => copyCode(selDone, s))} disabled={!selDone.length}>
              코드등록 ERP 복사{selDone.length ? ` ${selDone.length}건` : ''}
            </Button>
            <Button size="sm" icon={ClipboardCopy} onClick={() => copyPrice(selDone)} disabled={!selDone.length}>
              품목단가 ERP 복사{selDone.length ? ` ${selDone.length}건` : ''}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              icon={Download}
              disabled={!selDone.length}
              onClick={() => withCodes(selDone, (s) => downloadBlob(new Blob([erpText(selDone, s, layout).text], { type: 'text/plain;charset=utf-8' }), `ERP코드등록_${day(new Date().toISOString())}.txt`))}
            >
              텍스트 파일
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line/70 pt-2 text-xs text-muted">
            <span className="font-semibold text-ink-2">품목단가 값</span>
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              적용시작일
              <span className="w-36 shrink-0"><TextInput type="date" value={po.start} onChange={(e) => setOpt('start', e.target.value)} className="h-8 py-0 text-xs" aria-label="품목단가 적용시작일" /></span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              적용종료일
              <span className="w-36 shrink-0"><TextInput type="date" value={po.end} onChange={(e) => setOpt('end', e.target.value)} className="h-8 py-0 text-xs" aria-label="품목단가 적용종료일" /></span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              화폐
              <span className="w-16 shrink-0"><TextInput value={po.currency} onChange={(e) => setOpt('currency', e.target.value.trim())} className="h-8 py-0 text-xs" aria-label="화폐" /></span>
            </label>
            <label className="flex items-center gap-1.5 whitespace-nowrap">
              단위
              <span className="w-16 shrink-0"><TextInput value={po.unit} onChange={(e) => setOpt('unit', e.target.value.trim())} className="h-8 py-0 text-xs" aria-label="단위" /></span>
            </label>
          </div>
        </div>
      )}
      {!data.requests.length ? (
        <EmptyState icon={FilePlus2} title="아직 의뢰서가 없습니다" className="py-14">
          [제품코드등록의뢰]에서 품번 앞 5자리와 빨간 필수 항목을 채워 등록요청을 보내세요. 발행 담당자가 승인하면 뒤 5자리 일련번호가 나옵니다.
        </EmptyState>
      ) : (
        <div className="max-h-[70dvh] overflow-auto rounded-xl border border-line bg-surface">
          <table className="w-max min-w-full text-sm [&_td]:text-center [&_th]:text-center">
            <thead className="sticky top-0 z-10 bg-paper text-left text-xs text-muted shadow-[0_1px_0_var(--color-line)]">
              <tr>
                {issuer && (
                  <th className="px-2 py-2">
                    <Checkbox checked={allOn} onChange={(v) => setPicked(v ? new Set(rows.map((r) => r.id)) : new Set())} label={<span className="sr-only">모두 고르기</span>} />
                  </th>
                )}
                <th className="px-2 py-2 font-semibold whitespace-nowrap">상태</th>
                <th className="px-2 py-2 font-semibold whitespace-nowrap">구분</th>
                {issuer && <th className="px-2 py-2 font-semibold whitespace-nowrap">ERP 복사</th>}
                {head.map((h) => (
                  <th key={h} className="px-2 py-2 font-semibold whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={clsx('border-t border-line/70 hover:bg-paper/60', r.state === 'cancelled' && 'text-faint')}>
                  {issuer && (
                    <td className="px-2 py-1.5">
                      <Checkbox checked={picked.has(r.id)} onChange={() => toggle(r.id)} label={<span className="sr-only">{r.name} 고르기</span>} />
                    </td>
                  )}
                  <td className="px-2 py-1 whitespace-nowrap">
                    {issuer && r.state === 'requested' ? (
                      <Button size="sm" variant="primary" icon={Stamp} disabled={busy} onClick={() => approve([r])} title="눌러서 승인(번호 발행)">
                        등록요청중 · 승인
                      </Button>
                    ) : (
                      <Badge tone={TONE[r.state]}>{STATE_LABEL[r.state]}</Badge>
                    )}
                  </td>
                  <td className="px-2 py-1.5 whitespace-nowrap">
                    <KindBadge asset={r.asset} />
                  </td>
                  {issuer && (
                    <td className="px-2 py-1 whitespace-nowrap">
                      {r.state === 'done' ? (
                        <span className="flex justify-center gap-1">
                          <Button size="sm" variant={done[`code:${r.id}`] ? 'ghost' : 'secondary'} icon={done[`code:${r.id}`] ? CheckCheck : ClipboardCopy} onClick={() => withCodes([r], (s) => copyCode([r], s, true))} title="ERP 코드등록 화면에 붙여 넣을 글 복사">
                            코드등록
                          </Button>
                          <Button size="sm" variant={done[`price:${r.id}`] ? 'ghost' : 'secondary'} icon={done[`price:${r.id}`] ? CheckCheck : ClipboardCopy} onClick={() => copyPrice([r])} title="ERP 품목단가등록 화면에 붙여 넣을 글 복사">
                            품목단가
                          </Button>
                        </span>
                      ) : (
                        <span className="text-xs text-faint">{r.state === 'requested' ? '승인 후' : ''}</span>
                      )}
                    </td>
                  )}
                  <td className={clsx('num px-2 py-1.5 font-semibold whitespace-nowrap', !r.serial && 'text-muted', r.state === 'cancelled' && 'line-through')}>
                    <Hi text={partNo(r)} q={q} />
                  </td>
                  <td className="max-w-72 truncate px-2 py-1.5" title={r.name}>
                    <button type="button" className={clsx('font-semibold text-ink hover:underline', r.state === 'cancelled' && 'text-faint line-through')} onClick={() => onOpen(r)}>
                      <Hi text={r.name} q={q} />
                    </button>
                  </td>
                  <td className="num px-2 py-1.5 font-semibold whitespace-nowrap">
                    <Hi text={barcodeOf(r, data.settings)} q={q} />
                  </td>
                  <td className="num px-2 py-1.5 text-right">{fmt(r.price)}</td>
                  <td className="num px-2 py-1.5 text-right">{r.outRate1 ?? ''}%</td>
                  <td className="px-2 py-1.5 whitespace-nowrap">{labelOf('usage', r.usage)}</td>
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
      {bulkOpen && (
        <BulkDialog
          onClose={() => setBulkOpen(false)}
          onDone={(rs) => {
            onMerge(rs)
            setBulkOpen(false)
          }}
        />
      )}
      {gap && (
        <ErpCodeDialog<Data>
          list={gap.list}
          settings={data.settings}
          layout={layout}
          onData={onData}
          onClose={() => setGap(null)}
          onCopy={(s) => {
            gap.go(s)
            setGap(null)
          }}
        />
      )}
      {copied && <CopiedDialog list={copied.list} approved={copied.approved} data={data} onClose={() => setCopied(null)} />}
    </div>
  )
}

/** 복사한 뒤: ERP 에 붙이는 방법·주의할 점 */
function CopiedDialog({ list, approved, data, onClose }: { list: CodeRequest[]; approved: boolean; data: Data; onClose: () => void }) {
  const { warnings } = erpText(list, data.settings)
  return (
    <Dialog
      open
      onClose={onClose}
      title={approved ? `${list.length}건을 승인하고 ERP용으로 복사했습니다` : `${list.length}건을 복사했습니다`}
      footer={
        <Button variant="primary" onClick={onClose}>
          확인
        </Button>
      }
    >
      {approved && (
        <p className="mb-3 rounded-md bg-brand-soft px-3 py-2 text-sm text-brand-ink">
          발행된 품번: <b className="num">{list.map(partNo).join(', ')}</b>
        </p>
      )}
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

/** 대량등록 — 엑셀 양식을 올려 미리 보고, 필수 항목이 다 찬 줄만 한꺼번에 등록요청 */
function BulkDialog({ onClose, onDone }: { onClose: () => void; onDone: (rs: CodeRequest[]) => void }) {
  const [file, setFile] = useState<string | null>(null)
  const [rows, setRows] = useState<BulkRow[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const ok = rows?.filter((r) => !r.error) ?? []
  const bad = rows?.filter((r) => r.error) ?? []
  const read = async (f: File) => {
    setErr(null)
    setRows(null)
    setFile(f.name)
    try {
      const XLSX = await import('xlsx')
      const wb = XLSX.read(await f.arrayBuffer(), { cellDates: false })
      const name = wb.SheetNames.find((n) => n === '대량등록') ?? wb.SheetNames[0]
      const sheet = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: true, defval: null })
      const out = parseBulk(sheet)
      if (out.error) setErr(out.error)
      else if (!out.rows.length) setErr('적힌 품목이 없습니다. ‘대량등록’ 시트의 2행부터 적어 주세요.')
      else setRows(out.rows)
    } catch {
      setErr('엑셀 파일을 읽지 못했습니다.')
    }
  }
  const send = async () => {
    if (!ok.length) return
    if (!confirm(`${ok.length}건을 등록요청할까요?${bad.length ? `\n빠진 항목이 있는 ${bad.length}줄은 빼고 보냅니다.` : ''}\n보낸 뒤에는 직접 고칠 수 없습니다.`)) return
    setBusy(true)
    try {
      const out = await api<{ requests: CodeRequest[] }>('/codereg/bulk', { method: 'POST', body: { requests: ok.map((r) => r.input) } })
      toast.success(`${out.requests.length}건을 등록요청했습니다. 발행 담당자가 승인하면 품번이 나옵니다.`)
      onDone(out.requests)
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
      title="대량등록"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            닫기
          </Button>
          <Button variant="primary" icon={Send} loading={busy} disabled={!ok.length} onClick={send}>
            {ok.length ? `${ok.length}건 등록요청 보내기` : '등록요청 보내기'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Dropzone
          compact={Boolean(rows)}
          accept=".xlsx,.xls"
          multiple={false}
          paste={false}
          icon={FileUp}
          title={file ? `다른 파일 고르기 (지금: ${file})` : '[파일 선택]을 눌러 대량등록 엑셀을 고르거나, 이 칸에 파일을 끌어다 놓으세요'}
          hint="[대량등록 양식 받기]로 받은 양식에 적은 파일 · 한 번에 500건까지"
          onFiles={(fs) => fs[0] && void read(fs[0])}
        />
        {err && <Callout tone="danger">{err}</Callout>}
        {rows && (
          <>
            <p className="text-sm text-ink-2">
              모두 <b>{rows.length}</b>줄 · 보낼 수 있음 <b className="text-brand">{ok.length}</b>줄
              {bad.length > 0 && (
                <>
                  {' '}
                  · 고쳐야 함 <b className="text-danger">{bad.length}</b>줄(엑셀에서 고쳐 다시 올리거나, 빼고 보내기)
                </>
              )}
            </p>
            <div className="max-h-[50dvh] overflow-auto rounded-lg border border-line">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-paper text-left text-xs text-muted">
                  <tr>
                    {['엑셀 줄', '품번 앞자리', '제품명', '소비자가', '출고율(1)', '용도', '자산구분', '등급', '확인'].map((h) => (
                      <th key={h} className="px-2 py-1.5 font-semibold whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.row} className={clsx('border-t border-line/70', r.error && 'bg-danger-soft/40')}>
                      <td className="num px-2 py-1">{r.row}</td>
                      <td className="num px-2 py-1">{r.input.prefix}</td>
                      <td className="max-w-60 truncate px-2 py-1" title={r.input.name}>
                        {r.input.name}
                      </td>
                      <td className="num px-2 py-1 text-right">{fmt(r.input.price)}</td>
                      <td className="num px-2 py-1 text-right">{r.input.outRate1 ?? ''}</td>
                      <td className="px-2 py-1 whitespace-nowrap">{labelOf('usage', r.input.usage)}</td>
                      <td className="px-2 py-1 whitespace-nowrap">{labelOf('asset', r.input.asset)}</td>
                      <td className="px-2 py-1 whitespace-nowrap">{labelOf('grade', r.input.grade)}</td>
                      <td className={clsx('px-2 py-1 text-xs', r.error ? 'text-danger' : 'text-brand')}>{r.error ?? '보낼 수 있음'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Dialog>
  )
}

/** 발행 담당자 입장 — 코드등록 전용 비밀번호 */
function UnlockDialog({ ready, onClose, onDone }: { ready: boolean; onClose: () => void; onDone: (d: Data) => void }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    setBusy(true)
    setErr(null)
    try {
      onDone(await api<Data>('/codereg/unlock', { method: 'POST', body: { code } }))
    } catch (e) {
      setErr(errText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title="발행 담당자 입장"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            닫기
          </Button>
          <Button variant="primary" icon={LockKeyhole} loading={busy} disabled={!code || !ready} onClick={go}>
            입장
          </Button>
        </>
      }
    >
      {!ready ? (
        <Callout tone="warn">아직 전용 비밀번호가 정해지지 않았습니다. 관리자에게 문의해 주세요.</Callout>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (code) go()
          }}
        >
          <Field label="코드등록 전용 비밀번호" error={err} hint="온비짱 로그인 비밀번호와 다른, 코드발행 담당자끼리 쓰는 비밀번호입니다. 입장하면 12시간 동안 유지됩니다.">
            {(id) => <TextInput id={id} type="password" autoComplete="off" autoFocus value={code} onChange={(e) => setCode(e.target.value)} />}
          </Field>
        </form>
      )}
    </Dialog>
  )
}

// ── 상세 ──────────────────────────────────────────────
function DetailDialog({
  r,
  data,
  onData,
  onClose,
  onEdit,
  onCopyNew,
  onMerge,
  onRemoved,
  onReload,
}: {
  r: CodeRequest
  data: Data
  onData: (d: Data) => void
  onClose: () => void
  onEdit: (r: CodeRequest) => void
  onCopyNew: (r: CodeRequest) => void
  onMerge: (rs: CodeRequest[]) => void
  onRemoved: () => void
  onReload: () => void
}) {
  const issuer = data.me.issuer
  const [busy, setBusy] = useState(false)
  const remove = async () => {
    const what = r.serial ? `품번 ${partNo(r)} ‘${r.name}’` : `‘${r.name}’`
    if (!confirm(`${what} 의뢰서를 삭제할까요?\n삭제하면 되돌릴 수 없습니다.${r.serial ? `\n일련번호 ${r.serial}은(는) 비워져 [발행 설정]에서 그 번호로 정하면 다시 발행할 수 있습니다.` : ''}${r.state === 'done' ? '\n이미 ERP에 등록했다면 ERP에서도 따로 지워 주세요.' : ''}`)) return
    setBusy(true)
    try {
      await api('/codereg/delete', { method: 'POST', body: { ids: [r.id] } })
      toast.success('삭제했습니다.')
      onRemoved()
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setBusy(false)
    }
  }
  const setState = async (state: CodeState) => {
    const ask =
      state === 'done'
        ? r.serial
          ? `${partNo(r)}을(를) 다시 등록완료로 바꿀까요?`
          : `‘${r.name}’을(를) 승인할까요? 품번 뒤 5자리가 발행되고 ‘등록완료’가 됩니다.`
        : state === 'cancelled'
          ? `‘${r.name}’ 의뢰를 반려(취소)할까요?${r.serial ? ` 일련번호 ${r.serial}은(는) 비워져 [발행 설정]에서 그 번호로 정하면 다시 발행할 수 있습니다.` : ''}`
          : `승인을 취소하고 ‘등록요청중’으로 되돌릴까요?${r.serial ? ` 품번 ${partNo(r)}은(는) 그대로 둡니다.` : ''}`
    if (!confirm(ask)) return
    setBusy(true)
    try {
      const out = await api<{ requests: CodeRequest[]; dropped?: string[] }>('/codereg/state', { method: 'PATCH', body: { ids: [r.id], state } })
      onMerge(out.requests)
      const n = out.requests[0]
      toast.success(state === 'done' ? `승인했습니다 — 품번 ${partNo(n)}` : state === 'cancelled' ? '반려(취소)했습니다.' : '등록요청중으로 되돌렸습니다.')
      if (out.dropped?.length) toast.info(`일련번호 ${r.serial}은(는) 그사이 다른 의뢰서가 받아서 비웠습니다. ${state === 'done' ? '새 번호를 발행했습니다.' : '승인할 때 새 번호가 나옵니다.'}`)
      onReload()
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setBusy(false)
    }
  }
  const [gap, setGap] = useState(false)
  const startCopy = () => {
    const g = erpGaps([r], data.settings)
    if (g.people.length || g.prefixes.length) setGap(true)
    else void copyOne(data.settings)
  }
  const copyOne = async (s: CodeSettings) => {
    const { text, warnings } = erpText([r], s, data.me.layout ?? {})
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
          {issuer && r.state === 'requested' && (
            <Button variant="primary" icon={Stamp} loading={busy} onClick={() => setState('done')}>
              승인(번호 발행)
            </Button>
          )}
          {issuer && r.state === 'done' && (
            <>
              <Button icon={ClipboardCopy} onClick={startCopy}>
                코드등록 ERP 복사
              </Button>
              <Button
                icon={ClipboardCopy}
                onClick={async () => {
                  const o = loadPriceOptions()
                  if (await copyText(priceText([r], data.settings, o, data.me.layout ?? {}))) toast.success(`품목단가등록용으로 복사했습니다(적용시작일 ${o.start}, ${o.currency}). 다른 날짜는 [의뢰 목록]의 ‘품목단가 값’에서 고르고 줄의 [품목단가]를 누르세요.`)
                  else toast.error('클립보드에 넣지 못했습니다.')
                }}
              >
                품목단가 ERP 복사
              </Button>
            </>
          )}
          {issuer && r.state !== 'cancelled' && (
            <Button variant="ghost" icon={Pencil} onClick={() => onEdit(r)}>
              고치기
            </Button>
          )}
          <Button variant="ghost" icon={Copy} onClick={() => onCopyNew(r)}>
            복사해서 새 의뢰
          </Button>
          <span className="flex-1" />
          {issuer && r.state === 'done' && (
            <Button variant="ghost" icon={RotateCcw} loading={busy} onClick={() => setState('requested')}>
              승인 취소
            </Button>
          )}
          {issuer && r.state !== 'cancelled' && (
            <Button variant="ghost" icon={XCircle} loading={busy} onClick={() => setState('cancelled')}>
              반려
            </Button>
          )}
          {issuer && r.state === 'cancelled' && (
            <Button variant="ghost" icon={RotateCcw} loading={busy} onClick={() => setState('requested')}>
              반려 되돌리기
            </Button>
          )}
          {data.me.canDelete && (
            <Button variant="danger" icon={Trash2} loading={busy} onClick={remove}>
              삭제
            </Button>
          )}
        </div>
      }
    >
      {gap && (
        <ErpCodeDialog<Data>
          list={[r]}
          settings={data.settings}
          layout={data.me.layout ?? {}}
          onData={onData}
          onClose={() => setGap(false)}
          onCopy={(s) => {
            void copyOne(s)
            setGap(false)
          }}
        />
      )}
      <p className="mb-3 text-xs text-muted">
        문서번호 {r.docNo} · 의뢰 {r.createdBy?.name} {day(r.createdAt)}
        {r.updatedAt !== r.createdAt && ` · 고침 ${r.updatedBy?.name} ${day(r.updatedAt)}`}
        {r.stateBy && r.state !== 'requested' && ` · ${STATE_LABEL[r.state]} ${r.stateBy.name} ${day(r.stateAt ?? '')}`}
      </p>
      <div className={clsx('mb-3 rounded-lg border px-4 py-3', r.serial ? 'border-brand/30 bg-brand-soft' : 'border-dashed border-line-strong bg-sunken')}>
        <span className={clsx('text-xs font-semibold', r.serial ? 'text-brand-ink' : 'text-muted')}>품번</span>
        <p className={clsx('num font-display text-2xl', r.serial ? 'text-brand-ink' : 'text-muted')}>{partNo(r)}</p>
        {!r.serial && <p className="text-xs text-muted">뒤 5자리는 발행 담당자가 승인할 때 나옵니다.</p>}
      </div>
      {!issuer && r.state === 'requested' && (
        <Callout tone="info" className="mb-3">
          요청한 뒤에는 직접 고칠 수 없습니다. 고칠 곳이 있으면 코드발행 담당자에게 연락해 주세요.
        </Callout>
      )}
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
  const [gw, setGw] = useState<{ filled: string[]; missed: string[]; partNo: string } | null>(null)
  const fromGroupware = (read: Partial<Record<FieldKey, string>>) => {
    const r = fillFrom(read, f)
    setF(r.input)
    setAutoPrice(r.input.outPrice1 == null || r.input.outPrice1 === calcOutPrice(r.input.price, r.input.outRate1))
    setGw({ filled: r.filled, missed: r.missed, partNo: r.partNo })
    setTried(r.missed.length > 0)
    toast.success(`그룹웨어 텍스트에서 ${r.filled.length}칸을 채웠어요. 확인한 뒤 요청을 보내 주세요.`)
  }
  const set = <K extends keyof CodeRequestInput>(k: K, v: CodeRequestInput[K]) =>
    setF((p) => {
      const n = { ...p, [k]: v }
      if (autoPrice && (k === 'price' || k === 'outRate1')) n.outPrice1 = calcOutPrice(n.price, n.outRate1)
      return n
    })
  const setErp = <K extends keyof CodeRequestInput['erp']>(k: K, v: CodeRequestInput['erp'][K]) => setF((p) => ({ ...p, erp: { ...p.erp, [k]: v } }))
  const people = [...data.settings.peopleNames].sort((a, b) => a.localeCompare(b, 'ko'))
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
    // 상품은 고유 바코드를 직접 적는다
    erp: f.asset === GOODS && !f.erp.barcode,
  }
  const bad = (k: keyof CodeRequestInput) => (tried && missing[k] ? '채워 주세요' : undefined)
  const missCount = Object.values(missing).filter(Boolean).length
  const priceOff = f.outPrice1 != null && calcOutPrice(f.price, f.outRate1) != null && Math.abs(f.outPrice1 - (calcOutPrice(f.price, f.outRate1) ?? 0)) >= 1

  const submit = async () => {
    setTried(true)
    if (missCount) return toast.warn(`빨간 필수 항목 ${missCount}개를 채워 주세요.`)
    if (!editing.id && !confirm('등록요청을 보낼까요?\n보낸 뒤에는 직접 고칠 수 없습니다(고칠 곳이 있으면 코드발행 담당자에게 연락).')) return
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
  const current = editing.id ? data.requests.find((r) => r.id === editing.id) : undefined
  const serialNote = editing.id ? (current?.serial ? '일련번호는 그대로입니다' : '승인할 때 발행됩니다') : '발행 담당자가 승인할 때 겹치지 않는 번호가 나옵니다'

  return (
    <div className="flex flex-col gap-5">
      <Callout tone="info">
        <b className="text-danger">빨간 제목</b>은 필수, 검은 제목은 선택입니다. 필수 항목을 다 채워야 등록요청을 보낼 수 있습니다. 코드발행 담당자가 승인하면 품번 뒤 5자리(아트번호)가 발행되고 ‘등록완료’가 됩니다. <b>요청한 뒤에는 직접 고칠 수 없으니</b> 보내기 전에 한 번 더 확인해 주세요.
      </Callout>
      {gw && (
        <Callout tone={gw.missed.length ? 'warn' : 'success'}>
          <div className="text-sm">
            그룹웨어 텍스트에서 <b>{gw.filled.length}칸</b>을 채웠어요. 확인한 뒤 요청을 보내 주세요.
            {gw.missed.length > 0 && (
              <div className="mt-1 text-danger">
                비어 있는 필수 칸: {gw.missed.join(', ')}
              </div>
            )}
            {/\d{5}-\w{5}/.test(gw.partNo) && <div className="mt-1 text-muted">그룹웨어의 품번({gw.partNo})에서는 앞 5자리만 쓰고, 뒤 5자리는 승인할 때 새로 발행돼요.</div>}
          </div>
        </Callout>
      )}

      <section className="grid gap-4 rounded-xl border border-line bg-surface p-4 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
        <Field label={<Req>품번 앞 5자리(제품 종류)</Req>} error={bad('prefix') && '숫자 5자리로 적어 주세요'} hint={cls ? `품목분류: ${cls.names.join(' › ')}` : undefined}>
          {(id) => <TextInput id={id} inputMode="numeric" maxLength={5} value={f.prefix} onChange={(e) => set('prefix', e.target.value.replace(/\D/g, '').slice(0, 5))} placeholder="예: 12001" className="num text-lg" aria-invalid={!!bad('prefix')} />}
        </Field>
        <span className="hidden pb-2 text-2xl text-faint sm:block">-</span>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-ink-2">뒤 5자리(일련번호)</span>
          <div className="num flex h-10 items-center rounded-md border border-dashed border-line-strong bg-sunken px-3 text-lg text-muted">{editing.id ? current?.serial || '승인 때 발행' : '승인 때 발행'}</div>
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
        {f.asset === GOODS && (
          <Field label={<Req>상품 바코드(규격)</Req>} error={bad('erp')} hint="상품은 그 상품의 고유 바코드를 직접 적습니다(자동으로 만들지 않음).">
            {(id) => <TextInput id={id} inputMode="numeric" value={f.erp.barcode} onChange={(e) => setErp('barcode', e.target.value.replace(/\D/g, '').slice(0, 20))} aria-invalid={!!bad('erp')} />}
          </Field>
        )}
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
          <Field key={k} label={label} hint={f[k] && !data.settings.peopleNames.includes(f[k]) ? '목록에 없는 이름입니다(ERP에서 직접 고르게 됩니다)' : undefined}>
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
            <Field label="규격(바코드번호)" hint={f.asset === GOODS ? '상품은 고유 바코드를 직접 적습니다.' : '비우면 8801237 + 일련번호 + 검사 숫자로 자동(EAN-13)'}>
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
        <Button variant="primary" size="lg" icon={editing.id ? Save : Send} loading={busy} onClick={submit}>
          {editing.id ? '고친 내용 저장' : '코드등록 요청 보내기'}
        </Button>
        {!editing.id && <GroupwareTextImport onRead={fromGroupware} />}
        <Button variant="ghost" onClick={onCancel}>
          닫기
        </Button>
        {tried && missCount > 0 && <span className="text-sm text-danger">필수 항목 {missCount}개가 비어 있습니다.</span>}
      </div>
    </div>
  )
}

// ── 설정(스탭 이상) ───────────────────────────────────
/** 나의 ERP 환경 등록(엑셀) — 이 계정의 ERP 화면 칸 순서를 등록하면 ERP 복사가 그 순서로 맞춰진다 */
function MyLayoutSection({ data, onData }: { data: Data; onData: (d: Data) => void }) {
  const my = data.me.layout ?? {}
  const [busy, setBusy] = useState(false)
  const upload = async (f: File) => {
    setBusy(true)
    try {
      const r = await readLayoutFile(await f.arrayBuffer())
      if ('error' in r) return toast.error(r.error ?? '읽지 못했습니다.')
      onData(await api<Data>('/codereg/layout', { method: 'PUT', body: { kind: r.kind, cols: r.cols, file: f.name } }))
      toast.success(`${r.kind === 'code' ? '코드등록' : '품목단가'} 화면 칸 순서(${r.cols.length}칸)를 등록했습니다. 이 계정의 ERP 복사에 바로 적용됩니다.`)
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setBusy(false)
    }
  }
  const remove = async (kind: 'code' | 'price') => {
    try {
      onData(await api<Data>(`/codereg/layout/${kind}`, { method: 'DELETE' }))
      toast.info('지웠습니다. 기본 배치로 복사합니다.')
    } catch (e) {
      toast.error(errText(e))
    }
  }
  const slot = (kind: 'code' | 'price', label: string) => {
    const cols = my[kind]
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg bg-sunken px-3 py-2 text-sm">
        <b className="w-24 shrink-0">{label}</b>
        {cols?.length ? (
          <>
            <Badge tone="brand">적용 중</Badge>
            <span className="min-w-0 truncate text-muted">
              {my[`${kind}File`] || '엑셀'} · {cols.length}칸 · {day(my[`${kind}At`] ?? '')}
            </span>
            <Button size="sm" variant="ghost" icon={XCircle} onClick={() => remove(kind)} className="ml-auto">
              지우기
            </Button>
          </>
        ) : (
          <span className="text-muted">등록 안 함 · 기본 배치로 복사</span>
        )}
      </div>
    )
  }
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-bold">나의 ERP 환경 등록(엑셀)</h3>
        <span className="text-xs text-muted">{data.me.name} 계정 전용</span>
      </div>
      <p className="text-sm text-muted">
        ERP 코드등록·품목단가 화면에서 내려받은 엑셀을 올리면 그 화면의 칸 순서를 기억해, 이 계정으로 로그인해 [코드등록 ERP 복사]·[품목단가 ERP 복사]를 누를 때 내 ERP 칸 순서에 맞춰 복사합니다. 엑셀 안의 품목 자료는 읽지 않고 머리글(칸 이름)만 씁니다. ERP 화면에서 칸을 옮기거나 숨기면 다시 올려 주세요.
      </p>
      {slot('code', '코드등록 화면')}
      {slot('price', '품목단가 화면')}
      <Dropzone
        compact
        accept=".xlsx,.xls"
        multiple={false}
        paste={false}
        icon={FileSpreadsheet}
        disabled={busy}
        title="ERP에서 내려받은 엑셀 올리기(코드등록·품목단가 자동 구분)"
        onFiles={(fs) => fs[0] && void upload(fs[0])}
      />
    </section>
  )
}

function SettingsView({ data, onData }: { data: Data; onData: (d: Data) => void }) {
  const s = data.settings
  const [next, setNext] = useState<number | null>(s.nextSerial ?? null)
  const [prefix, setPrefix] = useState(s.barcodePrefix ?? '')
  const [goods, setGoods] = useState(s.nextGoods ?? '')
  const [peopleText, setPeopleText] = useState(() =>
    Object.entries(s.people ?? {})
      .sort(([a], [b]) => a.localeCompare(b, 'ko'))
      .map(([n, id]) => `${n} ${id}`)
      .join('\n'),
  )
  const [busy, setBusy] = useState<string | null>(null)
  const maxUsed = s.maxUsed ?? 0
  const maxIssued = s.maxIssued ?? 0
  const suggest = Math.max(maxUsed, maxIssued) + 1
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
      <MyLayoutSection data={data} onData={onData} />
      <section className="grid gap-4 rounded-xl border border-line bg-surface p-4 sm:grid-cols-2">
        <Field label="제품 다음 일련번호(뒤 5자리 숫자)" hint={`이미 쓴 번호는 자동으로 건너뜁니다. 이 앱이 발행한 가장 큰 번호: ${maxIssued ? String(maxIssued).padStart(5, '0') : '없음'}${suggest > 1 ? ` · 권장: ${String(suggest).padStart(5, '0')}` : ''}${s.freed?.length ? ` · 반려·취소로 비워진 번호: ${s.freed.slice(0, 10).join(', ')}${s.freed.length > 10 ? ` 외 ${s.freed.length - 10}개` : ''}(그 번호로 정하면 다시 발행)` : ''}`}>
          {(id) => (
            <div className="flex gap-2">
              <NumberInput id={id} value={next} onValue={setNext} />
              <Button loading={busy === 'next'} disabled={!next} onClick={() => save({ nextSerial: next }, 'next')}>
                저장
              </Button>
            </div>
          )}
        </Field>
        <Field
          label="상품 다음 일련번호(알파벳 1 + 숫자 4)"
          hint={`예: O2961 → 다음은 O2962, O9999 다음은 P0000. 이 앱이 발행한 가장 뒤 상품 번호: ${s.maxGoodsIssued ?? '없음'}${s.freedGoods?.length ? ` · 반려·취소로 비워진 번호: ${s.freedGoods.slice(0, 10).join(', ')}` : ''}`}
        >
          {(id) => (
            <div className="flex gap-2">
              <TextInput id={id} maxLength={5} value={goods} onChange={(e) => setGoods(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="O2961" className="num" />
              <Button loading={busy === 'goods'} disabled={!GOODS_RE.test(goods)} onClick={() => save({ nextGoods: goods }, 'goods')}>
                저장
              </Button>
            </div>
          )}
        </Field>
        <Field label="바코드 앞자리(7자리)" hint="제품의 규격(바코드번호)을 앞자리 7 + 일련번호 5 + 검사 숫자(EAN-13)로 자동으로 만듭니다. 상품은 고유 바코드를 직접 넣습니다. 비우면 기본값 8801237을 씁니다.">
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
        <Field label="담당자 이름과 사번" hint="한 줄에 ‘이름 사번’. ERP 붙여넣기 때 담당자 코드 칸에 사번을 넣습니다.">
          {(id) => <Textarea id={id} value={peopleText} onChange={(e) => setPeopleText(e.target.value)} className="num min-h-32 text-sm" placeholder={'홍길동 10000001\n김담당 10000002'} />}
        </Field>
        <div>
          <Button loading={busy === 'people'} onClick={() => save({ people: parsePeople() }, 'people')}>
            담당자 저장
          </Button>
        </div>
      </section>

    </div>
  )
}

// ── 관리자: 발행 담당자 지정 ──────────────────────────
interface AdminData {
  users: { id: string; name: string; username: string; role: string }[]
  issuers: string[]
  hasPass: boolean
  passAt: string | null
}
const ROLE_LABEL: Record<string, string> = { admin: '관리자', staff: '스탭', member: '직원', general: '사용자' }
function AdminView() {
  const [d, setD] = useState<AdminData | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [q, setQ] = useState('')
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => {
    api<AdminData>('/codereg/admin')
      .then((x) => {
        setD(x)
        setPicked(new Set(x.issuers))
      })
      .catch((e) => toast.error(errText(e)))
  }, [])
  if (!d)
    return (
      <div className="flex items-center gap-2 py-10 text-muted">
        <Spinner /> 불러오는 중
      </div>
    )
  const save = async (body: Record<string, unknown>, what: string) => {
    setBusy(what)
    try {
      const x = await api<Omit<AdminData, 'users'>>('/codereg/admin', { method: 'PUT', body })
      setD({ ...d, ...x })
      setPicked(new Set(x.issuers))
      if (what === 'pass') setPass('')
      toast.success(what !== 'pass' ? '발행 담당자를 저장했습니다.' : d.hasPass ? '전용 비밀번호를 바꿨습니다. 담당자는 새 비밀번호로 다시 입장해야 합니다.' : '전용 비밀번호를 정했습니다. 담당자에게만 알려 주세요.')
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setBusy(null)
    }
  }
  const shown = d.users.filter((u) => !q || `${u.name} ${u.username}`.toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="flex flex-col gap-5">
      <Callout tone="info">
        코드발행 담당자는 온비짱 등급(스탭·직원)과 상관없이 <b>여기서 지정한 계정</b>만 될 수 있습니다. 지정된 사람은 [발행 담당자 입장]에서 <b>코드등록 전용 비밀번호</b>를 넣어야 이 앱 안에서 승인·고치기·반려·발행 설정을 할 수 있습니다. 관리자도 승인하려면 자기 계정을 담당자로 지정하고 입장해야 합니다.
      </Callout>
      <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
        <h3 className="flex items-center gap-2 font-semibold text-ink">
          <UserCog className="size-4 text-brand" aria-hidden /> 발행 담당자 계정 ({picked.size}명)
        </h3>
        <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름·아이디로 찾기" aria-label="계정 찾기" />
        <div className="grid max-h-80 gap-1 overflow-auto sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((u) => (
            <Checkbox
              key={u.id}
              checked={picked.has(u.id)}
              onChange={(v) =>
                setPicked((p) => {
                  const n = new Set(p)
                  if (v) n.add(u.id)
                  else n.delete(u.id)
                  return n
                })
              }
              label={
                <span>
                  {u.name} <span className="text-xs text-muted">({u.username} · {ROLE_LABEL[u.role] ?? u.role})</span>
                </span>
              }
            />
          ))}
        </div>
        <div>
          <Button variant="primary" icon={Save} loading={busy === 'issuers'} onClick={() => save({ issuers: [...picked] }, 'issuers')}>
            담당자 저장
          </Button>
        </div>
      </section>
      <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
        <Field label="코드등록 전용 비밀번호" hint={d.hasPass ? `정해져 있음${d.passAt ? ` (${day(d.passAt)} 변경)` : ''} — 새로 정하면 입장해 있던 담당자도 다시 입장해야 합니다.` : '아직 없습니다. 4자 이상으로 정해 담당자에게만 알려 주세요.'}>
          {(id) => (
            <div className="flex gap-2">
              <TextInput id={id} type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder={d.hasPass ? '새 비밀번호' : '비밀번호'} />
              <Button icon={KeyRound} loading={busy === 'pass'} disabled={pass.length < 4} onClick={() => save({ passcode: pass }, 'pass')}>
                {d.hasPass ? '바꾸기' : '정하기'}
              </Button>
            </div>
          )}
        </Field>
      </section>
    </div>
  )
}
