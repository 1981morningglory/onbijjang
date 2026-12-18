// 그룹웨어 캡처 글자 읽기 — tesseract.js(브라우저 안에서, 외부 AI 없이).
// 1) 전체를 읽어 제목(색 글자)과 값(검정 글자)의 위치를 찾고 2) 값 칸만 잘라 크게 해서 다시 읽는다.
import { findLabels, mergeLatin, splitLine, union, valueArea, valueSegs, type Box, type FieldKey, type ReadKind, type Seg, type Sym, type Word } from './groupware'

type Canvas = HTMLCanvasElement
export type MakeCanvas = (w: number, h: number) => Canvas
export interface OcrEngine {
  /** 이미지 전체(블록 단위로 줄·낱말) */
  page(c: Canvas): Promise<Word[][]>
  /** 한 줄짜리 작은 그림. words: 낱말별 글자 위치(영문 고치기에 쓴다) */
  line(c: Canvas, kind: ReadKind): Promise<{ text: string; words?: Sym[][]; conf?: number }>
  /** 같은 그림을 영어로만 읽은 글자 위치 */
  latin?(c: Canvas): Promise<Sym[]>
}

const ctxOf = (c: Canvas) => c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D

/** 원본을 k배로 그린 컬러 캔버스와, 색 글자도 진하게 보이는 흑백 캔버스(가장 어두운 채널) */
export function prepare(src: CanvasImageSource & { width: number; height: number }, make: MakeCanvas) {
  // 작게 캡처한 것도 글자가 충분히 크도록 긴 변 약 3300px 까지 키운다
  const k = Math.max(1, Math.min(4, 3300 / Math.max(src.width, src.height)))
  const color = make(Math.round(src.width * k), Math.round(src.height * k))
  const cc = ctxOf(color)
  cc.fillStyle = '#fff'
  cc.fillRect(0, 0, color.width, color.height)
  cc.imageSmoothingQuality = 'high'
  cc.drawImage(src, 0, 0, color.width, color.height)
  const gray = make(color.width, color.height)
  const img = cc.getImageData(0, 0, color.width, color.height)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const m = Math.min(d[i], d[i + 1], d[i + 2])
    // 옅은 바탕·구분선은 날리고 글자는 진하게
    const v = m > 235 ? 255 : m < 150 ? 0 : Math.round(((m - 150) / 85) * 255)
    d[i] = d[i + 1] = d[i + 2] = v
  }
  ctxOf(gray).putImageData(img, 0, 0)
  return { color, gray, k }
}

/** 묶음의 글자색: 검정이면 값, 회색·빨강·파랑이면 제목 */
export function inkOf(color: Canvas, b: Box): Seg['ink'] {
  const x0 = Math.max(0, Math.floor(b.x0))
  const y0 = Math.max(0, Math.floor(b.y0))
  const w = Math.max(1, Math.min(color.width - x0, Math.ceil(b.x1 - b.x0)))
  const h = Math.max(1, Math.min(color.height - y0, Math.ceil(b.y1 - b.y0)))
  const d = ctxOf(color).getImageData(x0, y0, w, h).data
  const px: { l: number; s: number }[] = []
  for (let i = 0; i < d.length; i += 4) {
    const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    if (l < 200) px.push({ l, s: Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) })
  }
  if (!px.length) return 'label'
  px.sort((a, b) => a.l - b.l)
  const top = px.slice(0, Math.max(3, Math.ceil(px.length * 0.15)))
  const l = top.reduce((s, p) => s + p.l, 0) / top.length
  const s = top.reduce((t, p) => t + p.s, 0) / top.length
  return s > 60 || l > 80 ? 'label' : 'value'
}

/** 검정 글자(값)가 실제로 있는지 — 빈 칸에서 잡음을 읽지 않게 */
export function hasInk(color: Canvas, b: Box) {
  const x0 = Math.max(0, Math.floor(b.x0))
  const y0 = Math.max(0, Math.floor(b.y0))
  const w = Math.max(1, Math.min(color.width - x0, Math.ceil(b.x1 - b.x0)))
  const h = Math.max(1, Math.min(color.height - y0, Math.ceil(b.y1 - b.y0)))
  const d = ctxOf(color).getImageData(x0, y0, w, h).data
  let n = 0
  for (let i = 0; i < d.length; i += 4) {
    const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    if (l < 90 && Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) < 60) n++
  }
  return n > (b.y1 - b.y0) * 1.5
}

