// 발주요청서(온비팀전용) — 발주서 형태, 입고요청월 자동 계산, 금액, 목록 정렬, 기존 양식(.xls/.xlsx) 탭 읽기
// 서버(server/lib/poreq.mjs)는 저장할 때 같은 모양으로 다시 정리한다.

/** 비고 드롭다운(빈 값 = 없음) */
export const NOTE_OPTIONS = ['C/T 바코드 삭제', 'I/N C/T 바코드 삭제'] as const
export type Note = '' | (typeof NOTE_OPTIONS)[number]

export interface PoItem {
  /** CODE-ARTNO */
  code: string
  /** 출고율1·2(0.492 = 49.2%) */
  rate1: number | null
  rate2: number | null
  /** 출고가 — 비워 두면 소비자가 × 출고율1 */
  price: number | null
  /** 소비자가 */
  retail: number | null
  /** 품명(전산) */
  name: string
  /** 입수 */
  pack: number | null
  /** 온라인비즈니스팀 상품명(제품 상품명) */
  online: string
  /** 입고요청 월별 수량(세 달) */
  qty: [number | null, number | null, number | null]
  note: Note
  /** 비고 아래에 덧붙이는 말(예: 내수 ○○○○○-○○○○○ 과 동일) */
  memo: string
  barcode: string
  logiBarcode: string
}

export interface PoRequest {
  id: string
  /** 발주서 이름(엑셀 탭 이름) */
  title: string
  /** 작성일자 YYYY-MM-DD */
  writtenDate: string
  dept: string
  author: string
  designContact: string
  /** 머리말 아래 메모 상자(예: 2025.04.30 까지 사용 예상 물량 …) */
  memo: string
  /** 입고요청 세 달 YYYY-MM */
  months: [string, string, string]
  /** 사람이 입고요청월을 직접 고쳤는가(아니면 작성일이 바뀔 때 다시 계산) */
  monthsManual?: boolean
  items: PoItem[]
  createdAt?: string
  updatedAt?: string
  createdBy?: { id: string | null; name: string }
  updatedBy?: { id: string | null; name: string }
}

export const DEFAULT_DEPT = '온라인비즈니스팀'
export const DEFAULT_DESIGN = '해당 담당자'

// ── 날짜·입고요청월 ──────────────────────────────────────
export const kstToday = (now = Date.now()) => new Date(now + 9 * 3600e3).toISOString().slice(0, 10)
/** 'YYYY-MM' 에 n달 더하기 */
export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number)
  const t = y * 12 + (m - 1) + n
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
}
/** 작성일 기준 입고요청월: 2개월 뒤부터 세 달(12월 10일 작성 → 2월·3월·4월) */
export function autoMonths(writtenDate: string): [string, string, string] {
  const ym = writtenDate.slice(0, 7)
  return [addMonths(ym, 2), addMonths(ym, 3), addMonths(ym, 4)]
}
/** '2027-02' → '2월'(작성 연도와 다르면 '27년 2월') */
export function monthLabel(ym: string, writtenDate?: string): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) return ''
  const m = Number(ym.slice(5))
  return writtenDate && ym.slice(0, 4) !== writtenDate.slice(0, 4) ? `${ym.slice(2, 4)}년 ${m}월` : `${m}월`
}
/** 엑셀 머리글처럼 '2월' */
export const monthShort = (ym: string) => (/^\d{4}-\d{2}$/.test(ym) ? `${Number(ym.slice(5))}월` : '')

// ── 금액 ─────────────────────────────────────────────────
/** 쓰는 출고가: 적은 값, 없으면 소비자가 × 출고율1(반올림) */
export const effPrice = (it: Pick<PoItem, 'price' | 'retail' | 'rate1'>): number | null =>
  it.price != null ? it.price : it.retail != null && it.rate1 != null ? Math.round(it.retail * it.rate1) : null
