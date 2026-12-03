// 발주요청서 엑셀 — 원래 양식(발주요청서.xls)의 칸 너비·병합·결재란·테두리·수식을 그대로 살린다.
// 발주서 하나 = 시트 한 장. 여러 장이면 원래 파일처럼 탭별로.
// 원래 양식의 총계 수식(SUM(K30:K43) 처럼 30행부터 더하던 것, 첫 달 칸 합계 없음)은 17행부터 모두 더하도록 바로잡았다.
import type { Workbook, Worksheet } from 'exceljs'
import { amount, effPrice, monthShort, qtySum, amountSum, totals, type ListRow, type PoRequest } from './logic'

const ACC = '_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-'
const FONT = '맑은 고딕'
const WIDTHS = [13.12, 9.12, 9.87, 9.12, 7.87, 34.87, 5.86, 29.24, 9.25, 13, 13, 13, 13, 13, 10.87, 13, 30.25, 22.99, 18.74, 9.12, 13, 5.86, 9.12, 13, 5.86, 9.12, 13, 13]
const HEAD_ROW = 15
const FIRST = 17
/** 원래 양식의 품목 줄 수(17~43행) */
const MIN_ROWS = 27

type Side = 'thin' | 'medium'
const line = (style: Side) => ({ style, color: { argb: 'FF000000' } })

