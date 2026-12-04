// 이미지 → 벡터 변환 엔진. 브라우저·워커·테스트 어디서나 돌아가는 순수 함수만 둔다.
//
// 순서
//  1. 색 줄이기   — 많이 쓰인 색을 골라 팔레트를 만들고(자동 또는 개수 지정) 픽셀마다 가장 가까운 색을 붙인다.
//  2. 영역 정리   — 같은 색으로 이어진 덩어리(영역)를 찾고, 너무 작은 덩어리는 이웃 색에 합친다.
//  3. 경계 추적   — 픽셀 사이의 격자선을 따라 영역마다 외곽선·구멍을 그린다.
//                   두 영역이 맞닿은 경계는 한 번만 곡선으로 맞추고 양쪽이 같이 쓴다 → 도형 사이에 틈이 생기지 않는다.
//  4. 곡선 맞춤   — 계단 모양을 펴고, 모서리는 살리고, 나머지는 3차 베지어 곡선으로 맞춘다.

export interface RasterInput {
  width: number
  height: number
  /** RGBA, 길이 width*height*4 */
  data: Uint8ClampedArray
}

export interface TraceOptions {
  /** 0 이면 자동, 2–24 면 그 개수로 */
  colors: number
  /** 이 넓이(작업 이미지 기준 픽셀 수)보다 작은 덩어리는 이웃에 합친다 */
  minArea: number
  /** 곡선 맞춤 허용 오차(작업 이미지 기준 px). 클수록 단순·매끈 */
  tolerance: number
  /** 모서리로 볼 꺾임 각도(도). 작을수록 모서리가 많아진다 */
  cornerAngle: number
}

export const DEFAULT_TRACE: TraceOptions = { colors: 0, minArea: 12, tolerance: 1, cornerAngle: 50 }

export const MAX_COLORS = 24

export interface PaletteColor {
  r: number
  g: number
  b: number
  /** 이 색이 차지하는 비율(0–1, 투명 제외) */
  share: number
  /** 테두리 픽셀 중 이 색의 비율(0–1). 배경색 판단용 */
  borderShare: number
}

/** 경로 조각. 'L' 은 [x,y], 'C' 는 [c1x,c1y,c2x,c2y,x,y] */
export type Seg = { t: 'L'; p: [number, number] } | { t: 'C'; p: [number, number, number, number, number, number] }

export interface Contour {
  start: [number, number]
  segs: Seg[]
}

export interface ColorShape {
  /** palette 인덱스 */
  color: number
  /** 이 색 영역들의 외곽선과 구멍. 회전 방향이 반대라 nonzero 채우기로 구멍이 뚫린다 */
  contours: Contour[]
  /** 영역(덩어리) 수 */
  regions: number
}

export interface TraceResult {
  width: number
  height: number
  palette: PaletteColor[]
  /** 넓은 색부터 */
  shapes: ColorShape[]
}

export type ProgressFn = (stage: string, ratio: number) => void

// ───────────────────────── 색 ─────────────────────────

/** sRGB → CIE Lab (D65) */
export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const lin = (c: number) => {
    c /= 255
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  }
  const R = lin(r)
  const G = lin(g)
  const B = lin(b)
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const fx = f(x)
  const fy = f(y)
  const fz = f(z)
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

/** CIE Lab (D65) → sRGB */
export function labToRgb(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116
  const fx = fy + a / 500
  const fz = fy - b / 200
  const inv = (t: number) => (t > 0.206893 ? t * t * t : (t - 16 / 116) / 7.787)
  const x = inv(fx) * 0.95047
  const y = inv(fy)
  const z = inv(fz) * 1.08883
  const R = x * 3.2406 + y * -1.5372 + z * -0.4986
  const G = x * -0.9689 + y * 1.8758 + z * 0.0415
  const B = x * 0.0557 + y * -0.204 + z * 1.057
  const g = (c: number) => 255 * Math.max(0, Math.min(1, c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055))
  return [g(R), g(G), g(B)]
}

function dist2(a: ArrayLike<number>, ai: number, b: ArrayLike<number>, bi: number) {
  const d0 = a[ai] - b[bi]
  const d1 = a[ai + 1] - b[bi + 1]
  const d2 = a[ai + 2] - b[bi + 2]
  return d0 * d0 + d1 * d1 + d2 * d2
}

const ALPHA_CUTOFF = 128

/** 상하좌우 이웃과 RGB 차이(채널 합)가 모두 작으면 1 */
export function flatMask(img: RasterInput, threshold = 36): Uint8Array {
  const { data, width: w, height: h } = img
  const out = new Uint8Array(w * h)
  const diff = (p: number, q: number) => Math.abs(data[p] - data[q]) + Math.abs(data[p + 1] - data[q + 1]) + Math.abs(data[p + 2] - data[q + 2]) + Math.abs(data[p + 3] - data[q + 3])
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const o = i * 4
      if ((x > 0 && diff(o, o - 4) > threshold) || (x < w - 1 && diff(o, o + 4) > threshold) || (y > 0 && diff(o, o - w * 4) > threshold) || (y < h - 1 && diff(o, o + w * 4) > threshold)) continue
      out[i] = 1
    }
  return out
}

/** 점 c 에서 선분 a–b 까지 거리(RGB) */
function segDist(c: ArrayLike<number>, a: ArrayLike<number>, b: ArrayLike<number>) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2]
  const l2 = abx * abx + aby * aby + abz * abz
  const t = l2 ? Math.max(0, Math.min(1, ((c[0] - a[0]) * abx + (c[1] - a[1]) * aby + (c[2] - a[2]) * abz) / l2)) : 0
  return Math.hypot(c[0] - a[0] - abx * t, c[1] - a[1] - aby * t, c[2] - a[2] - abz * t)
}

const UNEXPLAINED_RGB = 40

/**
 * 경계의 중간색(두 색이 섞인 안티에일리어싱)이 엉뚱한 세 번째 색에 더 가까울 때가 있다
 * (예: 파랑·흰색 경계 픽셀이 회색에 가까움 → 글자 테두리에 회색 띠). 두 색의 섞임으로 훨씬 잘 설명되면
 * 그 두 색 가운데 가까운 쪽으로 보낸다.
 */
function mixedOwner(c: [number, number, number], pal: [number, number, number][], nearest: number): number {
  const k = pal.length
  if (k < 3) return nearest
  const p = pal[nearest]
  const dNear = Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2])
  if (dNear < 20) return nearest
  let bestRes = dNear * 0.5
  let owner = nearest
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      const a = pal[i]
      const b = pal[j]
      const res = segDist(c, a, b)
      if (res >= bestRes) continue
      bestRes = res
      owner = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]) <= Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]) ? i : j
    }
  }
  return owner
}

