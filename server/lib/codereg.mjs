// 코드등록 — 제품코드등록의뢰 저장 전 정리와 ERP 자료 읽기(화면 src/tools/codereg/logic.ts 와 같은 모양).
// 드롭다운 값은 ERP 코드로 저장한다. 회사 자료(담당자 사번·품목분류 코드)는 저장소에 두지 않고, 관리자가 ERP 복사본을 붙여 넣어 데이터 폴더에 배운다.

export const OPTIONS = {
  asset: [['상품', '1'], ['제품', '2'], ['서비스', '3'], ['이월제품', 'A'], ['기타매출', 'C']],
  status: [['사용', '1'], ['보류', '2'], ['폐기', '3'], ['신규투자', '4']],
  grade: [['A', '1'], ['B', '2'], ['C', '3'], ['D', '4'], ['E', '5'], ['F', '6'], ['G', '7'], ['H', '8'], ['I', '9'], ['S', '10']],
  purchase: [['소요자재', '1'], ['안전재고', '2']],
  issue: [['Lot단위 출고', '1'], ['자동출고(투입실적)', '4'], ['일괄출고', '7']],
  vat: [['과세', '0'], ['영세율', '1'], ['면세', '2']],
  usage: [['대리점', 'S4400001'], ['특판', 'S4400002'], ['할인점', 'S4400003'], ['수출', 'S4400004'], ['프리미엄', 'S4400005'], ['쇼핑몰', 'S4400006']],
  site: [['모닝글로리', '01']],
  origin: [['한국', 'KR'], ['중국', 'CN'], ['베트남', 'VN'], ['인도네시아', 'ID'], ['인도', 'IN'], ['일본', 'JP'], ['대만', 'TW'], ['태국', 'TH'], ['말레이시아', 'MY'], ['미국', 'US']],
  production: [['국내생산', '국내생산'], ['해외생산', '해외생산']],
}
/** 등급의 ‘선택안함’ */
export const NO_GRADE = '-'

const str = (v, max = 100) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : typeof v === 'number' && Number.isFinite(v) ? String(v) : '')
const num = (v) => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[,\s]/g, ''))
  return Number.isFinite(n) && n >= 0 && n < 1e12 ? n : null
}
const pick = (list, v, fb = '') => (list.some(([, c]) => c === v) ? v : fb)

/** 화면에서 온 의뢰서를 정리하고 필수 항목을 확인한다. 빠진 게 있으면 error */
export function cleanRequest(r) {
  const e = r?.erp ?? {}
  const out = {
    prefix: str(r?.prefix, 5),
    name: str(r?.name, 120),
    ct: num(r?.ct),
    ib: num(r?.ib),
    plasticG: num(r?.plasticG),
    price: num(r?.price),
    outRate1: num(r?.outRate1),
    outPrice1: num(r?.outPrice1),
    realRate2: num(r?.realRate2),
    production: pick(OPTIONS.production, r?.production),
    origin: pick(OPTIONS.origin, r?.origin),
    usage: pick(OPTIONS.usage, r?.usage),
    asset: pick(OPTIONS.asset, r?.asset),
    grade: r?.grade === NO_GRADE ? NO_GRADE : pick(OPTIONS.grade, r?.grade),
    oldCode: str(r?.oldCode, 40),
    memo: str(r?.memo, 1000),
    moq: num(r?.moq),
    logiBarcode: str(r?.logiBarcode, 40),
    prodManager: str(r?.prodManager, 30),
    salesManager: str(r?.salesManager, 30),
    devManager: str(r?.devManager, 30),
    erp: {
      site: pick(OPTIONS.site, e.site, '01'),
      status: pick(OPTIONS.status, e.status, '1'),
      salesGrade: str(e.salesGrade, 20),
      engName: str(e.engName, 120),
      engShort: str(e.engShort, 60),
      barcode: str(e.barcode, 20).replace(/\D/g, ''),
      purchase: pick(OPTIONS.purchase, e.purchase, '1'),
      issue: pick(OPTIONS.issue, e.issue, '4'),
      vat: pick(OPTIONS.vat, e.vat, '0'),
    },
  }
  const miss = []
  if (!/^\d{5}$/.test(out.prefix)) miss.push('품번 앞 5자리(숫자)')
  if (!out.name) miss.push('제품명')
  if (!out.ct) miss.push('C/T')
  if (!out.price) miss.push('소비자가')
  if (out.outRate1 === null) miss.push('출고율(1)')
  if (out.outPrice1 === null) miss.push('출고가(1)')
  if (out.realRate2 === null) miss.push('실출고율(2)')
  if (!out.production) miss.push('제품생산구분')
  if (!out.origin) miss.push('원산지구분')
  if (!out.usage) miss.push('용도')
  if (!out.asset) miss.push('자산구분')
  if (!out.grade) miss.push('등급')
  if (miss.length) return { error: `필수 항목을 채워 주세요: ${miss.join(', ')}` }
  if (out.outRate1 > 100 || out.realRate2 > 100) return { error: '출고율은 100 이하로 적어 주세요.' }
  return { request: out }
}

// ── ERP 복사본 읽기 ─────────────────────────────────────
// ERP 그리드에서 복사한 글(탭으로 나뉜 136칸, 맨 앞은 행 번호 자리). 머리글 줄이 있어도 없어도 읽는다.
const COMBO = /^(.*?) {50}(\S*)$/
const label = (v) => {
  const m = COMBO.exec(v ?? '')
  return (m ? m[1] : v ?? '').trim()
}
/** 붙여 넣은 ERP 자료에서 품번(일련번호)·품목분류·담당자 사번을 뽑는다 */
export function parseErpText(text) {
  const lines = String(text ?? '').split(/\r?\n/).filter((l) => l.includes('\t'))
  const serials = new Set()
  const classes = {}
  const people = {}
  let rows = 0
  for (const line of lines) {
    let c = line.split('\t')
    if (c.includes('품번') && c.includes('품명')) continue // 머리글
    // 맨 앞 행 번호 자리가 빠진 복사본(選 칸부터)은 한 칸 당겨 맞춘다
    if (c.length === 135) c = ['', ...c]
    if (c.length < 136) continue
    const m = /^(\d{5})-(\d{5})$/.exec((c[4] ?? '').trim())
    if (!m) continue
    rows++
    serials.add(Number(m[2]))
    const codes = [c[54], c[55], c[56]].map((v) => (v ?? '').trim())
    if (codes.every((v) => /^\d{6,10}$/.test(v))) classes[m[1]] = { codes, names: [c[133], c[134], c[135]].map(label) }
    for (const [n, i] of [[122, 123], [124, 125], [126, 127]]) {
      const name = label(c[n])
      const id = (c[i] ?? '').trim()
      if (name && /^\d{4,12}$/.test(id)) people[name] = id
    }
  }
  return { rows, serials: [...serials].sort((a, b) => a - b), classes, people }
}
