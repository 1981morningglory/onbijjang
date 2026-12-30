// 코드등록 — 제품코드등록의뢰 자료 모양과 ERP 붙여넣기 글 만들기.
// ERP 그리드는 복사할 때와 같은 모양(행 번호 자리 빈 칸 + 136칸, 드롭다운은 ‘글자 + 공백 50칸 + 코드’, 체크박스 0/1)이면 붙여넣기를 받는다.
import { classOf, personOf } from './erpCodes'
import { GOODS, GOODS_RE, goodsText, goodsValue, NO_GRADE, OPTIONS, type OptionKey } from '../../../server/lib/codereg.mjs'

export { GOODS, GOODS_RE, goodsText, goodsValue, NO_GRADE, OPTIONS }
/** 상품(자산구분 1)인지 */
export const isGoods = (r: { asset: string }) => r.asset === GOODS
export type { OptionKey }

export interface ErpExtra {
  site: string
  status: string
  salesGrade: string
  engName: string
  engShort: string
  /** 규격(바코드번호). 비우면 바코드 앞자리 설정으로 자동 */
  barcode: string
  purchase: string
  issue: string
  vat: string
}
export interface CodeRequestInput {
  prefix: string
  name: string
  ct: number | null
  ib: number | null
  plasticG: number | null
  price: number | null
  outRate1: number | null
  outPrice1: number | null
  realRate2: number | null
  production: string
  origin: string
  usage: string
  asset: string
  grade: string
  oldCode: string
  memo: string
  moq: number | null
  logiBarcode: string
  prodManager: string
  salesManager: string
  devManager: string
  erp: ErpExtra
}
export type CodeState = 'requested' | 'done' | 'cancelled'
export interface Person {
  id: string | null
  name: string
}
export interface CodeRequest extends CodeRequestInput {
  id: string
  docNo: string
  /** 품번 뒤 5자리 — 발행 담당자가 승인할 때 나온다(그 전에는 빈 글자). 제품은 숫자 5자리, 상품은 알파벳 1 + 숫자 4(O2961) */
  serial: string
  state: CodeState
  createdAt: string
  updatedAt: string
  createdBy: Person
  updatedBy: Person
  stateAt?: string
  stateBy?: Person
}
/** 의뢰자에게는 upcoming·classes(이름만)·peopleNames 만, 발행 담당자에게는 나머지도 */
export interface CodeSettings {
  upcoming: number | null
  /** 상품 다음 번호(O2961) */
  upcomingGoods?: string | null
  classes: Record<string, { codes: string[]; names: string[] }>
  peopleNames: string[]
  nextSerial?: number | null
  nextGoods?: string | null
  maxGoodsIssued?: string | null
  /** 반려·취소로 비워진 번호(발행 담당자에게만) */
  freed?: string[]
  freedGoods?: string[]
  barcodePrefix?: string
  people?: Record<string, string>
  usedCount?: number
  maxUsed?: number
  maxIssued?: number
}
export interface ErpSettings {
  barcodePrefix?: string
  people?: Record<string, string>
  classes: Record<string, { codes: string[]; names: string[] }>
}

export const STATE_LABEL: Record<CodeState, string> = { requested: '등록요청중', done: '등록완료', cancelled: '반려·취소' }

export function blankRequest(): CodeRequestInput {
  return {
    prefix: '',
    name: '',
    ct: null,
    ib: null,
    plasticG: null,
    price: null,
    outRate1: null,
    outPrice1: null,
    realRate2: null,
    production: '',
    origin: '',
    usage: '',
    asset: '',
    grade: '',
    oldCode: '',
    memo: '',
    moq: null,
    logiBarcode: '',
    prodManager: '',
    salesManager: '',
    devManager: '',
    erp: { site: '01', status: '1', salesGrade: '', engName: '', engShort: '', barcode: '', purchase: '1', issue: '4', vat: '0' },
  }
}
/** 저장된 의뢰서에서 입력 부분만(고치기·복사해서 새로) */
export function inputOf(r: CodeRequest | CodeRequestInput): CodeRequestInput {
  const b = blankRequest()
  const out = {} as Record<string, unknown>
  for (const k of Object.keys(b) as (keyof CodeRequestInput)[]) out[k] = k === 'erp' ? { ...b.erp, ...r.erp } : (r[k] ?? b[k])
  return out as unknown as CodeRequestInput
}