/**
 * 평평한 곳이 거의 없는 색(가는 선·작은 글자)은 첫 고르기에서 빠진다. 이미 고른 색 하나나
 * 두 색이 섞인 경계 중간색(안티에일리어싱)으로 설명되지 않는 색 통 가운데 많은 것부터 더한다.
 */
function addUnexplained(bins: { c: number; rgb: [number, number, number]; lab: [number, number, number] }[], opaque: number, picked: [number, number, number][], pickedRgb: [number, number, number][], target: number) {
  const minCount = Math.max(12, opaque * 0.00005)
  // 이미 고른 색 하나, 또는 두 색의 섞임에서 얼마나 먼가
  const gap = (rgb: [number, number, number]) => {
    let d = Infinity
    for (let i = 0; i < pickedRgb.length; i++) {
      d = Math.min(d, Math.hypot(rgb[0] - pickedRgb[i][0], rgb[1] - pickedRgb[i][1], rgb[2] - pickedRgb[i][2]))
      for (let j = i + 1; j < pickedRgb.length; j++) d = Math.min(d, segDist(rgb, pickedRgb[i], pickedRgb[j]))
    }
    return d
  }
  const pool = bins.slice(0, 3000)
  while (picked.length < target) {
    // 설명되지 않는 색 통들. 가는 선은 바탕과 섞인 정도가 픽셀마다 달라 여러 통에 흩어지므로
    // 서로 가까운(RGB 56 안) 통을 묶어 세고, 가장 큰 묶음에서 가장 멀리 벗어난(가장 진한) 색을 고른다.
    const un = pool.map((b) => ({ b, g: gap(b.rgb) })).filter((u) => u.g >= UNEXPLAINED_RGB)
    if (!un.length) return
    let seed = -1
    let seedScore = 0
    for (let i = 0; i < un.length; i++) {
      let sc = 0
      for (const v of un) if (Math.hypot(un[i].b.rgb[0] - v.b.rgb[0], un[i].b.rgb[1] - v.b.rgb[1], un[i].b.rgb[2] - v.b.rgb[2]) < 56) sc += v.b.c
      if (sc > seedScore) (seedScore = sc), (seed = i)
    }
    if (seed < 0 || seedScore < minCount) return
    const center = un[seed].b.rgb
    let best = un[seed]
    for (const v of un) {
      if (Math.hypot(center[0] - v.b.rgb[0], center[1] - v.b.rgb[1], center[2] - v.b.rgb[2]) >= 80 || v.b.c < 2) continue
      if (v.g > best.g) best = v
    }
    // 이미 고른 색과 ΔE 20 안쪽(JPEG 가장자리의 바랜 색 등)은 새 색으로 치지 않는다
    if (!picked.every((p) => Math.hypot(p[0] - best.b.lab[0], p[1] - best.b.lab[1], p[2] - best.b.lab[2]) >= 20)) {
      // 이 묶음은 버리고 다음 묶음을 본다
      for (const v of un) if (Math.hypot(center[0] - v.b.rgb[0], center[1] - v.b.rgb[1], center[2] - v.b.rgb[2]) < 80) pool.splice(pool.indexOf(v.b), 1)
      continue
    }
    picked.push(best.b.lab)
    pickedRgb.push(best.b.rgb)
  }
}

/**
 * 팔레트를 고른다.
 * 4비트씩 묶은 색 통에서 많이 쓰인 순으로, 이미 고른 색과 충분히 다른 색만 받는다(그라데이션·안티에일리어싱 중간색은 빠진다).
 * 그다음 k-평균을 몇 번 돌려 실제 색에 맞춘다.
 */
