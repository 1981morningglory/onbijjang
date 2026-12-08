// 쿠팡정산마감 — 쿠팡 입고상세내역(입고·반출) + 제품 마스터 → 계산서별 ERP 업로드 파일(.xls)
// 회사 고정값(사업장·담당자·사번·거래처 코드 등)은 코드에 두지 않는다. 서버 데이터 폴더에 저장한 값을 받아 쓴다.
import { decode } from './logic'

type XLSXMod = typeof import('xlsx')

/** 마스터 한 줄: SKU ID → 품번·배수 */
export interface MasterItem {
  pn: string
  mult: number
}
export type MasterMap = Record<string, MasterItem>

/** ERP 고정값(설정에서 정함) */
export interface FixedValues {
  site: string // 사업장
  siteCode: string // 사업장코드
  whCode: string // 창고코드
  person: string // 담당자
  empNo: string // 사번
  dept: string // 부서
  deptCode: string // 부서코드
  client: string // 거래처
  clientCode: string // 거래처코드
}
export const FIXED_FIELDS: { key: keyof FixedValues; label: string }[] = [
  { key: 'site', label: '사업장' },
  { key: 'siteCode', label: '사업장코드' },
  { key: 'whCode', label: '창고코드' },
  { key: 'person', label: '담당자' },
  { key: 'empNo', label: '사번' },
  { key: 'dept', label: '부서' },
  { key: 'deptCode', label: '부서코드' },
  { key: 'client', label: '거래처' },
  { key: 'clientCode', label: '거래처코드' },
]
export const blankFixed = (): FixedValues => ({ site: '', siteCode: '', whCode: '', person: '', empNo: '', dept: '', deptCode: '', client: '', clientCode: '' })
export const missingFixed = (f: FixedValues) => FIXED_FIELDS.filter((x) => !String(f[x.key] ?? '').trim()).map((x) => x.label)

/** ERP 업로드 양식 18개 열(순서·이름 고정) */
export const ERP_HEADER = ['사업장', '사업장코드', '명세서일자', '바코드번호', '품목번호', '수량', '단가', '부가세포함', '금액', '창고', '창고코드', '담당자', '사번', '부서', '부서코드', '비고', '거래처', '거래처코드'] as const

/** 쿠팡 입고자료 한 줄(발주·반출만) */
export interface StockRow {
  kind: '발주' | '반출'
  po: string
  sku: string
  name: string
  date: string // YYYY-MM-DD
  qty: number
  price: number
  total: number
  invoice: string
  payDate: string
  file: string
}

const REQUIRED = ['구분', '번호', 'SKU번호', 'SKU명', '입고/반출시각', '수량', '단가', '총단가', '계산서번호', '지급일'] as const

const clean = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim()
/** 엑셀이 숫자로 바꾼 코드(123.0 등)도 글자로 */
export const key = (v: unknown) => {
  const s = clean(v)
  return /^\d+\.0+$/.test(s) ? s.replace(/\.0+$/, '') : s
}
const num = (v: unknown) => {
  if (typeof v === 'number') return v
  const n = Number(clean(v).replace(/[,원\s]/g, ''))
  return Number.isFinite(n) ? n : 0
}
const pad = (n: number) => String(n).padStart(2, '0')
/** 날짜·시각 값 → YYYY-MM-DD (못 읽으면 '') */
export function toDate(v: unknown): string {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    // 엑셀 날짜 일련번호(1900 체계)
    const d = new Date(Math.round((v - 25569) * 86400e3))
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  }
  const m = clean(v).match(/(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/) ?? clean(v).match(/^(\d{4})(\d{2})(\d{2})/)
  return m ? `${m[1]}-${pad(+m[2])}-${pad(+m[3])}` : ''
}

async function loadXlsx(): Promise<XLSXMod> {
  return import('xlsx')
}

async function readGrid(buf: ArrayBuffer, fileName: string, sheetName?: string): Promise<{ grid: unknown[][]; sheets: string[] } | null> {
  const XLSX = await loadXlsx()
  const wb = /\.csv$/i.test(fileName) ? XLSX.read(decode(buf), { type: 'string', raw: true }) : XLSX.read(new Uint8Array(buf), { type: 'array', cellDates: true })
  const name = sheetName ?? wb.SheetNames[0]
  const ws = wb.Sheets[name]
  if (!ws) return { grid: [], sheets: wb.SheetNames }
  return { grid: XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: '' }), sheets: wb.SheetNames }
}

