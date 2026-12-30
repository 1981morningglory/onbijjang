// ERP 조회 칸(담당자·품목분류)의 숨은 코드. 글자만 붙이고 코드가 비면 ERP가 저장·조회할 때 그 글자를 지운다.
// 회사 자료(사번·분류 코드)는 저장소에 두지 않고, 발행 담당자가 ERP 품목 줄을 붙여 넣어 데이터 폴더에 배운다.
import { codeOrder, ERP_COLS, type CodeRequest, type ErpLayout, type ErpSettings } from './logic'

export type ClassInfo = { codes: string[]; names: string[] }

/** ‘홍길동 책임’ → ‘홍길동’(ERP에는 이름만 있다) */
export const bareName = (t: string) => {
  const first = t.trim().split(/\s+/)[0]
  return first.length >= 2 ? first : t.trim()
}

/** 담당자 이름 → ERP에 등록된 이름과 사번. ‘홍길동 책임’처럼 직함이 붙거나 띄어쓰기가 달라도 찾는다 */
export function personOf(name: string, people: Record<string, string> = {}): { name: string; id: string } | null {
  const flat = (t: string) => t.replace(/\s+/g, '')
  const raw = name.trim()
  if (!raw) return null
  for (const want of [raw, bareName(raw)]) {
    if (Object.hasOwn(people, want)) return { name: want, id: people[want] }
    const k = Object.keys(people).find((p) => flat(p) === flat(want))
    if (k) return { name: k, id: people[k] }
  }
  return null
}

/**
 * 품번 앞 5자리 → 품목분류 1·2·3의 코드와 이름(모르면 빈 글자).
 * 같은 앞자리를 못 배웠어도 분류1은 첫 숫자가 같은 품목, 분류2는 앞 세 자리가 같은 품목(이름도 그 숫자로 시작)에서 가져온다.
 */
export function classOf(prefix: string, classes: Record<string, ClassInfo>): ClassInfo {
  const own = Object.hasOwn(classes, prefix) ? classes[prefix] : undefined
  const out: ClassInfo = { codes: ['', '', ''], names: ['', '', ''] }
  for (const i of [0, 1, 2]) {
    let c = own?.codes[i] ? own : undefined
    if (!c && i < 2) {
      const head = prefix.slice(0, i === 0 ? 1 : 3)
      c = Object.entries(classes).find(([p, x]) => p.startsWith(head) && x.codes[i] && new RegExp(`^${head}(\\D|$)`).test(x.names[i] ?? ''))?.[1]
    }
    if (c) {
      out.codes[i] = c.codes[i]
      out.names[i] = c.names[i]
    }
  }
  return out
}

/** 복사하면 ERP에서 지워질 칸: 사번을 모르는 담당자, 품목분류1 코드를 모르는 품번 앞자리 */
export function erpGaps(list: CodeRequest[], s: ErpSettings) {
  const people = new Set<string>()
  const prefixes = new Set<string>()
  for (const r of list) {
    for (const p of [r.devManager, r.salesManager, r.prodManager]) if (p?.trim() && !personOf(p, s.people)) people.add(p.trim())
    if (!classOf(r.prefix, s.classes).codes[0]) prefixes.add(r.prefix)
  }
  return { people: [...people], prefixes: [...prefixes] }
}

const PEOPLE_COLS = [['개발담당자', '개발담당자코드'], ['영업담당자', '영업담당자코드'], ['생산담당자', '생산담당자코드']] as const

/** ERP 코드등록 화면에서 복사한 품목 줄 → 담당자 사번과 품목분류 코드. 일련번호 설정은 건드리지 않는다 */
export function parseErpRows(text: string, layout: ErpLayout = {}) {
  const base = ERP_COLS.map((_, i) => i as number | null)
  const orders = layout.code?.length ? [codeOrder(layout.code), base] : [base]
  const people: Record<string, string> = {}
  const classes: Record<string, ClassInfo> = {}
  let rows = 0
  for (const line of text.split(/\r?\n/)) {
    const c = line.split('\t').map((x) => x.trim())
    const at = c.findIndex((x) => /^\d{5}-(\d{5}|[A-Z]\d{4})$/.test(x))
    if (at < 0) continue
    // 칸 수가 맞는 배치로 읽는다. 맨 앞 행 번호 자리가 빠진 복사본은 한 칸 당겨 맞춘다
    const hit = orders
      .map((o) => ({ o, shift: at - o.indexOf(ERP_COLS.indexOf('품번')) }))
      .find(({ o, shift }) => (shift === 0 || shift === -1) && c.length >= o.length + shift && c.length <= o.length + shift + 2)
    if (!hit) continue
    const get = (name: (typeof ERP_COLS)[number]) => {
      const i = hit.o.indexOf(ERP_COLS.indexOf(name))
      return i < 0 ? '' : (c[i + hit.shift] ?? '')
    }
    rows++
    for (const [n, id] of PEOPLE_COLS) if (get(n) && /^\d{4,12}$/.test(get(id))) people[get(n)] = get(id)
    const codes = [get('품목분류1Cd'), get('품목분류2Cd'), get('품목분류3Cd')].map((v) => (/^\d{1,12}$/.test(v) ? v : ''))
    const names = [get('품목분류1'), get('품목분류2'), get('품목분류3')]
    const prefix = c[at].slice(0, 5)
    const old = classes[prefix] ?? { codes: ['', '', ''], names: ['', '', ''] }
    const ok = [0, 1, 2].map((i) => !!codes[i] && !!names[i])
    if (ok.some(Boolean)) classes[prefix] = { codes: ok.map((y, i) => (y ? codes[i] : old.codes[i])), names: ok.map((y, i) => (y ? names[i] : old.names[i])) }
  }
  return { rows, people, classes }
}