export function choosePalette(img: RasterInput, colors: number): Float32Array {
  const { data, width: w, height: h } = img
  const n = w * h
  // 평평한 픽셀(상하좌우 이웃과 색 차이가 작은 곳)만 팔레트 후보로 쓴다.
  // 경계의 중간색(안티에일리어싱·흐림·JPEG 번짐)은 여기서 빠진다.
  const flat = flatMask(img)
  type Bin = { c: number; r: number; g: number; b: number }
  const collect = (onlyFlat: boolean) => {
    const bins = new Map<number, Bin>()
    let count = 0
    for (let i = 0; i < n; i++) {
      const o = i * 4
      if (data[o + 3] < ALPHA_CUTOFF || (onlyFlat && !flat[i])) continue
      count++
      const key = ((data[o] >> 4) << 8) | ((data[o + 1] >> 4) << 4) | (data[o + 2] >> 4)
      const bin = bins.get(key)
      if (bin) {
        bin.c++
        bin.r += data[o]
        bin.g += data[o + 1]
        bin.b += data[o + 2]
      } else bins.set(key, { c: 1, r: data[o], g: data[o + 1], b: data[o + 2] })
    }
    return { count, sorted: [...bins.values()].sort((a, b) => b.c - a.c).map((b) => ({ c: b.c, rgb: [b.r / b.c, b.g / b.c, b.b / b.c] as [number, number, number], lab: rgbToLab(b.r / b.c, b.g / b.c, b.b / b.c) })) }
  }
  const all = collect(false)
  const opaque = all.count
  const flatSet = collect(true)
  // 평평한 곳이 너무 적으면(사진·잔무늬) 전체를 쓴다
  const primary = flatSet.count >= opaque * 0.05 ? flatSet : all
  const flatOk = primary === flatSet
  if (opaque === 0) return new Float32Array(0)

  const auto = colors <= 0
  const target = auto ? MAX_COLORS : Math.min(MAX_COLORS, Math.max(1, Math.round(colors)))
  const picked: [number, number, number][] = []
  const pickedRgb: [number, number, number][] = []
  // 자동: 서로 ΔE 14 이상 떨어진 색만, 전체의 0.15% 이상 쓰인 통만, 99.3% 를 덮으면 그만.
  // 개수 지정: 거리 기준을 낮춰 가며 원하는 개수를 채운다.
  const pass = (src: { count: number; sorted: { c: number; rgb: [number, number, number]; lab: [number, number, number] }[] }, minDE: number, minShare: number) => {
    let covered = 0
    for (const b of src.sorted) {
      if (picked.length >= target) break
      if (auto && covered / src.count > 0.995) break
      covered += b.c
      if (b.c / src.count < minShare) continue
      const lab = b.lab
      let near = false
      for (const p of picked) {
        if (Math.hypot(p[0] - lab[0], p[1] - lab[1], p[2] - lab[2]) < minDE) {
          near = true
          break
        }
      }
      if (!near) {
        picked.push(lab)
        pickedRgb.push(b.rgb)
      }
    }
  }
  let firstPass = 0
  if (auto) {
    pass(primary, 12, 0.001)
    firstPass = picked.length
    if (flatOk) addUnexplained(all.sorted, opaque, picked, pickedRgb, target)
  }
  else
    for (const de of [22, 14, 9, 5, 2, 0.5]) {
      if (picked.length >= target) break
      pass(primary, de, 0)
      if (picked.length < target && flatOk) pass(all, de, 0)
    }
  if (picked.length === 0) picked.push(all.sorted[0].lab)

  // k-평균: 표본 픽셀(최대 6만)로 중심을 다듬는다.
  const k = picked.length
  const centers = new Float32Array(k * 3)
  picked.forEach((p, i) => centers.set(p, i * 3))
  const step = Math.max(1, Math.floor(n / 60000))
  const sample: number[] = []
  for (let i = 0; i < n; i += step) {
    const o = i * 4
    if (data[o + 3] < ALPHA_CUTOFF || (flatOk && auto && !flat[i])) continue
    sample.push(...rgbToLab(data[o], data[o + 1], data[o + 2]))
  }
  const s = Float32Array.from(sample)
  const sums = new Float64Array(k * 4)
  for (let iter = 0; iter < 6; iter++) {
    sums.fill(0)
    for (let i = 0; i < s.length; i += 3) {
      let best = 0
      let bd = Infinity
      for (let c = 0; c < k; c++) {
        const d = dist2(s, i, centers, c * 3)
        if (d < bd) {
          bd = d
          best = c
        }
      }
      // 중심에서 아주 먼 픽셀(경계의 중간색)은 중심을 끌어당기지 않게 뺀다
      if (auto && bd > 30 * 30) continue
      sums[best * 4] += s[i]
      sums[best * 4 + 1] += s[i + 1]
      sums[best * 4 + 2] += s[i + 2]
      sums[best * 4 + 3]++
    }
    for (let c = 0; c < k; c++) {
      const cnt = sums[c * 4 + 3]
      if (!cnt) continue
      centers[c * 3] = sums[c * 4] / cnt
      centers[c * 3 + 1] = sums[c * 4 + 1] / cnt
      centers[c * 3 + 2] = sums[c * 4 + 2] / cnt
    }
  }
  if (!auto) return centers
  // 자동: 다듬은 뒤에도 너무 비슷한 색(ΔE 13 미만, JPEG 얼룩 등)은 하나로 합친다
  // 가는 선 등으로 더한 색은 평평한 표본이 없어 세기가 0일 수 있다 → 1로(합칠 때 0으로 나누지 않게)
  // 첫 고르기에서 들어온 색 가운데 평평한 픽셀이 아주 적고(1.5% 미만) 다른 색과 ΔE 28 안쪽이면
  // JPEG 가장자리의 바랜 색 같은 얼룩으로 보고 합친다(가는 선으로 더한 색은 제외).
  const list = Array.from({ length: k }, (_, c) => ({ lab: [centers[c * 3], centers[c * 3 + 1], centers[c * 3 + 2]], n: sums[c * 4 + 3] || 1, added: c >= firstPass }))
  const totalN = list.reduce((t, c) => t + c.n, 0)
  for (;;) {
    let bi = -1
    let bj = -1
    let bd = Infinity
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const d = Math.hypot(list[i].lab[0] - list[j].lab[0], list[i].lab[1] - list[j].lab[1], list[i].lab[2] - list[j].lab[2])
        const minor = (c: (typeof list)[number]) => !c.added && c.n < totalN * 0.015
        // 가는 선으로 더한 색도 다듬은 뒤 기존 색과 ΔE 20 안쪽으로 붙었으면 합친다
        const merge = d < 13 || (d < 28 && (minor(list[i]) || minor(list[j]))) || (d < 20 && (list[i].added || list[j].added))
        if (merge && d < bd) (bd = d), (bi = i), (bj = j)
      }
    if (bi < 0) break
    const a = list[bi]
    const b = list[bj]
    const tot = a.n + b.n || 1
    a.lab = a.lab.map((v, t) => (v * a.n + b.lab[t] * b.n) / tot)
    a.n = tot
    a.added = a.added && b.added
    list.splice(bj, 1)
  }
  return Float32Array.from(list.flatMap((c) => c.lab))
}

/** 픽셀마다 가장 가까운 팔레트 번호(투명은 -1) */
export function assignColors(img: RasterInput, centers: Float32Array): Int32Array {
  const n = img.width * img.height
  const k = centers.length / 3
  const out = new Int32Array(n)
  const cache = new Map<number, number>()
  const { data } = img
  const rgb = Array.from({ length: k }, (_, c) => labToRgb(centers[c * 3], centers[c * 3 + 1], centers[c * 3 + 2]))
  for (let i = 0; i < n; i++) {
    const o = i * 4
    if (data[o + 3] < ALPHA_CUTOFF || k === 0) {
      out[i] = -1
      continue
    }
    const key = (data[o] << 16) | (data[o + 1] << 8) | data[o + 2]
    let best = cache.get(key)
    if (best === undefined) {
      const lab = rgbToLab(data[o], data[o + 1], data[o + 2])
      let bd = Infinity
      best = 0
      for (let c = 0; c < k; c++) {
        const d = dist2(lab, 0, centers, c * 3)
        if (d < bd) {
          bd = d
          best = c
        }
      }
      best = mixedOwner([data[o], data[o + 1], data[o + 2]], rgb, best)
      cache.set(key, best)
    }
    out[i] = best
  }
  return rescueThinLines(img, out, rgb)
}

/**
 * 1px 안팎의 가는 선은 두 픽셀에 반씩 걸쳐 그려져(안티에일리어싱) 가까운 색으로만 나누면 배경이 되어 점선처럼 끊긴다.
 * 배경 A 와 선 색 B 가 섞인 픽셀(B 쪽 비율 0.3–0.5)이 가로나 세로로 양옆보다 B 에 더 가까우면(능선) B 로 본다.
 * 두꺼운 도형의 가장자리는 안쪽 이웃이 더 진하므로 능선이 아니라 바뀌지 않는다.
 */