/** 머리글 줄 찾기(앞쪽 20줄 안) */
function findHeader(grid: unknown[][], need: readonly string[]): { at: number; col: Record<string, number> } | null {
  for (let i = 0; i < Math.min(grid.length, 20); i++) {
    const names = (grid[i] ?? []).map((c) => clean(c).replace(/\s/g, ''))
    const col: Record<string, number> = {}
    for (const n of need) {
      const j = names.indexOf(n.replace(/\s/g, ''))
      if (j >= 0) col[n] = j
    }
    if (Object.keys(col).length === need.length) return { at: i, col }
  }
  return null
}

/** 쿠팡 입고상세내역 파일 → 발주·반출 행 */
export async function readStocked(buf: ArrayBuffer, fileName: string): Promise<{ rows: StockRow[]; skipped: number; error?: string }> {
  const g = await readGrid(buf, fileName)
  const grid = g?.grid ?? []
  const h = findHeader(grid, REQUIRED)
  if (!h) {
    const first = (grid[0] ?? []).map(clean)
    const lack = REQUIRED.filter((n) => !first.some((c) => c.replace(/\s/g, '') === n.replace(/\s/g, '')))
    return { rows: [], skipped: 0, error: `쿠팡 입고 파일 열이 아닙니다. 물류 > 입고상세내역에서 다시 받아 주세요. (없는 열: ${lack.join(', ')})` }
  }
  const c = h.col
  const rows: StockRow[] = []
  let skipped = 0
  for (const r of grid.slice(h.at + 1)) {
    if (!r || r.every((v) => clean(v) === '')) continue
    const kind = clean(r[c['구분']])
    if (kind !== '발주' && kind !== '반출') {
      skipped++
      continue
    }
    rows.push({
      kind,
      po: key(r[c['번호']]),
      sku: key(r[c['SKU번호']]),
      name: clean(r[c['SKU명']]),
      date: toDate(r[c['입고/반출시각']]),
      qty: Math.abs(num(r[c['수량']])),
      price: Math.abs(num(r[c['단가']])),
      total: Math.abs(num(r[c['총단가']])),
      invoice: key(r[c['계산서번호']]),
      payDate: toDate(r[c['지급일']]) || clean(r[c['지급일']]),
      file: fileName,
    })
  }
  return { rows, skipped }
}

/** 제품 마스터('Excel Data' 시트: SKU ID·품번·수량(배수)) → 표 */
export async function readMaster(buf: ArrayBuffer, fileName: string): Promise<{ map: MasterMap; count: number; error?: string }> {
  const g = await readGrid(buf, fileName, 'Excel Data')
  if (!g || !g.sheets.includes('Excel Data')) return { map: {}, count: 0, error: "'Excel Data' 시트를 찾을 수 없습니다. 마스터 파일의 시트 이름을 확인해 주세요." }
  const h = findHeader(g.grid, ['SKU ID', '품번', '수량'])
  if (!h) return { map: {}, count: 0, error: "'Excel Data' 시트에 SKU ID·품번·수량 열이 모두 있어야 합니다." }
  const map: MasterMap = {}
  for (const r of g.grid.slice(h.at + 1)) {
    const sku = key(r?.[h.col['SKU ID']])
    if (!sku) continue
    map[sku] = { pn: clean(r[h.col['품번']]), mult: num(r[h.col['수량']]) }
  }
  return { map, count: Object.keys(map).length }
}

/** ERP 한 줄 */
export interface ErpLine {
  date: string
  pn: string
  qty: number
  price: number
  amount: number
  po: string
  kind: '발주' | '반출'
  sku: string
}
export interface Invoice {
  no: string
  dates: string[]
  lines: ErpLine[]
  orderAmt: number // 발주 금액
  returnAmt: number // 반출 금액(양수)
  net: number // 발주 − 반출
  fileName: string
}
export interface Unmatched {
  reason: '마스터 미등록 SKU' | '품번 없음' | '배수(수량) 없음'
  row: StockRow
}

const round2 = (n: number) => Math.round(n * 100) / 100

export function invoiceFileName(no: string, dates: string[]) {
  return `쿠팡입고_ERP업로드_입고${dates.map((d) => d.replace(/-/g, '')).join('-')}_계산서${no}.xls`
}