/** 금액(천원) = 수량 × 출고가 / 1000 (반올림하지 않은 값 — 엑셀과 같게 표시할 때만 반올림) */
export const amount = (q: number | null, price: number | null) => (q && price ? (q * price) / 1000 : 0)
export const qtySum = (it: PoItem) => it.qty.reduce<number>((s, q) => s + (q || 0), 0)
export const amountSum = (it: PoItem) => it.qty.reduce<number>((s, q) => s + amount(q, effPrice(it)), 0)
export function totals(items: PoItem[]) {
  const q = [0, 0, 0]
  const a = [0, 0, 0]
  for (const it of items)
    it.qty.forEach((v, i) => {
      q[i] += v || 0
      a[i] += amount(v, effPrice(it))
    })
  return { q, a, qty: q[0] + q[1] + q[2], amt: a[0] + a[1] + a[2] }
}

export const fmt = (n: number | null | undefined) => (n == null || n === 0 ? '-' : Math.round(n).toLocaleString('ko-KR'))
export const pct = (r: number | null) => (r == null ? '' : `${Math.round(r * 1000) / 10}%`)

export const emptyItem = (): PoItem => ({ code: '', rate1: 0.492, rate2: null, price: null, retail: null, name: '', pack: null, online: '좌동', qty: [null, null, null], note: '', memo: '', barcode: '', logiBarcode: '' })
export function newRequest(author: string, today = kstToday()): PoRequest {
  return { id: '', title: '', writtenDate: today, dept: DEFAULT_DEPT, author, designContact: DEFAULT_DESIGN, memo: '', months: autoMonths(today), monthsManual: false, items: [emptyItem()] }
}
/** 지난 발주서를 오늘 날짜로 다시 쓰기(수량은 비우고 입고요청월은 다시 계산) */
export interface CopyOptions {
  /** 새 발주서 이름(비우면 원래 이름) */
  title?: string
  writtenDate?: string
  /** 입고요청 월(없으면 새 작성일 기준 자동) */
  months?: PoRequest['months']
  /** 수량을 그대로 둔다(기본 비움) */
  keepQty?: boolean
  author?: string
}
/** 지난 발주서를 복사(수량을 둘지 고르고, 작성일·입고요청 월만 바꾸기) — 새로 저장할 초안 */
export function copyRequest(r: PoRequest, author: string, today = kstToday(), opt: CopyOptions = {}): PoRequest {
  const writtenDate = opt.writtenDate ?? today
  const auto = autoMonths(writtenDate)
  const months = opt.months ?? auto
  return {
    ...r,
    id: '',
    title: opt.title?.trim() || r.title,
    writtenDate,
    author: opt.author ?? (author || r.author),
    months,
    monthsManual: months.some((m, i) => m !== auto[i]),
    items: r.items.map((it) => ({ ...it, qty: opt.keepQty ? ([...it.qty] as PoItem['qty']) : [null, null, null] })),
    createdAt: undefined,
    updatedAt: undefined,
    createdBy: undefined,
    updatedBy: undefined,
  }
}
/** 품목이 비었는가(아무것도 안 적은 줄은 저장하지 않는다) */
export const blankItem = (it: PoItem) => !it.code.trim() && !it.name.trim() && !it.qty.some((q) => q) && !it.memo.trim() && !it.note

// ── 목록(품목 한 줄씩) · 정렬 ─────────────────────────────
export interface ListRow {
  key: string
  req: PoRequest
  item: PoItem
  index: number
}
export const flatten = (list: PoRequest[]): ListRow[] => list.flatMap((req) => (req.items.length ? req.items : [emptyItem()]).map((item, index) => ({ key: `${req.id}:${index}`, req, item, index })))

/** 목록 칸(양식 1행 순서) — 눌러서 정렬 */
export const LIST_COLS = [
  { key: 'writtenDate', label: '작성일자' },
  { key: 'title', label: '발주서' },
  { key: 'code', label: 'CODE-ARTNO' },
  { key: 'rate1', label: '출고율1', num: true },
  { key: 'rate2', label: '출고율2', num: true },
  { key: 'price', label: '출고가', num: true },
  { key: 'retail', label: '소비자가', num: true },
  { key: 'name', label: '품명(전산)' },
  { key: 'pack', label: '입수', num: true },
  { key: 'online', label: '온라인비즈니스팀 상품명' },
  { key: 'months', label: '입고요청 월(수량)' },
  { key: 'qty', label: '수량계', num: true },
  { key: 'amt', label: '금액계(천원)', num: true },
  { key: 'note', label: '비고' },
  { key: 'barcode', label: '상품바코드' },
  { key: 'logiBarcode', label: '물류바코드' },
  { key: 'author', label: '작성자' },
] as const
export type ListKey = (typeof LIST_COLS)[number]['key']

