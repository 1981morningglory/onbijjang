// 변환 결과(TraceResult)를 SVG·EPS 글자로, 그리고 파일 이름 규칙.
import type { Contour, PaletteColor, TraceResult } from './trace'

export interface Look {
  /** palette 인덱스별 바꾼 색(#rrggbb). 없으면 원래 색 */
  recolor: Record<number, string>
  /** 빼는 색(palette 인덱스) */
  hidden: number[]
  /** 도형 경계에 같은 색 얇은 선을 둘러 화면에서 실 같은 틈이 비치지 않게 */
  gapFill: boolean
}

export interface OutSize {
  width: number
  height: number
  /** 작업 이미지 좌표 → 원본 좌표 배율 */
  scale: number
}

export function hexOf(c: { r: number; g: number; b: number }): string {
  const h = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`
}

export function colorOf(palette: PaletteColor[], look: Look, index: number): string {
  return look.recolor[index] ?? hexOf(palette[index])
}

/** 배경으로 보이는 색: 테두리의 절반 이상을 차지하는 색 */
export function backgroundIndex(palette: PaletteColor[]): number {
  let best = -1
  for (let i = 0; i < palette.length; i++) if (palette[i].borderShare >= 0.5 && (best < 0 || palette[i].borderShare > palette[best].borderShare)) best = i
  return best
}

const r2 = (v: number) => {
  const n = Math.round(v * 100) / 100
  return Object.is(n, -0) ? '0' : String(n)
}

/**
 * SVG path d 문자열(절대 좌표, 소수 둘째 자리).
 * explicit 이면 조각마다 명령 글자를 다시 쓴다(PDF 변환기처럼 생략형을 못 읽는 곳용).
 */
export function contourToD(c: Contour, scale: number, explicit = false): string {
  const s = (v: number) => r2(v * scale)
  let d = `M${s(c.start[0])} ${s(c.start[1])}`
  let last: 'L' | 'C' | '' = ''
  const segs = c.segs.slice()
  // 시작점으로 돌아오는 마지막 선분은 Z 가 대신한다
  const tail = segs[segs.length - 1]
  if (tail?.t === 'L' && tail.p[0] === c.start[0] && tail.p[1] === c.start[1]) segs.pop()
  for (const seg of segs) {
    const cmd = seg.t
    const nums = seg.p.map(s).join(' ')
    d += cmd === last && !explicit ? ` ${nums}` : `${cmd}${nums}`
    last = cmd
  }
  return d + 'Z'
}

export interface VectorStats {
  colors: number
  shapes: number
  paths: number
}

export function visibleShapes(result: TraceResult, look: Look) {
  const hidden = new Set(look.hidden)
  return result.shapes.filter((s) => !hidden.has(s.color) && s.contours.length > 0)
}

export function statsOf(result: TraceResult, look: Look): VectorStats {
  const shapes = visibleShapes(result, look)
  return { colors: shapes.length, shapes: shapes.reduce((n, s) => n + s.regions, 0), paths: shapes.length }
}

/** 틈 메우기 선 굵기(원본 px). 작업 이미지 1px 의 0.6배쯤 */
export function gapWidth(size: OutSize) {
  return Math.max(0.3, size.scale * 0.6)
}

/** 색마다 path 하나인 SVG */
export function buildSvg(result: TraceResult, look: Look, size: OutSize): string {
  const W = Math.round(size.width)
  const H = Math.round(size.height)
  const sw = r2(gapWidth(size))
  const paths = visibleShapes(result, look).map((s) => {
    const fill = colorOf(result.palette, look, s.color)
    const d = s.contours.map((c) => contourToD(c, size.scale)).join('')
    const stroke = look.gapFill ? ` stroke="${fill}" stroke-width="${sw}" stroke-linejoin="round"` : ''
    return `<path fill="${fill}"${stroke} d="${d}"/>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">\n${paths.join('\n')}\n</svg>\n`
}

/** EPS(PostScript). 일러스트레이터·코렐에서 열린다. */
export function buildEps(result: TraceResult, look: Look, size: OutSize): string {
  const W = Math.round(size.width)
  const H = Math.round(size.height)
  const s = (v: number) => r2(v * size.scale)
  const lines = [
    '%!PS-Adobe-3.0 EPSF-3.0',
    `%%BoundingBox: 0 0 ${W} ${H}`,
    `%%HiResBoundingBox: 0 0 ${W} ${H}`,
    '%%Creator: onbijjang vector',
    '%%EndComments',
    'gsave',
    `0 ${H} translate 1 -1 scale`,
    '1 setlinejoin',
    `${r2(gapWidth(size))} setlinewidth`,
  ]
  for (const shape of visibleShapes(result, look)) {
    const hex = colorOf(result.palette, look, shape.color)
    const [r, g, b] = [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4))
    lines.push(`${r} ${g} ${b} setrgbcolor`, 'newpath')
    for (const c of shape.contours) {
      lines.push(`${s(c.start[0])} ${s(c.start[1])} moveto`)
      for (const seg of c.segs) lines.push(seg.t === 'L' ? `${s(seg.p[0])} ${s(seg.p[1])} lineto` : `${seg.p.map(s).join(' ')} curveto`)
      lines.push('closepath')
    }
    lines.push(look.gapFill ? 'gsave fill grestore stroke' : 'fill')
  }
  lines.push('grestore', 'showpage', '%%EOF', '')
  return lines.join('\n')
}

/** ai: 일러스트레이터가 여는 PDF 호환 파일(내용은 PDF, 확장자만 .ai) */
export type VectorFormat = 'svg' | 'ai' | 'pdf' | 'eps' | 'png'

export function outputName(base: string, format: VectorFormat, pngScale = 1): string {
  return format === 'png' ? `${base}_벡터${pngScale > 1 ? `_${pngScale}x` : ''}.png` : `${base}_벡터.${format}`
}

/**
 * 작업 이미지 크기: 긴 변을 maxSide 이하로 줄인다.
 * maxSide 보다 작은 그림은 maxSide 까지 키운다(보통 최대 2배, 긴 변 600px 미만은 최대 4배).
 * 키우면 1–2px 획(작은 글자·가는 선)이 여러 픽셀이 되어 끊기지 않고, 곡선이 계단을 덜 따라간다.
 */
export function workingSize(w: number, h: number, maxSide: number): { width: number; height: number; scale: number } {
  const long = Math.max(w, h)
  const k = long > maxSide ? maxSide / long : Math.min(long < 600 ? 4 : 2, maxSide / long)
  const width = Math.max(1, Math.round(w * k))
  const height = Math.max(1, Math.round(h * k))
  return { width, height, scale: w / width }
}
