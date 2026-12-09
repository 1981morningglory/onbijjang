// 코드등록 대량등록 — 엑셀 양식 만들기와 읽기. 양식 1행의 칸 이름으로 읽으므로 칸 순서를 바꿔도 된다.
// 드롭다운 칸은 화면에 보이는 글자(예: ‘할인점’)로 적고, 앱이 ERP 코드로 바꾼다. 빨간 칸(*)은 필수.
import type { DataValidation, Worksheet } from 'exceljs'
import { cleanRequest } from '../../../server/lib/codereg.mjs'
import { blankRequest, calcOutPrice, NO_GRADE, OPTIONS, type CodeRequestInput, type OptionKey } from './logic'

type Kind = 'text' | 'num' | 'rate' | 'opt'
interface Col {
  key: string
  label: string
  req?: boolean
  kind: Kind
  opt?: OptionKey
  width: number
  note?: string
}
// 순서는 [제품코드등록의뢰] 화면과 같다. erp.* 칸은 양식에는 없지만(비우면 기본값) 예전 양식을 읽을 때를 위해 남겨 둔다.
export const BULK_COLS: Col[] = [
  { key: 'prefix', label: '품번 앞 5자리', req: true, kind: 'text', width: 13, note: '제품 종류 숫자 5자리. 뒤 5자리는 승인 때 발행' },
  { key: 'name', label: '제품명', req: true, kind: 'text', width: 34 },
  { key: 'oldCode', label: '기존제품코드', kind: 'text', width: 13 },
  { key: 'memo', label: '제품코드 내용', kind: 'text', width: 20 },
  { key: 'ct', label: 'C/T', req: true, kind: 'num', width: 9, note: '개' },
  { key: 'ib', label: 'I/B', kind: 'num', width: 8, note: '개' },
  { key: 'plasticG', label: '플라스틱무게(g)', kind: 'num', width: 12 },
  { key: 'price', label: '소비자가', req: true, kind: 'num', width: 10, note: '원' },
  { key: 'outRate1', label: '출고율(1)', req: true, kind: 'rate', width: 10, note: '% 숫자(예: 65)' },
  { key: 'outPrice1', label: '출고가(1)', req: true, kind: 'num', width: 10, note: '비우면 소비자가 × 출고율(1)' },
  { key: 'realRate2', label: '실출고율(2)', req: true, kind: 'rate', width: 11, note: '% 숫자(예: 65)' },
  { key: 'production', label: '제품생산구분', req: true, kind: 'opt', opt: 'production', width: 12 },
  { key: 'origin', label: '원산지구분', req: true, kind: 'opt', opt: 'origin', width: 11 },
  { key: 'moq', label: 'MOQ', kind: 'num', width: 9, note: '개' },
  { key: 'logiBarcode', label: '물류바코드', kind: 'text', width: 15 },
  { key: 'usage', label: '용도', req: true, kind: 'opt', opt: 'usage', width: 10 },
  { key: 'asset', label: '자산구분', req: true, kind: 'opt', opt: 'asset', width: 10 },
  { key: 'grade', label: '등급', req: true, kind: 'opt', opt: 'grade', width: 9, note: '없으면 ‘선택안함’' },
  { key: 'prodManager', label: '생산담당자', kind: 'text', width: 10 },
  { key: 'salesManager', label: '영업담당자', kind: 'text', width: 10 },
  { key: 'devManager', label: '개발담당자', kind: 'text', width: 10 },
  { key: 'erp.site', label: '관리사업장', kind: 'opt', opt: 'site', width: 12, note: '비우면 기본값' },
  { key: 'erp.status', label: '상태', kind: 'opt', opt: 'status', width: 9, note: '비우면 사용' },
  { key: 'erp.barcode', label: '규격(바코드번호)', kind: 'text', width: 16, note: '상품은 필수(그 상품의 고유 바코드) · 제품은 비우면 자동' },
  { key: 'erp.salesGrade', label: '판매등급', kind: 'text', width: 9 },
  { key: 'erp.engName', label: '영문명', kind: 'text', width: 20 },
  { key: 'erp.engShort', label: '영문약명', kind: 'text', width: 12 },
  { key: 'erp.purchase', label: '구매판단기준', kind: 'opt', opt: 'purchase', width: 12, note: '비우면 소요자재' },
  { key: 'erp.issue', label: '불출구분', kind: 'opt', opt: 'issue', width: 17, note: '비우면 자동출고(투입실적)' },
  { key: 'erp.vat', label: '부가세 구분', kind: 'opt', opt: 'vat', width: 11, note: '비우면 과세' },
]
/** 엑셀 양식에 넣는 칸(기본 등록 화면과 같은 칸) */
// 양식: 기본 입력 칸 + 규격(바코드번호)(상품은 필수라 자산구분 바로 뒤에)
export const TEMPLATE_COLS = BULK_COLS.filter((c) => !c.key.startsWith('erp.')).flatMap((c) => (c.key === 'asset' ? [c, BULK_COLS.find((x) => x.key === 'erp.barcode')!] : [c]))
const choices = (c: Col) => [...OPTIONS[c.opt!].map(([l]) => l), ...(c.opt === 'grade' ? ['선택안함'] : [])]
const ROWS = 500
const FONT = '맑은 고딕'

