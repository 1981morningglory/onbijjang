// 시험(src/tools/poreq/poreq.test.ts)에서 서버 함수를 부를 때 쓰는 형태 정보
import type { PoItem, PoRequest } from '../../src/tools/poreq/logic'
export const NOTE_OPTIONS: string[]
export function autoMonths(date: string): string[]
export function cleanItem(it: unknown): PoItem
export function cleanRequest(r: unknown): { error?: string; request?: Omit<PoRequest, 'id'> }