export function sortValue(r: ListRow, key: ListKey): string | number | null {
  const it = r.item
  switch (key) {
    case 'writtenDate':
    case 'title':
    case 'author':
      return r.req[key]
    case 'price':
      return effPrice(it)
    case 'months':
      return r.req.months[0] ?? ''
    case 'qty':
      return qtySum(it)
    case 'amt':
      return amountSum(it)
    case 'note':
      return [it.note, it.memo].filter(Boolean).join(' ')
    default:
      return it[key] as string | number | null
  }
}
/** 정렬(빈 값은 늘 아래). 같으면 작성일자 최신 → 발주서 안 줄 순서 */
export function sortRows(rows: ListRow[], key: ListKey, dir: 1 | -1): ListRow[] {
  const col = new Intl.Collator('ko', { numeric: true })
  const empty = (v: unknown) => v == null || v === ''
  return [...rows].sort((a, b) => {
    const x = sortValue(a, key)
    const y = sortValue(b, key)
    if (empty(x) !== empty(y)) return empty(x) ? 1 : -1
    let c = 0
    if (!empty(x)) c = typeof x === 'number' && typeof y === 'number' ? x - y : col.compare(String(x), String(y))
    return c * dir || b.req.writtenDate.localeCompare(a.req.writtenDate) || a.req.id.localeCompare(b.req.id) || a.index - b.index
  })
}
/** 찾기용으로 다듬기: 소문자, 띄어쓰기·하이픈·점·괄호 등을 뺀다(‘77000-22762’ = ‘7700022762’, ‘수정 테이프’ = ‘수정테이프’) */
export const normSearch = (s: string) => s.toLowerCase().replace(/[\s\-_.·,/()[\]{}'"]+/g, '')
/** 검색어 낱말이 모두 들어 있으면 맞음(코드 앞·뒤 숫자, 품명 일부만 쳐도 됨) */
export function matchText(text: string, q: string): boolean {
  const words = q.trim().split(/\s+/).map(normSearch).filter(Boolean)
  if (!words.length) return true
  const hay = normSearch(text)
  return words.every((w) => hay.includes(w))
}
/** 한 품목 줄에서 찾을 글(발주서 이름·작성자·코드·품명·온라인 상품명·비고·바코드·작성일자) */
export const itemSearchText = (req: PoRequest, it: PoItem) => [req.title, req.author, req.memo, req.writtenDate, it.code, it.name, it.online, it.note, it.memo, it.barcode, it.logiBarcode].join(' ')
export function matchRow(r: ListRow, q: string): boolean {
  return matchText(itemSearchText(r.req, r.item), q)
}
/** 글 안에서 검색어 낱말이 보이는 곳(띄어쓰기·하이픈을 건너뛰고 찾는다) — 강조 표시용 [시작, 끝) */
export function findSpans(text: string, q: string): Array<[number, number]> {
  const words = q.trim().split(/\s+/).map(normSearch).filter(Boolean)
  if (!words.length || !text) return []
  // 다듬은 글자 → 원래 글자 위치
  const map: number[] = []
  let norm = ''
  for (let i = 0; i < text.length; i++) {
    const c = normSearch(text[i])
    if (c) {
      norm += c
      for (let k = 0; k < c.length; k++) map.push(i)
    }
  }
  const spans: Array<[number, number]> = []
  for (const w of words) {
    let from = 0
    for (;;) {
      const at = norm.indexOf(w, from)
      if (at < 0) break
      spans.push([map[at], map[at + w.length - 1] + 1])
      from = at + w.length
    }
  }
  return spans.sort((a, b) => a[0] - b[0]).reduce<Array<[number, number]>>((out, s) => {
    const last = out.at(-1)
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1])
    else out.push([...s])
    return out
  }, [])
}

