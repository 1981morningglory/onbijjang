// 화면(src/tools/codereg)과 시험에서 서버 함수를 부를 때 쓰는 형태 정보
import type { CodeRequestInput } from '../../src/tools/codereg/logic'
export type OptionKey = 'asset' | 'status' | 'grade' | 'purchase' | 'issue' | 'vat' | 'usage' | 'site' | 'origin' | 'production'
export const OPTIONS: Record<OptionKey, [string, string][]>
export const NO_GRADE: '-'
export function cleanRequest(r: unknown): { error?: string; request?: CodeRequestInput }
export function parseErpText(text: string): { rows: number; serials: number[]; classes: Record<string, { codes: string[]; names: string[] }>; people: Record<string, string> }
