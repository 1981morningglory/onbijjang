import { describe, expect, it } from 'vitest'
import { backgroundIndex, buildEps, buildSvg, outputName, workingSize } from './output'
import { DEFAULT_TRACE, findCorners, labelRegions, mergeSmallRegions, reverseSegs, traceImage, type Contour, type RasterInput } from './trace'

/** 그리기 함수로 RGBA 이미지 만들기 */
function makeImage(w: number, h: number, paint: (x: number, y: number) => [number, number, number, number?]): RasterInput {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = paint(x + 0.5, y + 0.5)
      data.set([r, g, b, a], (y * w + x) * 4)
    }
  return { width: w, height: h, data }
}

/** 윤곽선 넓이(곡선은 잘게 나눠서). 부호는 회전 방향 */
function signedArea(c: Contour): number {
  const pts: [number, number][] = [c.start]
  let cur = c.start
  for (const s of c.segs) {
    if (s.t === 'L') pts.push((cur = [s.p[0], s.p[1]]))
    else {
      const p0 = cur
      for (let i = 1; i <= 16; i++) {
        const t = i / 16
        const mt = 1 - t
        const x = mt ** 3 * p0[0] + 3 * mt * mt * t * s.p[0] + 3 * mt * t * t * s.p[2] + t ** 3 * s.p[4]
        const y = mt ** 3 * p0[1] + 3 * mt * mt * t * s.p[1] + 3 * mt * t * t * s.p[3] + t ** 3 * s.p[5]
        pts.push([x, y])
      }
      cur = [s.p[4], s.p[5]]
    }
  }
  let a = 0
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    const q = pts[(i + 1) % pts.length]
    a += p[0] * q[1] - q[0] * p[1]
  }
  return a / 2
}

const WHITE: [number, number, number] = [255, 255, 255]
const RED: [number, number, number] = [220, 30, 40]
const BLUE: [number, number, number] = [20, 60, 200]

describe('traceImage', () => {
  it('흰 바탕의 빨간 사각형 → 색 2개, 사각형은 선분 4개', () => {
    const img = makeImage(60, 40, (x, y) => (x > 10 && x < 40 && y > 8 && y < 30 ? RED : WHITE))
    const res = traceImage(img, DEFAULT_TRACE)
    expect(res.palette).toHaveLength(2)
    const red = res.shapes.find((s) => res.palette[s.color].r > 200 && res.palette[s.color].g < 100)!
    expect(red.contours).toHaveLength(1)
    expect(red.contours[0].segs.every((s) => s.t === 'L')).toBe(true)
    expect(red.contours[0].segs.length).toBeLessThanOrEqual(5)
    expect(Math.abs(signedArea(red.contours[0]))).toBeCloseTo(30 * 22, 0)
  })

  it('원은 곡선으로, 넓이가 실제와 2% 안에서 맞는다', () => {
    const R = 50
    const img = makeImage(140, 140, (x, y) => (Math.hypot(x - 70, y - 70) < R ? BLUE : WHITE))
    const res = traceImage(img, DEFAULT_TRACE)
    const blue = res.shapes.find((s) => res.palette[s.color].b > 150 && res.palette[s.color].r < 100)!
    expect(blue.contours).toHaveLength(1)
    expect(blue.contours[0].segs.some((s) => s.t === 'C')).toBe(true)
    expect(blue.contours[0].segs.length).toBeLessThan(16)
    const area = Math.abs(signedArea(blue.contours[0]))
    expect(Math.abs(area - Math.PI * R * R) / (Math.PI * R * R)).toBeLessThan(0.02)
  })

  it('구멍이 있는 도형: 바깥과 구멍의 회전 방향이 반대(nonzero 로 구멍이 뚫림)', () => {
    const img = makeImage(80, 80, (x, y) => {
      const d = Math.hypot(x - 40, y - 40)
      return d < 30 && d > 15 ? RED : WHITE
    })
    const res = traceImage(img, DEFAULT_TRACE)
    const ring = res.shapes.find((s) => res.palette[s.color].r > 200 && res.palette[s.color].g < 100)!
    expect(ring.contours).toHaveLength(2)
    const [a, b] = ring.contours.map(signedArea)
    expect(Math.sign(a)).not.toBe(Math.sign(b))
  })

  it('맞닿은 두 도형은 경계를 똑같이 공유한다(틈 없음)', () => {
    // 왼쪽 빨강·오른쪽 파랑, 가운데 경계가 물결 모양
    const img = makeImage(100, 60, (x, y) => (x < 50 + 8 * Math.sin(y / 6) ? RED : BLUE))
    const res = traceImage(img, DEFAULT_TRACE)
    expect(res.palette).toHaveLength(2)
    const total = res.shapes.reduce((sum, s) => sum + s.contours.reduce((t, c) => t + Math.abs(signedArea(c)), 0), 0)
    // 두 도형 넓이 합 = 전체 넓이(겹침·틈이 있으면 어긋난다)
    expect(total).toBeCloseTo(100 * 60, 0)
  })

  it('투명 배경은 도형이 되지 않는다', () => {
    const img = makeImage(40, 40, (x, y) => (Math.hypot(x - 20, y - 20) < 12 ? [...RED, 255] : [0, 0, 0, 0]))
    const res = traceImage(img, DEFAULT_TRACE)
    expect(res.palette).toHaveLength(1)
    expect(res.shapes[0].contours).toHaveLength(1)
  })

  it('안티에일리어싱 중간색은 자동 팔레트에 들어가지 않는다', () => {
    // 경계를 4배 표본으로 부드럽게 칠한 원
    const img = makeImage(120, 120, (x, y) => {
      let inside = 0
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (Math.hypot(x - 0.5 + (i + 0.5) / 4 - 60, y - 0.5 + (j + 0.5) / 4 - 60) < 40) inside++
      const t = inside / 16
      return [WHITE[0] * (1 - t) + RED[0] * t, WHITE[1] * (1 - t) + RED[1] * t, WHITE[2] * (1 - t) + RED[2] * t]
    })
    const res = traceImage(img, DEFAULT_TRACE)
    expect(res.palette).toHaveLength(2)
  })

  it('색 개수를 정하면 그만큼 고른다', () => {
    const img = makeImage(90, 30, (x) => (x < 30 ? RED : x < 60 ? BLUE : WHITE))
    expect(traceImage(img, { ...DEFAULT_TRACE, colors: 2 }).palette).toHaveLength(2)
    expect(traceImage(img, { ...DEFAULT_TRACE, colors: 3 }).palette).toHaveLength(3)
  })
})

