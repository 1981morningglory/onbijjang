// 그룹웨어 이미지등록의뢰 — 그룹웨어 의뢰 화면 캡처에서 읽은 글자(낱말 + 위치 + 글자색)를 의뢰서 입력값으로 바꾼다(순수 함수).
// 화면 모양: 제목(회색·빨강·파랑 글자) 바로 아래 줄에 값(검정 글자). 여러 칸이 한 줄에 나란히 있을 수 있다.
import { blankRequest, NO_GRADE, OPTIONS, type CodeRequestInput } from './logic'

export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}
export interface Word extends Box {
  text: string
}
/** 한 줄 안에서 붙어 있는 낱말 묶음. ink: 'label'(회색·색 글자) | 'value'(검정 글자) */
export interface Seg extends Box {
  text: string
  ink: 'label' | 'value'
}

export type FieldKey =
  | 'oldCode'
  | 'memo'
  | 'name'
  | 'ct'
  | 'ib'
  | 'plasticG'
  | 'price'
  | 'outRate1'
  | 'outPrice1'
  | 'realRate2'
  | 'production'
  | 'origin'
  | 'moq'
  | 'logiBarcode'
  | 'usage'
  | 'asset'
  | 'grade'
  | 'prodManager'
  | 'salesManager'
  | 'devManager'
  | 'partNo'
/** 값 칸을 다시 읽을 때의 글자 종류 */
export type ReadKind = 'text' | 'digits' | 'grade'

export interface FieldDef {
  key: FieldKey | null
  label: string
  read: ReadKind
}
/** 그룹웨어 화면의 제목들. key 가 null 인 것은 칸 경계를 잡는 데만 쓴다 */
export const GW_FIELDS: FieldDef[] = [
  { key: null, label: '등록자', read: 'text' },
  { key: null, label: '등록일', read: 'text' },
  { key: null, label: '변경자', read: 'text' },
  { key: 'oldCode', label: '기존제품코드', read: 'text' },
  { key: 'memo', label: '제품코드내용', read: 'text' },
  { key: 'name', label: '제품명', read: 'text' },
  { key: 'ct', label: 'C/T', read: 'digits' },
  { key: 'ib', label: 'I/B', read: 'digits' },
  { key: 'plasticG', label: '플라스틱무게(g)', read: 'digits' },
  { key: 'price', label: '소비자가', read: 'digits' },
  { key: 'outRate1', label: '출고율(1)', read: 'digits' },
  { key: 'outPrice1', label: '출고가(1)', read: 'digits' },
  { key: 'realRate2', label: '실출고율(2)', read: 'digits' },
  { key: 'production', label: '제품생산구분', read: 'text' },
  { key: 'origin', label: '원산지구분', read: 'text' },
  { key: 'moq', label: 'MOQ', read: 'digits' },
  { key: 'logiBarcode', label: '물류바코드', read: 'digits' },
  { key: 'usage', label: '용도', read: 'text' },
  { key: 'asset', label: '자산구분', read: 'text' },
  { key: 'grade', label: '등급', read: 'grade' },
  { key: 'prodManager', label: '생산담당자', read: 'text' },
  { key: 'salesManager', label: '영업담당자', read: 'text' },
  { key: 'devManager', label: '개발담당자', read: 'text' },
  { key: 'partNo', label: '품번', read: 'text' },
  { key: null, label: '대량등록', read: 'text' },
]

const norm = (s: string) =>
  s
    .replace(/\s+/g, '')
    .toUpperCase()
    .replace(/[|lI1]/g, 'I')
    .replace(/[0OoQ]/g, 'O')
    .replace(/[\\/]/g, '/')

function dist(a: string, b: string) {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]
    d[0] = i
    for (let j = 1; j <= b.length; j++) {
      const t = d[j]
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = t
    }
  }
  return d[b.length]
}
/** 0(같음) ~ 1(전혀 다름) */
export function labelScore(text: string, label: string) {
  const a = norm(text)
  const b = norm(label)
  if (!a) return 1
  const full = dist(a, b) / Math.max(a.length, b.length)
  // 괄호 앞부분만으로도 비교(‘플라스틱무게(9)’ ↔ ‘플라스틱무게(g)’)
  const core = b.replace(/\(.*\)$/, '')
  const part = core !== b && a.startsWith(core) ? 0.1 : 1
  return Math.min(full, part)
}