/** 변환 규칙(인수인계 문서 3장) */
export function convert(rows: StockRow[], master: MasterMap): { invoices: Invoice[]; unmatched: Unmatched[] } {
  const unmatched: Unmatched[] = []
  const groups = new Map<string, { row: StockRow; item: MasterItem; qty: number; total: number }>()
  for (const row of rows) {
    const item = master[row.sku]
    if (!item) unmatched.push({ reason: '마스터 미등록 SKU', row })
    else if (!item.pn) unmatched.push({ reason: '품번 없음', row })
    else if (!(item.mult > 0)) unmatched.push({ reason: '배수(수량) 없음', row })
    else {
      const k = [row.invoice, row.payDate, row.date, row.kind, row.po, row.sku].join('\u0001')
      const g = groups.get(k)
      if (g) {
        g.qty += row.qty
        g.total += row.total
      } else groups.set(k, { row, item, qty: row.qty, total: row.total })
    }
  }
  const byInvoice = new Map<string, ErpLine[]>()
  for (const { row, item, qty, total } of groups.values()) {
    const sign = row.kind === '반출' ? -1 : 1
    const line: ErpLine = {
      date: row.date,
      pn: item.pn,
      qty: sign * Math.round(qty * item.mult),
      price: round2(row.price / item.mult),
      amount: sign * Math.round(total),
      po: row.po,
      kind: row.kind,
      sku: row.sku,
    }
    const list = byInvoice.get(row.invoice) ?? []
    list.push(line)
    byInvoice.set(row.invoice, list)
  }
  const invoices = [...byInvoice.entries()]
    .map(([no, lines]): Invoice => {
      const dates = [...new Set(lines.map((l) => l.date))].sort()
      const orderAmt = lines.filter((l) => l.kind === '발주').reduce((s, l) => s + l.amount, 0)
      const returnAmt = -lines.filter((l) => l.kind === '반출').reduce((s, l) => s + l.amount, 0)
      return { no, dates, lines, orderAmt, returnAmt, net: orderAmt - returnAmt, fileName: invoiceFileName(no, dates) }
    })
    .sort((a, b) => a.no.localeCompare(b.no))
  return { invoices, unmatched }
}

/** ERP 표(머리글 + 줄) */
export function erpRows(inv: Invoice, f: FixedValues): (string | number)[][] {
  return [
    [...ERP_HEADER],
    ...inv.lines.map((l) => [f.site, f.siteCode, l.date, '', l.pn, l.qty, l.price, '1', l.amount, '', f.whCode, f.person, f.empNo, f.dept, f.deptCode, l.po, f.client, f.clientCode]),
  ]
}

const COL_WIDTH = [12, 10, 12, 14, 14, 9, 10, 10, 12, 8, 9, 9, 11, 14, 9, 14, 12, 10]

/** 계산서 하나 → .xls(Excel 97-2003). 코드 열은 글자로(앞자리 0 유지) */
export async function buildXls(inv: Invoice, f: FixedValues): Promise<Uint8Array> {
  const XLSX = await loadXlsx()
  const aoa = erpRows(inv, f)
  const ws = XLSX.utils.aoa_to_sheet(aoa)
  // 숫자 열(수량·단가·금액)만 숫자, 나머지는 모두 글자
  for (let r = 1; r < aoa.length; r++) {
    for (let c = 0; c < ERP_HEADER.length; c++) {
      const ref = XLSX.utils.encode_cell({ r, c })
      const cell = ws[ref]
      if (!cell) continue
      if (cell.v === '') {
        delete ws[ref] // 빈칸은 비워 둔다(빈 글자 칸을 만들지 않음)
        continue
      }
      if (c === 5 || c === 6 || c === 8) cell.t = 'n'
      else {
        cell.t = 's'
        cell.v = String(cell.v ?? '')
      }
    }
  }
  ws['!cols'] = COL_WIDTH.map((wch) => ({ wch }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1')
  return new Uint8Array(XLSX.write(wb, { bookType: 'biff8', type: 'array' }) as ArrayBuffer)
}

/** 미매칭 목록 CSV(엑셀에서 한글이 깨지지 않게 BOM) */
export function unmatchedCsv(list: Unmatched[]): string {
  const q = (v: unknown) => {
    const s = String(v ?? '')
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const head = ['사유', '구분', 'SKU번호', 'SKU명', '발주번호', '계산서번호', '입고일', '쿠팡수량', '파일']
  const body = list.map(({ reason, row: r }) => [reason, r.kind, r.sku, r.name, r.po, r.invoice, r.date, r.kind === '반출' ? -r.qty : r.qty, r.file].map(q).join(','))
  return '﻿' + [head.join(','), ...body].join('\r\n') + '\r\n'
}