function rescueThinLines(img: RasterInput, labels: Int32Array, pal: [number, number, number][]): Int32Array {
  const k = pal.length
  if (k < 2) return labels
  const { data, width: w, height: h } = img
  const out = labels.slice()
  const frac = (q: number, a: [number, number, number], b: [number, number, number]) => {
    const o = q * 4
    const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2]
    const l2 = abx * abx + aby * aby + abz * abz || 1
    return Math.max(0, Math.min(1, ((data[o] - a[0]) * abx + (data[o + 1] - a[1]) * aby + (data[o + 2] - a[2]) * abz) / l2))
  }
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x
      const A = labels[p]
      if (A < 0) continue
      const o = p * 4
      const a = pal[A]
      if (Math.hypot(data[o] - a[0], data[o + 1] - a[1], data[o + 2] - a[2]) < 24) continue
      let bestB = -1
      let bestRes = 30
      let bestF = 0
      for (let B = 0; B < k; B++) {
        if (B === A) continue
        const b = pal[B]
        const f = frac(p, a, b)
        if (f < 0.3) continue
        const res = Math.hypot(data[o] - (a[0] + (b[0] - a[0]) * f), data[o + 1] - (a[1] + (b[1] - a[1]) * f), data[o + 2] - (a[2] + (b[2] - a[2]) * f))
        if (res < bestRes) (bestRes = res), (bestB = B), (bestF = f)
      }
      if (bestB < 0) continue
      const b = pal[bestB]
      // 양옆이 모두 배경 A 일 때만(다른 도형의 가장자리에 붙은 픽셀은 제외)
      // 곧은 경계를 따라 놓인 이웃(값이 같음)은 능선이 아니다 → 적어도 한쪽은 뚜렷이 옅어야 한다
      const ridge = (q1: number, q2: number) => {
        if (labels[q1] !== A || labels[q2] !== A) return false
        const f1 = frac(q1, a, b)
        const f2 = frac(q2, a, b)
        return bestF >= f1 && bestF >= f2 && bestF - Math.min(f1, f2) >= 0.25
      }
      if (ridge(p - 1, p + 1) || ridge(p - w, p + w)) out[p] = bestB
    }
  return out
}

// ───────────────────────── 영역 ─────────────────────────

/** 4방향으로 이어진 같은 색 덩어리에 번호를 붙인다. */
export function labelRegions(colors: Int32Array, w: number, h: number): { ids: Int32Array; regionColor: number[]; regionSize: number[] } {
  const ids = new Int32Array(w * h).fill(-1)
  const regionColor: number[] = []
  const regionSize: number[] = []
  const stack = new Int32Array(w * h)
  for (let start = 0; start < w * h; start++) {
    if (ids[start] !== -1) continue
    const col = colors[start]
    const id = regionColor.length
    let top = 0
    let size = 0
    stack[top++] = start
    ids[start] = id
    while (top) {
      const p = stack[--top]
      size++
      const x = p % w
      const y = (p - x) / w
      if (x > 0 && ids[p - 1] === -1 && colors[p - 1] === col) (ids[p - 1] = id), (stack[top++] = p - 1)
      if (x < w - 1 && ids[p + 1] === -1 && colors[p + 1] === col) (ids[p + 1] = id), (stack[top++] = p + 1)
      if (y > 0 && ids[p - w] === -1 && colors[p - w] === col) (ids[p - w] = id), (stack[top++] = p - w)
      if (y < h - 1 && ids[p + w] === -1 && colors[p + w] === col) (ids[p + w] = id), (stack[top++] = p + w)
    }
    regionColor.push(col)
    regionSize.push(size)
  }
  return { ids, regionColor, regionSize }
}

/**
 * 작은 덩어리를 가장 길게 맞닿은 이웃 색으로 바꾼다. 투명(-1)은 다른 색으로 바뀌지 않지만,
 * 투명에 둘러싸인 작은 점은 투명이 된다.
 */
export function mergeSmallRegions(colors: Int32Array, w: number, h: number, minArea: number): Int32Array {
  if (minArea <= 1) return colors
  const out = colors.slice()
  for (let round = 0; round < 6; round++) {
    const { ids, regionColor, regionSize } = labelRegions(out, w, h)
    const small: number[] = []
    for (let r = 0; r < regionSize.length; r++) if (regionColor[r] >= 0 && regionSize[r] < minArea) small.push(r)
    if (!small.length) break
    small.sort((a, b) => regionSize[a] - regionSize[b])
    const isSmall = new Uint8Array(regionSize.length)
    for (const r of small) isSmall[r] = 1
    // 덩어리별 맞닿은 이웃 색 세기
    const touch = new Map<number, Map<number, number>>()
    const add = (r: number, c: number) => {
      let m = touch.get(r)
      if (!m) touch.set(r, (m = new Map()))
      m.set(c, (m.get(c) ?? 0) + 1)
    }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = y * w + x
        const r = ids[p]
        if (!isSmall[r]) continue
        if (x > 0 && ids[p - 1] !== r) add(r, out[p - 1])
        if (x < w - 1 && ids[p + 1] !== r) add(r, out[p + 1])
        if (y > 0 && ids[p - w] !== r) add(r, out[p - w])
        if (y < h - 1 && ids[p + w] !== r) add(r, out[p + w])
      }
    const newColor = new Map<number, number>()
    let changed = false
    for (const r of small) {
      const m = touch.get(r)
      if (!m) continue // 이미지 전체가 한 덩어리
      let best = -2
      let bc = -1
      for (const [c, cnt] of m) if (c !== regionColor[r] && cnt > bc) (bc = cnt), (best = c)
      if (best === -2) continue
      newColor.set(r, best)
      changed = true
    }
    if (!changed) break
    for (let p = 0; p < out.length; p++) {
      const c = newColor.get(ids[p])
      if (c !== undefined) out[p] = c
    }
  }
  return out
}

/** 3×3 다수결 한 번 — 경계의 외톨이 픽셀(안티에일리어싱 잔여)을 정리한다. 투명은 건드리지 않는다. */
export function majorityFilter(colors: Int32Array, w: number, h: number): Int32Array {
  const out = colors.slice()
  const counts = new Map<number, number>()
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x
      const self = colors[p]
      if (self < 0) continue
      counts.clear()
      let same = 0
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue
          const c = colors[p + dy * w + dx]
          if (c === self) same++
          else counts.set(c, (counts.get(c) ?? 0) + 1)
        }
      if (same >= 2) continue
      let best = self
      let bc = 0
      for (const [c, cnt] of counts) if (c >= 0 && cnt > bc) (bc = cnt), (best = c)
      if (bc >= 5) out[p] = best
    }
  return out
}

