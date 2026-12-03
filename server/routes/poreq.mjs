// 발주요청서(온비팀전용) — 발주서를 서버에 모아 팀이 함께 본다.
// - 쓰기·고치기: 이 앱을 쓸 수 있는 사람(기본 직원등급 이상, 관리자 메뉴 설정·계정별 허용/차단을 따른다)
// - 지우기: 만든 사람 또는 스탭 이상
// - 저장: 데이터 폴더 poreq/requests.json (발주서 배열)
import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { autoMonths, cleanRequest } from '../lib/poreq.mjs'

export default async function poreqRoutes(app, ctx) {
  const { requireTool, isStaff, currentUser, DATA_DIR } = ctx
  const requirePo = requireTool('poreq', ['member', 'staff', 'admin'], '발주요청서를 쓸 권한이 없습니다. 관리자에게 허용을 요청해 주세요.')
  const DIR = path.join(DATA_DIR, 'poreq')
  const FILE = path.join(DIR, 'requests.json')
  await fsp.mkdir(DIR, { recursive: true })

  let list = []
  try {
    list = JSON.parse(await fsp.readFile(FILE, 'utf8'))
    if (!Array.isArray(list)) list = []
  } catch {
    list = []
  }
  // 동시에 저장해도 겹치지 않게 줄 세운다
  let chain = Promise.resolve()
  const serial = (fn) => {
    const next = chain.then(fn, fn)
    chain = next.catch(() => {})
    return next
  }
  const save = async () => {
    const tmp = `${FILE}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
    await fsp.writeFile(tmp, JSON.stringify(list), 'utf8')
    await fsp.rename(tmp, FILE)
  }
  const who = (req) => {
    const u = currentUser?.(req)
    return { id: u?.id ?? null, name: u?.name ?? '관리자' }
  }
  const ID_RE = /^[a-f0-9]{16}$/
  const canDelete = (req, r) => isStaff(req) || (r.createdBy?.id && r.createdBy.id === currentUser?.(req)?.id)

  app.get('/api/poreq', requirePo, (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    const me = who(req)
    res.json({ requests: list, me: { ...me, staff: isStaff(req) } })
  })

  app.post('/api/poreq', requirePo, async (req, res) => {
    const { request, error } = cleanRequest(req.body?.request)
    if (error) return res.status(400).json({ error })
    const at = new Date().toISOString()
    const r = { id: crypto.randomBytes(8).toString('hex'), ...request, createdAt: at, updatedAt: at, createdBy: who(req), updatedBy: who(req) }
    await serial(async () => {
      list.push(r)
      await save()
    })
    res.json({ request: r })
  })

  app.put('/api/poreq/:rid', requirePo, async (req, res) => {
    const rid = req.params.rid
    if (!ID_RE.test(rid)) return res.status(404).json({ error: '없는 발주서입니다.' })
    const { request, error } = cleanRequest(req.body?.request)
    if (error) return res.status(400).json({ error })
    const out = await serial(async () => {
      const i = list.findIndex((x) => x.id === rid)
      if (i < 0) return null
      list[i] = { ...list[i], ...request, updatedAt: new Date().toISOString(), updatedBy: who(req) }
      await save()
      return list[i]
    })
    if (!out) return res.status(404).json({ error: '없는 발주서입니다. 다른 사람이 지웠을 수 있습니다.' })
    res.json({ request: out })
  })

  /** 입고요청 월만 바꾸기: { months: [YYYY-MM ×3] } */
  app.patch('/api/poreq/:rid/months', requirePo, async (req, res) => {
    const rid = req.params.rid
    const raw = Array.isArray(req.body?.months) ? req.body.months : []
    if (raw.length !== 3 || !raw.every((m) => typeof m === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(m))) return res.status(400).json({ error: '입고요청 월 세 개를 확인해 주세요.' })
    const out = await serial(async () => {
      const r = list.find((x) => x.id === rid)
      if (!r) return null
      const auto = autoMonths(r.writtenDate)
      r.months = raw
      r.monthsManual = raw.some((m, i) => m !== auto[i])
      r.updatedAt = new Date().toISOString()
      r.updatedBy = who(req)
      await save()
      return r
    })
    if (!out) return res.status(404).json({ error: '없는 발주서입니다.' })
    res.json({ request: out })
  })

  app.delete('/api/poreq/:rid', requirePo, async (req, res) => {
    const rid = req.params.rid
    const r = list.find((x) => x.id === rid)
    if (!r) return res.status(404).json({ error: '없는 발주서입니다.' })
    if (!canDelete(req, r)) return res.status(403).json({ error: '만든 사람이나 스탭 이상만 지울 수 있습니다.' })
    await serial(async () => {
      list = list.filter((x) => x.id !== rid)
      await save()
    })
    res.json({ ok: true })
  })

  /** 기존 양식 파일 가져오기: { requests } — 같은 발주서(이름·작성일자·첫 품목 코드가 같음)는 건너뛴다 */
  app.post('/api/poreq/import', requirePo, async (req, res) => {
    const incoming = Array.isArray(req.body?.requests) ? req.body.requests.slice(0, 500) : []
    const key = (r) => `${r.title}|${r.writtenDate}|${r.items?.[0]?.code ?? ''}`
    const result = await serial(async () => {
      const have = new Set(list.map(key))
      let added = 0
      let skipped = 0
      const bad = []
      const at = new Date().toISOString()
      for (const raw of incoming) {
        const { request, error } = cleanRequest(raw)
        if (error) {
          bad.push(`${String(raw?.title ?? '').slice(0, 30)}: ${error}`)
          continue
        }
        if (have.has(key(request))) {
          skipped++
          continue
        }
        have.add(key(request))
        list.push({ id: crypto.randomBytes(8).toString('hex'), ...request, createdAt: at, updatedAt: at, createdBy: who(req), updatedBy: who(req), imported: true })
        added++
      }
      if (added) await save()
      return { added, skipped, bad }
    })
    res.json(result)
  })
}