/** 엑셀 시트 이름: 31자, 쓸 수 없는 글자 빼고, 겹치면 (2) */
export function sheetName(title: string, used: Set<string>): string {
  const base = (title.replace(/[[\]:*?/\\]/g, ' ').trim() || '발주요청서').slice(0, 28)
  let name = base
  for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base.slice(0, 26)}(${k})`
  used.add(name.toLowerCase())
  return name
}

const koDate = (d: string) => `${d.slice(0, 4)}년  ${d.slice(5, 7)}월 ${d.slice(8, 10)}일`
const noteText = (it: { note: string; memo: string }) => [it.note, it.memo].filter(Boolean).join('\n')

/** 발주서 한 장을 시트로 */
export function addRequestSheet(wb: Workbook, r: PoRequest, name: string): Worksheet {
  const rows = Math.max(MIN_ROWS, r.items.length)
  const LAST = FIRST + rows - 1
  const TOTAL = LAST + 1
  const ws = wb.addWorksheet(name, {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true, margins: { left: 0.25, right: 0.25, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 }, printArea: `A1:AB${TOTAL}` },
    views: [{ showGridLines: false }],
  })
  ws.columns = WIDTHS.map((width) => ({ width }))
  const heights: Record<number, number> = { 1: 27, 2: 17.25, 3: 16.5, 4: 16.5, 5: 17.25, 6: 17.25, 7: 16.5, 8: 15, 9: 14.25, 10: 22.5, 11: 22.5, 12: 22.5, 13: 13.5, 14: 14.25, 15: 24, 16: 27.75 }
  for (const [k, h] of Object.entries(heights)) ws.getRow(Number(k)).height = h
  const set = (addr: string, value: unknown, font: Partial<{ size: number; bold: boolean; underline: boolean }> = {}, align: Record<string, unknown> = {}) => {
    const c = ws.getCell(addr)
    c.value = value as never
    c.font = { name: FONT, size: 10, ...font }
    c.alignment = { vertical: 'middle', ...align } as never
    return c
  }

  // 제목·머리말
  ws.mergeCells('A1:Q1')
  set('A1', '발 주 요 청 서', { size: 20, bold: true, underline: true }, { horizontal: 'center' })
  set('A3', `▶ 발신부서 : ${r.dept}`, { size: 11, bold: true })
  set('A4', `▶ 작 성 자 : ${r.author}`, { size: 11, bold: true })
  set('A5', `▶ 디자인 연구소  : ${r.designContact}`, { size: 11, bold: true })
  set('A6', `▶ 작성일자 : ${koDate(r.writtenDate)}`, { size: 11, bold: true })

  // 결재란(발신처 · 생산기획 · 수신처)
  set('T3', '(발신처 - 온라인비즈니스팀)', { bold: true })
  ws.mergeCells('W3:X3')
  set('W3', '(생산기획)', { bold: true }, { horizontal: 'center' })
  ws.mergeCells('Z3:AB3')
  set('Z3', '(수신처 - 디자인연구소)', { bold: true }, { horizontal: 'center' })
  const groups = [['T', 'U'], ['W', 'X'], ['Z', 'AA', 'AB']]
  const labels: Record<string, string> = { T: '담  당', U: '팀  장', W: '담  당', X: '부서장', Z: '담  당', AA: '팀  장', AB: '실  장' }
  for (const g of groups)
    g.forEach((col, i) => {
      set(`${col}4`, labels[col], { bold: true }, { horizontal: 'center' })
      ws.mergeCells(`${col}5:${col}6`)
      const left = i === 0 ? line('medium') : line('thin')
      const right = i === g.length - 1 ? line('medium') : line('thin')
      ws.getCell(`${col}4`).border = { top: line('medium'), bottom: line('thin'), left, right }
      ws.getCell(`${col}5`).border = { top: line('thin'), bottom: line('medium'), left, right }
    })

  // 메모 상자
  ws.mergeCells('A9:Q12')
  const memo = set('A9', r.memo ? ` ${r.memo}` : '', { size: 11, bold: true }, { horizontal: 'left', wrapText: true })
  memo.border = { top: line('thin'), bottom: line('thin'), left: line('thin'), right: line('thin') }

  // 머리글(15·16행)
  const heads: Array<[string, string]> = [['A', 'CODE-ARTNO'], ['B', '출고율\n1'], ['C', '출고율\n2'], ['D', '출고가'], ['E', '소비\n자가'], ['F', '품          명 (전산)'], ['G', '입수'], ['H', '온라인비즈니스팀 상품명\n(제품 상품명)'], ['Q', '비고'], ['R', '상품바코드'], ['S', '물류바코드']]
  for (const [col, label] of heads) {
    ws.mergeCells(`${col}${HEAD_ROW}:${col}${HEAD_ROW + 1}`)
    set(`${col}${HEAD_ROW}`, label, { bold: true }, { horizontal: 'center', wrapText: true })
  }
  ws.mergeCells(`I${HEAD_ROW}:P${HEAD_ROW}`)
  set(`I${HEAD_ROW}`, '입고요청 월 (수량 / 금액(천원))', { bold: true }, { horizontal: 'center' })
  r.months.forEach((m, i) => {
    const [a, b] = [['I', 'J'], ['K', 'L'], ['M', 'N']][i]
    ws.mergeCells(`${a}${HEAD_ROW + 1}:${b}${HEAD_ROW + 1}`)
    set(`${a}${HEAD_ROW + 1}`, monthShort(m), { bold: true }, { horizontal: 'center' })
  })
  set(`O${HEAD_ROW + 1}`, '수량계', { bold: true }, { horizontal: 'center', wrapText: true })
  set(`P${HEAD_ROW + 1}`, '금액계      (천원)', { bold: true }, { horizontal: 'center', wrapText: true })

  // 품목 줄
  const cols = 'ABCDEFGHIJKLMNOPQRS'.split('')
  for (let k = 0; k < rows; k++) {
    const R = FIRST + k
    const it = r.items[k]
    const row = ws.getRow(R)
    row.height = it && it.memo ? 30 : 15
    for (const col of cols) {
      const c = ws.getCell(`${col}${R}`)
      c.font = { name: FONT, size: 10 }
      c.alignment = { vertical: 'middle', horizontal: col === 'F' || col === 'H' ? 'left' : 'center', wrapText: col === 'F' || col === 'Q' }
      if ('DEIJKLMNOP'.includes(col)) c.numFmt = ACC
      if (col === 'B' || col === 'C') c.numFmt = '0.00%'
    }
    const price = it ? effPrice(it) : null
    if (it) {
      ws.getCell(`A${R}`).value = it.code
      ws.getCell(`B${R}`).value = it.rate1
      ws.getCell(`C${R}`).value = it.rate2
      ws.getCell(`D${R}`).value = it.price == null && price != null ? { formula: `ROUND(E${R}*B${R},0)`, result: price } : it.price
      ws.getCell(`E${R}`).value = it.retail
      ws.getCell(`F${R}`).value = it.name
      ws.getCell(`G${R}`).value = it.pack
      ws.getCell(`H${R}`).value = it.online
      ws.getCell(`I${R}`).value = it.qty[0]
      ws.getCell(`K${R}`).value = it.qty[1]
      ws.getCell(`M${R}`).value = it.qty[2]
      ws.getCell(`Q${R}`).value = noteText(it)
      ws.getCell(`R${R}`).value = it.barcode
      ws.getCell(`S${R}`).value = it.logiBarcode
    }
    const f = (formula: string, result: number) => ({ formula, result })
    const a = (q: number | null | undefined) => amount(q ?? null, price)
    ws.getCell(`J${R}`).value = f(`I${R}*D${R}/1000`, a(it?.qty[0]))
    ws.getCell(`L${R}`).value = f(`K${R}*D${R}/1000`, a(it?.qty[1]))
    ws.getCell(`N${R}`).value = f(`M${R}*D${R}/1000`, a(it?.qty[2]))
    ws.getCell(`O${R}`).value = f(`I${R}+K${R}+M${R}`, it ? qtySum(it) : 0)
    ws.getCell(`P${R}`).value = f(`J${R}+L${R}+N${R}`, it ? amountSum(it) : 0)
    for (const col of cols)
      ws.getCell(`${col}${R}`).border = {
        top: line('thin'),
        bottom: line('thin'),
        left: col === 'A' ? line('medium') : line('thin'),
        right: col === 'S' ? line('medium') : line('thin'),
      }
  }

  // 총계(17행부터 끝까지)
  ws.mergeCells(`A${TOTAL}:F${TOTAL}`)
  set(`A${TOTAL}`, '총  계', {}, { horizontal: 'center' })
  const T = totals(r.items)
  const sums: Array<[string, number]> = [['I', T.q[0]], ['J', T.a[0]], ['K', T.q[1]], ['L', T.a[1]], ['M', T.q[2]], ['N', T.a[2]], ['O', T.qty], ['P', T.amt]]
  for (const [col, v] of sums) {
    const c = ws.getCell(`${col}${TOTAL}`)
    c.value = { formula: `SUM(${col}${FIRST}:${col}${LAST})`, result: v }
    c.numFmt = ACC
  }
  ws.getRow(TOTAL).height = 15
  for (const col of cols) {
    const c = ws.getCell(`${col}${TOTAL}`)
    c.font = { name: FONT, size: 10 }
    c.alignment = { ...(c.alignment ?? {}), vertical: 'middle' }
    c.border = { top: line('thin'), bottom: line('medium'), left: col === 'A' ? line('medium') : line('thin'), right: col === 'S' ? line('medium') : line('thin') }
  }
  // 머리글 테두리(바깥 굵게)
  for (const R of [HEAD_ROW, HEAD_ROW + 1])
    for (const col of cols)
      ws.getCell(`${col}${R}`).border = {
        top: R === HEAD_ROW ? line('medium') : line('thin'),
        bottom: R === HEAD_ROW + 1 ? line('medium') : line('thin'),
        left: col === 'A' ? line('medium') : line('thin'),
        right: col === 'S' ? line('medium') : line('thin'),
      }
  return ws
}

const fileDate = (d: string) => d.replace(/-/g, '')
const safe = (s: string) => s.replace(/[\\/:*?"<>|\r\n]/g, '_').trim().slice(0, 60) || '발주요청서'

/** 발주서 한 장 또는 여러 장(탭별) 엑셀 */
export async function buildRequestsExcel(list: PoRequest[]): Promise<{ data: ArrayBuffer; filename: string }> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const used = new Set<string>()
  for (const r of list) addRequestSheet(wb, r, sheetName(r.title, used))
  const data = (await wb.xlsx.writeBuffer()) as ArrayBuffer
  const filename = list.length === 1 ? `발주요청서_${safe(list[0].title)}_${fileDate(list[0].writtenDate)}.xlsx` : `발주요청서_${list.length}건.xlsx`
  return { data, filename }
}

/** 목록(지금 정렬·검색 그대로) 엑셀 */
export async function buildListExcel(rows: ListRow[]): Promise<ArrayBuffer> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('발주 기록', { views: [{ state: 'frozen', ySplit: 1 }] })
  const head = ['작성일자', '발주서', 'CODE-ARTNO', '출고율1', '출고율2', '출고가', '소비자가', '품명(전산)', '입수', '온라인비즈니스팀 상품명', '입고월1', '수량1', '입고월2', '수량2', '입고월3', '수량3', '수량계', '금액계(천원)', '비고', '메모', '상품바코드', '물류바코드', '작성자']
  ws.addRow(head)
  for (const { req, item } of rows) {
    const [m1, m2, m3] = req.months
    ws.addRow([req.writtenDate, req.title, item.code, item.rate1, item.rate2, effPrice(item), item.retail, item.name, item.pack, item.online, monthShort(m1), item.qty[0], monthShort(m2), item.qty[1], monthShort(m3), item.qty[2], qtySum(item), Math.round(amountSum(item) * 10) / 10, item.note, item.memo, item.barcode, item.logiBarcode, req.author])
  }
  ws.columns = [11, 22, 13, 8, 8, 9, 9, 36, 6, 26, 7, 9, 7, 9, 7, 9, 9, 11, 18, 26, 16, 16, 12].map((width) => ({ width }))
  const h = ws.getRow(1)
  h.font = { name: FONT, size: 10, bold: true }
  h.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE7E6E6' } }
    c.alignment = { horizontal: 'center', vertical: 'middle' }
  })
  for (let i = 2; i <= rows.length + 1; i++) {
    const row = ws.getRow(i)
    row.font = { name: FONT, size: 10 }
    ;[4, 5].forEach((c) => (row.getCell(c).numFmt = '0.00%'))
    ;[6, 7, 12, 14, 16, 17, 18].forEach((c) => (row.getCell(c).numFmt = '#,##0'))
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: head.length } }
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer
}