// ───────────────────────── 경계 추적 ─────────────────────────

// 방향: 0 동(E) 1 남(S) 2 서(W) 3 북(N). 화면 좌표(y 아래로).
const DX = [1, 0, -1, 0]
const DY = [0, 1, 0, -1]

interface Chain {
  /** 격자 꼭짓점 좌표 [x0,y0,x1,y1,...] */
  pts: number[]
  closed: boolean
  fitted?: FittedChain
}

interface ChainRef {
  id: number
  reversed: boolean
}

/**
 * 영역마다 경계선(외곽 + 구멍)을 격자선으로 따라간다.
 * 진행 방향의 왼쪽이 늘 그 영역이다. 이웃과 공유하는 구간(체인)은 꼭짓점 3개 이상 영역이 만나는 곳(분기점)에서 끊는다.
 */
export function traceBoundaries(ids: Int32Array, w: number, h: number) {
  const W1 = w + 1
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? -2 : ids[y * w + x])
  // 방향별 왼쪽·오른쪽 픽셀
  const leftPx = (x: number, y: number, d: number) => (d === 0 ? at(x, y - 1) : d === 1 ? at(x, y) : d === 2 ? at(x - 1, y) : at(x - 1, y - 1))
  const rightPx = (x: number, y: number, d: number) => (d === 0 ? at(x, y) : d === 1 ? at(x - 1, y) : d === 2 ? at(x - 1, y - 1) : at(x, y - 1))
  const isEdgeOf = (x: number, y: number, d: number, r: number) => leftPx(x, y, d) === r && rightPx(x, y, d) !== r
  const isJunction = (x: number, y: number) => {
    const tl = at(x - 1, y - 1)
    const tr = at(x, y - 1)
    const bl = at(x - 1, y)
    const br = at(x, y)
    let distinct = 1
    if (tr !== tl) distinct++
    if (bl !== tl && bl !== tr) distinct++
    if (br !== tl && br !== tr && br !== bl) distinct++
    if (distinct >= 3) return true
    return distinct === 2 && tl === br && tr === bl // 대각선으로 만나는 안장점
  }
  const visited = new Uint8Array(W1 * (h + 1) * 4)
  const edgeId = (x: number, y: number, d: number) => (y * W1 + x) * 4 + d

  const chains: Chain[] = []
  const byLastEdge = new Map<number, number>()
  const regionContours = new Map<number, ChainRef[][]>()

  for (let y = 0; y <= h; y++)
    for (let x = 0; x <= w; x++)
      for (let d = 0; d < 4; d++) {
        if (visited[edgeId(x, y, d)]) continue
        const r = leftPx(x, y, d)
        if (r < 0 || !isEdgeOf(x, y, d, r)) continue
        // 한 바퀴 따라가기
        const vx: number[] = []
        const vy: number[] = []
        const ed: number[] = []
        let cx = x
        let cy = y
        let cd = d
        for (let guard = 0; guard < 8 * (w + 2) * (h + 2); guard++) {
          visited[edgeId(cx, cy, cd)] = 1
          vx.push(cx)
          vy.push(cy)
          ed.push(cd)
          cx += DX[cd]
          cy += DY[cd]
          // 왼쪽 → 직진 → 오른쪽 순으로 다음 경계를 고른다(영역 쪽으로 붙어 돈다)
          let nd = -1
          for (const t of [3, 0, 1]) {
            const dd = (cd + t) & 3
            if (isEdgeOf(cx, cy, dd, r)) {
              nd = dd
              break
            }
          }
          if (nd < 0) break
          cd = nd
          if (cx === x && cy === y && cd === d) break
        }
        const m = vx.length
        // 분기점 위치
        const junc: number[] = []
        for (let i = 0; i < m; i++) if (isJunction(vx[i], vy[i])) junc.push(i)
        let starts: number[]
        if (junc.length === 0) {
          // 분기점이 없는 고리: 양쪽 영역이 같은 시작점을 쓰도록 가장 작은 꼭짓점에서 시작
          let best = 0
          for (let i = 1; i < m; i++) if (vy[i] * W1 + vx[i] < vy[best] * W1 + vx[best]) best = i
          starts = [best]
        } else starts = junc
        const refs: ChainRef[] = []
        for (let s = 0; s < starts.length; s++) {
          const a = starts[s]
          const b = s + 1 < starts.length ? starts[s + 1] : starts[0] + m
          const firstEdge = edgeId(vx[a], vy[a], ed[a])
          const lastIdx = (b - 1) % m
          const lastEdge = edgeId(vx[lastIdx], vy[lastIdx], ed[lastIdx])
          // 이웃이 이미 같은 구간을 만들었으면(반대 방향) 그것을 뒤집어 쓴다
          const rx = vx[a] + DX[ed[a]]
          const ry = vy[a] + DY[ed[a]]
          const reverseFirst = edgeId(rx, ry, (ed[a] + 2) & 3)
          const found = byLastEdge.get(reverseFirst)
          if (found !== undefined) {
            refs.push({ id: found, reversed: true })
            continue
          }
          const pts: number[] = []
          for (let i = a; i <= b; i++) {
            const k = i % m
            pts.push(vx[k], vy[k])
          }
          const id = chains.length
          chains.push({ pts, closed: junc.length === 0 })
          byLastEdge.set(lastEdge, id)
          refs.push({ id, reversed: false })
        }
        let list = regionContours.get(r)
        if (!list) regionContours.set(r, (list = []))
        list.push(refs)
      }
  return { chains, regionContours }
}

// ───────────────────────── 곡선 맞춤 ─────────────────────────

type P = [number, number]

const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]]
const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1]]
const mul = (a: P, s: number): P => [a[0] * s, a[1] * s]
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1]
const len = (a: P) => Math.hypot(a[0], a[1])
const norm = (a: P): P => {
  const l = len(a)
  return l > 1e-12 ? [a[0] / l, a[1] / l] : [0, 0]
}

function bez(c: P[], t: number): P {
  const mt = 1 - t
  const a = mt * mt * mt
  const b = 3 * mt * mt * t
  const d = 3 * mt * t * t
  const e = t * t * t
  return [a * c[0][0] + b * c[1][0] + d * c[2][0] + e * c[3][0], a * c[0][1] + b * c[1][1] + d * c[2][1] + e * c[3][1]]
}

