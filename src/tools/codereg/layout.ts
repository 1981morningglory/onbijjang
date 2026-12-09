// 나의 ERP 환경 등록 — ERP 코드등록·품목단가 화면에서 내려받은 엑셀의 머리글(칸 순서)만 읽는다.
// 엑셀 안의 품목 자료는 읽지도 보내지도 않는다.
export type LayoutKind = 'code' | 'price'

const nk = (t: unknown) => String(t ?? '').replace(/\s+/g, '')

/** 머리글 줄 → 어떤 화면인지와 칸 이름들. 못 알아보면 error */
export function layoutFromRows(rows: unknown[][]): { kind: LayoutKind; cols: string[] } | { error: string } {
  for (const row of rows.slice(0, 10)) {
    const cells = (row ?? []).map((c) => String(c ?? '').trim())
    const names = cells.map(nk)
    if (!names.includes('품번')) continue
    // 맨 뒤 빈 칸은 버리고, 중간 빈 칸은 이름 없는 칸으로 둔다
    let end = cells.length
    while (end > 0 && !cells[end - 1]) end--
    let start = names.indexOf('選')
    if (start < 0) start = cells.findIndex(Boolean)
    const cols = cells.slice(start, end)
    if (names.includes('관리사업장') && names.includes('품명')) return { kind: 'code', cols }
    if (names.includes('적용시작일')) return { kind: 'price', cols }
  }
  return { error: 'ERP 코드등록 또는 품목단가 화면에서 내려받은 엑셀이 아닙니다. 머리글(품번·품명 등)이 있는 엑셀을 올려 주세요.' }
}

export async function readLayoutFile(buf: ArrayBuffer) {
  const XLSX = await import('xlsx')
  const wb = XLSX.read(new Uint8Array(buf), { type: 'array', sheetRows: 10 })
  const ws = wb.Sheets[wb.SheetNames[0]]
  if (!ws) return { error: '엑셀에 시트가 없습니다.' }
  return layoutFromRows(XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' }))
}
