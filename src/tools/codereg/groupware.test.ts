import { describe, expect, it } from 'vitest'
import { blankRequest } from './logic'
import { fillFrom, gradeOf, parseGroupwareText, toRate } from './groupware'

// 모두 가짜 값(실제 제품·직원 아님)
describe('읽은 글자 → 의뢰서 입력값', () => {
  it('타이핑한 것과 같은 값으로 채운다', () => {
    const r = fillFrom({
      oldCode: '12345',
      memo: '1000 테스트 노트(대형)ver.3 제작',
      name: '1000 테스트 노트(대형)ver.3',
      ct: '40',
      ib: '8',
      price: '1,000',
      outRate1: '45.5%',
      outPrice1: '455',
      realRate2: '45.296',
      production: '해외생산',
      origin: '베트남',
      usage: '할인점',
      asset: '제품',
      grade: 'B-테스트등급',
      prodManager: '김가나',
      salesManager: '이다라 대리',
      devManager: '박마바',
      partNo: '12345-99999',
    })
    expect(r.input).toMatchObject({
      prefix: '12345',
      oldCode: '12345',
      memo: '1000 테스트 노트(대형)ver.3 제작',
      name: '1000 테스트 노트(대형)ver.3',
      ct: 40,
      ib: 8,
      price: 1000,
      outRate1: 45.5,
      outPrice1: 455,
      realRate2: 45.2,
      production: '해외생산',
      origin: 'VN',
      usage: 'S4400003',
      asset: '2',
      grade: '2',
      prodManager: '김가나',
      salesManager: '이다라',
      devManager: '박마바',
    })
    expect(r.missed).toEqual([])
    expect(r.partNo).toBe('12345-99999')
  })
  it('못 읽은 필수 칸을 알려 주고, 읽지 못한 칸은 원래 값을 둔다', () => {
    const base = { ...blankRequest(), ct: 7 }
    const r = fillFrom({ name: '시험 상품', asset: '상품', production: '국내생산' }, base)
    expect(r.input).toMatchObject({ name: '시험 상품', asset: '1', ct: 7, production: '국내생산', origin: 'KR' })
    expect(r.missed).toContain('품번 앞 5자리')
    expect(r.missed).toContain('소비자가')
  })
  it('비율·등급 읽기', () => {
    expect(toRate('37.5%')).toBe(37.5)
    expect(toRate('37.596')).toBe(37.5)
    expect(toRate('30')).toBe(30)
    expect(gradeOf('E-테스트')).toBe('5')
    expect(gradeOf('선택안함')).toBe('-')
    expect(gradeOf('')).toBe('')
  })
})

describe('그룹웨어 텍스트 붙여넣기', () => {
  // 그룹웨어에서 ‘등록자’부터 ‘대량등록’까지 복사한 모양(가짜 값). 값이 빈 칸은 다음 줄이 바로 제목
  const TEXT = [
    '등록자', '김가나 디자이너', '등록일', '2026-12-01(화) 10:20', '변경자', '최사아 책임',
    '기존제품코드', '12345', '제품코드 내용', '테스트 노트ver.3 제작', '제품명', '1000 테스트 노트ver.3',
    'C/T', '40', '소비자가', '1000', '출고가(1)', '455', '제품생산구분', '해외생산', 'I/B', '8',
    '플라스틱무게(g)', '출고율(1)', '45.5%', '실출고율(2)', '45.5%', '원산지구분', '베트남', 'MOQ', '물류바코드',
    '용도', '할인점', '자산구분', '제품', '등급', 'B-테스트', '생산담당자', '김가나', '영업담당자', '이다라', '개발담당자', '박마바',
    '품번', '12345-99999', '대량등록',
  ].join('\r\n')
  it('제목 다음 줄을 값으로, 값이 없는 칸은 비워 두고 그대로 채운다', () => {
    const read = parseGroupwareText(TEXT)
    expect(read.plasticG).toBeUndefined()
    expect(read.moq).toBeUndefined()
    expect(read.logiBarcode).toBeUndefined()
    const r = fillFrom(read)
    expect(r.input).toMatchObject({
      prefix: '12345', oldCode: '12345', memo: '테스트 노트ver.3 제작', name: '1000 테스트 노트ver.3',
      ct: 40, ib: 8, plasticG: null, price: 1000, outRate1: 45.5, outPrice1: 455, realRate2: 45.5,
      production: '해외생산', origin: 'VN', moq: null, usage: 'S4400003', asset: '2', grade: '2',
      prodManager: '김가나', salesManager: '이다라', devManager: '박마바',
    })
    expect(r.missed).toEqual([])
  })
  it('표에서 복사한 ‘제목<Tab>값’ 모양과 앞뒤 공백도 받는다', () => {
    expect(parseGroupwareText('제품명\t 1000 테스트 노트 \nC/T\t40\n소비자가\t1,000\n')).toEqual({ name: '1000 테스트 노트', ct: '40', price: '1,000' })
  })
  it('그룹웨어 글이 아니면 빈 결과', () => {
    expect(parseGroupwareText('아무 글\n1234')).toEqual({})
  })
})
