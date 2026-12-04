// 브라우저에서만 쓰는 부분: 작업 이미지 만들기, PDF·PNG 저장.
import { canvasToBlob, ctx2d, isCanvasSizeSafe, loadImageElement, makeCanvas, resizeCanvas } from '@/lib/image'
import { buildEps, buildSvg, colorOf, contourToD, gapWidth, visibleShapes, workingSize, type Look, type OutSize, type VectorFormat } from './output'
import type { RasterInput, TraceResult } from './trace'

/** 원본 캔버스 → 변환에 쓸 크기의 RGBA */
export function prepareRaster(src: HTMLCanvasElement, maxSide: number): { raster: RasterInput; scale: number } {
  const ws = workingSize(src.width, src.height, maxSide)
  let canvas = src
  if (ws.width < src.width) canvas = resizeCanvas(src, ws.width, ws.height)
  else if (ws.width > src.width) {
    canvas = makeCanvas(ws.width, ws.height)
    const c = ctx2d(canvas)
    c.imageSmoothingEnabled = true
    c.imageSmoothingQuality = 'high'
    c.drawImage(src, 0, 0, ws.width, ws.height)
  }
  const img = ctx2d(canvas, true).getImageData(0, 0, canvas.width, canvas.height)
  return { raster: { width: img.width, height: img.height, data: img.data }, scale: ws.scale }
}

const PDF_MAX = 14400 // PDF 한 쪽 최대 크기(pt)

async function buildPdf(result: TraceResult, look: Look, size: OutSize): Promise<Blob> {
  const { PDFDocument, rgb } = await import('pdf-lib')
  const doc = await PDFDocument.create()
  doc.setTitle('벡터 변환')
  doc.setProducer('온비짱')
  const k = Math.min(1, PDF_MAX / Math.max(size.width, size.height))
  const W = size.width * k
  const H = size.height * k
  const page = doc.addPage([W, H])
  const sw = gapWidth(size) * k
  for (const shape of visibleShapes(result, look)) {
    const hex = colorOf(result.palette, look, shape.color)
    const color = rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255)
    const d = shape.contours.map((c) => contourToD(c, size.scale, true)).join('')
    page.drawSvgPath(d, {
      x: 0,
      y: H,
      scale: k,
      color,
      ...(look.gapFill ? { borderColor: color, borderWidth: sw } : {}),
    })
  }
  const bytes = await doc.save()
  return new Blob([bytes as BlobPart], { type: 'application/pdf' })
}

export async function renderPng(svg: string, size: OutSize, pngScale: number): Promise<Blob> {
  const w = Math.round(size.width * pngScale)
  const h = Math.round(size.height * pngScale)
  if (!isCanvasSizeSafe(w, h)) throw new Error(`PNG 가 ${w.toLocaleString()}×${h.toLocaleString()}px 로 너무 큽니다. 배율을 낮춰 주세요.`)
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const img = await loadImageElement(url)
    const canvas = makeCanvas(w, h)
    const c = ctx2d(canvas)
    c.imageSmoothingQuality = 'high'
    c.drawImage(img, 0, 0, w, h)
    return await canvasToBlob(canvas, 'image/png')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function exportVector(result: TraceResult, look: Look, size: OutSize, format: VectorFormat, pngScale: number): Promise<Blob> {
  if (format === 'svg') return new Blob([buildSvg(result, look, size)], { type: 'image/svg+xml' })
  if (format === 'eps') return new Blob([buildEps(result, look, size)], { type: 'application/postscript' })
  if (format === 'pdf') return buildPdf(result, look, size)
  // 일러스트레이터는 PDF 호환 .ai 를 그대로 연다(Illustrator CS 이후 .ai 의 기본 구조가 PDF)
  if (format === 'ai') return new Blob([await (await buildPdf(result, look, size)).arrayBuffer()], { type: 'application/illustrator' })
  return renderPng(buildSvg(result, look, size), size, pngScale)
}