/** 한 줄의 낱말을 간격이 큰 곳에서 끊어 묶음으로 */
export function splitLine(words: Word[]): Word[][] {
  const ws = [...words].sort((a, b) => a.x0 - b.x0)
  const out: Word[][] = []
  for (const w of ws) {
    const cur = out.at(-1)
    const last = cur?.at(-1)
    const h = Math.max(8, w.y1 - w.y0, last ? last.y1 - last.y0 : 0)
    if (cur && last && w.x0 - last.x1 < h * 2.2) cur.push(w)
    else out.push([w])
  }
  return out
}
export const union = (bs: Box[]): Box => ({ x0: Math.min(...bs.map((b) => b.x0)), y0: Math.min(...bs.map((b) => b.y0)), x1: Math.max(...bs.map((b) => b.x1)), y1: Math.max(...bs.map((b) => b.y1)) })

export interface Found {
  def: FieldDef
  box: Box
}
/** 제목(색 글자) 묶음을 제목 목록과 짝짓는다. 한 제목은 한 번만, 가장 비슷한 것부터 */
export function findLabels(segs: Seg[]): Found[] {
  const pairs: { s: number; f: number; score: number }[] = []
  segs.forEach((seg, s) => {
    if (seg.ink !== 'label') return
    GW_FIELDS.forEach((def, f) => {
      const score = labelScore(seg.text, def.label)
      if (score <= 0.5) pairs.push({ s, f, score })
    })
  })
  pairs.sort((a, b) => a.score - b.score)
  const usedS = new Set<number>()
  const usedF = new Set<number>()
  const out: Found[] = []
  for (const p of pairs) {
    if (usedS.has(p.s) || usedF.has(p.f)) continue
    usedS.add(p.s)
    usedF.add(p.f)
    out.push({ def: GW_FIELDS[p.f], box: segs[p.s] })
  }
  // 짧은 제목(C/T, I/B, 등급)은 글자로 알아보기 어려워 주변 제목 위치로 찾는다
  const has = (label: string) => out.find((o) => o.def.label === label)
  const free = segs.filter((sg, i) => sg.ink === 'label' && !usedS.has(i))
  const take = (label: string, pick: (s: Seg, h: number) => boolean, order: (a: Seg, b: Seg) => number) => {
    if (has(label)) return
    const c = free.filter((sg) => pick(sg, Math.max(8, sg.y1 - sg.y0))).sort(order)[0]
    if (!c) return
    free.splice(free.indexOf(c), 1)
    out.push({ def: GW_FIELDS.find((f) => f.label === label)!, box: c })
  }
  for (const [label, under] of POS_BELOW) {
    const a = has(under)
    if (!a) continue
    const ah = Math.max(8, a.box.y1 - a.box.y0)
    // 같은 줄(왼쪽 끝이 같음)에서 그 제목 바로 위, 사이에 다른 제목이 없는 것
    take(
      label,
      (sg) => Math.abs(sg.x0 - a.box.x0) < ah * 1.5 && sg.y1 <= a.box.y0 && !out.some((o) => Math.abs(o.box.x0 - a.box.x0) < ah * 1.5 && o.box.y0 > sg.y1 && o.box.y1 < a.box.y0),
      (x, y) => y.y0 - x.y0,
    )
  }
  for (const [label, left] of POS_RIGHT) {
    const a = has(left)
    if (!a) continue
    const ah = Math.max(8, a.box.y1 - a.box.y0)
    take(label, (sg) => Math.abs(sg.y0 - a.box.y0) < ah && sg.x0 > a.box.x1, (x, y) => x.x0 - y.x0 || x.y0 - y.y0)
  }
  return out
}
/** [제목, 바로 아래 제목] — 그룹웨어 화면 배치 */
const POS_BELOW: [string, string][] = [
  ['C/T', '소비자가'],
  ['I/B', '플라스틱무게(g)'],
]
/** [제목, 같은 줄 왼쪽 제목] */
const POS_RIGHT: [string, string][] = [['등급', '자산구분']]

