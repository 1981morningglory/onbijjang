// 쿠팡정산마감 — 쿠팡 입고상세내역(입고·반출)을 제품 마스터와 맞춰 계산서별 ERP 업로드 파일(.xls)로 만든다.
// 쿠팡 파일은 브라우저 안에서만 읽는다. 제품 마스터와 ERP 고정값은 서버에 저장해 팀이 함께 쓴다.
import { Download, FileArchive, FileSpreadsheet, FileUp, Save, Settings2, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '@/lib/api'
import { downloadBlob } from '@/lib/files'
import { Badge, Button, Callout, Dropzone, EmptyState, Field, IconButton, Spinner, TextInput, toast } from '@/ui'
import { won } from './logic'
import { blankFixed, buildXls, convert, FIXED_FIELDS, missingFixed, readMaster, readStocked, unmatchedCsv, type FixedValues, type Invoice, type MasterMap, type StockRow } from './settle'

interface Saved {
  fixed: FixedValues
  master: { name: string; at: number; by: string; items: MasterMap } | null
}
interface Loaded {
  name: string
  rows: StockRow[]
  skipped: number
}

const XLS = 'application/vnd.ms-excel'
const when = (at: number) => new Date(at).toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
const today = () => {
  const d = new Date()
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
}

export default function SettleView() {
  const [saved, setSaved] = useState<Saved | null>(null)
  const [loadError, setLoadError] = useState('')
  const [files, setFiles] = useState<Loaded[]>([])
  const [busy, setBusy] = useState(false)
  const [showFixed, setShowFixed] = useState(false)

  useEffect(() => {
    api<Saved>('/rocket/settle')
      .then((d) => setSaved({ fixed: { ...blankFixed(), ...d.fixed }, master: d.master }))
      .catch((e) => setLoadError(e instanceof Error ? e.message : '저장된 마스터를 불러오지 못했습니다.'))
  }, [])

  const rows = useMemo(() => files.flatMap((f) => f.rows), [files])
  const result = useMemo(() => (saved?.master && rows.length ? convert(rows, saved.master.items) : null), [rows, saved?.master])
  const lack = saved ? missingFixed(saved.fixed) : []
  const net = result?.invoices.reduce((s, i) => s + i.net, 0) ?? 0

  const uploadMaster = async (f: File) => {
    const r = await readMaster(await f.arrayBuffer(), f.name)
    if (r.error) return toast.error(r.error)
    try {
      const d = await api<Saved>('/rocket/settle/master', { method: 'PUT', body: { name: f.name, items: r.map } })
      setSaved((s) => (s ? { ...s, master: d.master } : s))
      toast.success(`마스터를 올렸습니다. SKU ${won(r.count)}개`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '마스터를 저장하지 못했습니다.')
    }
  }

  const addFiles = async (list: File[]) => {
    const added: Loaded[] = []
    for (const f of list) {
      if (files.some((x) => x.name === f.name) || added.some((x) => x.name === f.name)) {
        toast.info(`${f.name} 은(는) 이미 올린 파일입니다.`)
        continue
      }
      const r = await readStocked(await f.arrayBuffer(), f.name)
      if (r.error) {
        toast.error(`${f.name}: ${r.error}`)
        continue
      }
      added.push({ name: f.name, rows: r.rows, skipped: r.skipped })
    }
    if (added.length) {
      setFiles((x) => [...x, ...added])
      toast.success(`쿠팡 입고 파일 ${added.length}개를 읽었습니다.`)
    }
  }

  const xlsOf = async (inv: Invoice) => new Blob([(await buildXls(inv, saved!.fixed)) as BlobPart], { type: XLS })
  const downloadOne = async (inv: Invoice) => downloadBlob(await xlsOf(inv), inv.fileName)
  const downloadZip = async () => {
    if (!result?.invoices.length) return
    setBusy(true)
    try {
      const { default: JSZip } = await import('jszip')
      const zip = new JSZip()
      for (const inv of result.invoices) zip.file(inv.fileName, await buildXls(inv, saved!.fixed))
      downloadBlob(await zip.generateAsync({ type: 'blob' }), `쿠팡입고_ERP업로드_${today()}.zip`)
      toast.success(`계산서 ${result.invoices.length}개 파일을 zip으로 저장했습니다.`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'zip을 만들지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }

  if (loadError) return <Callout tone="danger" title="불러오지 못했습니다">{loadError}</Callout>
  if (!saved) return <Spinner className="m-6" />

  return (
    <div className="flex flex-col gap-5">
      {/* 제품 마스터 + ERP 고정값 */}
      <section className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <b className="text-sm">제품 마스터</b>
          {saved.master ? (
            <span className="min-w-0 text-sm text-muted">
              <span className="font-semibold text-ink">{saved.master.name}</span> · SKU {won(Object.keys(saved.master.items).length)}개 · {when(saved.master.at)} {saved.master.by} 등록
            </span>
          ) : (
            <Badge tone="warn">아직 없음</Badge>
          )}
          <label className="ml-auto">
            <input type="file" accept=".xlsx,.xls" className="sr-only" onChange={(e) => (e.target.files?.[0] && void uploadMaster(e.target.files[0]), (e.target.value = ''))} />
            <span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-line px-3 text-sm font-semibold hover:bg-sunken">
              <FileUp className="size-4" aria-hidden />
              마스터 파일 올리기
            </span>
          </label>
          <Button size="sm" variant="ghost" icon={Settings2} onClick={() => setShowFixed((v) => !v)} aria-expanded={showFixed || lack.length > 0}>
            ERP 고정값
          </Button>
        </div>
        <p className="text-xs text-muted">마스터는 &apos;Excel Data&apos; 시트의 SKU ID·품번·수량(배수) 열을 씁니다. 한 번 올리면 팀 모두가 같은 마스터로 변환하고, 마스터를 고치면 다시 올려야 반영됩니다.</p>
        {(showFixed || lack.length > 0) && <FixedForm fixed={saved.fixed} lack={lack} onSaved={(fixed) => setSaved((s) => (s ? { ...s, fixed } : s))} />}
      </section>

      <Dropzone
        compact={files.length > 0}
        accept=".xlsx,.xls,.csv"
        multiple
        icon={FileUp}
        title={files.length ? '쿠팡 입고 파일 더 올리기' : '쿠팡 입고 파일 올리기'}
        hint={files.length ? undefined : '서플라이어 허브 → 물류 > 입고상세내역에서 받은 엑셀을 끌어다 놓거나 눌러서 고르세요. 여러 파일을 한 번에 올려도 됩니다(월요일은 금·토·일). 파일은 이 브라우저 안에서만 읽습니다.'}
        onFiles={(f) => void addFiles(f)}
      />

      {files.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {files.map((f) => (
            <span key={f.name} className="inline-flex max-w-full items-center gap-1 rounded-full bg-sunken py-1 pr-1 pl-3 text-xs">
              <span className="truncate">{f.name}</span>
              <span className="num text-muted">· {won(f.rows.length)}행</span>
              <IconButton icon={X} size="sm" label={`${f.name} 빼기`} onClick={() => setFiles((x) => x.filter((y) => y.name !== f.name))} />
            </span>
          ))}
        </div>
      )}

      {!files.length ? (
        <EmptyState icon={FileSpreadsheet} title="아직 올린 쿠팡 입고 파일이 없어요" className="py-10">
          입고·반출 자료를 올리면 마스터와 맞춰 계산서별로 ERP 업로드 파일(.xls)을 만들어 zip으로 내려받을 수 있어요.
        </EmptyState>
      ) : !saved.master ? (
        <Callout tone="warn" title="제품 마스터가 필요합니다">
          위의 &apos;마스터 파일 올리기&apos;로 제품 마스터를 먼저 올려 주세요.
        </Callout>
      ) : (
        result && (
          <>
            <section className="flex flex-col gap-3 rounded-xl bg-mat p-5 text-on-mat shadow-1 sm:p-6">
              <h2 className="text-xl leading-snug font-bold text-white sm:text-2xl">
                계산서 {result.invoices.length}개 · 순액 {won(net)}원
                {result.unmatched.length > 0 && <span className="text-[#ff6f59]"> · 미매칭 {result.unmatched.length}건</span>}
              </h2>
              <p className="text-sm text-on-mat/75">금액은 VAT 포함 · 발주 − 반출 순액. 미매칭 행은 업로드 파일에서 빠집니다.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" icon={FileArchive} loading={busy} disabled={!result.invoices.length || lack.length > 0} onClick={() => void downloadZip()}>
                  zip 다운로드 ({result.invoices.length}개 파일)
                </Button>
              </div>
              {lack.length > 0 && <p className="text-sm text-[#ff6f59]">ERP 고정값({lack.join(', ')})을 먼저 저장해야 내려받을 수 있습니다.</p>}
            </section>

            {result.unmatched.length > 0 && (
              <section className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-bold">미매칭 {result.unmatched.length}건</h3>
                  <Button size="sm" icon={Download} onClick={() => downloadBlob(new Blob([unmatchedCsv(result.unmatched)], { type: 'text/csv' }), `쿠팡입고_미매칭_${today()}.csv`)}>
                    미매칭 목록 CSV
                  </Button>
                </div>
                <p className="text-sm text-muted">마스터 &apos;Excel Data&apos; 시트에 SKU ID·품번·수량(배수)을 넣고 다시 올리면 바로 다시 계산됩니다.</p>
                <div className="overflow-x-auto rounded-lg border border-line">
                  <table className="w-full text-sm">
                    <thead className="bg-sunken text-left text-xs text-muted">
                      <tr>
                        {['사유', '구분', 'SKU번호', 'SKU명', '발주번호', '계산서번호', '입고일', '쿠팡수량'].map((h) => (
                          <th key={h} className="px-3 py-2 whitespace-nowrap">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result.unmatched.slice(0, 200).map(({ reason, row: r }, i) => (
                        <tr key={i} className="border-t border-line">
                          <td className="px-3 py-1.5 whitespace-nowrap text-danger">{reason}</td>
                          <td className="px-3 py-1.5 whitespace-nowrap">{r.kind}</td>
                          <td className="num px-3 py-1.5">{r.sku}</td>
                          <td className="max-w-64 truncate px-3 py-1.5">{r.name}</td>
                          <td className="num px-3 py-1.5">{r.po}</td>
                          <td className="num px-3 py-1.5">{r.invoice}</td>
                          <td className="num px-3 py-1.5 whitespace-nowrap">{r.date}</td>
                          <td className="num px-3 py-1.5 text-right">{won(r.kind === '반출' ? -r.qty : r.qty)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            <section className="grid gap-3 md:grid-cols-2">
              {result.invoices.map((inv) => (
                <div key={inv.no} className="flex min-w-0 flex-col gap-2 rounded-lg border border-line bg-surface p-4">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <b className="num">계산서 {inv.no}</b>
                    <span className="num text-sm text-muted">입고 {inv.dates.join(', ')}</span>
                  </div>
                  <b className="num text-2xl">{won(inv.net)}원</b>
                  <div className="num flex flex-wrap gap-x-4 text-sm text-muted">
                    <span>
                      발주 {inv.lines.filter((l) => l.kind === '발주').length}줄 · {won(inv.orderAmt)}원
                    </span>
                    {inv.returnAmt > 0 && (
                      <span className="text-danger">
                        반출 {inv.lines.filter((l) => l.kind === '반출').length}줄 · −{won(inv.returnAmt)}원
                      </span>
                    )}
                  </div>
                  <Button size="sm" variant="ghost" icon={Download} disabled={lack.length > 0} onClick={() => void downloadOne(inv)} className="max-w-full self-start">
                    <span className="truncate">{inv.fileName}</span>
                  </Button>
                </div>
              ))}
            </section>

            <Callout tone="info" title="업로드 전 확인">
              미매칭 0건인지 · 계산서별 금액이 쿠팡 계산서 금액과 맞는지 · 반출 행 수량·금액이 마이너스인지 · 명세서일자가 입고일로 들어갔는지 · 파일 개수가 계산서 개수와 같은지
            </Callout>
          </>
        )
      )}
    </div>
  )
}

function FixedForm({ fixed, lack, onSaved }: { fixed: FixedValues; lack: string[]; onSaved: (f: FixedValues) => void }) {
  const [form, setForm] = useState(fixed)
  const [saving, setSaving] = useState(false)
  const save = async () => {
    setSaving(true)
    try {
      const d = await api<Saved>('/rocket/settle/fixed', { method: 'PUT', body: { fixed: form } })
      onSaved({ ...blankFixed(), ...d.fixed })
      toast.success('ERP 고정값을 저장했습니다.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '저장하지 못했습니다.')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3">
      {lack.length > 0 && (
        <Callout tone="warn" title="ERP 고정값을 넣어 주세요">
          업로드 파일의 고정 열(사업장·담당자·사번·거래처 등)입니다. 서버에만 저장되고 팀이 함께 씁니다. 담당자가 바뀌면 담당자·사번을 고쳐 주세요.
        </Callout>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {FIXED_FIELDS.map((f) => (
          <Field key={f.key} label={f.label}>
            {(id) => <TextInput id={id} value={form[f.key]} onChange={(e) => setForm((x) => ({ ...x, [f.key]: e.target.value }))} />}
          </Field>
        ))}
      </div>
      <p className="text-xs text-muted">바코드번호·창고는 빈칸, 부가세포함은 1로 고정해 넣습니다.</p>
      <Button size="sm" variant="primary" icon={Save} loading={saving} onClick={() => void save()} className="self-start">
        고정값 저장
      </Button>
    </div>
  )
}