describe('영역 정리', () => {
  it('작은 점은 둘러싼 색에 합쳐진다', () => {
    const w = 10
    const colors = new Int32Array(100).fill(0)
    colors[55] = 1
    colors[56] = 1
    const merged = mergeSmallRegions(colors, w, 10, 4)
    expect([...merged].every((c) => c === 0)).toBe(true)
    expect(labelRegions(merged, w, 10).regionColor).toHaveLength(1)
  })
})

describe('모서리', () => {
  it('직사각형 둘레의 네 꼭짓점을 찾는다', () => {
    const pts: [number, number][] = []
    for (let x = 0; x < 10; x++) pts.push([x, 0])
    for (let y = 0; y < 6; y++) pts.push([10, y])
    for (let x = 10; x > 0; x--) pts.push([x, 6])
    for (let y = 6; y > 0; y--) pts.push([0, y])
    pts.push([0, 0])
    const c = findCorners(pts, true, 50)
    expect(c.map((i) => pts[i].join(',')).sort()).toEqual(['0,0', '0,6', '10,0', '10,6'])
  })

  it('곡선 뒤집기는 같은 점을 반대로 지난다', () => {
    const rev = reverseSegs(
      [
        { t: 'L', p: [5, 0] },
        { t: 'C', p: [6, 0, 7, 1, 7, 2] },
      ],
      [0, 0],
    )
    expect(rev).toEqual([
      { t: 'C', p: [7, 1, 6, 0, 5, 0] },
      { t: 'L', p: [0, 0] },
    ])
  })
})