/** 대량등록 엑셀 양식(빈 칸 + 드롭다운 + 작성 안내 시트) */
export async function buildBulkTemplate(): Promise<ArrayBuffer> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const ws: Worksheet = wb.addWorksheet('대량등록', { views: [{ state: 'frozen', ySplit: 1, xSplit: 2 }] })
  ws.columns = TEMPLATE_COLS.map((c) => ({ header: c.req ? `${c.label}*` : c.label, key: c.key, width: c.width }))
  const head = ws.getRow(1)
  head.height = 30
  TEMPLATE_COLS.forEach((c, i) => {
    const cell = head.getCell(i + 1)
    cell.font = { name: FONT, bold: true, size: 10, color: { argb: c.req ? 'FFC22F1C' : 'FF14201A' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: c.req ? 'FFFBE3DE' : 'FFF7F4EC' } }
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFC4BAA1' } } }
    if (c.note) cell.note = c.note
    const col = ws.getColumn(i + 1)
    if (c.kind === 'text') col.numFmt = '@'
    col.font = { name: FONT, size: 10 }
    // 칸마다 넣으면 exceljs가 겹치는 범위(L2:L501 + L10:L501)를 써서 엑셀이 드롭다운을 지운다 → 열 범위 하나로
    const range = `${col.letter}2:${col.letter}${ROWS + 1}`
    const dv = (ws as unknown as { dataValidations: { add: (a: string, v: DataValidation) => void } }).dataValidations
    if (c.kind === 'opt') dv.add(range, { type: 'list', allowBlank: true, formulae: [`"${choices(c).join(',')}"`], showErrorMessage: true, errorTitle: '목록에서 고르세요', error: `${choices(c).join(', ')} 중에서 고르세요.` })
    else if (c.kind !== 'text') dv.add(range, { type: 'decimal', operator: 'greaterThanOrEqual', allowBlank: true, formulae: [0], showErrorMessage: true, errorTitle: '숫자', error: '숫자만 적어 주세요.' })
  })
  const g = wb.addWorksheet('작성 안내')
  g.columns = [{ width: 18 }, { width: 8 }, { width: 70 }]
  const rows: (string | null)[][] = [
    ['코드등록 대량등록 양식', null, null],
    ['‘대량등록’ 시트의 2행부터 한 줄에 한 품목씩 적고, 코드등록 앱의 [대량등록]에서 이 파일을 올리세요.', null, null],
    ['빨간 칸(*)은 필수입니다. 하나라도 비면 그 줄은 요청되지 않습니다. 뒤 5자리 일련번호는 발행 담당자가 승인할 때 나옵니다.', null, null],
    ['드롭다운 칸(제품생산구분·원산지구분·용도·자산구분·등급)은 칸을 누르면 오른쪽에 나오는 ▼ 단추로 고르세요. 관리사업장·부가세 등 ERP 추가 항목은 기본값으로 들어갑니다.', null, null],
    [null, null, null],
    ['칸', '필수', '적는 법 / 고를 수 있는 값'],
    ...TEMPLATE_COLS.map((c) => [c.label, c.req ? '필수' : '', [c.kind === 'opt' ? choices(c).join(', ') : c.kind === 'text' ? '글자' : '숫자', c.note].filter(Boolean).join(' — ')]),
  ]
  rows.forEach((r, i) => {
    const row = g.addRow(r)
    row.font = { name: FONT, size: 10, bold: i === 0 || i === 4 }
    if (i === 0) row.font = { name: FONT, size: 13, bold: true }
  })
  return wb.xlsx.writeBuffer() as Promise<ArrayBuffer>
}

