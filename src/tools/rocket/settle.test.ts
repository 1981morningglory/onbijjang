import * as XLSX from 'xlsx'
import { describe, expect, it } from 'vitest'
import { buildXls, convert, ERP_HEADER, erpRows, invoiceFileName, missingFixed, readMaster, readStocked, toDate, unmatchedCsv, type FixedValues, type MasterMap } from './settle'

// 모두 지어낸 값(실제 회사 자료 아님)
const FIXED: FixedValues = { site: '테스트사업장', siteCode: '09', whCode: 'Z1', person: '홍길동', empNo: '00000000', dept: '시험부', deptCode: '00099', client: '시험거래처', clientCode: '000123' }
const HEAD = ['구분', '번호', 'SKU번호', 'SKU명', '입고/반출시각', '수량', '단가', '총단가', '계산서번호', '지급일', '기타']

function xlsxBuf(sheet: string, aoa: unknown[][]): ArrayBuffer {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), sheet)
  return XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer
}

const STOCK = [
  HEAD,
  ['발주', 'PO1', 111, '노트 A', '2026-12-05 10:11:12', 2, 1200, 2640, 'INV1', '2027-01-10', ''],
  ['발주', 'PO1', 111, '노트 A', '2026-12-05 15:00:00', 1, 1200, 1320, 'INV1', '2027-01-10', ''],
  ['구성품 종1', 'PO1', 111, '노트 A', '2026-12-05 15:00:00', 9, 1, 9, 'INV1', '2027-01-10', ''],
  ['반출', 'R9', 222, '펜 B', '2026-12-06 09:00:00', 1, 3000, 3223, 'INV1', '2027-01-10', ''],
  ['발주', 'PO2', 333, '없는 SKU', '2026-12-06 09:00:00', 1, 500, 550, 'INV2', '2027-01-10', ''],
  ['발주', 'PO3', 444, '품번 없음', '2026-12-06 09:00:00', 1, 500, 550, 'INV2', '2027-01-10', ''],
  ['발주', 'PO4', 111, '노트 A', '2026-12-07 09:00:00', 1, 1200, 1320, 'INV3', '2027-01-11', ''],
]
const MASTER: MasterMap = { '111': { pn: '10000-00001', mult: 12 }, '222': { pn: '10000-00002', mult: 12 }, '444': { pn: '', mult: 1 } }

describe('쿠팡정산마감 변환', () => {
  it('입고 파일 읽기: 발주·반출만, 다른 행은 건너뜀', async () => {
    const r = await readStocked(xlsxBuf('입고', STOCK), 'a.xlsx')
    expect(r.error).toBeUndefined()
    expect(r.rows).toHaveLength(6)
    expect(r.skipped).toBe(1)
    expect(r.rows[0]).toMatchObject({ kind: '발주', po: 'PO1', sku: '111', date: '2026-12-05', qty: 2, total: 2640, invoice: 'INV1' })
  })

  it('열이 모자라면 오류', async () => {
    const r = await readStocked(xlsxBuf('x', [['구분', '번호'], ['발주', '1']]), 'b.xlsx')
    expect(r.error).toContain('쿠팡 입고 파일 열이 아닙니다')
  })

  it('CSV도 읽음', async () => {
    const csv = STOCK.map((r) => r.join(',')).join('\n')
    const r = await readStocked(new TextEncoder().encode(csv).buffer as ArrayBuffer, 'c.csv')
    expect(r.rows).toHaveLength(6)
  })

  it('마스터: Excel Data 시트', async () => {
    const ok = await readMaster(xlsxBuf('Excel Data', [['SKU ID', '상품명', '품번', '수량'], [111, 'x', '10000-00001', 12], [222.0, 'y', '10000-00002', '12']]), 'm.xlsx')
    expect(ok.count).toBe(2)
    expect(ok.map['222']).toEqual({ pn: '10000-00002', mult: 12 })
    const bad = await readMaster(xlsxBuf('Sheet1', [['SKU ID', '품번', '수량']]), 'm.xlsx')
    expect(bad.error).toContain('Excel Data')
  })

  it('합산·배수·반출 부호·계산서별 분리·미매칭', async () => {
    const { rows } = await readStocked(xlsxBuf('입고', STOCK), 'a.xlsx')
    const { invoices, unmatched } = convert(rows, MASTER)
    expect(invoices.map((i) => i.no)).toEqual(['INV1', 'INV3'])
    const inv1 = invoices[0]
    expect(inv1.lines).toHaveLength(2)
    expect(inv1.lines[0]).toMatchObject({ pn: '10000-00001', qty: 36, price: 100, amount: 3960, po: 'PO1', date: '2026-12-05' })
    expect(inv1.lines[1]).toMatchObject({ pn: '10000-00002', qty: -12, price: 250, amount: -3223, kind: '반출' })
    expect(inv1.net).toBe(3960 - 3223)
    expect(inv1.dates).toEqual(['2026-12-05', '2026-12-06'])
    expect(inv1.fileName).toBe('쿠팡입고_ERP업로드_입고20261205-20261206_계산서INV1.xls')
    expect(unmatched.map((u) => u.reason)).toEqual(['마스터 미등록 SKU', '품번 없음'])
    expect(unmatchedCsv(unmatched).split('\r\n')[0]).toBe('﻿사유,구분,SKU번호,SKU명,발주번호,계산서번호,입고일,쿠팡수량,파일')
  })

  it('단가는 소수 둘째 자리, 배수 없음 사유', () => {
    const row = { kind: '발주' as const, po: 'P', sku: '1', name: '', date: '2026-12-05', qty: 1, price: 1000, total: 1100, invoice: 'I', payDate: '', file: '' }
    expect(convert([row], { '1': { pn: 'X', mult: 3 } }).invoices[0].lines[0].price).toBe(333.33)
    expect(convert([row], { '1': { pn: 'X', mult: 0 } }).unmatched[0].reason).toBe('배수(수량) 없음')
  })

  it('ERP 18열과 .xls: 코드 앞자리 0 유지, 숫자 열은 숫자', async () => {
    const { rows } = await readStocked(xlsxBuf('입고', STOCK), 'a.xlsx')
    const inv = convert(rows, MASTER).invoices[0]
    expect(erpRows(inv, FIXED)[1]).toHaveLength(18)
    const wb = XLSX.read(await buildXls(inv, FIXED), { type: 'array' })
    const ws = wb.Sheets[wb.SheetNames[0]]
    const back = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true })
    expect(back[0]).toEqual([...ERP_HEADER])
    expect(back[1]).toEqual(['테스트사업장', '09', '2026-12-05', '', '10000-00001', 36, 100, '1', 3960, '', 'Z1', '홍길동', '00000000', '시험부', '00099', 'PO1', '시험거래처', '000123'].map((v) => (v === '' ? undefined : v)))
    expect(back[2][5]).toBe(-12)
    expect(back[2][8]).toBe(-3223)
  })

  it('날짜·고정값 확인', () => {
    expect(toDate('2026.12.5 10:00')).toBe('2026-12-05')
    expect(toDate(46361)).toBe('2026-12-05')
    expect(toDate(new Date(2026, 11, 5, 23, 0))).toBe('2026-12-05')
    expect(missingFixed({ ...FIXED, empNo: ' ' })).toEqual(['사번'])
    expect(invoiceFileName('1', ['2026-12-05'])).toBe('쿠팡입고_ERP업로드_입고20261205_계산서1.xls')
  })
})
