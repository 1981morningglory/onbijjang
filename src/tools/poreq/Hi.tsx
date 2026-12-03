// 검색어 강조(띄어쓰기·하이픈을 건너뛰고 찾은 곳)
import type { ReactNode } from 'react'
import { findSpans } from './logic'

/** 검색어가 걸린 부분을 노랗게 */
export function Hi({ text, q }: { text: string; q: string }) {
  const spans = q.trim() ? findSpans(text, q) : []
  if (!spans.length) return <>{text}</>
  const out: ReactNode[] = []
  let at = 0
  spans.forEach(([a, b], i) => {
    if (a > at) out.push(text.slice(at, a))
    out.push(
      <mark key={i} className="rounded-[2px] bg-mark px-0.5 text-ink">
        {text.slice(a, b)}
      </mark>,
    )
    at = b
  })
  if (at < text.length) out.push(text.slice(at))
  return <>{out}</>
}
