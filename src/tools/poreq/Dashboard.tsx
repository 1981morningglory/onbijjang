// 발주요청서 — 입고 대시보드: 오늘 기준 당월·다음 달·그다음 달 입고예정 품목(분할입고 일정 함께)
import clsx from 'clsx'
import { ArrowDown, ArrowUp, ArrowUpDown, CalendarClock, ChevronLeft, ChevronRight, Copy, Eye, Search, FileSpreadsheet, PackageCheck, Split } from 'lucide-react'
import { useMemo, useState } from 'react'
import { downloadBlob } from '@/lib/files'
import { Badge, Button, EmptyState, IconButton, TextInput, toast } from '@/ui'
import { Hi } from './Hi'
import { addMonths, fmt, itemSearchText, kstToday, matchText, monthEntries, monthLabel, monthTitle, monthTotals, type MonthEntry, type PoRequest } from './logic'

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
type SortKey = 'code' | 'name' | 'qty' | 'amt' | 'barcode' | 'title'

export function Dashboard({ list, onOpen, onMonths, onCopy }: { list: PoRequest[]; onOpen: (r: PoRequest) => void; onMonths: (r: PoRequest) => void; onCopy: (r: PoRequest) => void }) {
  const [q, setQ] = useState('')
  const today = kstToday()
  const thisMonth = today.slice(0, 7)
  const [base, setBase] = useState(thisMonth)
  const months = [base, addMonths(base, 1), addMonths(base, 2)]
  const data = useMemo(() => months.map((ym) => ({ ym, rows: monthEntries(list, ym).filter((r) => matchText(itemSearchText(r.req, r.item), q)) })), [list, base, q]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="text-lg font-bold text-ink">입고 대시보드</h2>
          <p className="text-sm text-muted">
            오늘 <b className="text-ink-2">{today}</b> 기준. 발주서의 입고요청 월별 수량으로 모았습니다. 금액은 천원 단위이고, 두 달 이상에 걸친 품목은 <b className="text-ink-2">분할입고</b>로 표시합니다.
          </p>
        </div>
        <label className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <TextInput type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="품목 찾기: 코드 숫자·품명 일부" aria-label="입고예정 품목 찾기" className="pl-9!" />
        </label>
        <IconButton icon={ChevronLeft} label="한 달 앞으로" variant="secondary" onClick={() => setBase((b) => addMonths(b, -1))} />
        <Button size="sm" disabled={base === thisMonth} onClick={() => setBase(thisMonth)}>
          이번 달로
        </Button>
        <IconButton icon={ChevronRight} label="한 달 뒤로" variant="secondary" onClick={() => setBase((b) => addMonths(b, 1))} />
      </div>

      {!list.length && (
        <EmptyState icon={PackageCheck} title="아직 발주 기록이 없습니다" className="py-10">
          [발주 기록] 탭의 [양식 파일 가져오기]로 기존 발주요청서 엑셀을 올리면, 탭마다 들어 있는 발주 내용이 목록이 되고 여기 월별 입고예정에 바로 나옵니다.
        </EmptyState>
      )}
      <div className="grid gap-3 md:grid-cols-3">
        {data.map(({ ym, rows }, i) => {
          const t = monthTotals(rows)
          return (
            <a key={ym} href={`#in-${ym}`} className={clsx('animate-rise flex flex-col gap-1 rounded-xl border p-4 shadow-1 transition-colors hover:border-brand', ym === thisMonth ? 'border-brand/50 bg-brand-soft/40' : 'border-line bg-surface')} style={{ animationDelay: `${i * 60}ms` }}>
              <span className="flex items-center gap-2 text-sm font-semibold text-ink-2">
                <PackageCheck className="size-4 text-brand" aria-hidden />
                {monthTitle(ym)} 입고예정
                {ym === thisMonth && <Badge tone="brand">당월</Badge>}
              </span>
              <span className="num text-2xl font-bold text-ink">{t.items}품목</span>
              <span className="num text-sm text-ink-2">
                수량 {fmt(t.qty)} · 금액 {fmt(t.amt)}천원
              </span>
              <span className="text-xs text-muted">{t.split ? `분할입고 ${t.split}품목` : '분할입고 없음'}</span>
            </a>
          )
        })}
      </div>

      {data.map(({ ym, rows }) => (
        <MonthSection key={ym} ym={ym} rows={rows} q={q} current={ym === thisMonth} onOpen={onOpen} onMonths={onMonths} onCopy={onCopy} />
      ))}
    </div>
  )
}