function chordParams(pts: P[], first: number, last: number) {
  const u = [0]
  for (let i = first + 1; i <= last; i++) u.push(u[u.length - 1] + len(sub(pts[i], pts[i - 1])))
  const total = u[u.length - 1] || 1
  return u.map((v) => v / total)
}

function generateBezier(pts: P[], first: number, last: number, u: number[], tHat1: P, tHat2: P): P[] {
  const p0 = pts[first]
  const p3 = pts[last]
  let c00 = 0
  let c01 = 0
  let c11 = 0
  let x0 = 0
  let x1 = 0
  for (let i = 0; i < u.length; i++) {
    const t = u[i]
    const mt = 1 - t
    const b0 = mt * mt * mt
    const b1 = 3 * mt * mt * t
    const b2 = 3 * mt * t * t
    const b3 = t * t * t
    const a1 = mul(tHat1, b1)
    const a2 = mul(tHat2, b2)
    c00 += dot(a1, a1)
    c01 += dot(a1, a2)
    c11 += dot(a2, a2)
    const tmp = sub(pts[first + i], add(mul(p0, b0 + b1), mul(p3, b2 + b3)))
    x0 += dot(a1, tmp)
    x1 += dot(a2, tmp)
  }
  const det = c00 * c11 - c01 * c01
  let alphaL = det === 0 ? 0 : (x0 * c11 - x1 * c01) / det
  let alphaR = det === 0 ? 0 : (c00 * x1 - c01 * x0) / det
  const segLen = len(sub(p3, p0))
  const eps = 1e-6 * segLen
  if (alphaL < eps || alphaR < eps) alphaL = alphaR = segLen / 3
  return [p0, add(p0, mul(tHat1, alphaL)), add(p3, mul(tHat2, alphaR)), p3]
}

function maxError(pts: P[], first: number, last: number, c: P[], u: number[]) {
  let maxD = 0
  let split = Math.floor((first + last) / 2)
  for (let i = first + 1; i < last; i++) {
    const p = bez(c, u[i - first])
    const d = (p[0] - pts[i][0]) ** 2 + (p[1] - pts[i][1]) ** 2
    if (d >= maxD) {
      maxD = d
      split = i
    }
  }
  return { maxD, split }
}

function reparameterize(pts: P[], first: number, c: P[], u: number[]) {
  const d1 = [mul(sub(c[1], c[0]), 3), mul(sub(c[2], c[1]), 3), mul(sub(c[3], c[2]), 3)]
  const d2 = [mul(sub(d1[1], d1[0]), 2), mul(sub(d1[2], d1[1]), 2)]
  return u.map((t, i) => {
    const p = pts[first + i]
    const q = bez(c, t)
    const mt = 1 - t
    const q1: P = [mt * mt * d1[0][0] + 2 * mt * t * d1[1][0] + t * t * d1[2][0], mt * mt * d1[0][1] + 2 * mt * t * d1[1][1] + t * t * d1[2][1]]
    const q2: P = [mt * d2[0][0] + t * d2[1][0], mt * d2[0][1] + t * d2[1][1]]
    const diff = sub(q, p)
    const den = dot(q1, q1) + dot(diff, q2)
    if (Math.abs(den) < 1e-12) return t
    const nt = t - dot(diff, q1) / den
    return nt < 0 ? 0 : nt > 1 ? 1 : nt
  })
}

/** 점들을 허용 오차 안에서 3차 베지어 곡선 여러 개로 맞춘다(끝 접선 고정). */
function fitCubic(pts: P[], first: number, last: number, tHat1: P, tHat2: P, err: number, out: Seg[], depth = 0) {
  const n = last - first + 1
  if (n === 2 || depth > 24) {
    out.push({ t: 'L', p: [pts[last][0], pts[last][1]] })
    return
  }
  // 거의 직선이면 선분 하나
  const a = pts[first]
  const b = pts[last]
  const ab = sub(b, a)
  const abl = len(ab)
  if (abl > 0) {
    let straight = true
    for (let i = first + 1; i < last; i++) {
      const ap = sub(pts[i], a)
      const cross = Math.abs(ab[0] * ap[1] - ab[1] * ap[0]) / abl
      const along = dot(ap, ab) / abl
      if (cross > err * 0.9 || along < -err || along > abl + err) {
        straight = false
        break
      }
    }
    if (straight) {
      out.push({ t: 'L', p: [b[0], b[1]] })
      return
    }
  }
  const err2 = err * err
  let u = chordParams(pts, first, last)
  let c = generateBezier(pts, first, last, u, tHat1, tHat2)
  let { maxD, split } = maxError(pts, first, last, c, u)
  if (maxD < err2) {
    out.push({ t: 'C', p: [c[1][0], c[1][1], c[2][0], c[2][1], c[3][0], c[3][1]] })
    return
  }
  if (maxD < err2 * 9) {
    for (let i = 0; i < 6; i++) {
      u = reparameterize(pts, first, c, u)
      c = generateBezier(pts, first, last, u, tHat1, tHat2)
      ;({ maxD, split } = maxError(pts, first, last, c, u))
      if (maxD < err2) {
        out.push({ t: 'C', p: [c[1][0], c[1][1], c[2][0], c[2][1], c[3][0], c[3][1]] })
        return
      }
    }
  }
  if (split <= first) split = first + 1
  if (split >= last) split = last - 1
  const center = norm(sub(pts[split - 1], pts[split + 1]))
  fitCubic(pts, first, split, tHat1, center, err, out, depth + 1)
  fitCubic(pts, split, last, mul(center, -1), tHat2, err, out, depth + 1)
}

