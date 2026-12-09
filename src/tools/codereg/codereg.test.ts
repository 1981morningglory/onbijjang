import { describe, expect, it } from 'vitest'
import { cleanRequest } from '../../../server/lib/codereg.mjs'
import { layoutFromRows } from './layout'
import { barcodeOf, BASE_CODE_VISIBLE, GOODS, goodsText, goodsValue, blankRequest, calcOutPrice, codeOrder, ean13, ERP_COLS, erpRow, erpText, priceOrder, priceText, inputOf, labelOf, matches, type CodeRequest, type CodeRequestInput } from './logic'

// 시험용 가짜 값(실제 회사 자료 아님)
const filled = (): CodeRequestInput => ({
  ...blankRequest(),
  prefix: '12345',
  name: '시험 노트',
  ct: 1200,
  ib: 40,
  price: 1000,
  outRate1: 50,
  outPrice1: 500,
  realRate2: 48,
  production: '국내생산',
  origin: 'KR',
  usage: 'S4400003',
  asset: '2',
  grade: '6',
  moq: 2400,
  devManager: '홍길동',
  salesManager: '김담당',
})
const req = (over: Partial<CodeRequest> = {}): CodeRequest => ({
  ...filled(),
  id: 'a'.repeat(16),
  docNo: '제품등록의뢰-261204-001',
  serial: '00042',
  state: 'done',
  createdAt: '',
  updatedAt: '',
  createdBy: { id: 'u1', name: '홍길동' },
  updatedBy: { id: 'u1', name: '홍길동' },
  ...over,
})
const settings = { barcodePrefix: '1234567', people: { 홍길동: '10000001' }, classes: { 12345: { codes: ['01000001', '01100002', '01200003'], names: ['1.시험', '123. 시험류', '12345. 시험'] } } }

describe('필수 항목', () => {
  it('빨간 항목이 하나라도 비면 발행하지 않는다', () => {
    const r = cleanRequest(blankRequest())
    expect(r.error).toContain('제품명')
    expect(r.error).toContain('C/T')
    expect(r.error).toContain('출고율(1)')
    expect(r.error).toContain('등급')
    expect(cleanRequest({ ...filled(), prefix: '1234' }).error).toContain('품번 앞 5자리')
  })
  it('다 채우면 통과하고, 모르는 드롭다운 값은 버린다', () => {
    const r = cleanRequest({ ...filled(), usage: 'X', erp: { ...blankRequest().erp, vat: '9' } })
    expect(r.error).toContain('용도')
    const ok = cleanRequest(filled())
    expect(ok.error).toBeUndefined()
    expect(ok.request?.erp.vat).toBe('0')
  })
  it('등급은 ‘선택안함’도 고른 것으로 친다', () => {
    expect(cleanRequest({ ...filled(), grade: '-' }).error).toBeUndefined()
    expect(labelOf('grade', '-')).toBe('선택안함')
  })
})

describe('ERP 붙여넣기 글', () => {
  it('행 번호 자리 포함 136칸, 드롭다운은 글자+공백50+코드, 체크박스는 0/1', () => {
    expect(ERP_COLS.length).toBe(136)
    const { cells, warnings } = erpRow(req(), settings)
    expect(cells.length).toBe(136)
    const at = (c: string) => cells[ERP_COLS.indexOf(c as never)]
    expect(cells[0]).toBe('')
    expect(at('選')).toBe('0')
    expect(at('품번')).toBe('12345-00042')
    expect(at('자산구분')).toBe(`제품${' '.repeat(50)}2`)
    expect(at('등급')).toBe(`F${' '.repeat(50)}6`)
    expect(at('용도')).toBe(`할인점${' '.repeat(50)}S4400003`)
    expect(at('관리사업장')).toBe(`모닝글로리${' '.repeat(50)}01`)
    expect(at('내외자구분')).toBe(' '.repeat(50))
    expect(at('단가에 부가세 포함여부')).toBe('1')
    expect(at('C/T 수량')).toBe('1,200')
    expect(at('MOQ')).toBe('2,400.00')
    expect(at('개발담당자코드')).toBe('10000001')
    expect(at('품목분류3Cd')).toBe('01200003')
    expect(at('규격(바코드번호)')).toBe(ean13('123456700042'))
    expect(warnings).toEqual([expect.stringContaining('김담당')])
  })
  it('여러 줄은 CRLF 로, 품목분류를 모르면 알려 준다', () => {
    const { text, warnings } = erpText([req(), req({ prefix: '99999', serial: '00043' })], settings)
    expect(text.split('\r\n').length).toBe(3)
    expect(warnings.some((w) => w.includes('99999') && w.includes('품목분류'))).toBe(true)
    // 승인 전(번호 없음)은 빼고, 담당자 사번을 모르는 의뢰자 화면에서도 깨지지 않는다
    expect(erpText([req({ serial: '', state: 'requested' })], settings).text).toBe('\r\n')
    expect(erpRow(req(), { classes: {} }).warnings.length).toBe(3)
    // 모르는 앞자리: 품목분류1에 품번 맨 앞 숫자
    const bare = erpRow(req({ prefix: '65070' }), { classes: {} }).cells
    expect(bare[ERP_COLS.indexOf('품목분류1')]).toBe('6')
    expect(bare[ERP_COLS.indexOf('품목분류2')]).toBe('')
  })
  it('바코드 검사 숫자', () => {
    expect(ean13('400638133393')).toBe('4006381333931')
    expect(ean13('12')).toBe('')
  })
})

describe('기타', () => {
  it('출고가 자동 계산, 찾기, 입력 부분 복사', () => {
    expect(calcOutPrice(1200, 65)).toBe(780)
    expect(calcOutPrice(null, 65)).toBeNull()
    expect(matches(req(), '00042')).toBe(true)
    expect(matches(req(), '시험')).toBe(true)
    expect(matches(req(), '없는말')).toBe(false)
    const i = inputOf(req())
    expect('serial' in i).toBe(false)
    expect(i.name).toBe('시험 노트')
  })
})