function MonthSection({ ym, rows, q, current, onOpen, onMonths, onCopy }: { ym: string; rows: MonthEntry[]; q: string; current: boolean; onOpen: (r: PoRequest) => void; onMonths: (r: PoRequest) => void; onCopy: (r: PoRequest) => void }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'qty', dir: -1 })
  const [busy, setBusy] = useState(false)
  const t = monthTotals(rows)
  const sorted = useMemo(() => {
    const col = new Intl.Collator('ko', { numeric: true })
    const v = (r: MonthEntry): string | number => (sort.key === 'qty' ? r.qty : sort.key === 'amt' ? r.amt : sort.key === 'title' ? r.req.title : r.item[sort.key])
    return [...rows].sort((a, b) => {
      const x = v(a)
      const y = v(b)
      return (typeof x === 'number' && typeof y === 'number' ? x - y : col.compare(String(x), String(y))) * sort.dir || a.item.code.localeCompare(b.item.code)
    })
  }, [rows, sort])
  const head = (key: SortKey, label: string, right?: boolean) => (
    <th className={clsx('px-2 py-2 font-semibold whitespace-nowrap', right && 'text-right')} aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="inline-flex items-center gap-0.5 hover:text-ink" onClick={() => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'qty' || key === 'amt' ? -1 : 1 }))}>
        {label}
        {sort.key === key ? sort.dir === 1 ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden /> : <ArrowUpDown className="size-3 opacity-40" aria-hidden />}
      </button>
    </th>
  )
  const excel = async () => {
    setBusy(true)
    try {
      const ExcelJS = (await import('exceljs')).default
      const wb = new ExcelJS.Workbook()
      const ws = wb.addWorksheet(`${Number(ym.slice(5))}월 입고예정`, { views: [{ state: 'frozen', ySplit: 1 }] })
      ws.addRow(['CODE-ARTNO', '품명(전산)', '입고 수량', '금액(천원)', '상품바코드', '물류바코드', '입고 일정', '분할입고', '발주서', '작성일자', '작성자', '비고'])
      for (const r of sorted) ws.addRow([r.item.code, r.item.name, r.qty, Math.round(r.amt * 10) / 10, r.item.barcode, r.item.logiBarcode, r.splits.map((s) => `${monthTitle(s.ym)} ${s.qty.toLocaleString('ko-KR')}`).join(' / '), r.splits.length > 1 ? '분할' : '', r.req.title, r.req.writtenDate, r.req.author, [r.item.note, r.item.memo].filter(Boolean).join(' / ')])
      ws.addRow(['합계', `${t.items}품목`, t.qty, Math.round(t.amt * 10) / 10])
      ws.columns = [13, 38, 10, 11, 16, 16, 36, 8, 22, 11, 12, 30].map((width) => ({ width }))
      ws.getRow(1).font = { bold: true }
      ws.getRow(sorted.length + 2).font = { bold: true }
      for (let i = 2; i <= sorted.length + 2; i++) [3, 4].forEach((c) => (ws.getRow(i).getCell(c).numFmt = '#,##0'))
      downloadBlob(new Blob([(await wb.xlsx.writeBuffer()) as ArrayBuffer], { type: XLSX_TYPE }), `입고예정_${ym}.xlsx`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '엑셀을 만들지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section id={`in-${ym}`} className="flex scroll-mt-20 flex-col gap-3 rounded-xl border border-line bg-surface p-4 shadow-1 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-bold text-ink">{monthTitle(ym)} 입고예정</h3>
        {current && <Badge tone="brand">당월</Badge>}
        <span className="num text-sm text-muted">
          {t.items}품목 · 수량 {fmt(t.qty)} · 금액 {fmt(t.amt)}천원
        </span>
        <Button size="sm" icon={FileSpreadsheet} className="ml-auto" disabled={!rows.length} loading={busy} onClick={() => void excel()}>
          엑셀
        </Button>
      </div>
      {!rows.length ? (
        <EmptyState icon={PackageCheck} title={q.trim() ? '이 달에는 찾는 품목이 없습니다' : '이 달 입고예정 품목이 없습니다'} className="py-8" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1080px] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr className="border-b border-line">
                {head('code', 'CODE-ARTNO')}
                {head('name', '품명(전산)')}
                {head('qty', '입고 수량', true)}
                {head('amt', '금액(천원)', true)}
                {head('barcode', '상품바코드')}
                <th className="px-2 py-2 font-semibold">입고 일정</th>
                {head('title', '발주서')}
                <th className="px-2 py-2 font-semibold">비고</th>
                <th className="px-2 py-2 text-right font-semibold">관리</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => {
                const split = r.splits.length > 1
                return (
                  <tr key={r.key} className="border-b border-line/60 align-top last:border-0 hover:bg-paper/60">
                    <td className="num px-2 py-2 whitespace-nowrap">
                      <Hi text={r.item.code} q={q} />
                    </td>
                    <td className="px-2 py-2">
                      <span className="font-semibold text-ink">
                        <Hi text={r.item.name} q={q} />
                      </span>
                      {r.item.online && r.item.online !== '좌동' && <span className="block text-xs text-muted">{r.item.online}</span>}
                    </td>
                    <td className="num px-2 py-2 text-right font-bold text-ink">{fmt(r.qty)}</td>
                    <td className="num px-2 py-2 text-right">{fmt(r.amt)}</td>
                    <td className="num px-2 py-2 text-xs whitespace-nowrap">
                      <Hi text={r.item.barcode} q={q} />
                      {r.item.logiBarcode && <span className="block text-muted">물류 {r.item.logiBarcode}</span>}
                    </td>
                    <td className="px-2 py-2">
                      {split && (
                        <span className="mb-1 inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-2xs font-bold text-accent">
                          <Split className="size-3" aria-hidden /> 분할입고 {r.splits.length}회
                        </span>
                      )}
                      <span className="flex flex-wrap gap-1">
                        {r.splits.map((s) => (
                          <span key={s.ym} className={clsx('num rounded-md px-1.5 py-0.5 text-xs whitespace-nowrap', s.ym === ym ? 'bg-brand text-on-brand' : 'bg-sunken text-ink-2')}>
                            {monthLabel(s.ym, `${ym}-01`)} {fmt(s.qty)}
                          </span>
                        ))}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-xs">
                      <button type="button" className="font-semibold text-ink hover:underline" onClick={() => onOpen(r.req)}>
                        {r.req.title}
                      </button>
                      <span className="block text-muted">
                        {r.req.writtenDate} · {r.req.author}
                      </span>
                    </td>
                    <td className="max-w-48 px-2 py-2 text-xs">
                      {r.item.note && <Badge tone="brand">{r.item.note}</Badge>}
                      {r.item.memo && <span className="block text-muted">{r.item.memo}</span>}
                    </td>
                    <td className="px-1 py-1">
                      <span className="flex justify-end">
                        <IconButton icon={CalendarClock} label="입고요청 월 바꾸기" size="sm" onClick={() => onMonths(r.req)} />
                        <IconButton icon={Copy} label="복사해서 새로 저장(입고 날짜만 바꾸기)" size="sm" onClick={() => onCopy(r.req)} />
                        <IconButton icon={Eye} label="웹에서 열기" size="sm" onClick={() => onOpen(r.req)} />
                      </span>
                    </td>
                  </tr>
                )
              })}
              <tr className="border-t-2 border-line font-bold">
                <td colSpan={2} className="px-2 py-2 text-right text-ink-2">
                  합계 {t.items}품목
                </td>
                <td className="num px-2 py-2 text-right">{fmt(t.qty)}</td>
                <td className="num px-2 py-2 text-right">{fmt(t.amt)}</td>
                <td colSpan={5} />
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
