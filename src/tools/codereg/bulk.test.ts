import ExcelJS from 'exceljs'
import * as XLSX from 'xlsx'
import { describe, expect, it } from 'vitest'
import { BULK_COLS, buildBulkTemplate, parseBulk } from './bulk'

// 시험용 가짜 값(실제 회사 자료 아님)
async function filledTemplate(rows: Record<string, unknown>[]) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await buildBulkTemplate())
  const ws = wb.getWorksheet('대량등록')!
  rows.forEach((r, i) => {
    BULK_COLS.forEach((c, k) => {
      if (r[c.label] !== undefined) ws.getCell(i + 2, k + 1).value = r[c.label] as ExcelJS.CellValue
    })
  })
  const buf = await wb.xlsx.writeBuffer()
  const x = XLSX.read(buf)
  return XLSX.utils.sheet_to_json<unknown[]>(x.Sheets['대량등록'], { header: 1, raw: true, defval: null })
}
const good = { '품번 앞 5자리': '12345', 제품명: '시험 노트', 'C/T': 1200, 소비자가: 1000, '출고율(1)': 50, '실출고율(2)': 48, 제품생산구분: '국내생산', 원산지구분: '한국', 용도: '할인점', 자산구분: '제품', 등급: '선택안함' }

describe('대량등록 엑셀', () => {
  it('양식: 빨간 필수 칸 이름(*)·드롭다운·안내 시트', async () => {
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await buildBulkTemplate())
    const ws = wb.getWorksheet('대량등록')!
    expect(ws.getCell(1, 1).value).toBe('품번 앞 5자리*')
    expect(ws.getCell(1, 4).value).toBe('I/B')
    const usage = BULK_COLS.findIndex((c) => c.key === 'usage') + 1
    expect(ws.getCell(2, usage).dataValidation?.formulae?.[0]).toContain('할인점')
    expect(wb.getWorksheet('작성 안내')).toBeTruthy()
  })
  it('채운 양식을 읽어 ERP 코드로 바꾸고, 출고가는 비우면 자동', async () => {
    const sheet = await filledTemplate([good, { ...good, 제품명: '', 용도: '없는용도' }, { ...good, '품번 앞 5자리': 1234, '출고율(1)': 0.65, 소비자가: 2000 }])
    const { rows, error } = parseBulk(sheet)
    expect(error).toBeUndefined()
    expect(rows.length).toBe(3)
    expect(rows[0].error).toBeUndefined()
    expect(rows[0].input).toMatchObject({ prefix: '12345', usage: 'S4400003', asset: '2', grade: '-', origin: 'KR', outPrice1: 500 })
    expect(rows[0].input.erp).toMatchObject({ site: '01', status: '1', vat: '0' })
    expect(rows[1].error).toContain('없는용도')
    expect(rows[1].error).toContain('제품명')
    expect(rows[2].input).toMatchObject({ prefix: '01234', outRate1: 65, outPrice1: 1300 })
  })
  it('양식이 아니면 알려 준다', () => {
    expect(parseBulk([['a', 'b'], [1, 2]]).error).toContain('머리글')
  })
})