/** 모서리 꼭짓점 찾기: 앞뒤 k칸을 이은 방향이 기준 이상 꺾이고 그 근처에서 가장 많이 꺾인 곳 */
export function findCorners(pts: P[], closed: boolean, cornerAngle: number): number[] {
  const m = closed ? pts.length - 1 : pts.length // 닫힌 체인은 마지막 점 = 첫 점
  if (m < 4) return []
  // 살피는 폭: 격자 계단 하나(예: 45° 곡선에서 생기는 3칸 계단)를 모서리로 오해하지 않도록 긴 선은 7칸까지 본다
  const k = Math.max(2, Math.min(7, Math.floor(m / 8)))
  // 아주 작은 고리(작은 구멍·점)는 조금만 굽어도 크게 꺾여 보이니 기준을 높인다
  const threshold = cornerAngle + Math.max(0, 4 - k) * 14
  const turn = new Float64Array(m)
  const get = (i: number) => pts[closed ? ((i % m) + m) % m : i]
  for (let i = 0; i < m; i++) {
    if (!closed && (i < k || i > m - 1 - k)) continue
    const a = sub(get(i), get(i - k))
    const b = sub(get(i + k), get(i))
    const la = len(a)
    const lb = len(b)
    if (!la || !lb) continue
    const cos = Math.max(-1, Math.min(1, dot(a, b) / (la * lb)))
    turn[i] = (Math.acos(cos) * 180) / Math.PI
  }
  const out: number[] = []
  for (let i = 0; i < m; i++) {
    if (turn[i] < threshold) continue
    let isMax = true
    for (let j = 1; j <= k && isMax; j++) {
      const pi = closed ? (i - j + m) % m : i - j
      const ni = closed ? (i + j) % m : i + j
      if (pi >= 0 && turn[pi] > turn[i]) isMax = false
      if (pi >= 0 && turn[pi] === turn[i] && out.includes(pi)) isMax = false
      if (ni < m && turn[ni] > turn[i]) isMax = false
    }
    if (isMax) out.push(i)
  }
  return out
}

/** 두 직선(a1→a2, b1→b2)의 교점 */
function intersect(a1: P, a2: P, b1: P, b2: P): P | null {
  const d1 = sub(a2, a1)
  const d2 = sub(b2, b1)
  const den = d1[0] * d2[1] - d1[1] * d2[0]
  if (Math.abs(den) < 1e-9) return null
  const t = ((b1[0] - a1[0]) * d2[1] - (b1[1] - a1[1]) * d2[0]) / den
  return [a1[0] + d1[0] * t, a1[1] + d1[1] * t]
}

interface Break {
  /** 이 꺾임이 차지하는 꼭짓점 범위(가까운 모서리 여럿을 하나로 묶은 것) */
  i0: number
  i1: number
  /** 곡선이 지날 점(모서리면 양쪽 변을 늘여 만난 점) */
  p: P
}

/**
 * 가까운 모서리(3칸 이내)를 하나로 묶는다. 안티에일리어싱으로 모서리 픽셀이 빠져 생긴 작은 깎임을
 * 양쪽 변을 늘여 만난 점으로 바꿔 날카로운 모서리를 되살린다.
 */
function cornerBreaks(pts: P[], m: number, closed: boolean, corners: number[]): Break[] {
  const at = (i: number) => pts[closed ? ((i % m) + m) % m : Math.max(0, Math.min(m - 1, i))]
  const groups: number[][] = []
  for (const c of corners) {
    const g = groups[groups.length - 1]
    if (g && c - g[g.length - 1] <= 3) g.push(c)
    else groups.push([c])
  }
  // 닫힌 고리에서 끝과 처음이 붙어 있으면 합친다
  if (closed && groups.length > 1) {
    const first = groups[0]
    const last = groups[groups.length - 1]
    if (first[0] + m - last[last.length - 1] <= 3) {
      groups.pop()
      groups[0] = [...last.map((i) => i - m), ...first]
    }
  }
  const span = Math.max(3, Math.min(7, Math.floor(m / 6)))
  return groups.map((g) => {
    const g0 = g[0]
    const g1 = g[g.length - 1]
    const mid = at(Math.round((g0 + g1) / 2))
    // 들어오는 변(g0-span..g0-2)과 나가는 변(g1+2..g1+span)을 늘여 만나는 점
    const q = intersect(at(g0 - span), at(g0 - 2), at(g1 + 2), at(g1 + span))
    if (q && len(sub(q, mid)) <= 3) return { i0: g0 - 1, i1: g1 + 1, p: q }
    return { i0: g0, i1: g1, p: mid }
  })
}

const SMOOTH_PASSES = 3

/** a 꼭짓점 → b 꼭짓점 구간을 편다: 양 끝은 지정한 점, 사이는 변의 가운데 점, 그리고 가볍게 다듬기 */
function buildRun(pts: P[], m: number, closed: boolean, from: Break, to: Break): P[] {
  const at = (i: number) => pts[closed ? ((i % m) + m) % m : i]
  const run: P[] = [from.p]
  for (let i = from.i1; i < to.i0; i++) {
    const p = at(i)
    const q = at(i + 1)
    run.push([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2])
  }
  run.push(to.p)
  smoothInPlace(run)
  return run
}

function smoothInPlace(run: P[]) {
  for (let it = 0; it < SMOOTH_PASSES; it++) {
    const prev = run.map((p) => [p[0], p[1]] as P)
    for (let i = 1; i < run.length - 1; i++) {
      run[i] = [prev[i - 1][0] * 0.25 + prev[i][0] * 0.5 + prev[i + 1][0] * 0.25, prev[i - 1][1] * 0.25 + prev[i][1] * 0.5 + prev[i + 1][1] * 0.25]
    }
  }
}

function fitRun(run: P[], err: number, out: Seg[], t1?: P, t2?: P) {
  if (run.length < 2) return
  if (run.length === 2) {
    out.push({ t: 'L', p: [run[1][0], run[1][1]] })
    return
  }
  const lead = Math.min(run.length - 1, 3)
  fitCubic(run, 0, run.length - 1, t1 ?? norm(sub(run[lead], run[0])), t2 ?? norm(sub(run[run.length - 1 - lead], run[run.length - 1])), err, out)
}

export interface FittedChain {
  /** 곡선의 시작점. 열린 체인은 언제나 첫 꼭짓점, 닫힌 고리는 첫 모서리일 수 있다 */
  start: [number, number]
  segs: Seg[]
}

