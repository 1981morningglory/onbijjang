import { describe, expect, it } from 'vitest'
import { cleanRequest } from '../../../server/lib/poreq.mjs'
import { buildRequestsExcel, sheetName } from './excel'
import { findSpans, matchText, amountSum, autoMonths, monthEntries, monthTotals, schedule, copyRequest, effPrice, emptyItem, flatten, mapNote, monthLabel, newRequest, parseKoDate, parseSheet, resolveMonth, sortRows, totals, type PoRequest } from './logic'

describe('입고요청 월', () => {
  it('작성일 기준 2개월 뒤부터 세 달(해를 넘어가도)', () => {
    expect(autoMonths('2026-12-10')).toEqual(['2027-02', '2027-03', '2027-04'])
    expect(autoMonths('2026-10-31')).toEqual(['2026-12', '2027-01', '2027-02'])
    expect(autoMonths('2026-03-01')).toEqual(['2026-05', '2026-06', '2026-07'])
    expect(monthLabel('2027-02', '2026-12-10')).toBe('27년 2월')
    expect(monthLabel('2026-05', '2026-03-01')).toBe('5월')
  })
  it('예전 양식의 ‘2월’은 작성일 기준 그 달 또는 다음 해', () => {
    expect(resolveMonth('1월', '2026-11-06')).toBe('2027-01')
    expect(resolveMonth('4월', '2024-04-01')).toBe('2024-04')
    expect(parseKoDate('▶ 작성일자 : 2025년  7 월 23 일')).toBe('2025-07-23')
  })
  it('새 발주서·다시 발주는 오늘 날짜 기준', () => {
    const r = newRequest('홍길동', '2026-12-03')
    expect(r.months).toEqual(['2027-02', '2027-03', '2027-04'])
    const again = copyRequest({ ...r, id: 'a', items: [{ ...emptyItem(), code: 'X', qty: [1, 2, 3] }] }, '김담당', '2027-01-15')
    expect(again).toMatchObject({ id: '', writtenDate: '2027-01-15', author: '김담당', months: ['2027-03', '2027-04', '2027-05'] })
    expect(again.items[0].qty).toEqual([null, null, null])
  })
})

describe('비고 드롭다운', () => {
  it('예전 글을 두 가지로 맞추고, 다른 말이 섞이면 메모에 남긴다', () => {
    expect(mapNote('C/T 바코드 삭제 요망')).toEqual({ note: 'C/T 바코드 삭제', memo: '' })
    expect(mapNote('I/N, C/T 바코드삭제')).toEqual({ note: 'I/N C/T 바코드 삭제', memo: '' })
    expect(mapNote('C/T,I/N 바코드 삭제 요망').note).toBe('I/N C/T 바코드 삭제')
    expect(mapNote('C/T,IN PP내 바코드 삭제 요망')).toEqual({ note: 'I/N C/T 바코드 삭제', memo: 'C/T,IN PP내 바코드 삭제 요망' })
    expect(mapNote('C/T 바코드없음')).toEqual({ note: '', memo: 'C/T 바코드없음' })
    expect(mapNote('내수 00000-00001 과 동일')).toEqual({ note: '', memo: '내수 00000-00001 과 동일' })
  })
})

/** 원래 양식과 같은 모양의 시트(행 배열) */
function sheet(): Array<Array<string | number | null>> {
  const R = (cells: Record<number, string | number>) => Array.from({ length: 19 }, (_, i) => cells[i] ?? null)
  return [
    R({ 0: '발 주 요 청 서' }),
    R({}),
    R({ 0: '▶ 발신부서 : 온라인비즈니스팀' }),
    R({ 0: '▶ 작 성 자 : 홍길동 책임' }),
    R({ 0: '▶ 디자인 연구소  : 해당 담당자' }),
    R({ 0: '▶ 작성일자 : 2026년  11월 06일' }),
    R({}),
    R({}),
    R({}),
    R({ 0: ' 2027.04.30 까지 사용 예상 물량' }),
    R({}),
    R({ 0: ' ' }),
    R({}),
    R({}),
    R({ 0: 'CODE-ARTNO', 1: '출고율\n1', 8: '입고요청 월 (수량 / 금액(천원))', 16: '비고' }),
    R({ 8: '1월', 10: '2월', 12: '3월' }),
    R({ 0: '77000-11111', 1: 0.492, 3: 6396, 4: 13000, 5: '13000 시험 필통', 6: 100, 7: '좌동', 8: 1500, 9: 9594, 16: 'C/T 바코드 삭제', 17: 8800000000017 }),
    R({ 16: '내수 00000-00001 과 동일' }),
    R({ 0: '77000-22222', 1: 0.492, 3: 520, 4: 1000, 5: '1000 시험 노트', 6: 120, 7: '좌동', 8: 6000, 12: 2000, 16: 'C/T,I/N 바코드삭제', 17: 'R000000000001' }),
    R({}),
    R({ 0: '총  계' }),
  ]
}

