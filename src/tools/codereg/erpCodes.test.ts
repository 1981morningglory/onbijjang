import { describe, expect, it } from 'vitest'
import { bareName, classOf, erpGaps, parseErpRows, personOf } from './erpCodes'
import { BASE_CODE_VISIBLE, blankRequest, ERP_COLS, erpRow, erpText, type CodeRequest } from './logic'

// 시험용 가짜 값(실제 회사 자료 아님)
const req = (over: Partial<CodeRequest> = {}): CodeRequest => ({
  ...blankRequest(), prefix: '12345', name: '시험 노트', ct: 10, price: 1000, asset: '2', devManager: '김가나', salesManager: '이다라', prodManager: '박마바',
  id: 'a'.repeat(16), docNo: '', serial: '00042', state: 'done', createdAt: '', updatedAt: '', createdBy: { id: 'u', name: '김가나' }, updatedBy: { id: 'u', name: '김가나' }, ...over,
})
const full = {
  people: { 김가나: '10000001', 이다라: '10000002', 박마바: '10000003' },
  classes: { 12345: { codes: ['01000001', '01100002', '01200003'], names: ['1', '123. 시험류', '12345. 시험'] } },
}
const at = (cells: string[], c: string) => cells[ERP_COLS.indexOf(c as never)]

describe('ERP 조회 칸 코드', () => {
  it('코드를 모르면 지워질 칸으로 알려 주고, 다 알면 없다', () => {
    expect(erpGaps([req()], { classes: {} })).toEqual({ people: ['김가나', '이다라', '박마바'], prefixes: ['12345'] })
    expect(erpGaps([req()], full)).toEqual({ people: [], prefixes: [] })
    expect(erpGaps([req({ devManager: '', salesManager: '', prodManager: '' })], full).people).toEqual([])
  })
  it('직함·띄어쓰기가 달라도 사번을 찾고, ERP 이름으로 넣는다', () => {
    expect(personOf('김가나 책임', full.people)).toEqual({ name: '김가나', id: '10000001' })
    expect(personOf('김 가나', full.people)?.id).toBe('10000001')
    expect([bareName('김가나 책임'), bareName('김 가나')]).toEqual(['김가나', '김 가나'])
    expect(personOf('최사아', full.people)).toBeNull()
    expect(personOf('constructor', full.people)).toBeNull()
    const { cells } = erpRow(req({ devManager: '김가나 책임' }), full)
    expect([at(cells, '개발담당자'), at(cells, '개발담당자코드')]).toEqual(['김가나', '10000001'])
  })
  it('처음 보는 앞자리: 분류1은 첫 숫자, 분류2는 앞 세 자리가 같은 품목에서', () => {
    expect(classOf('12399', full.classes).codes).toEqual(['01000001', '01100002', ''])
    expect(classOf('19999', full.classes).codes).toEqual(['01000001', '', ''])
    expect(classOf('29999', full.classes).codes).toEqual(['', '', ''])
    const { cells, warnings } = erpRow(req({ prefix: '19999' }), full)
    expect([at(cells, '품목분류1Cd'), at(cells, '품목분류1')]).toEqual(['01000001', '1'])
    expect(warnings.join()).toContain('품목분류2·3')
  })
  it('ERP 품목 줄에서 사번·분류 코드를 읽는다(기본·내 배치·행 번호 자리 없음)', () => {
    const want = { rows: 1, people: full.people, classes: full.classes }
    const { text } = erpText([req()], full)
    expect(parseErpRows(text)).toEqual(want)
    expect(parseErpRows(text.replace(/^\t/, ''))).toEqual(want)
    const layout = { code: ['選', '등록일', ...BASE_CODE_VISIBLE.slice(1)] }
    expect(parseErpRows(erpText([req()], full, layout).text, layout)).toEqual(want)
    expect(parseErpRows('아무 글').rows).toBe(0)
    // 코드가 빈 줄(지워지는 줄)은 배우지 않는다
    expect(parseErpRows(erpText([req()], { classes: {} }).text)).toEqual({ rows: 1, people: {}, classes: {} })
  })
})