// ── 기존 양식 파일(.xls/.xlsx) 읽기 ───────────────────────
type Cell = string | number | boolean | null
const s = (v: Cell | undefined) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim())
const n = (v: Cell | undefined): number | null => {
  if (v == null || v === '') return null
  const x = typeof v === 'number' ? v : Number(String(v).replace(/[,\s원]/g, ''))
  return Number.isFinite(x) ? x : null
}
/** 바코드 칸: 숫자로 읽혔어도 그대로 글자로(8800000000017) */
const code = (v: Cell | undefined) => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : String(v)) : s(v))

/**
 * 예전 비고 글 → 드롭다운 + 메모.
 * ‘C/T, I/N 바코드삭제’·‘C/T,IN PP내 바코드 삭제 요망’ → I/N C/T 바코드 삭제, ‘C/T 바코드 삭제요망’ → C/T 바코드 삭제.
 * 표준 낱말(C/T·I/N·바코드·삭제·요망) 말고 다른 말이 섞였으면 원래 글을 메모에 남긴다.
 */
export function mapNote(text: string): { note: Note; memo: string } {
  const t = text.trim()
  if (!t) return { note: '', memo: '' }
  const u = t.toUpperCase().replace(/\s+/g, '')
  const ct = /C\/T/.test(u)
  const inner = /I\/N|(^|[,，])IN/.test(u)
  const del = /삭제/.test(u)
  if (!ct || !del) return { note: '', memo: t }
  const note: Note = inner ? 'I/N C/T 바코드 삭제' : 'C/T 바코드 삭제'
  const rest = u.replace(/C\/T|I\/N|IN|바코드|삭제|요망|[,，.]/g, '')
  return { note, memo: rest ? t : '' }
}