export const labelOf = (key: OptionKey, code: string) => (key === 'grade' && code === NO_GRADE ? '선택안함' : (OPTIONS[key].find(([, c]) => c === code)?.[0] ?? ''))
export const partNo = (r: { prefix: string; serial: string }) => `${r.prefix}-${r.serial || '·····'}`
/** 출고가 = 소비자가 × 출고율 */
export const calcOutPrice = (price: number | null, rate: number | null) => (price != null && rate != null ? Math.round((price * rate) / 100) : null)

/** EAN-13 바코드(앞 12자리 + 검사 숫자) */
export function ean13(body12: string): string {
  if (!/^\d{12}$/.test(body12)) return ''
  const sum = [...body12].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0)
  return body12 + ((10 - (sum % 10)) % 10)
}
/** 회사 바코드 앞 7자리(기본). 발행 설정에서 바꿀 수 있다 */
export const DEFAULT_BARCODE_PREFIX = '8801237'
/** 규격(바코드번호): 직접 적은 값이 없으면 앞 7자리 + 일련번호 5자리 + 검사 숫자(EAN-13) */
/** 상품은 직접 적은 고유 바코드만(자동으로 만들지 않음) */
export const barcodeOf = (r: CodeRequest, s: Pick<ErpSettings, 'barcodePrefix'>) =>
  r.erp.barcode || (!isGoods(r) && /^\d{5}$/.test(r.serial) ? ean13((s.barcodePrefix || DEFAULT_BARCODE_PREFIX) + r.serial) : '')

// ── ERP 136칸 ─────────────────────────────────────────
const SP50 = ' '.repeat(50)
const combo = (label: string, code: string) => `${label}${SP50}${code}`
const comboOf = (key: OptionKey, code: string) => (code && code !== NO_GRADE ? combo(labelOf(key, code), code) : SP50)
const n = (v: number | null, d: number, comma = false) => {
  const x = v ?? 0
  return comma ? x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : x.toFixed(d)
}