export interface BulkRow {
  /** 엑셀 줄 번호 */
  row: number
  input: CodeRequestInput
  error?: string
}
const norm = (v: unknown) => String(v ?? '').replace(/\*/g, '').replace(/\s+/g, '').toLowerCase()
const toNum = (v: unknown) => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[,%\s원개g]/g, ''))
  return Number.isFinite(n) ? n : NaN
}
const codeOf = (c: Col, v: unknown) => {
  const t = String(v ?? '').trim()
  if (!t) return ''
  if (c.opt === 'grade' && t.replace(/\s/g, '') === '선택안함') return NO_GRADE
  const hit = OPTIONS[c.opt!].find(([l, code]) => norm(l) === norm(t) || code === t)
  return hit ? hit[1] : `?${t}`
}

/** 엑셀 시트(2차원 배열)를 의뢰서들로. 머리글 줄은 칸 이름으로 찾는다 */
export function parseBulk(sheet: unknown[][]): { rows: BulkRow[]; error?: string } {
  const hi = sheet.findIndex((r) => Array.isArray(r) && r.some((v) => norm(v) === norm('제품명')) && r.some((v) => norm(v) === norm('품번 앞 5자리')))
  if (hi < 0) return { rows: [], error: '‘품번 앞 5자리’, ‘제품명’ 칸이 있는 머리글 줄을 찾지 못했습니다. 앱에서 받은 대량등록 양식을 써 주세요.' }
  const head = sheet[hi].map(norm)
  const at = BULK_COLS.map((c) => head.indexOf(norm(c.label)))
  const rows: BulkRow[] = []
  for (let i = hi + 1; i < sheet.length; i++) {
    const r = sheet[i] ?? []
    if (!r.some((v) => String(v ?? '').trim())) continue
    const input = blankRequest() as unknown as Record<string, unknown> & { erp: Record<string, unknown> }
    const bad: string[] = []
    BULK_COLS.forEach((c, k) => {
      const raw = at[k] >= 0 ? r[at[k]] : undefined
      let v: unknown
      if (c.kind === 'text') v = c.key === 'prefix' && typeof raw === 'number' ? String(raw).padStart(5, '0') : String(raw ?? '').trim()
      else if (c.kind === 'opt') {
        v = codeOf(c, raw)
        if (String(v).startsWith('?')) {
          bad.push(`${c.label} ‘${String(v).slice(1)}’은(는) 목록에 없습니다`)
          v = ''
        }
        if (v === '' && c.key.startsWith('erp.')) return // 비우면 기본값
      } else {
        let n = toNum(raw)
        if (Number.isNaN(n)) {
          bad.push(`${c.label}은(는) 숫자로 적어 주세요`)
          n = null
        }
        // 엑셀 백분율 서식(0.65)은 65로
        if (c.kind === 'rate' && n != null && n > 0 && n <= 1) n = Math.round(n * 10000) / 100
        v = n
      }
      if (c.key.startsWith('erp.')) input.erp[c.key.slice(4)] = v
      else input[c.key] = v
    })
    if (input.outPrice1 == null) input.outPrice1 = calcOutPrice(input.price as number | null, input.outRate1 as number | null)
    const checked = cleanRequest(input)
    const error = [...bad, ...(checked.error ? [checked.error] : [])].join(' · ') || undefined
    rows.push({ row: i + 1, input: (checked.request ?? input) as unknown as CodeRequestInput, error })
  }
  return { rows }
}