describe('양식 파일 읽기', () => {
  it('탭 한 장 → 발주서(머리말·메모·입고월·품목·이어진 비고)', () => {
    const r = parseSheet('시험필통', sheet())!
    expect(r).toMatchObject({ title: '시험필통', writtenDate: '2026-11-06', author: '홍길동 책임', dept: '온라인비즈니스팀', memo: '2027.04.30 까지 사용 예상 물량', months: ['2027-01', '2027-02', '2027-03'], monthsManual: false })
    expect(r.items).toHaveLength(2)
    expect(r.items[0]).toMatchObject({ code: '77000-11111', price: null, retail: 13000, qty: [1500, null, null], note: 'C/T 바코드 삭제', memo: '내수 00000-00001 과 동일', barcode: '8800000000017' })
    expect(effPrice(r.items[0])).toBe(6396)
    // 출고가가 소비자가 × 출고율1 과 다르면 적힌 값을 그대로
    expect(r.items[1]).toMatchObject({ price: 520, note: 'I/N C/T 바코드 삭제', barcode: 'R000000000001', qty: [6000, null, 2000] })
  })
  it('발주서 모양이 아닌 탭은 뺀다', () => {
    expect(parseSheet('Sheet1', [[null]])).toBeNull()
  })
})

describe('금액·정렬', () => {
  const r = parseSheet('시험필통', sheet())! as PoRequest
  it('금액(천원) = 수량 × 출고가 / 1000, 총계', () => {
    expect(amountSum(r.items[0])).toBeCloseTo(9594)
    const T = totals(r.items)
    expect(T.q).toEqual([7500, 0, 2000])
    expect(T.amt).toBeCloseTo(9594 + 3120 + 1040)
  })
  it('목록은 품목 한 줄씩, 칸마다 정렬(빈 값은 아래)', () => {
    const a = { ...r, id: 'a', writtenDate: '2026-11-06' }
    const b = { ...r, id: 'b', writtenDate: '2025-01-01', title: '가나다', items: [{ ...r.items[1], code: '10000-00001' }] }
    const rows = flatten([a, b])
    expect(rows).toHaveLength(3)
    expect(sortRows(rows, 'writtenDate', -1)[0].req.id).toBe('a')
    expect(sortRows(rows, 'code', 1).map((x) => x.item.code)).toEqual(['10000-00001', '77000-11111', '77000-22222'])
    expect(sortRows(rows, 'qty', -1)[0].item.code).toBe('77000-22222')
  })
})

describe('서버 정리', () => {
  it('빈 줄은 빼고, 모르는 비고는 버리고, 입고월이 없으면 자동', () => {
    const { request } = cleanRequest({ writtenDate: '2026-12-10', title: '', items: [{ code: 'A', name: '노트', qty: [1, '2', 'x'], note: '아무거나' }, { code: '' }] })
    expect(request!.items).toHaveLength(1)
    expect(request!.items[0]).toMatchObject({ qty: [1, 2, null], note: '' })
    expect(request!.months).toEqual(['2027-02', '2027-03', '2027-04'])
    expect(request!.title).toBe('노트')
    expect(cleanRequest({ writtenDate: '2026-13-01', items: [] }).error).toBeTruthy()
  })
})