/** ERP 코드등록 그리드의 칸 이름(맨 앞은 행 번호 자리) — 붙여넣기 순서 */
export const ERP_COLS = [
  '', '選', '품목코드', '관리사업장', '품번', '품명', '자산구분', '상태', '소비자가', '물류바코드', '판매등급', '영문명', '영문약명', '규격(바코드번호)', '등급', 'HSNOCd', 'HSNO', '화폐Cd', '화폐', '단가',
  '재고단위Cd', '재고단위', '기본BOM단위Cd', '기본BOM단위', '기본구매단위Cd', '기본구매단위', '기본판매단위Cd', '기본판매단위', '평균조달일수', '구매판단기준', '내외자구분', '불출구분', '안전재고수량', '적정발주수량', '검사여부',
  'Box가로(폭)', 'Box가로단위Cd', 'Box가로단위', 'Box세로(길이)', 'Box세로단위Cd', 'Box세로단위', 'Box높이(두께)', 'Box높이단위Cd', 'Box높이단위', 'Gross-Wt', 'Net-Wt', 'Net-Wt단위Cd', 'Net-Wt단위', '색상Cd', '색상',
  '부서Cd', '부서', '담당자Id', '담당자', '품목분류1Cd', '품목분류2Cd', '품목분류3Cd', '품목분류4', '사내Loss율', '외주Loss율', '수불관리 여부', '재고관리 여부', '단가에 부가세 포함여부', '부가세 구분', '부가세율',
  '공정관리방법', '공정ASSY코드자동부여', '독립생산여부', '생산계획수립여부', 'SerlNo식별코드', '기본창고Cd', '기본창고', '구매처(상품)Cd', '구매처(상품)', 'MakerCd', 'Maker', '관세율', 'Option품목여부', '원산지', '특성',
  '등록자Id', '등록자', '등록일', '수정자Id', '수정자', '수정일', '반제품차수', '대체품목코드', '대체품명', '대체품번', '대체규격', '구매그룹', '기본Lot수량', '기본Lot생산소요일수', '생산시작일계산기준',
  'SearchKey', 'Initial', 'ModelNum', '구매기준단가단위 적용여부', '그룹품목여부', '구매기준단가단위Cd', '구매기준단가단위', 'MOQ', '구매간격수량', 'RollUnitYN', '판매기준단가단위 적용여부', '판매기준단가단위Cd', '판매기준단가단위',
  '유통기한', '유통기한구분', '반제품구분', '생산유형구분', '생산사양', 'LotNo관리함', 'SerialNo관리함', 'SerialNo자동증가자릿수', '수주시 구매의뢰 자동생성', '단가에부가세포함(구매)', '수탁구분', '소요량계산방식', '구매방식', 'Location',
  '개발담당자', '개발담당자코드', '영업담당자', '영업담당자코드', '생산담당자', '생산담당자코드', 'InBox 수량', 'C/T 수량', '플라스틱무게', 'CBM', '용도', '품목분류1', '품목분류2', '품목분류3',
] as const
export type ErpCol = (typeof ERP_COLS)[number]

/** 앱에서 채우지 않는 칸의 기본값(ERP 신규 등록 때 늘 같은 값) */
const DEFAULTS: Partial<Record<ErpCol, string>> = {
  選: '0',
  단가: '0.00',
  재고단위Cd: '001', 재고단위: 'EA', 기본BOM단위Cd: '001', 기본BOM단위: 'EA', 기본구매단위Cd: '001', 기본구매단위: 'EA', 기본판매단위Cd: '001', 기본판매단위: 'EA',
  평균조달일수: '0', 내외자구분: SP50, 안전재고수량: '0.00', 적정발주수량: '0.00', 검사여부: '0',
  'Box가로(폭)': '0.00000', 'Box세로(길이)': '0.00000', 'Box높이(두께)': '0.00000', 'Gross-Wt': '0.00000', 'Net-Wt': '0.00000',
  사내Loss율: '0.00000', 외주Loss율: '0.00000', '수불관리 여부': '0', '재고관리 여부': '0', '단가에 부가세 포함여부': '1', 부가세율: '10.00000',
  공정관리방법: SP50, 공정ASSY코드자동부여: '0', 독립생산여부: '0', 생산계획수립여부: '0', 관세율: '0.00000', Option품목여부: '0',
  구매그룹: SP50, 기본Lot수량: '0.00', 기본Lot생산소요일수: '0.00000', 생산시작일계산기준: SP50, '구매기준단가단위 적용여부': '0', 그룹품목여부: '0',
  구매간격수량: '0.00', RollUnitYN: '0', '판매기준단가단위 적용여부': '0', 유통기한: '0', 유통기한구분: combo('일', '1'), 생산유형구분: SP50, 생산사양: SP50,
  LotNo관리함: '0', SerialNo관리함: '0', SerialNo자동증가자릿수: '0', '수주시 구매의뢰 자동생성': '0', '단가에부가세포함(구매)': '0', 구매방식: SP50, Location: SP50,
  플라스틱무게: '0.000', CBM: '0.000',
}

export interface ErpRow {
  cells: string[]
  warnings: string[]
}
/** 사람마다 다른 ERP 화면 배치(그 사람이 ERP에서 내려받은 엑셀 머리글 순서). 없으면 기본 배치 */
export interface ErpLayout {
  code?: string[]
  price?: string[]
}