/** 제목마다 값이 있을 자리(제목 아래, 오른쪽 이웃 제목 앞까지, 아래 제목 위까지) */
export function valueArea(label: Found, all: Found[], width: number): Box {
  const b = label.box
  const own = Math.max(8, b.y1 - b.y0)
  // 제목이 반만 읽힌 경우가 있어 같은 줄 제목 중 가장 큰 높이를 쓴다
  const h = Math.max(own, ...all.filter((o) => Math.abs(o.box.y0 - b.y0) < own * 1.5).map((o) => o.box.y1 - o.box.y0))
  const sameRow = all.filter((o) => o !== label && Math.abs(o.box.y0 - b.y0) < h && o.box.x0 > b.x0)
  const right = sameRow.length ? Math.min(...sameRow.map((o) => o.box.x0)) - h * 0.5 : width
  const below = all.filter((o) => o.box.y0 > b.y1 + h * 0.5 && o.box.x0 < right && o.box.x1 > b.x0 - h)
  const bottom = below.length ? Math.min(...below.map((o) => o.box.y0)) : b.y1 + h * 4
  return { x0: Math.max(0, b.x0 - h * 0.5), y0: b.y1 + h * 0.2, x1: right, y1: Math.min(bottom, b.y1 + h * 4) }
}

const inside = (s: Box, a: Box) => {
  const cx = (s.x0 + s.x1) / 2
  const cy = (s.y0 + s.y1) / 2
  return cx >= a.x0 && cx <= a.x1 && cy >= a.y0 && cy <= a.y1
}
/** 값 자리 안의 검정 글자 묶음 중 맨 윗줄(값은 한 줄) */
export function valueSegs(area: Box, segs: Seg[]): Seg[] {
  const inA = segs.filter((s) => s.ink === 'value' && inside(s, area)).sort((a, b) => a.y0 - b.y0)
  if (!inA.length) return []
  const top = inA[0]
  const h = Math.max(8, top.y1 - top.y0)
  return inA.filter((s) => Math.abs(s.y0 - top.y0) < h * 0.7).sort((a, b) => a.x0 - b.x0)
}

// ── 읽은 글자 → 입력값 ──
const digits = (s: string) => s.replace(/[Oo]/g, '0').replace(/[lI|]/g, '1').replace(/[^\d.]/g, '')
export function toNum(s: string): number | null {
  const m = digits(s.replace(/,/g, '')).match(/\d+(\.\d+)?/)
  return m ? Number(m[0]) : null
}
/** 비율(37.5%). ‘%’를 ‘96’으로 읽은 경우(37.596)도 바로잡는다 */
export function toRate(s: string): number | null {
  const m = s.replace(/,/g, '.').match(/(\d+(?:\.\d+)?)\s*%/)
  if (m) return Number(m[1])
  const t = digits(s)
  const n = toNum(t)
  if (n !== null && n <= 100 && !/96$/.test(t)) return n
  const cut = t.replace(/9?6$/, '')
  const k = toNum(cut)
  return k !== null && k <= 100 ? k : n !== null && n <= 100 ? n : null
}
const pickOpt = (list: readonly (readonly [string, string])[], s: string) => {
  const t = s.replace(/\s+/g, '')
  if (!t) return ''
  const hit = list.find(([label]) => t.includes(label)) ?? list.find(([label]) => label.includes(t))
  if (hit) return hit[1]
  let best = ''
  let score = 0.5
  for (const [label, code] of list) {
    const d = dist(t, label) / Math.max(t.length, label.length)
    if (d < score) {
      score = d
      best = code
    }
  }
  return best
}
export function gradeOf(s: string) {
  const t = s.replace(/\s+/g, '')
  if (!t) return ''
  if (/선택안함|^-$/.test(t)) return NO_GRADE
  // 알파벳과 모양이 비슷한 숫자(8→B, 0→D, 5→S, 1→I)
  const c = ({ '8': 'B', '0': 'D', '5': 'S', '1': 'I' } as Record<string, string>)[t[0]] ?? t[0].toUpperCase()
  return OPTIONS.grade.find(([label]) => label === c)?.[1] ?? ''
}

export interface FillResult {
  input: CodeRequestInput
  /** 채운 칸의 화면 이름 */
  filled: string[]
  /** 제목은 찾았는데 값을 못 읽었거나, 못 찾은 필수 칸 */
  missed: string[]
  /** 그룹웨어 품번(이미 일련번호가 붙어 있던 경우 참고용) */
  partNo: string
}
const NAME: Record<FieldKey, string> = Object.fromEntries(GW_FIELDS.filter((f) => f.key).map((f) => [f.key, f.label])) as Record<FieldKey, string>
const REQUIRED: FieldKey[] = ['name', 'ct', 'price', 'outRate1', 'outPrice1', 'realRate2', 'production', 'origin', 'usage', 'asset', 'grade']

