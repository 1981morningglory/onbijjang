// 코드등록 — 제품코드등록의뢰 저장 전 정리와 ERP 자료 읽기(화면 src/tools/codereg/logic.ts 와 같은 모양).
// 드롭다운 값은 ERP 코드로 저장한다. 회사 자료(담당자 사번 등)는 저장소에 두지 않고, 발행 담당자가 [발행 설정]에 적어 데이터 폴더에만 저장한다.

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
/** 자산구분 코드: 상품 1, 제품 2 */
export const GOODS = '1'
/** 상품 일련번호: 알파벳 1자리 + 숫자 4자리(O2960 → O2961 … O9999 → P0000) */
export const GOODS_RE = /^[A-Z]\d{4}$/
export const goodsValue = (s) => (GOODS_RE.test(s) ? (s.charCodeAt(0) - 65) * 10000 + Number(s.slice(1)) : -1)
export const goodsText = (n) => (n >= 0 && n < 26 * 10000 ? String.fromCharCode(65 + Math.floor(n / 10000)) + String(n % 10000).padStart(4, '0') : null)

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
  // 상품은 그 상품의 고유 바코드를 직접 적는다(자동으로 만들지 않음)
  if (out.asset === GOODS && !out.erp.barcode) miss.push('규격(바코드번호) — 상품은 고유 바코드를 직접 입력')
  if (miss.length) return { error: `필수 항목을 채워 주세요: ${miss.join(', ')}` }
  if (out.outRate1 > 100 || out.realRate2 > 100) return { error: '출고율은 100 이하로 적어 주세요.' }
  return { request: out }
}
