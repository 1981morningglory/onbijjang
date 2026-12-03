// 발주요청서 — 저장 전 정리(화면 src/tools/poreq/logic.ts 와 같은 모양). 모르는 값은 버리고 길이를 자른다.
export const NOTE_OPTIONS = ['C/T 바코드 삭제', 'I/N C/T 바코드 삭제']
export const LIMITS = { items: 200, text: 200, memo: 1000 }
const DATE_RE = /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
const YM_RE = /^20\d{2}-(0[1-9]|1[0-2])$/

const str = (v, max = LIMITS.text) => (typeof v === 'string' ? v.replace(/\u0000/g, '').trim().slice(0, max) : typeof v === 'number' && Number.isFinite(v) ? String(v) : '')
const num = (v) => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[,\s]/g, ''))
  return Number.isFinite(n) && Math.abs(n) < 1e12 ? n : null
}
/** 작성일 기준 2·3·4개월 뒤 */
export function autoMonths(date) {
  const [y, m] = date.split('-').map(Number)
  return [2, 3, 4].map((k) => {
    const t = y * 12 + (m - 1) + k
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
  })
}

export function cleanItem(it) {
  const qty = Array.isArray(it?.qty) ? it.qty : []
  return {
    code: str(it?.code, 40),
    rate1: num(it?.rate1),
    rate2: num(it?.rate2),
    price: num(it?.price),
    retail: num(it?.retail),
    name: str(it?.name),
    pack: num(it?.pack),
    online: str(it?.online),
    qty: [0, 1, 2].map((i) => num(qty[i])),
    note: NOTE_OPTIONS.includes(it?.note) ? it.note : '',
    memo: str(it?.memo, LIMITS.memo),
    barcode: str(it?.barcode, 40),
    logiBarcode: str(it?.logiBarcode, 40),
  }
}
const blank = (it) => !it.code && !it.name && !it.qty.some((q) => q) && !it.memo && !it.note

/** 발주서 정리: { request } 또는 { error } */
export function cleanRequest(r) {
  const writtenDate = typeof r?.writtenDate === 'string' && DATE_RE.test(r.writtenDate) ? r.writtenDate : null
  if (!writtenDate) return { error: '작성일자를 확인해 주세요.' }
  const auto = autoMonths(writtenDate)
  const raw = Array.isArray(r?.months) ? r.months : []
  const months = [0, 1, 2].map((i) => (typeof raw[i] === 'string' && YM_RE.test(raw[i]) ? raw[i] : auto[i]))
  const items = (Array.isArray(r?.items) ? r.items : []).slice(0, LIMITS.items).map(cleanItem).filter((it) => !blank(it))
  if (!items.length) return { error: '품목을 한 줄 이상 적어 주세요.' }
  const title = str(r?.title, 60) || items[0].name.slice(0, 60) || items[0].code
  return {
    request: {
      title,
      writtenDate,
      dept: str(r?.dept, 60),
      author: str(r?.author, 60),
      designContact: str(r?.designContact, 60),
      memo: str(r?.memo, LIMITS.memo),
      months,
      monthsManual: months.some((m, i) => m !== auto[i]),
      items,
    },
  }
}