/** 칸별로 읽은 글자 → 의뢰서 입력값. base 는 지금 화면의 입력값(빈 칸만 채우지 않고 읽은 칸은 덮어쓴다) */
export function fillFrom(read: Partial<Record<FieldKey, string>>, base: CodeRequestInput = blankRequest()): FillResult {
  const f: CodeRequestInput = { ...base, erp: { ...base.erp } }
  const filled: string[] = []
  const missed: string[] = []
  const text = (s: string) => s.replace(/\s+/g, ' ').trim()
  const nameOnly = (s: string) => text(s).split(' ')[0].replace(/[^가-힣A-Za-z]/g, '')
  const put = <K extends keyof CodeRequestInput>(key: FieldKey, k: K, v: CodeRequestInput[K] | '' | null) => {
    if (v === '' || v === null || v === undefined) return
    f[k] = v as CodeRequestInput[K]
    filled.push(NAME[key])
  }
  const r = (k: FieldKey) => read[k] ?? ''
  put('name', 'name', text(r('name')))
  put('oldCode', 'oldCode', text(r('oldCode')))
  put('memo', 'memo', text(r('memo')))
  put('ct', 'ct', toNum(r('ct')))
  put('ib', 'ib', toNum(r('ib')))
  put('plasticG', 'plasticG', toNum(r('plasticG')))
  put('price', 'price', toNum(r('price')))
  put('outRate1', 'outRate1', toRate(r('outRate1')))
  put('outPrice1', 'outPrice1', toNum(r('outPrice1')))
  put('realRate2', 'realRate2', toRate(r('realRate2')))
  put('moq', 'moq', toNum(r('moq')))
  put('logiBarcode', 'logiBarcode', digits(r('logiBarcode')).replace(/\./g, ''))
  put('production', 'production', pickOpt(OPTIONS.production, r('production')) || (/해외/.test(r('production')) ? '해외생산' : /국내/.test(r('production')) ? '국내생산' : ''))
  put('origin', 'origin', pickOpt(OPTIONS.origin, r('origin')))
  put('usage', 'usage', pickOpt(OPTIONS.usage, r('usage')))
  put('asset', 'asset', pickOpt(OPTIONS.asset, r('asset')))
  put('grade', 'grade', gradeOf(r('grade')))
  put('prodManager', 'prodManager', nameOnly(r('prodManager')))
  put('salesManager', 'salesManager', nameOnly(r('salesManager')))
  put('devManager', 'devManager', nameOnly(r('devManager')))
  // 품번 앞 5자리: 그룹웨어 품번 → 없으면 기존제품코드가 숫자 5자리일 때
  const partNo = text(r('partNo')).replace(/\s/g, '')
  const pre = digits(partNo).match(/^\d{5}/)?.[0] ?? (/^\d{5}$/.test(f.oldCode) ? f.oldCode : '')
  if (pre) {
    f.prefix = pre
    filled.push('품번 앞 5자리')
  }
  if (f.production === '국내생산' && !f.origin) f.origin = 'KR'
  for (const k of REQUIRED) if (!filled.includes(NAME[k])) missed.push(NAME[k])
  if (!pre) missed.unshift('품번 앞 5자리')
  return { input: f, filled, missed, partNo }
}