/** ‘▶ 작성일자 : 2026년  11월 06일’ → 2026-11-06 */
export function parseKoDate(t: string): string | null {
  const m = t.match(/(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/)
  if (!m) return null
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
}
/** ‘2월’ → 작성일 기준 그 달 또는 다음 해의 YYYY-MM */
export function resolveMonth(label: string, writtenDate: string): string {
  const m = Number(String(label).match(/(\d{1,2})\s*월/)?.[1])
  if (!m || m > 12) return ''
  const y = Number(writtenDate.slice(0, 4))
  const wm = Number(writtenDate.slice(5, 7))
  return `${m < wm ? y + 1 : y}-${String(m).padStart(2, '0')}`
}
const after = (t: string) => t.replace(/^[▶\s]*[^:：]*[:：]\s*/, '').trim()

/** 시트 한 장(행 배열) → 발주서. 발주서 모양이 아니면 null */
export function parseSheet(title: string, rows: Cell[][]): PoRequest | null {
  const head = rows.findIndex((r) => s(r?.[0]).replace(/\s/g, '').toUpperCase() === 'CODE-ARTNO')
  if (head < 0) return null
  let writtenDate = ''
  let author = ''
  let dept = DEFAULT_DEPT
  let designContact = DEFAULT_DESIGN
  let dateRow = -1
  for (let r = 0; r < head; r++) {
    const t = s(rows[r]?.[0])
    if (!t.startsWith('▶')) continue
    const k = t.replace(/\s/g, '')
    if (k.includes('작성일자')) {
      writtenDate = parseKoDate(t) ?? ''
      dateRow = r
    } else if (k.includes('작성자')) author = after(t)
    else if (k.includes('발신부서')) dept = after(t) || dept
    else if (k.includes('디자인')) designContact = after(t) || designContact
  }
  if (!writtenDate) return null
  const memo = rows
    .slice(dateRow + 1, head)
    .map((r) => s(r?.[0]))
    .filter(Boolean)
    .join('\n')
  const mh = rows[head + 1] ?? []
  const months = [8, 10, 12].map((c) => resolveMonth(s(mh[c]), writtenDate)) as [string, string, string]
  const auto = autoMonths(writtenDate)
  months.forEach((m, i) => {
    if (!m) months[i] = auto[i]
  })
  const items: PoItem[] = []
  for (let r = head + 2; r < rows.length; r++) {
    const row = rows[r] ?? []
    const first = s(row[0]).replace(/\s/g, '')
    if (first.startsWith('총')) break
    const hasItem = s(row[0]) || s(row[5])
    const noteText = s(row[16])
    if (!hasItem) {
      // 품목 없이 비고만 적힌 줄 → 바로 위 품목의 비고·메모에 잇는다
      const prev = items.at(-1)
      if (prev && noteText) {
        const m = mapNote(noteText)
        if (m.note && !prev.note) prev.note = m.note
        const add = m.memo || (m.note && prev.note !== m.note ? noteText : '')
        if (add) prev.memo = [prev.memo, add].filter(Boolean).join(' / ')
      }
      continue
    }
    const m = mapNote(noteText)
    const it: PoItem = {
      code: s(row[0]),
      rate1: n(row[1]),
      rate2: n(row[2]),
      price: n(row[3]),
      retail: n(row[4]),
      name: s(row[5]),
      pack: n(row[6]),
      online: s(row[7]),
      qty: [n(row[8]), n(row[10]), n(row[12])],
      note: m.note,
      memo: m.memo,
      barcode: code(row[17]),
      logiBarcode: code(row[18]),
    }
    // 출고가가 소비자가 × 출고율1 과 같으면 자동으로 둔다(앞으로 출고율·소비자가를 고치면 따라 바뀌게)
    if (it.price != null && it.retail != null && it.rate1 != null && Math.round(it.retail * it.rate1) === it.price) it.price = null
    items.push(it)
  }
  return { id: '', title: title.trim().slice(0, 60), writtenDate, dept, author, designContact, memo, months, monthsManual: months.some((m, i) => m !== auto[i]), items }
}

/** 출고가를 직접 적었는데 소비자가 × 출고율1 과 1원 이상 다른 품목(확인용, 소수점 반올림 차이는 빼고) */
export const priceMismatch = (it: PoItem) => it.price != null && it.retail != null && it.rate1 != null && Math.abs(it.retail * it.rate1 - it.price) >= 1

// ── 입고 대시보드: 월별 입고예정 ───────────────────────────
export interface MonthEntry {
  key: string
  req: PoRequest
  item: PoItem
  index: number
  /** 이 달 입고 수량·금액(천원) */
  qty: number
  amt: number
  /** 이 품목의 입고 일정 전체(두 달 이상이면 분할입고) */
  splits: Array<{ ym: string; qty: number }>
}
/** 한 품목의 입고 일정(같은 달이 두 번 적혔으면 합친다) */
export function schedule(req: PoRequest, item: PoItem): Array<{ ym: string; qty: number }> {
  const m = new Map<string, number>()
  req.months.forEach((ym, i) => {
    const q = item.qty[i] || 0
    if (q && ym) m.set(ym, (m.get(ym) ?? 0) + q)
  })
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([ym, qty]) => ({ ym, qty }))
}
/** 그 달(YYYY-MM) 입고예정 품목 */
export function monthEntries(list: PoRequest[], ym: string): MonthEntry[] {
  const out: MonthEntry[] = []
  for (const req of list)
    req.items.forEach((item, index) => {
      const splits = schedule(req, item)
      const hit = splits.find((s) => s.ym === ym)
      if (!hit) return
      out.push({ key: `${req.id}:${index}`, req, item, index, qty: hit.qty, amt: amount(hit.qty, effPrice(item)), splits })
    })
  return out.sort((a, b) => b.qty - a.qty || a.item.code.localeCompare(b.item.code))
}
export const monthTotals = (rows: MonthEntry[]) => ({ items: rows.length, qty: rows.reduce((s, r) => s + r.qty, 0), amt: rows.reduce((s, r) => s + r.amt, 0), split: rows.filter((r) => r.splits.length > 1).length })
/** '2026-12' → '2026년 12월' */
export const monthTitle = (ym: string) => `${ym.slice(0, 4)}년 ${Number(ym.slice(5))}월`
