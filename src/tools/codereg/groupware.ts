// 그룹웨어 텍스트 붙여넣기 — 그룹웨어 의뢰 화면에서 복사한 글을 의뢰서 입력값으로 바꾼다(순수 함수).
import { blankRequest, NO_GRADE, OPTIONS, type CodeRequestInput } from './logic'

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
export interface FieldDef {
  key: FieldKey | null
  label: string
}
/** 그룹웨어 화면의 제목들. key 가 null 인 것은 칸 경계를 잡는 데만 쓴다 */
export const GW_FIELDS: FieldDef[] = [
  { key: null, label: '등록자' },
  { key: null, label: '등록일' },
  { key: null, label: '변경자' },
  { key: 'oldCode', label: '기존제품코드' },
  { key: 'memo', label: '제품코드내용' },
  { key: 'name', label: '제품명' },
  { key: 'ct', label: 'C/T' },
  { key: 'ib', label: 'I/B' },
  { key: 'plasticG', label: '플라스틱무게(g)' },
  { key: 'price', label: '소비자가' },
  { key: 'outRate1', label: '출고율(1)' },
  { key: 'outPrice1', label: '출고가(1)' },
  { key: 'realRate2', label: '실출고율(2)' },
  { key: 'production', label: '제품생산구분' },
  { key: 'origin', label: '원산지구분' },
  { key: 'moq', label: 'MOQ' },
  { key: 'logiBarcode', label: '물류바코드' },
  { key: 'usage', label: '용도' },
  { key: 'asset', label: '자산구분' },
  { key: 'grade', label: '등급' },
  { key: 'prodManager', label: '생산담당자' },
  { key: 'salesManager', label: '영업담당자' },
  { key: 'devManager', label: '개발담당자' },
  { key: 'partNo', label: '품번' },
  { key: null, label: '대량등록' },
]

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
