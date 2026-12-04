import clsx from 'clsx'
import { Download, Eye, EyeOff, PenTool, RotateCcw, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useHandoffFiles } from '@/app/handoff'
import { blobToFile, downloadBlob, formatBytes, sanitizeFilename, stripExt } from '@/lib/files'
import { fmt, useDebounced, useObjectUrl, usePersistentState } from '@/lib/hooks'
import { ctx2d, isCanvasSizeSafe, loadBitmap, makeCanvas } from '@/lib/image'
import { Button, Callout, Dropzone, Field, IconButton, Progress, Section, Segmented, SendToMenu, Slider, Stage, Switch, TextInput, ToolLayout, toast } from '@/ui'
import { exportVector, prepareRaster, renderPng } from './export'
import { backgroundIndex, buildSvg, colorOf, hexOf, outputName, statsOf, type Look, type OutSize, type VectorFormat } from './output'
import type { TraceOptions, TraceResult } from './trace'
import type { VectorJob, VectorMessage } from './vector.worker'

const MAX_FILE_BYTES = 40 * 1024 * 1024

// 화면의 단계 → 엔진 값
const SPECK_LEVELS = [1, 4, 12, 30, 80, 200]
const SPECK_LABEL = ['끔', '아주 조금', '조금', '보통', '많이', '아주 많이']
const SMOOTH_LEVELS = [0.4, 0.7, 1, 1.6, 2.5]
const SMOOTH_LABEL = ['아주 섬세하게', '섬세하게', '보통', '단순하게', '아주 단순하게']
const CORNER_ANGLE = { round: 70, normal: 50, sharp: 35 } as const
const DETAIL_SIDE = { fast: 1000, normal: 1600, fine: 2400 } as const

interface Settings {
  colorMode: 'auto' | 'manual'
  colors: number
  speck: number
  smooth: number
  corners: keyof typeof CORNER_ANGLE
  detail: keyof typeof DETAIL_SIDE
  removeBg: boolean
  gapFill: boolean
  format: VectorFormat
  pngScale: 1 | 2 | 4
}

const DEFAULT_SETTINGS: Settings = {
  colorMode: 'auto',
  colors: 6,
  speck: 2,
  smooth: 2,
  corners: 'normal',
  detail: 'normal',
  removeBg: false,
  gapFill: true,
  format: 'ai',
  pngScale: 2,
}

interface Source {
  file: File
  canvas: HTMLCanvasElement
  width: number
  height: number
}

interface Output {
  result: TraceResult
  size: OutSize
}

const FORMATS: readonly VectorFormat[] = ['ai', 'svg', 'pdf', 'png']
const FORMAT_LABEL: Record<VectorFormat, string> = { ai: 'AI', svg: 'SVG', pdf: 'PDF', png: 'PNG' }
const FORMAT_HINT: Record<VectorFormat, string> = {
  ai: '일러스트레이터 파일(.ai). 더블클릭하면 일러스트레이터에서 열려 도형을 바로 고칠 수 있습니다.',
  svg: '웹·피그마·일러스트레이터에서 바로 열고 고칠 수 있습니다.',
  pdf: '인쇄소 전달용. 일러스트레이터에서 열면 도형을 고칠 수 있습니다.',
  png: '벡터로 다듬은 결과를 원하는 크기의 이미지로 저장합니다.',
}