// ── 한글 사이의 영문 고치기 ──
// 한국어 인식은 ‘ver.2’ 같은 영문 소문자를 ‘/6.2’ 처럼 잘못 읽는다. 같은 칸을 영어로도 읽어,
// 한글이 아닌 구간에서 영어 쪽이 알파벳을 읽었으면 그 구간만 영어 결과로 바꾼다.
export interface Sym {
  text: string
  x0: number
  x1: number
}
const HANGUL = /[\u3131-\u318e\uac00-\ud7a3]/
export function mergeLatin(korText: string, korWords: Sym[][], eng: Sym[]): string {
  const all = korWords.flat()
  const widths = all.map((s) => s.x1 - s.x0).sort((a, b) => a - b)
  const cw = Math.max(4, widths[Math.floor(widths.length / 2)] ?? 4)
  const fixes: [string, string][] = []
  // 한국어 인식은 글자마다 낱말을 끊기도 해서 낱말 경계와 상관없이 한 줄로 본다
  const word = all
  // 영문 사이에 끼어 잘못 읽힌 한글 한 글자(‘ver.2’ → ‘/아.2’)는 영문 구간에 넣는다. 괄호 속 한 글자((소))는 그대로
  const isH = word.map((sym, k) => {
    if (!HANGUL.test(sym.text)) return false
    const p = word[k - 1]?.text ?? ''
    const n = word[k + 1]?.text ?? ''
    return !(p && n && !HANGUL.test(p) && !HANGUL.test(n) && !/[([{]$/.test(p) && !/^[)\]}]/.test(n))
  })
  let i = 0
  while (i < word.length) {
    if (isH[i]) {
      i++
      continue
    }
    let j = i
    while (j < word.length && !isH[j]) j++
    const run = word.slice(i, j)
    i = j
    const left = run[0] !== word[0] ? word[word.indexOf(run[0]) - 1].x1 : run[0].x0 - cw * 0.6
    const right = j < word.length ? word[j].x0 : run.at(-1)!.x1 + cw * 0.6
    const mine = run.map((sym) => sym.text).join('')
    // 괄호·기호 한두 개뿐인 구간은 그대로(영어 쪽이 옆 한글 조각을 알파벳으로 읽기 쉽다)
    if (/^[()[\]{}/.,\-]{1,2}$/.test(mine)) continue
    // 영문이 들어갈 만한 구간만(숫자만·기호만인 구간은 그대로)
    if (!/[^\d\s.,%\-]/.test(mine.replace(/^[)\]}]/, '')) && /^\d/.test(mine)) continue
    let theirs = eng
      .filter((sym) => {
        const c = (sym.x0 + sym.x1) / 2
        return c > left && c < right
      })
      .map((sym) => sym.text)
      .join('')
    // 한글에 붙은 괄호는 한국어 쪽이 더 정확하다
    if (/^[)\]}]/.test(mine) && theirs[0] !== mine[0]) theirs = mine[0] + theirs.replace(/^[^A-Za-z0-9]+/, '')
    // 영어 쪽이 알파벳을 두 글자 이상 읽었고 한국어 쪽엔 알파벳이 없을 때만(우연히 섞인 한 글자는 무시)
    if ((theirs.match(/[A-Za-z]/g)?.length ?? 0) >= 2 && !/[A-Za-z]/.test(mine) && !HANGUL.test(theirs)) fixes.push([mine, theirs])
  }
  // 한국어 인식의 띄어쓰기는 그대로 두고 고칠 구간만 차례로 바꾼다
  let out = ''
  let rest = korText
  for (const [mine, theirs] of fixes) {
    const m = new RegExp([...mine].map((ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*')).exec(rest)
    if (!m) continue
    out += rest.slice(0, m.index) + theirs
    rest = rest.slice(m.index + m[0].length)
  }
  return (out + rest).replace(/\s+/g, ' ').trim()
}

// ── 텍스트 붙여넣기 ──
// 그룹웨어 화면에서 ‘등록자’부터 ‘대량등록’까지 복사한 글: 제목 한 줄, 값 한 줄(값이 없으면 바로 다음 제목).
// 표에서 복사해 ‘제목<Tab>값’ 처럼 한 줄에 붙어 오는 경우도 받는다.
const labelKey = (s: string) => s.replace(/\s+/g, '').toUpperCase()
const LABEL_OF = new Map(GW_FIELDS.map((f) => [labelKey(f.label), f]))

/** 복사한 글 → 칸별 글자. 알아본 제목이 하나도 없으면 빈 객체 */
export function parseGroupwareText(text: string): Partial<Record<FieldKey, string>> {
  const read: Partial<Record<FieldKey, string>> = {}
  let cur: FieldDef | null = null
  let vals: string[] = []
  const flush = () => {
    if (cur?.key && vals.length) read[cur.key] = vals.join(' ').replace(/\s+/g, ' ').trim()
    vals = []
  }
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    for (const cell of raw.split('\t')) {
      const line = cell.trim()
      if (!line) continue
      const def = LABEL_OF.get(labelKey(line))
      if (def) {
        flush()
        cur = def
      } else if (cur) vals.push(line)
    }
  }
  flush()
  return read
}