/** 체인 하나를 곡선으로 */
export function fitChain(flat: number[], closed: boolean, opts: Pick<TraceOptions, 'tolerance' | 'cornerAngle'>): FittedChain {
  const pts: P[] = []
  for (let i = 0; i < flat.length; i += 2) pts.push([flat[i], flat[i + 1]])
  const out: Seg[] = []
  if (pts.length < 2) return { start: pts[0] ?? [0, 0], segs: out }
  const err = Math.max(0.05, opts.tolerance)
  const m = closed ? pts.length - 1 : pts.length
  const corners = findCorners(pts, closed, opts.cornerAngle)

  if (!closed) {
    // 양 끝(분기점)은 이웃과 공유하므로 그대로 둔다
    const inner = cornerBreaks(pts, m, false, corners.filter((c) => c > 0 && c < m - 1)).filter((b) => b.i0 > 0 && b.i1 < m - 1)
    const breaks: Break[] = [{ i0: 0, i1: 0, p: pts[0] }, ...inner, { i0: m - 1, i1: m - 1, p: pts[m - 1] }]
    for (let i = 0; i + 1 < breaks.length; i++) fitRun(buildRun(pts, m, false, breaks[i], breaks[i + 1]), err, out)
    return { start: pts[0], segs: out }
  }

  if (corners.length === 0) {
    // 모서리 없는 고리: 가운데 점들로 한 바퀴, 시작점에서 접선을 이어 매끄럽게 닫는다
    const ring: P[] = []
    for (let i = 0; i < m; i++) ring.push([(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2])
    // 고리 전체를 다듬는다(양 끝 고정 없이)
    for (let it = 0; it < SMOOTH_PASSES; it++) {
      const prev = ring.map((p) => [p[0], p[1]] as P)
      for (let i = 0; i < m; i++) {
        const a = prev[(i - 1 + m) % m]
        const c = prev[(i + 1) % m]
        ring[i] = [a[0] * 0.25 + prev[i][0] * 0.5 + c[0] * 0.25, a[1] * 0.25 + prev[i][1] * 0.5 + c[1] * 0.25]
      }
    }
    ring.push(ring[0])
    if (ring.length < 4) {
      for (let i = 1; i < ring.length; i++) out.push({ t: 'L', p: [ring[i][0], ring[i][1]] })
      return { start: ring[0], segs: out }
    }
    const tc = norm(sub(ring[1], ring[ring.length - 2]))
    fitCubic(ring, 0, ring.length - 1, tc, mul(tc, -1), err, out)
    return { start: ring[0], segs: out }
  }

  // 모서리 있는 고리: 첫 모서리에서 시작해 모서리마다 끊어 한 바퀴
  const breaks = cornerBreaks(pts, m, true, corners)
  for (let i = 0; i < breaks.length; i++) {
    const from = breaks[i]
    const to = i + 1 < breaks.length ? breaks[i + 1] : { i0: breaks[0].i0 + m, i1: breaks[0].i1 + m, p: breaks[0].p }
    fitRun(buildRun(pts, m, true, from, to), err, out)
  }
  return { start: breaks[0].p, segs: out }
}

/** 경로 조각을 반대로(끝점 → 시작점). start 는 원래 체인의 첫 점. */
export function reverseSegs(segs: Seg[], start: P): Seg[] {
  const out: Seg[] = []
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i]
    const prevEnd: P = i > 0 ? endOf(segs[i - 1]) : start
    if (s.t === 'L') out.push({ t: 'L', p: [prevEnd[0], prevEnd[1]] })
    else out.push({ t: 'C', p: [s.p[2], s.p[3], s.p[0], s.p[1], prevEnd[0], prevEnd[1]] })
  }
  return out
}

export function endOf(s: Seg): P {
  return s.t === 'L' ? [s.p[0], s.p[1]] : [s.p[4], s.p[5]]
}

// ───────────────────────── 전체 ─────────────────────────

/** 한 번에: 팔레트 → 영역 → 경계 → 곡선 */
export function traceImage(img: RasterInput, opts: TraceOptions, onProgress?: ProgressFn): TraceResult {
  const { width: w, height: h } = img
  onProgress?.('색을 고르는 중', 0.05)
  const centers = choosePalette(img, opts.colors)
  let colors = assignColors(img, centers)
  onProgress?.('영역을 정리하는 중', 0.25)
  colors = majorityFilter(colors, w, h)
  colors = mergeSmallRegions(colors, w, h, opts.minArea)

  // 남은 색만 다시 번호 매기기
  const k0 = centers.length / 3
  const used = new Int32Array(k0)
  for (let i = 0; i < colors.length; i++) if (colors[i] >= 0) used[colors[i]]++
  const remap = new Int32Array(k0).fill(-1)
  let k = 0
  for (let c = 0; c < k0; c++) if (used[c] > 0) remap[c] = k++
  for (let i = 0; i < colors.length; i++) if (colors[i] >= 0) colors[i] = remap[colors[i]]

  // 출력 색은 팔레트 중심(평평한 픽셀로 다듬은 색). 픽셀 평균을 쓰면 가는 선은 바탕과 섞인 경계 픽셀이 많아 옅어진다.
  const rgb: [number, number, number][] = []
  for (let c = 0; c < k0; c++) if (remap[c] >= 0) rgb.push(labToRgb(centers[c * 3], centers[c * 3 + 1], centers[c * 3 + 2]).map(Math.round) as [number, number, number])
  const area = new Float64Array(k)
  const border = new Float64Array(k)
  let opaque = 0
  let borderTotal = 0
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = colors[y * w + x]
      if (c < 0) continue
      area[c]++
      opaque++
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        border[c]++
        borderTotal++
      }
    }
  const palette: PaletteColor[] = rgb.map(([r, g, b], c) => ({ r, g, b, share: opaque ? area[c] / opaque : 0, borderShare: borderTotal ? border[c] / borderTotal : 0 }))

  onProgress?.('외곽선을 따라가는 중', 0.45)
  const { ids, regionColor } = labelRegions(colors, w, h)
  const { chains, regionContours } = traceBoundaries(ids, w, h)

  onProgress?.('곡선으로 맞추는 중', 0.65)
  const shapes: ColorShape[] = Array.from({ length: k }, (_, c) => ({ color: c, contours: [], regions: 0 }))
  let done = 0
  const total = regionContours.size || 1
  for (const [r, contours] of regionContours) {
    const c = regionColor[r]
    done++
    if (done % 200 === 0) onProgress?.('곡선으로 맞추는 중', 0.65 + 0.3 * (done / total))
    if (c < 0) continue
    shapes[c].regions++
    for (const refs of contours) {
      let start: P | null = null
      const segs: Seg[] = []
      for (const ref of refs) {
        const ch = chains[ref.id]
        const fit = (ch.fitted ??= fitChain(ch.pts, ch.closed, opts))
        if (ref.reversed) {
          const end = fit.segs.length ? endOf(fit.segs[fit.segs.length - 1]) : fit.start
          start ??= end
          segs.push(...reverseSegs(fit.segs, fit.start))
        } else {
          start ??= fit.start
          segs.push(...fit.segs)
        }
      }
      if (start && segs.length) shapes[c].contours.push({ start, segs })
    }
  }
  shapes.sort((a, b) => palette[b.color].share - palette[a.color].share)
  onProgress?.('마무리하는 중', 1)
  return { width: w, height: h, palette, shapes }
}