export default function VectorTool() {
  const [saved, setSettings] = usePersistentState<Settings>('onbijjang:vector:settings', DEFAULT_SETTINGS)
  // 예전에 저장한 형식(EPS 등)이 지금 목록에 없으면 AI 로
  const settings = FORMATS.includes(saved.format) ? saved : { ...saved, format: 'ai' as const }
  const set = (patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch }))
  const [src, setSrc] = useState<Source | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [nameBase, setNameBase] = useState('')
  const [out, setOut] = useState<Output | null>(null)
  const [progress, setProgress] = useState<{ stage: string; ratio: number } | null>(null)
  const [traceError, setTraceError] = useState<string | null>(null)
  const [recolor, setRecolor] = useState<Record<number, string>>({})
  const [hidden, setHidden] = useState<number[]>([])
  const [view, setView] = useState<'result' | 'original' | 'side'>('result')
  const [zoom, setZoom] = useState<'fit' | '2' | '4'>('fit')
  const [saving, setSaving] = useState(false)
  const [rerun, setRerun] = useState(0)
  const previewOriginal = useObjectUrl(src?.file)

  // ── 파일 열기 ──
  const load = useCallback(async (files: File[]) => {
    const file = files[0]
    if (!file) return
    if (files.length > 1) toast.info('벡터 변환은 한 장씩 합니다. 첫 번째 그림만 열었습니다.')
    if (file.size > MAX_FILE_BYTES) {
      setLoadError(`그림이 ${formatBytes(file.size)}로 너무 큽니다. ${formatBytes(MAX_FILE_BYTES)} 이하로 줄여서 다시 올려 주세요.`)
      return
    }
    setLoading(true)
    setLoadError(null)
    try {
      const bmp = await loadBitmap(file)
      if (!isCanvasSizeSafe(bmp.width, bmp.height)) {
        const size = `${fmt.format(bmp.width)}×${fmt.format(bmp.height)}px`
        bmp.close()
        throw new Error(`그림이 ${size}로 브라우저가 다룰 수 있는 크기를 넘습니다. 한 변 16,384px 이하로 줄여 주세요.`)
      }
      const canvas = makeCanvas(bmp.width, bmp.height)
      ctx2d(canvas).drawImage(bmp, 0, 0)
      bmp.close()
      setOut(null)
      setSrc({ file, canvas, width: canvas.width, height: canvas.height })
      setNameBase(sanitizeFilename(stripExt(file.name), '그림'))
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '그림을 열지 못했습니다. JPG·PNG·WebP 인지 확인해 주세요.')
    } finally {
      setLoading(false)
    }
  }, [])
  useHandoffFiles('vector', load)

  // ── 변환(설정이 바뀌면 잠깐 기다렸다가 다시) ──
  const traceKey = useMemo(
    () => ({
      colors: settings.colorMode === 'auto' ? 0 : settings.colors,
      minArea: SPECK_LEVELS[settings.speck] ?? 12,
      tolerance: SMOOTH_LEVELS[settings.smooth] ?? 1,
      cornerAngle: CORNER_ANGLE[settings.corners] ?? 50,
      maxSide: DETAIL_SIDE[settings.detail] ?? 1600,
    }),
    [settings.colorMode, settings.colors, settings.speck, settings.smooth, settings.corners, settings.detail],
  )
  const debouncedKey = useDebounced(traceKey, 350)
  const worker = useRef<Worker | null>(null)
  const jobSeq = useRef(0)

  const stopWorker = useCallback(() => {
    worker.current?.terminate()
    worker.current = null
  }, [])
  useEffect(() => stopWorker, [stopWorker])

  useEffect(() => {
    if (!src) return
    stopWorker()
    const id = ++jobSeq.current
    setTraceError(null)
    setProgress({ stage: '그림을 준비하는 중', ratio: 0 })
    let raster
    let scale
    try {
      ;({ raster, scale } = prepareRaster(src.canvas, debouncedKey.maxSide))
    } catch {
      setProgress(null)
      setTraceError('그림을 읽지 못했습니다. 다른 파일로 다시 해 주세요.')
      return
    }
    const w = new Worker(new URL('./vector.worker.ts', import.meta.url), { type: 'module' })
    worker.current = w
    w.onmessage = (e: MessageEvent<VectorMessage>) => {
      const m = e.data
      if (m.id !== jobSeq.current) return
      if (m.type === 'progress') setProgress({ stage: m.stage, ratio: m.ratio })
      else if (m.type === 'error') {
        setProgress(null)
        setTraceError(`변환 중 문제가 생겼습니다(${m.message}). 디테일을 '빠르게'로 바꾸거나 색 수를 줄여 다시 해 보세요.`)
        stopWorker()
      } else {
        setOut({ result: m.result, size: { width: src.width, height: src.height, scale } })
        setRecolor({})
        setHidden([])
        setProgress(null)
        stopWorker()
      }
    }
    w.onerror = () => {
      if (id !== jobSeq.current) return
      setProgress(null)
      setTraceError('변환 작업을 시작하지 못했습니다. 새로고침한 뒤 다시 해 주세요.')
    }
    const opts: TraceOptions = { colors: debouncedKey.colors, minArea: debouncedKey.minArea, tolerance: debouncedKey.tolerance, cornerAngle: debouncedKey.cornerAngle }
    const buffer = raster.data.buffer.slice(0) as ArrayBuffer
    const job: VectorJob = { id, width: raster.width, height: raster.height, buffer, opts }
    w.postMessage(job, [buffer])
  }, [src, debouncedKey, rerun, stopWorker])

  const cancel = () => {
    jobSeq.current++
    stopWorker()
    setProgress(null)
    toast.info('변환을 멈췄습니다. 설정을 바꾸면 다시 시작합니다.')
  }

  // ── 결과 모양 ──
  const bgIndex = out ? backgroundIndex(out.result.palette) : -1
  const look: Look = useMemo(
    () => ({ recolor, hidden: settings.removeBg && bgIndex >= 0 ? [...hidden, bgIndex] : hidden, gapFill: settings.gapFill }),
    [recolor, hidden, settings.removeBg, settings.gapFill, bgIndex],
  )
  const svg = useMemo(() => (out ? buildSvg(out.result, look, out.size) : ''), [out, look])
  const svgBlob = useMemo(() => (svg ? new Blob([svg], { type: 'image/svg+xml' }) : null), [svg])
  const svgUrl = useObjectUrl(svgBlob)
  const stats = out ? statsOf(out.result, look) : null
  const base = sanitizeFilename(nameBase, '그림')
  const busy = progress !== null
  const pngTooBig = Boolean(out && settings.format === 'png' && !isCanvasSizeSafe(out.size.width * settings.pngScale, out.size.height * settings.pngScale))

  const toggleHidden = (i: number) => setHidden((h) => (h.includes(i) ? h.filter((x) => x !== i) : [...h, i]))

  const save = async () => {
    if (!out) return
    setSaving(true)
    try {
      const blob = await exportVector(out.result, look, out.size, settings.format, settings.pngScale)
      downloadBlob(blob, outputName(base, settings.format, settings.pngScale))
      toast.success(`${FORMAT_LABEL[settings.format]} 로 저장했습니다.`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '저장하지 못했습니다. 다시 해 주세요.')
    } finally {
      setSaving(false)
    }
  }
  const sendFiles = async () => {
    if (!out) return []
    const scale = isCanvasSizeSafe(out.size.width * 2, out.size.height * 2) ? 2 : 1
    return [blobToFile(await renderPng(svg, out.size, scale), outputName(base, 'png', scale))]
  }

  // ── 설정 패널 ──
  const panel = (
    <>
      <Section title="색">
        <Segmented
          label="색 고르는 방법"
          block
          value={settings.colorMode}
          onValue={(v) => set({ colorMode: v })}
          options={[
            { value: 'auto', label: '자동' },
            { value: 'manual', label: '개수 정하기' },
          ]}
        />
        {settings.colorMode === 'manual' && (
          <Field label="색 개수" aside={`${settings.colors}색`} hint="로고는 실제 쓰인 색 수(배경 포함)에 맞추면 가장 깔끔합니다.">
            {(id) => <Slider id={id} min={2} max={16} step={1} value={settings.colors} onValue={(colors) => set({ colors })} />}
          </Field>
        )}
        {out && out.result.palette.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <p className="text-sm text-muted">색을 눌러 바꾸고, 눈 아이콘으로 그 색을 뺄 수 있습니다.</p>
            <ul className="flex flex-col gap-1">
              {out.result.shapes.map((shape) => {
                const i = shape.color
                const p = out.result.palette[i]
                const isBg = settings.removeBg && i === bgIndex
                const off = hidden.includes(i) || isBg
                const hex = colorOf(out.result.palette, look, i)
                return (
                  <li key={i} className={clsx('flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-sunken', off && 'opacity-50')}>
                    <span className="relative inline-flex size-8 shrink-0 overflow-hidden rounded-sm border border-line-strong shadow-1" title="눌러서 색 바꾸기">
                      <input
                        type="color"
                        aria-label={`${hex} 색 바꾸기`}
                        value={hex}
                        onChange={(e) => setRecolor((r) => ({ ...r, [i]: e.target.value }))}
                        className="absolute -inset-2 size-[calc(100%+1rem)] cursor-pointer border-0 p-0"
                      />
                    </span>
                    <span className="num min-w-0 flex-1 text-sm uppercase text-ink">
                      {hex}
                      {recolor[i] && <span className="ml-1 text-2xs normal-case text-muted">(원래 {hexOf(p).toUpperCase()})</span>}
                    </span>
                    <span className="num text-sm text-muted">{(p.share * 100).toFixed(p.share < 0.01 ? 1 : 0)}%</span>
                    <IconButton icon={off ? EyeOff : Eye} size="sm" label={off ? '이 색 보이기' : '이 색 빼기'} disabled={isBg} onClick={() => toggleHidden(i)} />
                  </li>
                )
              })}
            </ul>
            {(Object.keys(recolor).length > 0 || hidden.length > 0) && (
              <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => (setRecolor({}), setHidden([]))}>
                색 되돌리기
              </Button>
            )}
          </div>
        )}
        <Switch
          checked={settings.removeBg}
          onChange={(removeBg) => set({ removeBg })}
          label="배경색 빼기"
          hint={out && bgIndex < 0 ? '테두리를 채운 배경색이 없어 뺄 색이 없습니다.' : '그림 테두리를 채운 색을 투명하게 합니다.'}
        />
      </Section>

      <Section title="모양">
        <Field label="자잘한 점 지우기" aside={SPECK_LABEL[settings.speck]} hint="얼룩·잡티가 남으면 올리고, 작은 글자가 사라지면 내리세요.">
          {(id) => <Slider id={id} min={0} max={SPECK_LEVELS.length - 1} step={1} value={settings.speck} onValue={(speck) => set({ speck })} />}
        </Field>
        <Field label="곡선" aside={SMOOTH_LABEL[settings.smooth]} hint="단순하게 할수록 점이 적고 매끈해집니다.">
          {(id) => <Slider id={id} min={0} max={SMOOTH_LEVELS.length - 1} step={1} value={settings.smooth} onValue={(smooth) => set({ smooth })} />}
        </Field>
        <Segmented
          label="모서리"
          block
          size="sm"
          value={settings.corners}
          onValue={(corners) => set({ corners })}
          options={[
            { value: 'round', label: '둥글게' },
            { value: 'normal', label: '보통' },
            { value: 'sharp', label: '날카롭게' },
          ]}
        />
        <Field label="디테일" hint="정밀할수록 작은 부분까지 살리지만 오래 걸립니다.">
          {() => (
            <Segmented
              label="디테일"
              block
              size="sm"
              value={settings.detail}
              onValue={(detail) => set({ detail })}
              options={[
                { value: 'fast', label: '빠르게' },
                { value: 'normal', label: '보통' },
                { value: 'fine', label: '정밀' },
              ]}
            />
          )}
        </Field>
        <Switch checked={settings.gapFill} onChange={(gapFill) => set({ gapFill })} label="도형 사이 틈 메우기" hint="맞닿은 도형 사이에 실 같은 선이 비치지 않게 합니다." />
        <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => setSettings((s) => ({ ...DEFAULT_SETTINGS, format: s.format, pngScale: s.pngScale }))}>
          기본값으로
        </Button>
      </Section>

      <Section title="저장">
        <Segmented
          label="저장 형식"
          block
          value={settings.format}
          onValue={(format) => set({ format })}
          options={FORMATS.map((f) => ({ value: f, label: FORMAT_LABEL[f] }))}
        />
        <p className="-mt-1 text-sm text-muted">{FORMAT_HINT[settings.format]}</p>
        {settings.format === 'png' && (
          <Segmented
            label="PNG 크기"
            block
            size="sm"
            value={String(settings.pngScale) as '1' | '2' | '4'}
            onValue={(v) => set({ pngScale: Number(v) as 1 | 2 | 4 })}
            options={[
              { value: '1', label: '원본 크기' },
              { value: '2', label: '2배' },
              { value: '4', label: '4배' },
            ]}
          />
        )}
        <Field label="파일 이름" hint={<span className="num">{outputName(base, settings.format, settings.pngScale)}</span>}>
          {(id) => <TextInput id={id} value={nameBase} onChange={(e) => setNameBase(e.target.value)} placeholder="그림" maxLength={80} disabled={!src} />}
        </Field>
        {pngTooBig && (
          <Callout tone="warn" title="PNG 가 너무 큽니다">
            이 배율로는 브라우저가 만들 수 있는 크기를 넘습니다. 배율을 낮춰 주세요.
          </Callout>
        )}
        <div className="flex flex-col gap-2">
          <Button variant="primary" size="lg" block icon={Download} loading={saving} disabled={!out || busy || saving || pngTooBig || (stats?.paths ?? 0) === 0} onClick={save}>
            {FORMAT_LABEL[settings.format]} 로 저장
          </Button>
          <SendToMenu exclude="vector" label="이미지로 다른 도구에 보내기" disabled={!out || busy} files={sendFiles} />
        </div>
      </Section>
    </>
  )

  // ── 무대 ──
  const zoomK = zoom === 'fit' ? 1 : Number(zoom)
  const stageImage = (url: string | null, alt: string) =>
    url && (
      <img
        src={url}
        alt={alt}
        draggable={false}
        className={clsx('checker block select-none shadow-2', zoom === 'fit' && 'h-auto max-h-[64dvh] w-full object-contain')}
        style={zoom === 'fit' || !src ? undefined : { width: Math.min(src.width, 1600) * zoomK, maxWidth: 'none' }}
      />
    )

  return (
    <ToolLayout panel={panel}>
      {loadError && (
        <Callout tone="danger" title="그림을 열지 못했습니다">
          {loadError}
        </Callout>
      )}
      {!src ? (
        <Dropzone
          accept="image/*"
          multiple={false}
          onFiles={load}
          disabled={loading}
          title={loading ? '그림을 여는 중입니다' : '벡터로 바꿀 로고·아이콘·일러스트를 끌어다 놓으세요'}
          hint={`JPG·PNG·WebP · ${formatBytes(MAX_FILE_BYTES)} 이하 · Ctrl+V 로 붙여넣기 · 그림은 이 기기 밖으로 나가지 않습니다`}
          icon={PenTool}
        />
      ) : (
        <>
          <Dropzone
            compact
            accept="image/*"
            multiple={false}
            onFiles={load}
            disabled={loading}
            title={src.file.name}
            hint={<span className="num">{fmt.format(src.width)}×{fmt.format(src.height)}px · {formatBytes(src.file.size)} · 다른 그림을 놓으면 바뀝니다</span>}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink-2">
              {stats ? (
                <>
                  <span className="num font-bold">{stats.colors}색</span>
                  <span className="text-muted">
                    {' '}
                    · 도형 <span className="num">{fmt.format(stats.shapes)}</span>개 · 경로 <span className="num">{stats.paths}</span>개 · SVG <span className="num">{formatBytes(svg.length)}</span>
                  </span>
                </>
              ) : (
                <span className="text-muted">변환 결과가 여기에 나옵니다</span>
              )}
            </p>
            <div className="flex flex-wrap gap-2">
              <Segmented
                label="보기"
                size="sm"
                value={view}
                onValue={setView}
                options={[
                  { value: 'result', label: '결과' },
                  { value: 'original', label: '원본' },
                  { value: 'side', label: '나란히' },
                ]}
              />
              <Segmented
                label="확대"
                size="sm"
                value={zoom}
                onValue={setZoom}
                options={[
                  { value: 'fit', label: '맞춤' },
                  { value: '2', label: '2배' },
                  { value: '4', label: '4배' },
                ]}
              />
            </div>
          </div>
          {busy && (
            <div className="flex items-center gap-3">
              <Progress className="flex-1" value={Math.round(progress.ratio * 100)} label={progress.stage} />
              <Button size="sm" icon={X} onClick={cancel}>
                멈추기
              </Button>
            </div>
          )}
          {traceError && (
            <Callout tone="danger" title="변환하지 못했습니다">
              {traceError}{' '}
              <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => setRerun((n) => n + 1)}>
                다시 하기
              </Button>
            </Callout>
          )}
          {stats && stats.paths === 0 && !busy && (
            <Callout tone="warn" title="남은 도형이 없습니다">
              모든 색을 뺐습니다. 색 목록의 눈 아이콘을 눌러 다시 보이게 하세요.
            </Callout>
          )}
          <Stage minHeight={360} className={clsx('p-4!', zoom !== 'fit' && 'items-start! justify-start!')}>
            <div className={clsx('w-full', zoom !== 'fit' && 'max-h-[70dvh] overflow-auto')}>
              <div className={clsx('flex gap-4', view === 'side' ? 'flex-col sm:flex-row' : '', zoom === 'fit' ? 'w-full items-center justify-center' : 'w-max')}>
                {(view === 'original' || view === 'side') && <div className={clsx(zoom === 'fit' && 'min-w-0 flex-1')}>{stageImage(previewOriginal, '원본 그림')}</div>}
                {(view === 'result' || view === 'side') && (
                  <div className={clsx(zoom === 'fit' && 'min-w-0 flex-1', busy && 'opacity-60 transition-opacity duration-200')}>
                    {svgUrl ? stageImage(svgUrl, '벡터 변환 결과') : <p className="px-6 py-16 text-sm text-on-brand/80">변환하는 중입니다…</p>}
                  </div>
                )}
              </div>
            </div>
          </Stage>
          <p className="text-sm text-muted">
            깨끗한 로고·아이콘·글자·단색 일러스트에 잘 맞습니다. 사진처럼 색이 복잡한 그림은 포스터처럼 단순해집니다.
          </p>
        </>
      )}
    </ToolLayout>
  )
}