/** 흑백 캔버스의 한 부분을 여백 붙여 크게 잘라 낸다(글자 높이 약 48px) */
function crop(gray: Canvas, b: Box, make: MakeCanvas, target = 48) {
  const h = b.y1 - b.y0
  const s = Math.max(0.5, Math.min(5, target / Math.max(8, h)))
  const pad = 16
  const c = make(Math.round((b.x1 - b.x0) * s) + pad * 2, Math.round(h * s) + pad * 2)
  const x = ctxOf(c)
  x.fillStyle = '#fff'
  x.fillRect(0, 0, c.width, c.height)
  x.imageSmoothingQuality = 'high'
  x.drawImage(gray, b.x0, b.y0, b.x1 - b.x0, h, pad, pad, c.width - pad * 2, c.height - pad * 2)
  return c
}

/** 캡처 한 장 → 칸별 글자 */
export async function readGroupware(src: CanvasImageSource & { width: number; height: number }, engine: OcrEngine, make: MakeCanvas, onStep?: (done: number, total: number) => void) {
  const { color, gray } = prepare(src, make)
  const lines = await engine.page(gray)
  const segs: Seg[] = []
  for (const words of lines)
    for (const part of splitLine(words)) {
      const box = union(part)
      segs.push({ ...box, text: part.map((w) => w.text).join(' '), ink: inkOf(color, box) })
    }
  const labels = findLabels(segs)
  const todo = labels.filter((l) => l.def.key)
  const read: Partial<Record<FieldKey, string>> = {}
  let done = 0
  for (const l of todo) {
    const area = valueArea(l, labels, color.width)
    const vs = valueSegs(area, segs)
    const h = Math.max(8, l.box.y1 - l.box.y0)
    // 값을 찾았으면 그 자리를, 못 찾았으면 제목 바로 아래 한 줄을 다시 읽는다
    const box = vs.length ? union(vs) : { x0: area.x0, y0: area.y0, x1: Math.min(area.x1, area.x0 + h * 24), y1: Math.min(area.y1, area.y0 + h * 2) }
    if (!vs.length && !hasInk(color, box)) {
      onStep?.(++done, todo.length)
      continue
    }
    const padded = { x0: Math.max(0, box.x0 - 6), y0: Math.max(0, box.y0 - 6), x1: Math.min(color.width, box.x1 + 6), y1: Math.min(color.height, box.y1 + 6) }
    // 글자 칸은 컬러 원본(부드러운 글자)에서, 숫자 칸은 진하게 만든 흑백에서 읽는다
    // 인식은 글자 크기에 예민해서 세 가지 크기로 읽고 확신도가 가장 높은 것을 쓴다
    let pic: Canvas | null = null
    let got: Awaited<ReturnType<OcrEngine['line']>> = { text: '' }
    for (const size of [40, 52, 64]) {
      const c = crop(l.def.read === 'text' ? color : gray, padded, make, size)
      const r = await engine.line(c, l.def.read)
      if (!pic || (r.text.trim() && (r.conf ?? 0) > (got.conf ?? 0)) || !got.text.trim()) {
        pic = c
        got = r
      }
    }
    let text = got.text.replace(/\s+/g, ' ').trim()
    if (pic && l.def.read === 'text' && engine.latin && got.words && /[^\u3131-\u318e\uac00-\ud7a3\s\d]/.test(text)) text = mergeLatin(text, got.words, await engine.latin(pic))
    // 등급은 맨 앞 알파벳 한 글자가 중요하다 — 못 읽었으면 영어로 다시
    if (pic && l.def.read === 'grade' && !/^[A-IS]/.test(text) && engine.latin) {
      const first = (await engine.latin(pic)).map((s) => s.text).join('').trim()
      if (/^[A-IS]/.test(first)) text = first
    }
    // 다시 읽기가 비면 전체 읽기 결과를 쓴다
    if (!text && vs.length) text = vs.map((v) => v.text).join(' ')
    if (text) read[l.def.key as FieldKey] = text
    onStep?.(++done, todo.length)
  }
  return { read, labels: labels.map((l) => l.def.label) }
}

