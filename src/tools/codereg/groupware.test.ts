import { describe, expect, it } from 'vitest'
import { blankRequest } from './logic'
import { fillFrom, findLabels, parseGroupwareText, gradeOf, labelScore, mergeLatin, splitLine, toRate, valueArea, valueSegs, type Seg, type Sym } from './groupware'
import { readGroupware, type OcrEngine } from './gwOcr'

// 모두 가짜 값(실제 제품·직원 아님)
const seg = (text: string, x0: number, y0: number, ink: Seg['ink'], w = text.length * 20): Seg => ({ text, x0, y0, x1: x0 + w, y1: y0 + 20, ink })

describe('그룹웨어 캡처 → 칸 찾기', () => {
  it('비슷한 글자도 제목으로 알아보되, 비슷한 다른 제목과 헷갈리지 않는다', () => {
    expect(labelScore('플 라 스 틱 무게)', '플라스틱무게(g)')).toBeLessThan(0.3)
    expect(labelScore('실 출 고 율 (2)', '실출고율(2)')).toBe(0)
    const f = findLabels([seg('출 고 율 (1)', 800, 0, 'label'), seg('출 고 가 (1)', 0, 0, 'label'), seg('실 출 고 율 (2)', 800, 100, 'label')])
    expect(f.map((x) => [x.def.label, x.box.x0, x.box.y0])).toEqual(
      expect.arrayContaining([
        ['출고율(1)', 800, 0],
        ['출고가(1)', 0, 0],
        ['실출고율(2)', 800, 100],
      ]),
    )
  })
  it('짧은 제목(C/T·I/B·등급)은 글자가 엉망이어도 주변 제목 위치로 찾는다', () => {
    const segs = [seg('제품명', 0, 0, 'label'), seg('cr', 0, 100, 'label'), seg('18', 800, 100, 'label'), seg('소비자가', 0, 300, 'label'), seg('플라스틱무게(g)', 800, 200, 'label'), seg('용도', 0, 500, 'label'), seg('자산구분', 500, 500, 'label'), seg('드 근', 1000, 500, 'label')]
    const f = Object.fromEntries(findLabels(segs).map((x) => [x.def.label, [x.box.x0, x.box.y0]]))
    expect(f['C/T']).toEqual([0, 100])
    expect(f['I/B']).toEqual([800, 100])
    expect(f['등급']).toEqual([1000, 500])
  })
  it('값 자리: 제목 아래 · 오른쪽 이웃 제목 앞까지, 검정 글자 맨 윗줄만', () => {
    const segs = [seg('용도', 0, 0, 'label'), seg('자산구분', 500, 0, 'label'), seg('대리점', 0, 40, 'value'), seg('제품', 500, 40, 'value'), seg('생산담당자', 0, 100, 'label')]
    const found = findLabels(segs)
    const usage = found.find((x) => x.def.label === '용도')!
    const area = valueArea(usage, found, 2000)
    expect(area.x1).toBeLessThan(500)
    expect(area.y1).toBeLessThanOrEqual(100)
    expect(valueSegs(area, segs).map((s) => s.text)).toEqual(['대리점'])
  })
  it('한 줄의 낱말은 간격이 큰 곳에서 나눈다', () => {
    const w = (text: string, x0: number) => ({ text, x0, x1: x0 + 40, y0: 0, y1: 20 })
    expect(splitLine([w('소비', 0), w('자가', 45), w('출고율(1)', 800)]).map((p) => p.map((x) => x.text).join(''))).toEqual(['소비자가', '출고율(1)'])
  })
})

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

