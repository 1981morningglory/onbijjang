// 발주요청서 웹 보기 — 원래 엑셀 양식 모양 그대로(인쇄도 이 모양으로)
import { amount, effPrice, fmt, monthShort, pct, qtySum, amountSum, totals, type PoRequest } from './logic'

const MIN_ROWS = 27
const td = 'border border-[#555] px-1 py-0.5 align-middle'
const th = `${td} bg-[#f3f3f3] text-center font-bold`

export function Sheet({ r }: { r: PoRequest }) {
  const rows = Math.max(MIN_ROWS, r.items.length)
  const T = totals(r.items)
  const koDate = `${r.writtenDate.slice(0, 4)}년 ${r.writtenDate.slice(5, 7)}월 ${r.writtenDate.slice(8, 10)}일`
  const sign = (title: string, cols: string[]) => (
    <table className="border-collapse text-[11px]">
      <caption className="pb-0.5 text-left font-bold whitespace-nowrap">{title}</caption>
      <tbody>
        <tr>
          {cols.map((c) => (
            <td key={c} className="w-14 border-2 border-[#222] px-1 py-0.5 text-center font-bold whitespace-nowrap">
              {c}
            </td>
          ))}
        </tr>
        <tr>
          {cols.map((c) => (
            <td key={c} className="h-10 border-2 border-[#222]" />
          ))}
        </tr>
      </tbody>
    </table>
  )
  return (
    <div className="poreq-sheet min-w-[1180px] bg-white p-6 font-['맑은_고딕','Malgun_Gothic',sans-serif] text-[11px] text-black">
      <h1 className="mb-4 text-center text-[24px] font-bold tracking-[0.3em] underline underline-offset-4">발주요청서</h1>
      <div className="flex items-start justify-between gap-6">
        <div className="space-y-1 text-[12px] font-bold">
          <p>▶ 발신부서 : {r.dept}</p>
          <p>▶ 작 성 자 : {r.author}</p>
          <p>▶ 디자인 연구소 : {r.designContact}</p>
          <p>▶ 작성일자 : {koDate}</p>
        </div>
        <div className="flex gap-4">
          {sign('(발신처 - 온라인비즈니스팀)', ['담 당', '팀 장'])}
          {sign('(생산기획)', ['담 당', '부서장'])}
          {sign('(수신처 - 디자인연구소)', ['담 당', '팀 장', '실 장'])}
        </div>
      </div>
      <div className="mt-4 min-h-16 border border-[#555] px-2 py-2 text-[12px] font-bold whitespace-pre-wrap">{r.memo}</div>
      <table className="mt-5 w-full border-collapse border-2 border-[#222] tabular-nums">
        <colgroup>
          {[96, 52, 52, 60, 60, 220, 40, 170, 60, 64, 60, 64, 60, 64, 64, 70, 170, 118, 104].map((w, i) => (
            <col key={i} style={{ width: w }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {['CODE-ARTNO', '출고율1', '출고율2', '출고가', '소비자가', '품명 (전산)', '입수', '온라인비즈니스팀 상품명 (제품 상품명)'].map((h) => (
              <th key={h} rowSpan={2} className={th}>
                {h}
              </th>
            ))}
            <th colSpan={8} className={th}>
              입고요청 월 (수량 / 금액(천원))
            </th>
            {['비고', '상품바코드', '물류바코드'].map((h) => (
              <th key={h} rowSpan={2} className={th}>
                {h}
              </th>
            ))}
          </tr>
          <tr>
            {r.months.map((m, i) => (
              <th key={i} colSpan={2} className={th}>
                {monthShort(m)}
              </th>
            ))}
            <th className={th}>수량계</th>
            <th className={th}>금액계(천원)</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, k) => {
            const it = r.items[k]
            const p = it ? effPrice(it) : null
            return (
              <tr key={k} className="h-[19px]">
                <td className={`${td} text-center`}>{it?.code}</td>
                <td className={`${td} text-center`}>{it ? pct(it.rate1) : ''}</td>
                <td className={`${td} text-center`}>{it ? pct(it.rate2) : ''}</td>
                <td className={`${td} text-right`}>{it ? fmt(p) : ''}</td>
                <td className={`${td} text-right`}>{it ? fmt(it.retail) : ''}</td>
                <td className={td}>{it?.name}</td>
                <td className={`${td} text-center`}>{it?.pack ?? ''}</td>
                <td className={td}>{it?.online}</td>
                {[0, 1, 2].map((i) => [
                  <td key={`q${i}`} className={`${td} text-right`}>
                    {it ? fmt(it.qty[i]) : ''}
                  </td>,
                  <td key={`a${i}`} className={`${td} text-right`}>
                    {it ? fmt(amount(it.qty[i], p)) : ''}
                  </td>,
                ])}
                <td className={`${td} text-right`}>{it ? fmt(qtySum(it)) : ''}</td>
                <td className={`${td} text-right`}>{it ? fmt(amountSum(it)) : ''}</td>
                <td className={`${td} text-center whitespace-pre-wrap`}>{it ? [it.note, it.memo].filter(Boolean).join('\n') : ''}</td>
                <td className={`${td} text-center whitespace-nowrap`}>{it?.barcode}</td>
                <td className={`${td} text-center whitespace-nowrap`}>{it?.logiBarcode}</td>
              </tr>
            )
          })}
          <tr className="h-[20px] font-bold">
            <td colSpan={6} className={`${td} text-center`}>
              총 계
            </td>
            <td className={td} />
            <td className={td} />
            {[0, 1, 2].map((i) => [
              <td key={`q${i}`} className={`${td} text-right`}>
                {fmt(T.q[i])}
              </td>,
              <td key={`a${i}`} className={`${td} text-right`}>
                {fmt(T.a[i])}
              </td>,
            ])}
            <td className={`${td} text-right`}>{fmt(T.qty)}</td>
            <td className={`${td} text-right`}>{fmt(T.amt)}</td>
            <td className={td} colSpan={3} />
          </tr>
        </tbody>
      </table>
    </div>
  )
}

/** 화면 일부만 인쇄: 새 틀(iframe)에 스타일과 그 부분만 옮겨 인쇄(A4 가로, 한 장에 맞춤) */
export function printElement(el: HTMLElement, title: string) {
  const f = document.createElement('iframe')
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  document.body.appendChild(f)
  const d = f.contentDocument!
  d.open()
  d.write(`<!doctype html><html><head><meta charset="utf-8"><title>${title.replace(/</g, '')}</title>${[...document.querySelectorAll('style,link[rel="stylesheet"]')].map((n) => n.outerHTML).join('')}<style>@page{size:A4 landscape;margin:8mm}html,body{background:#fff}.poreq-sheet{zoom:.72;padding:0!important;min-width:0!important}</style></head><body>${el.outerHTML}</body></html>`)
  d.close()
  const go = () => {
    f.contentWindow?.focus()
    f.contentWindow?.print()
    setTimeout(() => f.remove(), 1500)
  }
  // 스타일이 다 붙은 뒤 인쇄
  setTimeout(go, 400)
}