describe('엑셀', () => {
  it('양식 모양(병합·수식·결재란)으로 시트를 만들고 총계는 17행부터 더한다', async () => {
    const r = { ...parseSheet('시험필통', sheet())!, id: 'a' }
    const x = await buildRequestsExcel([r])
    expect(x.filename).toBe('발주요청서_시험필통_20261106.xlsx')
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(x.data)
    const ws = wb.getWorksheet('시험필통')!
    expect(ws.getCell('A1').value).toBe('발 주 요 청 서')
    expect(ws.getCell('I16').value).toBe('1월')
    expect(ws.getCell('A6').value).toBe('▶ 작성일자 : 2026년  11월 06일')
    expect(ws.getCell('J17').value).toMatchObject({ formula: 'I17*D17/1000' })
    expect(ws.getCell('D17').value).toMatchObject({ formula: 'ROUND(E17*B17,0)', result: 6396 })
    expect(ws.getCell('Q17').value).toBe('C/T 바코드 삭제\n내수 00000-00001 과 동일')
    expect(ws.getCell('I44').value).toMatchObject({ formula: 'SUM(I17:I43)', result: 7500 })
    expect(ws.getCell('P44').value).toMatchObject({ formula: 'SUM(P17:P43)' })
    expect(ws.getCell('X4').value).toBe('부서장')
    expect(ws.pageSetup).toMatchObject({ orientation: 'landscape', paperSize: 9 })
  })
  it('시트 이름: 31자·쓸 수 없는 글자·겹침', () => {
    const used = new Set<string>()
    expect(sheetName('한문 X 3권', used)).toBe('한문 X 3권')
    expect(sheetName('한문 X 3권', used)).toBe('한문 X 3권(2)')
    expect(sheetName('a/b:c', used)).toBe('a b c')
  })
})

describe('입고 대시보드', () => {
  const base = parseSheet('시험필통', sheet())! as PoRequest
  const a = { ...base, id: 'a' } // 1월: 1500+6000, 3월: 2000(77000-22222 는 1월·3월 분할입고)
  const b = { ...base, id: 'b', title: '겹친달', months: ['2027-01', '2027-01', '2027-02'] as PoRequest['months'], items: [{ ...base.items[0], code: 'D', qty: [100, 50, 30] as [number, number, number] }] }
  it('달별 입고예정 품목·수량·금액, 분할입고 일정', () => {
    const jan = monthEntries([a, b], '2027-01')
    expect(jan.map((r) => [r.item.code, r.qty])).toEqual([['77000-22222', 6000], ['77000-11111', 1500], ['D', 150]])
    expect(jan[0].splits).toEqual([{ ym: '2027-01', qty: 6000 }, { ym: '2027-03', qty: 2000 }])
    expect(jan[1].amt).toBeCloseTo(9594)
    expect(monthTotals(jan)).toMatchObject({ items: 3, qty: 7650, split: 2 })
    expect(monthEntries([a, b], '2027-03').map((r) => r.item.code)).toEqual(['77000-22222'])
    expect(monthEntries([a, b], '2026-12')).toEqual([])
  })
  it('같은 달이 두 번 적히면 그 달 수량을 합친다', () => {
    expect(schedule(b, b.items[0])).toEqual([{ ym: '2027-01', qty: 150 }, { ym: '2027-02', qty: 30 }])
  })
})

describe('품목 찾기', () => {
  it('코드 앞·뒤 숫자, 하이픈 없이, 품명 일부, 띄어쓰기 무시, 여러 낱말은 모두', () => {
    const t = '77000-22762 모닝 수정 테이프 5mm 8800000000017'
    expect(matchText(t, '77000')).toBe(true)
    expect(matchText(t, '22762')).toBe(true)
    expect(matchText(t, '7700022762')).toBe(true)
    expect(matchText(t, '000-227')).toBe(true)
    expect(matchText(t, '수정테이프')).toBe(true)
    expect(matchText(t, '수정 5MM')).toBe(true)
    expect(matchText(t, '수정 연필')).toBe(false)
    expect(matchText(t, '0017')).toBe(true)
    expect(matchText(t, '')).toBe(true)
  })
  it('강조할 곳은 원래 글자 위치로', () => {
    expect(findSpans('모닝 수정 테이프', '수정테이프')).toEqual([[3, 9]])
    expect(findSpans('77000-22762', '0022')).toEqual([[3, 8]])
  })
})

describe('복사해서 새로 저장', () => {
  const r = { ...parseSheet('시험필통', sheet())!, id: 'a' } as PoRequest
  it('모든 내용·수량은 그대로, 이름·작성일자·입고요청 월만 바꾼다', () => {
    const c = copyRequest(r, '김담당', '2026-12-03', { title: '시험필통 2차', writtenDate: '2027-01-10', keepQty: true })
    expect(c).toMatchObject({ id: '', title: '시험필통 2차', writtenDate: '2027-01-10', months: ['2027-03', '2027-04', '2027-05'], monthsManual: false })
    expect(c.items).toEqual(r.items)
    expect(c.items[0]).not.toBe(r.items[0])
    const same = copyRequest(r, '김담당', '2026-12-03', { months: r.months, keepQty: true })
    expect(same).toMatchObject({ title: '시험필통', writtenDate: '2026-12-03', months: r.months, monthsManual: true })
  })
})