describe('한글 사이 영문 고치기', () => {
  // 글자 하나 = 폭 20
  const syms = (s: string, x = 0): Sym[] => [...s].map((ch, i) => ({ text: ch, x0: x + i * 20, x1: x + i * 20 + 18 }))
  it("한국어가 ‘/아.2’로 읽은 ‘ver.2’를 영어 결과로 바꾸고, 띄어쓰기·괄호는 한국어 쪽을 따른다", () => {
    const kor = [syms('노트'), syms('(대'), syms('형'), syms(')/'), syms('아'), syms('.2')].map((w, i) => w.map((s) => ({ ...s, x0: s.x0 + i * 40, x1: s.x1 + i * 40 })))
    // 줄 위치를 실제처럼 이어 붙인다
    let x = 0
    const flat = kor.map((w) => w.map((s) => ({ ...s, x0: x, x1: (x += 20) - 2 })))
    const pos = flat.flat()
    const at = (k: number) => pos[k]
    const eng: Sym[] = [
      { text: 'x', x0: at(0).x0, x1: at(0).x1 },
      { text: ')', x0: at(5).x0, x1: at(5).x1 },
      { text: 'v', x0: at(6).x0, x1: at(6).x1 },
      { text: 'e', x0: at(7).x0, x1: at(7).x1 },
      { text: 'r', x0: at(7).x0 + 9, x1: at(7).x1 },
      { text: '.', x0: at(8).x0, x1: at(8).x1 },
      { text: '2', x0: at(9).x0, x1: at(9).x1 },
    ]
    expect(mergeLatin('노트(대형)/아.2', flat, eng)).toBe('노트(대형)ver.2')
  })
  it('숫자만 있거나 영어 쪽이 알파벳 한 글자뿐이면 그대로 둔다', () => {
    const kor = [syms('1000'), syms('노트(', 100)]
    const eng: Sym[] = [{ text: '1000', x0: 0, x1: 78 }, { text: 'j(', x0: 140, x1: 175 }]
    expect(mergeLatin('1000 노트(', kor, eng)).toBe('1000 노트(')
  })
})

describe('캡처 읽기 흐름(가짜 그림·가짜 인식기)', () => {
  // 가짜 캔버스: 글자 자리는 정해진 색, 나머지는 흰색
  type Paint = { box: [number, number, number, number]; rgb: [number, number, number] }
  const paints: Paint[] = []
  const pixel = (x: number, y: number) => paints.find((p) => x >= p.box[0] && x < p.box[2] && y >= p.box[1] && y < p.box[3])?.rgb ?? [255, 255, 255]
  const make = (w: number, h: number) => {
    const c = {
      width: w,
      height: h,
      getContext: () => ({
        fillRect() {},
        drawImage() {},
        putImageData() {},
        set fillStyle(_: string) {},
        set imageSmoothingQuality(_: string) {},
        getImageData(x: number, y: number, gw: number, gh: number) {
          const data = new Uint8ClampedArray(gw * gh * 4)
          for (let j = 0; j < gh; j++)
            for (let i = 0; i < gw; i++) {
              const [r, g, b] = pixel(x + i, y + j)
              data.set([r, g, b, 255], (j * gw + i) * 4)
            }
          return { data }
        },
      }),
    }
    return c as unknown as HTMLCanvasElement
  }
  it('제목(회색·빨강)과 값(검정)을 색으로 나누고 칸마다 다시 읽는다', async () => {
    const words = [
      { text: '제품명', box: [0, 0, 60, 20], rgb: [230, 70, 60] },
      { text: '시험노트', box: [0, 40, 80, 60], rgb: [30, 30, 30] },
      { text: '소비자가', box: [0, 100, 80, 120], rgb: [230, 70, 60] },
      { text: '1500', box: [0, 140, 40, 160], rgb: [30, 30, 30] },
      { text: 'MOQ', box: [0, 200, 30, 220], rgb: [136, 136, 136] },
      { text: '품번', box: [0, 300, 40, 320], rgb: [80, 130, 240] },
      { text: '54321-00001', box: [0, 340, 110, 360], rgb: [30, 30, 30] },
    ] as const
    paints.push(...words.map((w) => ({ box: [...w.box] as Paint['box'], rgb: [...w.rgb] as Paint['rgb'] })))
    const asked: string[] = []
    const engine: OcrEngine = {
      page: async () => words.map((w) => [{ text: w.text, x0: w.box[0], y0: w.box[1], x1: w.box[2], y1: w.box[3] }]),
      // 다시 읽기는 비워 두어 전체 읽기 결과를 쓰게 한다
      line: async (_c, kind) => (asked.push(kind), { text: '' }),
    }
    const { read } = await readGroupware({ width: 3300, height: 400 } as unknown as HTMLCanvasElement, engine, make)
    expect(read).toEqual({ name: '시험노트', price: '1500', partNo: '54321-00001' })
    // MOQ 는 값이 없어(검정 글자 없음) 다시 읽지 않는다
    expect(asked.length).toBe(3 * 3)
    expect(fillFrom(read).input).toMatchObject({ prefix: '54321', name: '시험노트', price: 1500 })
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
