/// <reference lib="webworker" />
// 변환은 오래 걸릴 수 있어 워커에서 돌린다. 취소는 워커를 끝내는 것으로 한다.
import { traceImage, type TraceOptions, type TraceResult } from './trace'

export interface VectorJob {
  id: number
  width: number
  height: number
  buffer: ArrayBuffer
  opts: TraceOptions
}

export type VectorMessage =
  | { id: number; type: 'progress'; stage: string; ratio: number }
  | { id: number; type: 'done'; result: TraceResult }
  | { id: number; type: 'error'; message: string }

const ctx = self as unknown as DedicatedWorkerGlobalScope

ctx.onmessage = (e: MessageEvent<VectorJob>) => {
  const { id, width, height, buffer, opts } = e.data
  const post = (m: VectorMessage) => ctx.postMessage(m)
  try {
    const result = traceImage({ width, height, data: new Uint8ClampedArray(buffer) }, opts, (stage, ratio) => post({ id, type: 'progress', stage, ratio }))
    post({ id, type: 'done', result })
  } catch (err) {
    post({ id, type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}