/** 기본 배치(이 앱의 붙여넣기 순서가 그대로 맞는 ERP 화면)의 엑셀 머리글 순서. 화면에 보이는 칸만 */
export const BASE_CODE_VISIBLE = [
  '選', '관리사업장', '품번', '품명', '자산구분', '상태', '소비자가', '물류바코드', '판매등급', '영문명', '영문약명', '규격(바코드번호)', '등급', 'HSNO', '화폐',
  '재고단위', '기본BOM단위', '기본구매단위', '기본판매단위', '평균조달일수', '구매판단기준', '내외자구분', '불출구분', '안전재고수량', '적정발주수량', '검사여부',
  'Box가로(폭)', 'Box가로단위', 'Box세로(길이)', 'Box세로단위', 'Box높이(두께)', 'Box높이단위', 'Gross-Wt', 'Net-Wt', 'Net-Wt단위', '색상',
  '단가에 부가세 포함여부', '부가세 구분', '부가세율', '관세율', '원산지', '특성', 'MOQ', '단가에부가세포함(구매)', 'Location',
  '개발담당자', '영업담당자', '생산담당자', 'InBox 수량', 'C/T 수량', '플라스틱무게', 'CBM', '용도', '품목분류1', '품목분류2', '품목분류3', '품목분류4',
] as const
const nk = (t: string) => String(t ?? '').replace(/\s+/g, '')

/**
 * 그 사람 화면의 칸 순서 → 붙여넣기 칸 순서(ERP_COLS 번호, null 은 빈 칸).
 * 기본 화면에서 숨은 칸은 바로 앞의 보이는 칸에 붙어 함께 움직인다고 본다.
 * 기본 화면에서 숨어 있다가 그 사람 화면에 나온 칸(예: 등록일)은 그 칸만 옮긴다.
 * 이 앱이 모르는 칸은 빈 칸으로 채운다. 기본 화면과 같은 순서면 지금 붙여넣기와 똑같다.
 */
export function codeOrder(visible: readonly string[]): (number | null)[] {
  const F = ERP_COLS.map(nk)
  // 기본 화면의 보이는 칸 → ERP_COLS 번호(앞에서부터 차례로 맞춤, 못 찾으면 이 앱 범위 밖 = -1)
  const base = new Map<string, number>()
  let from = 0
  for (const name of BASE_CODE_VISIBLE.map(nk)) {
    const i = F.indexOf(name, from)
    base.set(name, i)
    if (i >= 0) from = i + 1
  }
  const baseIdx = new Set([...base.values()].filter((i) => i >= 0))
  const want = visible.map(nk).filter(Boolean)
  const shown = new Set(want)
  const groups = new Map<string, number[]>()
  const lead: number[] = []
  const extra = new Map<string, number>()
  let cur = lead
  F.forEach((name, i) => {
    if (baseIdx.has(i) && shown.has(name)) {
      cur = [i]
      groups.set(name, cur)
    } else if (!baseIdx.has(i) && shown.has(name) && !base.has(name) && !extra.has(name)) extra.set(name, i)
    else cur.push(i)
  })
  const out: (number | null)[] = [...lead]
  const done = new Set<string>()
  for (const name of want) {
    if (done.has(name)) {
      out.push(null)
      continue
    }
    done.add(name)
    const g = groups.get(name) ?? (extra.has(name) ? [extra.get(name)!] : null)
    if (g) out.push(...g)
    else out.push(null)
  }
  while (out.length && out[out.length - 1] === null) out.pop()
  return out
}