// ── 브라우저용 인식 엔진(tesseract.js) ──
// 실행 파일은 사이트에 함께 들어 있고, 언어 자료(한국어·영어)만 처음 한 번 jsDelivr 에서 받아 브라우저에 보관한다(다른 OCR 기능과 같은 자료).
type TWorker = import('tesseract.js').Worker
type TPage = import('tesseract.js').Page
const WHITELIST: Record<ReadKind, string> = { text: '', digits: '0123456789.,%', grade: 'ABCDEFGHIS-' }

const symsOf = (page: TPage) => {
  const words: Sym[][] = []
  const lines: Word[][] = []
  for (const b of page.blocks ?? [])
    for (const p of b.paragraphs)
      for (const l of p.lines) {
        const ws = l.words.filter((w) => w.text.trim())
        if (ws.length) lines.push(ws.map((w) => ({ text: w.text.trim(), ...w.bbox })))
        for (const w of ws) words.push(w.symbols.map((s) => ({ text: s.text, x0: s.bbox.x0, x1: s.bbox.x1 })))
      }
  return { words, lines }
}

/** 두 작업자(한국어+영어, 영어)로 엔진을 만든다. img: 캔버스를 인식기에 넘길 모양으로(브라우저는 그대로) */
export function engineFrom(kor: TWorker, eng: TWorker, img: (c: Canvas) => unknown = (c) => c): OcrEngine {
  const pic = (c: Canvas) => img(c) as Canvas
  return {
    async page(c) {
      await kor.setParameters({ tessedit_pageseg_mode: '11' as never, tessedit_char_whitelist: '' })
      const { data } = await kor.recognize(pic(c), {}, { blocks: true, text: false })
      return symsOf(data).lines
    },
    async line(c, kind) {
      await kor.setParameters({ tessedit_pageseg_mode: '7' as never, tessedit_char_whitelist: WHITELIST[kind] })
      const { data } = await kor.recognize(pic(c), {}, { blocks: true, text: true })
      return { text: data.text, words: symsOf(data).words, conf: data.confidence }
    },
    async latin(c) {
      await eng.setParameters({ tessedit_pageseg_mode: '7' as never })
      const { data } = await eng.recognize(pic(c), {}, { blocks: true, text: false })
      return symsOf(data).words.flat()
    },
  }
}

export async function browserEngine(onProgress: (label: string) => void): Promise<{ engine: OcrEngine; close: () => Promise<void> }> {
  const [{ default: coreUrl }, { default: workerUrl }, mod] = await Promise.all([
    import('tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url'),
    import('tesseract.js/dist/worker.min.js?url'),
    import('tesseract.js'),
  ])
  const createWorker = mod.createWorker ?? (mod as unknown as { default: typeof mod }).default.createWorker
  const abs = (u: string) => new URL(u, location.href).href
  const make = (langs: string[]) =>
    createWorker(langs, 1, {
      workerPath: abs(workerUrl),
      corePath: abs(coreUrl),
      logger: (m) => {
        if (m.status.includes('loading language')) onProgress('글자 인식 자료 받는 중(처음 한 번)')
      },
      errorHandler: () => {},
    })
  let kor: TWorker
  let eng: TWorker
  try {
    onProgress('글자 인식 준비 중')
    ;[kor, eng] = await Promise.all([make(['kor', 'eng']), make(['eng'])])
  } catch (e) {
    throw new Error(`글자 인식 자료를 내려받지 못했어요. 사내망에서 cdn.jsdelivr.net 이 막혀 있을 수 있어요. (${String(e instanceof Error ? e.message : e).slice(0, 100)})`)
  }
  const engine = engineFrom(kor, eng)
  return { engine, close: async () => void (await Promise.allSettled([kor.terminate(), eng.terminate()])) }
}