describe('출력', () => {
  const img = makeImage(60, 40, (x, y) => (x > 10 && x < 40 && y > 8 && y < 30 ? RED : WHITE))
  const res = traceImage(img, DEFAULT_TRACE)
  const look = { recolor: {}, hidden: [], gapFill: false }

  it('SVG: 색마다 path 하나, 원본 크기로', () => {
    const svg = buildSvg(res, look, { width: 120, height: 80, scale: 2 })
    expect(svg).toContain('viewBox="0 0 120 80"')
    expect(svg.match(/<path /g)).toHaveLength(2)
    expect(svg).toContain('M20 16L80 16 80 60 20 60Z')
  })

  it('배경색을 찾아 뺄 수 있다', () => {
    const bg = backgroundIndex(res.palette)
    expect(res.palette[bg].r).toBeGreaterThan(240)
    const svg = buildSvg(res, { ...look, hidden: [bg], recolor: {} }, { width: 60, height: 40, scale: 1 })
    expect(svg.match(/<path /g)).toHaveLength(1)
  })

  it('색 바꾸기·틈 메우기', () => {
    const red = res.shapes.find((s) => res.palette[s.color].g < 100)!.color
    const svg = buildSvg(res, { recolor: { [red]: '#00ff00' }, hidden: [], gapFill: true }, { width: 60, height: 40, scale: 1 })
    expect(svg).toContain('fill="#00ff00" stroke="#00ff00"')
  })

  it('EPS 머리말과 경로', () => {
    const eps = buildEps(res, look, { width: 60, height: 40, scale: 1 })
    expect(eps.startsWith('%!PS-Adobe-3.0 EPSF-3.0')).toBe(true)
    expect(eps).toContain('%%BoundingBox: 0 0 60 40')
    expect(eps).toContain('moveto')
  })

  it('파일 이름·작업 크기', () => {
    expect(outputName('로고', 'svg')).toBe('로고_벡터.svg')
    expect(outputName('로고', 'png', 4)).toBe('로고_벡터_4x.png')
    expect(outputName('로고', 'ai')).toBe('로고_벡터.ai')
    expect(workingSize(4000, 2000, 1600)).toEqual({ width: 1600, height: 800, scale: 2.5 })
    expect(workingSize(100, 50, 1600).width).toBe(400)
    // 작은 그림은 디테일 한도까지 키운다(보통 최대 2배)
    expect(workingSize(1000, 800, 1600)).toEqual({ width: 1600, height: 1280, scale: 0.625 })
    expect(workingSize(800, 400, 1600).width).toBe(1600)
    expect(workingSize(800, 400, 1000).width).toBe(1000)
    expect(workingSize(1600, 900, 1600).scale).toBe(1)
  })
})

/** 4×4 표본으로 덮인 비율(안티에일리어싱 흉내) */
function coverage(x: number, y: number, inside: (x: number, y: number) => boolean) {
  let n = 0
  for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) if (inside(x - 0.5 + (sx + 0.5) / 4, y - 0.5 + (sy + 0.5) / 4)) n++
  return n / 16
}
const mix = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const CREAM: [number, number, number] = [255, 250, 232]
const INK: [number, number, number] = [34, 34, 34]
const GRAY: [number, number, number] = [85, 85, 85]
const isRedish = (c: { r: number; g: number; b: number }) => c.r > 150 && c.g < 90 && c.b < 90

describe('가는 선·작은 글자·경계 중간색', () => {
  // 넓은 검은 띠 + 1px 남짓한 기울어진 빨간 선(평평한 픽셀이 거의 없음)
  const lineImg = () =>
    makeImage(300, 120, (x, y) => {
      if (y > 80 && y < 110) return INK
      const t = coverage(x, y, (px, py) => Math.abs(py - (20 + px * 0.08)) < 0.6)
      return mix(CREAM, RED, t)
    })
  it('평평한 곳이 없는 가는 선의 색도 팔레트에 들어간다', () => {
    const res = traceImage(lineImg(), DEFAULT_TRACE)
    expect(res.palette.some(isRedish)).toBe(true)
  })
  it('1px 남짓한 기울어진 선이 점선처럼 끊기지 않는다', () => {
    const res = traceImage(lineImg(), { ...DEFAULT_TRACE, minArea: 4 })
    const red = res.shapes.find((s) => isRedish(res.palette[s.color]))!
    expect(red.regions).toBe(1)
  })
  it('파랑·흰색 경계의 중간색이 회색(세 번째 색)으로 빠지지 않는다', () => {
    const img = makeImage(200, 100, (x, y) => {
      if (x > 150 && y > 60) return GRAY
      return mix(WHITE, BLUE, coverage(x, y, (px, py) => (px - 60) ** 2 + (py - 50) ** 2 < 35 ** 2))
    })
    const res = traceImage(img, DEFAULT_TRACE)
    const gray = res.shapes.find((s) => Math.abs(res.palette[s.color].r - 85) < 12 && Math.abs(res.palette[s.color].b - 85) < 12)!
    expect(gray.regions).toBe(1)
  })
  it('45° 언저리의 계단을 모서리로 보지 않는다(큰 원은 모서리 없이)', () => {
    const pts: [number, number][] = []
    // 45° 근처에 3칸 계단이 섞인 격자 경로
    const steps = 'EESSSEEESSEESSSEEESS'.repeat(6)
    let x = 0
    let y = 0
    pts.push([x, y])
    for (const c of steps) {
      if (c === 'E') x++
      else y++
      pts.push([x, y])
    }
    expect(findCorners(pts, false, 50)).toEqual([])
  })
})

