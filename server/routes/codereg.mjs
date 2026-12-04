// 코드등록 — 제품코드등록의뢰. 담당자가 의뢰하면 서버가 품번 뒤 5자리(아트번호)를 겹치지 않게 발행한다.
// - 의뢰·보기: 이 앱을 쓸 수 있는 사람(기본 직원등급 이상, 관리자 메뉴 설정·계정별 허용/차단을 따른다)
// - 고치기·취소: 의뢰한 사람 또는 스탭 이상 / ERP 등록완료 표시·설정: 스탭 이상
// - 일련번호는 한 번 발행하면 취소해도 다시 쓰지 않는다. ERP 자료를 붙여 넣으면 이미 쓴 번호를 배워 건너뛴다.
// - 저장: 데이터 폴더 codereg/requests.json, codereg/settings.json
import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { cleanRequest, parseErpText } from '../lib/codereg.mjs'

const MAX_SERIAL = 99999

export default async function coderegRoutes(app, ctx) {
  const { requireTool, isStaff, currentUser, DATA_DIR } = ctx
  const requireCode = requireTool('codereg', ['member', 'staff', 'admin'], '코드등록을 쓸 권한이 없습니다. 관리자에게 허용을 요청해 주세요.')
  const DIR = path.join(DATA_DIR, 'codereg')
  const FILE = path.join(DIR, 'requests.json')
  const SFILE = path.join(DIR, 'settings.json')
  await fsp.mkdir(DIR, { recursive: true })

  const readJson = async (f, fb) => {
    try {
      return JSON.parse(await fsp.readFile(f, 'utf8'))
    } catch {
      return fb
    }
  }
  let list = await readJson(FILE, [])
  if (!Array.isArray(list)) list = []
  const blankSettings = () => ({ nextSerial: null, barcodePrefix: '', people: {}, classes: {}, used: [] })
  let settings = { ...blankSettings(), ...(await readJson(SFILE, {})) }

  let chain = Promise.resolve()
  const serial = (fn) => {
    const next = chain.then(fn, fn)
    chain = next.catch(() => {})
    return next
  }
  const write = async (file, data) => {
    await fsp.mkdir(DIR, { recursive: true })
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
    await fsp.writeFile(tmp, JSON.stringify(data), 'utf8')
    await fsp.rename(tmp, file)
  }
  const who = (req) => {
    const u = currentUser?.(req)
    return { id: u?.id ?? null, name: u?.name ?? '관리자' }
  }
  const ID_RE = /^[a-f0-9]{16}$/
  const mine = (req, r) => r.createdBy?.id && r.createdBy.id === currentUser?.(req)?.id
  const issuedSerials = () => list.map((r) => Number(r.serial)).filter(Number.isFinite)
  const usedSet = () => new Set([...issuedSerials(), ...settings.used])
  const maxOf = (a) => a.reduce((m, n) => (n > m ? n : m), 0)
  /** 다음에 발행될 번호(이미 쓴 번호는 건너뜀) */
  const peekSerial = () => {
    if (!settings.nextSerial) return null
    const used = usedSet()
    let n = settings.nextSerial
    while (used.has(n)) n++
    return n <= MAX_SERIAL ? n : null
  }
  const kst = () => new Date(Date.now() + 9 * 3600e3).toISOString()
  const view = (req) => ({
    requests: list,
    settings: { nextSerial: settings.nextSerial, upcoming: peekSerial(), barcodePrefix: settings.barcodePrefix, people: settings.people, classes: settings.classes, usedCount: settings.used.length, maxUsed: maxOf(settings.used), maxIssued: maxOf(issuedSerials()) },
    me: { ...who(req), staff: isStaff(req) },
  })

  app.get('/api/codereg', requireCode, (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.json(view(req))
  })

  // 의뢰 = 발행. 필수 항목이 다 있어야 번호가 나온다.
  app.post('/api/codereg', requireCode, async (req, res) => {
    const { request, error } = cleanRequest(req.body?.request)
    if (error) return res.status(400).json({ error })
    let made = null
    let fail = null
    await serial(async () => {
      const n = peekSerial()
      if (!n) {
        fail = settings.nextSerial ? '발행할 수 있는 일련번호가 없습니다(99999 초과). 관리자에게 알려 주세요.' : '아직 시작 일련번호가 정해지지 않았습니다. 스탭 이상이 설정 탭에서 다음 일련번호를 정해야 발행할 수 있습니다.'
        return
      }
      const now = kst()
      const day = now.slice(2, 10).replace(/-/g, '')
      const seq = list.filter((r) => r.docNo?.includes(`-${day}-`)).length + 1
      const at = new Date().toISOString()
      made = {
        id: crypto.randomBytes(8).toString('hex'),
        docNo: `제품등록의뢰-${day}-${String(seq).padStart(3, '0')}`,
        serial: String(n).padStart(5, '0'),
        state: 'issued',
        ...request,
        createdAt: at,
        updatedAt: at,
        createdBy: who(req),
        updatedBy: who(req),
      }
      list.push(made)
      settings.nextSerial = n + 1
      await write(FILE, list)
      await write(SFILE, settings)
    })
    if (fail) return res.status(409).json({ error: fail })
    res.json({ request: made })
  })

  app.put('/api/codereg/item/:id', requireCode, async (req, res) => {
    const id = String(req.params.id)
    const r = ID_RE.test(id) && list.find((x) => x.id === id)
    if (!r) return res.status(404).json({ error: '의뢰서를 찾지 못했습니다.' })
    if (!isStaff(req) && !mine(req, r)) return res.status(403).json({ error: '의뢰한 사람이나 스탭 이상만 고칠 수 있습니다.' })
    if (r.state === 'done' && !isStaff(req)) return res.status(403).json({ error: 'ERP 등록이 끝난 의뢰서는 스탭 이상만 고칠 수 있습니다.' })
    const { request, error } = cleanRequest(req.body?.request)
    if (error) return res.status(400).json({ error })
    let out = null
    await serial(async () => {
      const i = list.findIndex((x) => x.id === id)
      if (i < 0) return
      // 문서번호·일련번호·상태·만든 사람은 그대로
      out = { ...list[i], ...request, updatedAt: new Date().toISOString(), updatedBy: who(req) }
      list[i] = out
      await write(FILE, list)
    })
    if (!out) return res.status(404).json({ error: '의뢰서를 찾지 못했습니다.' })
    res.json({ request: out })
  })

  // 상태: issued(ERP 대기) · done(ERP 등록완료) · cancelled(취소 — 번호는 다시 쓰지 않음)
  app.patch('/api/codereg/state', requireCode, async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x) => typeof x === 'string' && ID_RE.test(x)).slice(0, 500) : []
    const state = req.body?.state
    if (!['issued', 'done', 'cancelled'].includes(state) || !ids.length) return res.status(400).json({ error: '바꿀 의뢰서와 상태를 골라 주세요.' })
    const targets = list.filter((r) => ids.includes(r.id))
    if (!targets.length) return res.status(404).json({ error: '의뢰서를 찾지 못했습니다.' })
    if (!isStaff(req)) {
      // 직원은 자기 의뢰서를 취소하거나 되살리는 것만
      if (state === 'done' || targets.some((r) => !mine(req, r) || r.state === 'done')) return res.status(403).json({ error: 'ERP 등록완료 표시는 스탭 이상만 할 수 있습니다.' })
    }
    const at = new Date().toISOString()
    const by = who(req)
    await serial(async () => {
      list = list.map((r) => (ids.includes(r.id) ? { ...r, state, stateAt: at, stateBy: by } : r))
      await write(FILE, list)
    })
    res.json({ requests: list.filter((r) => ids.includes(r.id)) })
  })

  // ── 설정(스탭 이상) ───────────────────────────────────
  const requireStaffHere = (req, res, next) => (isStaff(req) ? next() : res.status(403).json({ error: '설정은 스탭 이상만 바꿀 수 있습니다.' }))

  app.put('/api/codereg/settings', requireCode, requireStaffHere, async (req, res) => {
    const b = req.body ?? {}
    let fail = null
    await serial(async () => {
      if (b.nextSerial !== undefined) {
        const n = Number(b.nextSerial)
        if (!Number.isInteger(n) || n < 1 || n > MAX_SERIAL) {
          fail = '다음 일련번호는 1~99999 사이의 숫자로 적어 주세요.'
          return
        }
        const floor = maxOf(issuedSerials())
        if (n <= floor) {
          fail = `이 앱에서 이미 ${String(floor).padStart(5, '0')}번까지 발행했습니다. 그보다 큰 번호로 정해 주세요.`
          return
        }
        settings.nextSerial = n
      }
      if (b.barcodePrefix !== undefined) {
        const p = String(b.barcodePrefix ?? '').replace(/\D/g, '')
        if (p && p.length !== 7) {
          fail = '바코드 앞자리는 숫자 7자리로 적어 주세요(비우면 바코드를 자동으로 만들지 않습니다).'
          return
        }
        settings.barcodePrefix = p
      }
      if (b.people !== undefined) {
        const p = {}
        if (b.people && typeof b.people === 'object')
          for (const [k, v] of Object.entries(b.people).slice(0, 2000)) {
            const name = String(k).trim().slice(0, 30)
            const id = String(v ?? '').replace(/\D/g, '').slice(0, 12)
            if (name && id) p[name] = id
          }
        settings.people = p
      }
      await write(SFILE, settings)
    })
    if (fail) return res.status(400).json({ error: fail })
    res.json(view(req))
  })

  // ERP 그리드에서 복사한 글을 붙여 넣으면 쓴 번호·품목분류·담당자 사번을 배운다
  app.post('/api/codereg/learn', requireCode, requireStaffHere, async (req, res) => {
    const text = String(req.body?.text ?? '')
    if (text.length > 20_000_000) return res.status(400).json({ error: '붙여 넣은 글이 너무 큽니다. 나눠서 넣어 주세요.' })
    const got = parseErpText(text)
    if (!got.rows) return res.status(400).json({ error: 'ERP 품목 줄을 찾지 못했습니다. ERP 코드등록 화면에서 행을 골라 복사(Ctrl+C)한 글을 그대로 붙여 넣어 주세요.' })
    let bumped = false
    await serial(async () => {
      settings.used = [...new Set([...settings.used, ...got.serials])].sort((a, b) => a - b).slice(-200000)
      settings.classes = { ...settings.classes, ...got.classes }
      settings.people = { ...settings.people, ...got.people }
      const top = maxOf(got.serials)
      if (settings.nextSerial && settings.nextSerial <= top && top < MAX_SERIAL) {
        settings.nextSerial = top + 1
        bumped = true
      }
      await write(SFILE, settings)
    })
    res.json({ ...view(req), learned: { rows: got.rows, serials: got.serials.length, classes: Object.keys(got.classes).length, people: Object.keys(got.people).length, maxSerial: maxOf(got.serials), bumped } })
  })
}