/** 의뢰서 한 장 → ERP 그리드 한 줄(137칸이 아니라 행 번호 자리 포함 136칸) */
export function erpRow(r: CodeRequest, s: ErpSettings, layout: ErpLayout = {}): ErpRow {
  const warnings: string[] = []
  const v: Partial<Record<ErpCol, string>> = { ...DEFAULTS }
  v.관리사업장 = comboOf('site', r.erp.site)
  v.품번 = partNo(r)
  v.품명 = r.name
  v.자산구분 = comboOf('asset', r.asset)
  v.상태 = comboOf('status', r.erp.status)
  v.소비자가 = String(r.price ?? 0)
  v.물류바코드 = r.logiBarcode
  v.판매등급 = r.erp.salesGrade
  v.영문명 = r.erp.engName
  v.영문약명 = r.erp.engShort
  v['규격(바코드번호)'] = barcodeOf(r, s)
  v.등급 = comboOf('grade', r.grade)
  v.구매판단기준 = comboOf('purchase', r.erp.purchase)
  v.불출구분 = comboOf('issue', r.erp.issue)
  v['부가세 구분'] = comboOf('vat', r.erp.vat)
  v.원산지 = r.origin
  v.MOQ = n(r.moq, 2, true)
  v['InBox 수량'] = String(r.ib ?? 0)
  v['C/T 수량'] = n(r.ct, 0, true)
  if (r.plasticG != null) v.플라스틱무게 = n(r.plasticG, 3)
  v.용도 = comboOf('usage', r.usage)
  // 품목분류·담당자는 ERP 조회 칸이라 글자 옆 코드 칸이 비면 ERP가 저장할 때 글자를 지운다
  const cls = classOf(r.prefix, s.classes)
  ;[v.품목분류1Cd, v.품목분류2Cd, v.품목분류3Cd] = cls.codes
  ;[v.품목분류1, v.품목분류2, v.품목분류3] = cls.names
  if (!cls.codes[0]) {
    v.품목분류1 = r.prefix.slice(0, 1)
    warnings.push(`품번 앞자리 ${r.prefix}: 품목분류1 코드를 몰라 글자 ‘${v.품목분류1}’만 넣었습니다. ERP에서 품목분류를 직접 골라 주세요.`)
  } else if (!cls.codes[1] || !cls.codes[2]) warnings.push(`품번 앞자리 ${r.prefix}: 품목분류${[2, 3].filter((k) => !cls.codes[k - 1]).join('·')}은 ERP에서 골라 주세요.`)
  for (const [nameCol, idCol, name] of [['개발담당자', '개발담당자코드', r.devManager], ['영업담당자', '영업담당자코드', r.salesManager], ['생산담당자', '생산담당자코드', r.prodManager]] as const) {
    if (!name) continue
    const p = personOf(name, s.people)
    v[nameCol] = p?.name ?? name
    if (p) v[idCol] = p.id
    else warnings.push(`${nameCol} ‘${name}’의 사번을 모릅니다(ERP에서 직접 골라 주세요).`)
  }
  if (!v['규격(바코드번호)']) warnings.push(isGoods(r) ? '상품인데 규격(바코드번호)이 비어 있습니다. 고유 바코드를 넣어 주세요.' : '규격(바코드번호)이 비어 있습니다.')
  const base = ERP_COLS.map((c) => v[c] ?? '')
  const cells = layout.code?.length ? codeOrder(layout.code).map((i) => (i == null ? '' : base[i])) : base
  return { cells, warnings }
}

/** 여러 장 → 클립보드에 넣을 글(줄 끝 CRLF). 번호가 나온(승인된) 것만 */
export function erpText(list: CodeRequest[], s: ErpSettings, layout: ErpLayout = {}) {
  const rows = list.filter((r) => r.serial).map((r) => ({ r, ...erpRow(r, s, layout) }))
  return {
    text: rows.map((x) => x.cells.map((c) => c.replace(/[\t\r\n]/g, ' ')).join('\t')).join('\r\n') + '\r\n',
    warnings: rows.flatMap((x) => x.warnings.map((w) => `${partNo(x.r)} ${x.r.name}: ${w}`)),
  }
}