describe('품목단가등록', () => {
  it('품번 앞-뒤, 규격은 8801237 + 일련번호 + 검사 숫자(기본), 단가는 의뢰 내용', async () => {
    const { priceRow, priceText, PRICE_COLS, barcodeOf, defaultPriceOptions } = await import('./logic')
    const o = defaultPriceOptions('2026-12-04')
    const cells = priceRow(req({ serial: '22890', prefix: '10400' }), { barcodePrefix: '' }, o)
    expect(cells.length).toBe(PRICE_COLS.length)
    expect(cells).toEqual(['시험 노트', '10400-22890', '8801237228906', 'EA', '2026-12-04', 'KRW', '9999-12-31', '1,000.00', '50.00', '500.00', '48.00'])
    expect(barcodeOf(req({ serial: '', state: 'requested' }), {})).toBe('')
    expect(priceText([req(), req({ serial: '', state: 'requested' })], {}, o).split('\r\n').filter(Boolean).length).toBe(1)
    // ERP 복사본처럼 맨 앞 행 번호 자리(빈 칸) + 11칸
    const line = priceText([req({ serial: '22890', prefix: '10400' })], {}, o).split('\r\n')[0].split('\t')
    expect(line[0]).toBe('')
    expect(line.slice(1)).toEqual(cells)
  })

  it('나의 ERP 환경: 기본 배치면 지금과 똑같고, 등록일을 맨 끝에 둔 화면은 등록일 칸만 맨 끝으로', () => {
    const base = erpRow(req(), settings).cells
    expect(erpRow(req(), settings, { code: [...BASE_CODE_VISIBLE] }).cells).toEqual(base)
    expect(codeOrder(BASE_CODE_VISIBLE)).toEqual(ERP_COLS.map((_, i) => i))
    const moved = erpRow(req(), settings, { code: [...BASE_CODE_VISIBLE, '등록일'] }).cells
    const at = ERP_COLS.indexOf('등록일')
    expect(moved.slice(0, at)).toEqual(base.slice(0, at))
    expect(moved.slice(at, base.length - 1)).toEqual(base.slice(at + 1))
    expect(moved[ERP_COLS.indexOf('개발담당자') - 1]).toBe(base[ERP_COLS.indexOf('개발담당자')])
    expect(moved.at(-1)).toBe('')
  })

  it('나의 ERP 환경: 보이는 칸 순서를 바꾸면 숨은 칸은 앞 칸에 붙어 함께, 모르는 칸은 빈 칸', () => {
    const cols: string[] = [...BASE_CODE_VISIBLE].filter((c) => c !== '영문명')
    cols.splice(2, 0, '영문명', '없는칸')
    const o = codeOrder(cols)
    const idx = (n: string) => ERP_COLS.indexOf(n as (typeof ERP_COLS)[number])
    expect(o.indexOf(idx('영문명'))).toBeLessThan(o.indexOf(idx('품번')))
    expect(o[o.indexOf(idx('영문명')) + 1]).toBe(null)
    expect(new Set(o.filter((i) => i != null)).size).toBe(ERP_COLS.length)
  })

  it('나의 ERP 환경: 품목단가 칸 순서', () => {
    expect(priceOrder(['품번', '품명', '모름'])).toEqual([1, 0, null, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    const r = req()
    const line = priceText([r], settings, { start: '2027-01-01', end: '9999-12-31', currency: 'KRW', unit: 'EA' }, { price: ['품번', '품명'] }).split('\t')
    expect(line[0]).toBe('')
    expect(line[2]).toBe(r.name)
  })

  it('엑셀 머리글 읽기', () => {
    const code = layoutFromRows([['제품&상품일괄입력*'], ['選', '관리사업장', '품번', '품명', '등록일', '', '']])
    expect(code).toEqual({ kind: 'code', cols: ['選', '관리사업장', '품번', '품명', '등록일'] })
    expect(layoutFromRows([['', '품명', '품번', '적용시작일']])).toEqual({ kind: 'price', cols: ['품명', '품번', '적용시작일'] })
    expect('error' in layoutFromRows([['a', 'b']])).toBe(true)
  })

  it('상품 일련번호: 알파벳 1 + 숫자 4, O9999 다음은 P0000', () => {
    expect(goodsValue('O2960')).toBe(14 * 10000 + 2960)
    expect(goodsText(goodsValue('O2960') + 1)).toBe('O2961')
    expect(goodsText(goodsValue('O9999') + 1)).toBe('P0000')
    expect(goodsText(goodsValue('Z9999') + 1)).toBe(null)
    expect(goodsValue('12345')).toBe(-1)
  })

  it('상품은 바코드를 자동으로 만들지 않고, 직접 적어야 등록요청된다', () => {
    expect(barcodeOf(req({ asset: GOODS, serial: 'O2961' }), settings)).toBe('')
    expect(barcodeOf(req({ asset: GOODS, serial: 'O2961', erp: { ...req().erp, barcode: '8800000000001' } }), settings)).toBe('8800000000001')
    expect(barcodeOf(req({ asset: '2' }), settings)).toMatch(/^\d{13}$/)
    expect(erpRow(req({ asset: GOODS, serial: 'O2961' }), settings).warnings.join(' ')).toContain('상품인데')
    const input = inputOf(req({ asset: GOODS }))
    expect(cleanRequest(input).error).toContain('규격(바코드번호)')
    expect(cleanRequest({ ...input, erp: { ...input.erp, barcode: '8800000000001' } }).error).toBeUndefined()
  })
})