// ── 찾기 ──────────────────────────────────────────────
const norm = (t: string) => t.toLowerCase().replace(/\s+/g, '')
export function matches(r: CodeRequest, q: string) {
  const k = norm(q)
  if (!k) return true
  return norm([partNo(r), r.name, r.erp?.barcode ?? '', r.docNo, r.createdBy?.name ?? '', r.oldCode, labelOf('usage', r.usage)].join(' ')).includes(k)
}

// ── 품목단가등록 그리드 ─────────────────────────────────
/** ERP 품목단가등록 그리드의 칸 — 붙여넣기 순서(ERP 복사본과 같이 행 번호 자리 없이 ‘품명’부터, 빈 행의 품명 칸을 누르고 붙인다) */
export const PRICE_COLS = ['품명', '품번', '규격', '단위', '적용시작일', '화폐', '적용종료일', '소비자가', '출고율', '대리점가', '출고율2'] as const
export interface PriceOptions {
  /** 적용시작일 YYYY-MM-DD */
  start: string
  /** 적용종료일(ERP 기본 9999-12-31) */
  end: string
  currency: string
  unit: string
}
export const defaultPriceOptions = (today: string): PriceOptions => ({ start: today, end: '9999-12-31', currency: 'KRW', unit: 'EA' })
/** ERP 복사본과 같은 숫자 모양: 18,000.00 · 49.20 */
const numText = (v: number | null) => (v == null ? '' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
/** 의뢰서 한 장 → 품목단가 그리드 한 줄 */
export function priceRow(r: CodeRequest, s: Pick<ErpSettings, 'barcodePrefix'>, o: PriceOptions): string[] {
  const v: Record<(typeof PRICE_COLS)[number], string> = {
    품명: r.name,
    품번: partNo(r),
    규격: barcodeOf(r, s),
    단위: o.unit,
    적용시작일: o.start,
    화폐: o.currency,
    적용종료일: o.end,
    소비자가: numText(r.price),
    출고율: numText(r.outRate1),
    대리점가: numText(r.outPrice1),
    출고율2: numText(r.realRate2),
  }
  return PRICE_COLS.map((c) => v[c])
}
/** 여러 장 → 품목단가 그리드에 붙여 넣을 글(번호가 나온 것만).
 *  ERP 복사본처럼 맨 앞에 행 번호 자리(빈 칸)를 둔다 — 없으면 한 칸씩 왼쪽으로 밀려 들어간다.
 *  출고율2 뒤의 숨은 칸(등록자·수정자 등)은 ERP가 저장할 때 채우므로 보내지 않는다. */
/** 그 사람 품목단가 화면의 칸 순서 → PRICE_COLS 번호(null 은 빈 칸). 그 화면에 없는 칸은 맨 뒤로 */
export function priceOrder(visible: readonly string[]): (number | null)[] {
  const P = PRICE_COLS.map(nk)
  const out: (number | null)[] = []
  const used = new Set<number>()
  for (const name of visible.map(nk).filter(Boolean)) {
    const i = P.indexOf(name)
    if (i >= 0 && !used.has(i)) {
      used.add(i)
      out.push(i)
    } else out.push(null)
  }
  P.forEach((_, i) => !used.has(i) && out.push(i))
  return out
}
export function priceText(list: CodeRequest[], s: Pick<ErpSettings, 'barcodePrefix'>, o: PriceOptions, layout: ErpLayout = {}) {
  const order = layout.price?.length ? priceOrder(layout.price) : null
  return list
    .filter((r) => r.serial)
    .map((r) => {
      const row = priceRow(r, s, o)
      return ['', ...(order ? order.map((i) => (i == null ? '' : row[i])) : row)].map((c) => c.replace(/[\t\r\n]/g, ' ')).join('\t')
    })
    .join('\r\n') + '\r\n'
}
