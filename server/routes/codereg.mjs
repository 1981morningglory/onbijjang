// 코드등록 — 제품코드등록의뢰.
// 권한은 온비짱 등급과 따로 둔다.
// - 의뢰자: 이 앱을 쓸 수 있는 사람(기본 직원등급 이상). 요청만 할 수 있고, 요청한 뒤에는 고칠 수 없다(발행 담당자에게 연락).
// - 발행 담당자: 관리자가 지정한 계정 + 코드등록 전용 비밀번호로 입장한 사람. 이 앱 안에서만 관리자 역할(승인·고치기·반려·설정).
// - 관리자(온비짱): 발행 담당자 계정과 전용 비밀번호만 정한다(승인하려면 자기도 담당자로 지정하고 입장해야 함).
// 상태: requested(등록요청중) → done(등록완료: 승인 때 품번 뒤 5자리 발행) / cancelled(반려·취소).
// 일련번호는 서버가 한 줄로 세워 발행하고, 반려·취소·삭제하면 그 번호는 비워진다(발행 설정에서 그 번호로 정하면 다시 발행). ERP 자료를 붙여 넣으면 이미 쓴 번호를 배워 건너뛴다.
// 저장: 데이터 폴더 codereg/requests.json, codereg/settings.json, codereg/secret
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { cleanRequest, GOODS, GOODS_RE, goodsText, goodsValue } from '../lib/codereg.mjs'

const MAX_SERIAL = 99999
/** 회사 바코드 앞 7자리 기본값(설정에서 바꿀 수 있음) */
const DEFAULT_BARCODE = '8801237'
const COOKIE = 'ob_codereg'
const UNLOCK_TTL = 12 * 3600e3
const TRIES = 5
const TRY_WINDOW = 10 * 60e3

export default async function coderegRoutes(app, ctx) {
  const { requireTool, isAdmin, currentUser, listUsers, DATA_DIR } = ctx
  const requireCode = requireTool('codereg', ['member', 'staff', 'admin'], '코드등록을 쓸 권한이 없습니다. 관리자에게 허용을 요청해 주세요.')
  const DIR = path.join(DATA_DIR, 'codereg')
  const FILE = path.join(DIR, 'requests.json')
  const SFILE = path.join(DIR, 'settings.json')
  await fsp.mkdir(DIR, { recursive: true })
  const SECRET = (() => {
    const f = path.join(DIR, 'secret')
    try {
      return fs.readFileSync(f, 'utf8').trim()
    } catch {
      const s = crypto.randomBytes(32).toString('hex')
      fs.writeFileSync(f, s, 'utf8')
      return s
    }
  })()

  const readJson = async (f, fb) => {
    try {
      return JSON.parse(await fsp.readFile(f, 'utf8'))
    } catch {
      return fb
    }
  }
  let list = await readJson(FILE, [])
  if (!Array.isArray(list)) list = []
  // 예전 상태(issued)는 등록요청중으로
  list = list.map((r) => (r.state === 'issued' ? { ...r, state: 'requested' } : r))
  const blankSettings = () => ({ nextSerial: null, barcodePrefix: '', people: {}, classes: {}, used: [], issuers: [], pass: null, layouts: {}, nextGoods: null })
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
    return { id: u?.id ?? null, name: u?.name || u?.username || '관리자' }
  }

  // ── 발행 담당자 입장(전용 비밀번호) ──────────────────────
  const sign = (body) => crypto.createHmac('sha256', SECRET).update(body).digest('base64url')
  const readCookie = (req) => {
    for (const part of String(req.headers.cookie ?? '').split(';')) {
      const [k, ...v] = part.trim().split('=')
      if (k === COOKIE) return decodeURIComponent(v.join('='))
    }
    return null
  }
  const flags = (req) => `Path=/api/codereg; HttpOnly; SameSite=Strict${req.secure ? '; Secure' : ''}`
  const isIssuerAccount = (req) => {
    const u = currentUser?.(req)
    return !!u && settings.issuers.includes(u.id)
  }
  /** 지정된 계정이고, 지금 비밀번호로 입장해 있는가(비밀번호를 바꾸면 모두 다시 입장) */
  const isIssuer = (req) => {
    if (!isIssuerAccount(req) || !settings.pass) return false
    const raw = readCookie(req)
    if (!raw) return false
    const [body, mac] = raw.split('.')
    if (!body || !mac) return false
    const expect = sign(body)
    if (mac.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expect))) return false
    try {
      const { u, v, e } = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
      return u === currentUser(req).id && v === settings.pass.v && typeof e === 'number' && e > Date.now()
    } catch {
      return false
    }
  }
  const requireIssuer = (req, res, next) => (isIssuer(req) ? next() : res.status(403).json({ error: '코드발행 담당자만 할 수 있습니다. [발행 담당자 입장]에서 전용 비밀번호를 넣어 주세요.' }))
  const hashPass = (code, salt) => crypto.scryptSync(code, salt, 64).toString('hex')

  // 반려·취소된 의뢰서의 번호는 비워진 번호다 — 발행 설정에서 그 번호로 정하면 다시 발행할 수 있다
  const active = () => list.filter((r) => r.state !== 'cancelled')
  const issuedSerials = () => active().map((r) => Number(r.serial)).filter((n) => Number.isFinite(n) && n > 0)
  /** 반려·취소로 비워진 번호(지금 다른 의뢰서가 쓰지 않는 것만) */
  const freedSerials = () => {
    const held = new Set(issuedSerials())
    return [...new Set(list.filter((r) => r.state === 'cancelled').map((r) => Number(r.serial)).filter((n) => Number.isFinite(n) && n > 0 && !held.has(n) && !settings.used.includes(n)))].sort((a, b) => a - b)
  }
  const freedGoods = () => {
    const held = new Set(issuedGoods())
    return [...new Set(list.filter((r) => r.state === 'cancelled').map((r) => goodsValue(r.serial)).filter((n) => n >= 0 && !held.has(n)))].sort((a, b) => a - b)
  }
  const usedSet = () => new Set([...issuedSerials(), ...settings.used])
  const maxOf = (a) => a.reduce((m, n) => (n > m ? n : m), 0)
  /** 다음에 발행될 번호(이미 쓴 번호는 건너뜀) */
  const peekSerial = (used = usedSet()) => {
    if (!settings.nextSerial) return null
    let n = settings.nextSerial
    while (used.has(n)) n++
    return n <= MAX_SERIAL ? n : null
  }
  // 상품 일련번호(O2961 처럼 알파벳 1 + 숫자 4). 제품 번호(숫자 5자리)와 따로 센다
  const issuedGoods = () => active().map((r) => goodsValue(r.serial)).filter((n) => n >= 0)
  const peekGoods = (used = new Set(issuedGoods())) => {
    let n = goodsValue(settings.nextGoods ?? '')
    if (n < 0) return null
    while (used.has(n)) n++
    return goodsText(n)
  }
  const kst = () => new Date(Date.now() + 9 * 3600e3).toISOString()
  /** 나의 ERP 환경은 계정마다(전체마스터는 'master') */
  const layoutKey = (req) => who(req).id ?? 'master'
  const view = (req) => {
    const issuer = isIssuer(req)
    const names = Object.keys(settings.people)
    return {
      requests: list,
      settings: {
        upcoming: peekSerial(),
        upcomingGoods: peekGoods(),
        classes: Object.fromEntries(Object.entries(settings.classes).map(([k, c]) => [k, issuer ? c : { codes: [], names: c.names }])),
        peopleNames: names,
        ...(issuer ? { nextSerial: settings.nextSerial, barcodePrefix: settings.barcodePrefix || DEFAULT_BARCODE, people: settings.people, usedCount: settings.used.length, maxUsed: maxOf(settings.used), maxIssued: maxOf(issuedSerials()), nextGoods: settings.nextGoods ?? null, maxGoodsIssued: issuedGoods().length ? goodsText(maxOf(issuedGoods())) : null, freed: freedSerials().map((n) => String(n).padStart(5, '0')), freedGoods: freedGoods().map(goodsText) } : {}),
      },
      me: { ...who(req), admin: isAdmin(req), canDelete: isAdmin(req) || issuer, issuerAccount: isIssuerAccount(req), issuer, ready: settings.issuers.length > 0 && !!settings.pass, layout: settings.layouts?.[layoutKey(req)] ?? null },
    }
  }

  app.get('/api/codereg', requireCode, (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.json(view(req))
  })

  const tries = new Map()
  app.post('/api/codereg/unlock', requireCode, async (req, res) => {
    if (!isIssuerAccount(req)) return res.status(403).json({ error: '코드발행 담당자로 지정된 계정이 아닙니다. 관리자에게 문의해 주세요.' })
    if (!settings.pass) return res.status(400).json({ error: '아직 전용 비밀번호가 정해지지 않았습니다. 관리자에게 문의해 주세요.' })
    const uid = currentUser(req).id
    const t = (tries.get(uid) ?? []).filter((at) => at > Date.now() - TRY_WINDOW)
    if (t.length >= TRIES) return res.status(429).json({ error: '비밀번호를 여러 번 틀렸습니다. 10분 뒤에 다시 해 주세요.' })
    const code = String(req.body?.code ?? '')
    const a = Buffer.from(hashPass(code, settings.pass.salt), 'hex')
    const b = Buffer.from(settings.pass.hash, 'hex')
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      tries.set(uid, [...t, Date.now()])
      return res.status(401).json({ error: `비밀번호가 맞지 않습니다(${TRIES - t.length - 1}번 남음).` })
    }
    tries.delete(uid)
    const body = Buffer.from(JSON.stringify({ u: uid, v: settings.pass.v, e: Date.now() + UNLOCK_TTL })).toString('base64url')
    res.setHeader('Set-Cookie', `${COOKIE}=${body}.${sign(body)}; ${flags(req)}; Max-Age=${UNLOCK_TTL / 1000}`)
    // 방금 넣은 쿠키는 이 요청에 없으므로 담당자 화면을 직접 만들어 보낸다
    req.headers.cookie = `${req.headers.cookie ?? ''}; ${COOKIE}=${body}.${sign(body)}`
    res.json(view(req))
  })
  app.post('/api/codereg/lock', requireCode, (req, res) => {
    res.setHeader('Set-Cookie', `${COOKIE}=; ${flags(req)}; Max-Age=0`)
    req.headers.cookie = ''
    res.json({ ok: true })
  })

  // ── 관리자: 발행 담당자 계정·전용 비밀번호 ────────────────
  const requireAdminHere = (req, res, next) => (isAdmin(req) ? next() : res.status(403).json({ error: '관리자만 정할 수 있습니다.' }))
  app.get('/api/codereg/admin', requireCode, requireAdminHere, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.json({ users: (listUsers?.() ?? []).map((u) => ({ id: u.id, name: u.name, username: u.username, role: u.role })), issuers: settings.issuers, hasPass: !!settings.pass, passAt: settings.pass?.at ?? null })
  })
  app.put('/api/codereg/admin', requireCode, requireAdminHere, async (req, res) => {
    const known = new Set((listUsers?.() ?? []).map((u) => u.id))
    const b = req.body ?? {}
    if (b.passcode !== undefined) {
      const code = String(b.passcode ?? '')
      if (code.length < 4 || code.length > 64) return res.status(400).json({ error: '전용 비밀번호는 4~64자로 정해 주세요.' })
    }
    await serial(async () => {
      if (Array.isArray(b.issuers)) settings.issuers = [...new Set(b.issuers.filter((id) => typeof id === 'string' && known.has(id)))].slice(0, 50)
      if (b.passcode !== undefined) {
        const salt = crypto.randomBytes(16).toString('hex')
        settings.pass = { salt, hash: hashPass(String(b.passcode), salt), v: (settings.pass?.v ?? 0) + 1, at: new Date().toISOString() }
      }
      await write(SFILE, settings)
    })
    res.json({ issuers: settings.issuers, hasPass: !!settings.pass, passAt: settings.pass?.at ?? null })
  })

  // ── 의뢰(요청) — 번호는 담당자가 승인할 때 나온다 ─────────────
  app.post('/api/codereg', requireCode, async (req, res) => {
    const { request, error } = cleanRequest(req.body?.request)
    if (error) return res.status(400).json({ error })
    let made = null
    await serial(async () => {
      const day = kst().slice(2, 10).replace(/-/g, '')
      const seq = list.filter((r) => r.docNo?.includes(`-${day}-`)).length + 1
      const at = new Date().toISOString()
      made = { id: crypto.randomBytes(8).toString('hex'), docNo: `제품등록의뢰-${day}-${String(seq).padStart(3, '0')}`, serial: '', state: 'requested', ...request, createdAt: at, updatedAt: at, createdBy: who(req), updatedBy: who(req) }
      list.push(made)
      await write(FILE, list)
    })
    res.json({ request: made })
  })

  // 대량등록: 엑셀에서 읽은 여러 장을 한꺼번에(하나라도 필수 항목이 빠지면 아무것도 넣지 않음)
  app.post('/api/codereg/bulk', requireCode, async (req, res) => {
    const src = Array.isArray(req.body?.requests) ? req.body.requests : []
    if (!src.length) return res.status(400).json({ error: '요청할 품목이 없습니다.' })
    if (src.length > 500) return res.status(400).json({ error: '한 번에 500건까지 요청할 수 있습니다.' })
    const cleaned = []
    for (let i = 0; i < src.length; i++) {
      const { request, error } = cleanRequest(src[i])
      if (error) return res.status(400).json({ error: `${i + 1}번째 품목 — ${error}` })
      cleaned.push(request)
    }
    const made = []
    await serial(async () => {
      const day = kst().slice(2, 10).replace(/-/g, '')
      let seq = list.filter((r) => r.docNo?.includes(`-${day}-`)).length
      const at = new Date().toISOString()
      for (const request of cleaned) {
        seq++
        made.push({ id: crypto.randomBytes(8).toString('hex'), docNo: `제품등록의뢰-${day}-${String(seq).padStart(3, '0')}`, serial: '', state: 'requested', ...request, createdAt: at, updatedAt: at, createdBy: who(req), updatedBy: who(req), bulk: true })
      }
      list.push(...made)
      await write(FILE, list)
    })
    res.json({ requests: made })
  })

  const ID_RE = /^[a-f0-9]{16}$/
  // 고치기: 발행 담당자만(의뢰자는 담당자에게 연락)
  app.put('/api/codereg/item/:id', requireCode, requireIssuer, async (req, res) => {
    const id = String(req.params.id)
    if (!ID_RE.test(id) || !list.some((x) => x.id === id)) return res.status(404).json({ error: '의뢰서를 찾지 못했습니다.' })
    const { request, error } = cleanRequest(req.body?.request)
    if (error) return res.status(400).json({ error })
    let out = null
    await serial(async () => {
      const i = list.findIndex((x) => x.id === id)
      if (i < 0) return
      // 문서번호·일련번호·상태·의뢰자는 그대로
      out = { ...list[i], ...request, updatedAt: new Date().toISOString(), updatedBy: who(req) }
      list[i] = out
      await write(FILE, list)
    })
    if (!out) return res.status(404).json({ error: '의뢰서를 찾지 못했습니다.' })
    res.json({ request: out })
  })

  // 승인(done: 번호가 없으면 이때 발행) · 승인 취소(requested: 번호는 그대로) · 반려(cancelled)
  app.patch('/api/codereg/state', requireCode, requireIssuer, async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x) => typeof x === 'string' && ID_RE.test(x)).slice(0, 500) : []
    const state = req.body?.state
    if (!['requested', 'done', 'cancelled'].includes(state) || !ids.length) return res.status(400).json({ error: '바꿀 의뢰서와 상태를 골라 주세요.' })
    let fail = null
    let out = []
    const dropped = new Set()
    await serial(async () => {
      const at = new Date().toISOString()
      const by = who(req)
      const targets = list.filter((r) => ids.includes(r.id)).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      if (!targets.length) {
        fail = [404, '의뢰서를 찾지 못했습니다.']
        return
      }
      // 반려된 의뢰서를 되살릴 때: 그 번호를 그사이 다른 의뢰서가 받았으면 번호를 비운다(승인할 때 새로 발행)
      if (state !== 'cancelled') {
        const heldN = new Set(issuedSerials())
        const heldG = new Set(issuedGoods())
        for (const r of targets.filter((x) => x.state === 'cancelled' && x.serial)) {
          const isG = goodsValue(r.serial) >= 0
          const v = isG ? goodsValue(r.serial) : Number(r.serial)
          const held = isG ? heldG : heldN
          if (held.has(v) || (!isG && settings.used.includes(v))) dropped.add(r.id)
          else held.add(v)
        }
      }
      const serialOf = (r) => (dropped.has(r.id) ? '' : r.serial)
      const fresh = new Map()
      let need = 0
      if (state === 'done') {
        const used = usedSet()
        const usedG = new Set(issuedGoods())
        for (const r of targets.filter((x) => x.state === 'cancelled' && serialOf(x))) {
          if (goodsValue(r.serial) >= 0) usedG.add(goodsValue(r.serial))
          else used.add(Number(r.serial))
        }
        for (const r of targets.filter((x) => !serialOf(x))) {
          need++
          if (r.asset === GOODS) {
            const g = peekGoods(usedG)
            if (!g) {
              fail = [409, settings.nextGoods ? '발행할 수 있는 상품 일련번호가 없습니다(Z9999 초과).' : '아직 상품 다음 일련번호(예: O2961)가 정해지지 않았습니다. [발행 설정]에서 먼저 정해 주세요.']
              return
            }
            usedG.add(goodsValue(g))
            fresh.set(r.id, g)
            settings.nextGoods = goodsText(goodsValue(g) + 1) ?? g
          } else {
            const n = peekSerial(used)
            if (!n) {
              fail = [409, settings.nextSerial ? '발행할 수 있는 일련번호가 없습니다(99999 초과).' : '아직 다음 일련번호가 정해지지 않았습니다. [설정]에서 먼저 정해 주세요.']
              return
            }
            used.add(n)
            fresh.set(r.id, String(n).padStart(5, '0'))
            settings.nextSerial = n + 1
          }
        }
      }
      const map = new Map()
      for (const r of targets) {
        const next = { ...r, state, stateAt: at, stateBy: by, serial: serialOf(r) }
        if (state === 'done' && !next.serial) next.serial = fresh.get(r.id)
        map.set(r.id, next)
      }
      list = list.map((r) => map.get(r.id) ?? r)
      out = [...map.values()]
      await write(FILE, list)
      if (need) await write(SFILE, settings)
    })
    if (fail) return res.status(fail[0]).json({ error: fail[1] })
    res.json({ requests: out, upcoming: peekSerial(), upcomingGoods: peekGoods(), dropped: [...dropped] })
  })

  // 삭제 — 잘못 입력한 의뢰서를 상태와 상관없이 지운다(전체마스터·입장한 발행 담당자). 번호는 비워져 다시 쓸 수 있다
  app.post('/api/codereg/delete', requireCode, async (req, res) => {
    if (!isAdmin(req) && !isIssuer(req)) return res.status(403).json({ error: '삭제는 전체마스터와 코드발행 담당자만 할 수 있습니다.' })
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x) => typeof x === 'string' && ID_RE.test(x)).slice(0, 500) : []
    if (!ids.length) return res.status(400).json({ error: '지울 의뢰서를 골라 주세요.' })
    let removed = []
    await serial(async () => {
      removed = list.filter((r) => ids.includes(r.id)).map((r) => r.id)
      if (!removed.length) return
      list = list.filter((r) => !ids.includes(r.id))
      await write(FILE, list)
    })
    if (!removed.length) return res.status(404).json({ error: '의뢰서를 찾지 못했습니다.' })
    res.json({ removed, upcoming: peekSerial(), upcomingGoods: peekGoods() })
  })

  // ── 나의 ERP 환경(발행 담당자가 자기 계정에 등록) ─────────
  // ERP 화면에서 내려받은 엑셀의 머리글(칸 순서)만 받는다. 그 계정으로 ERP 복사할 때 이 순서로 칸을 맞춘다.
  app.put('/api/codereg/layout', requireCode, requireIssuer, async (req, res) => {
    const { kind, cols, file } = req.body ?? {}
    if (kind !== 'code' && kind !== 'price') return res.status(400).json({ error: '어떤 화면의 엑셀인지 알 수 없습니다.' })
    if (!Array.isArray(cols) || !cols.length || cols.length > 400) return res.status(400).json({ error: '엑셀 머리글을 읽지 못했습니다.' })
    const clean = cols.map((c) => String(c ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60))
    await serial(async () => {
      const k = layoutKey(req)
      const cur = settings.layouts?.[k] ?? {}
      settings.layouts = { ...(settings.layouts ?? {}), [k]: { ...cur, name: who(req).name, [kind]: clean, [`${kind}File`]: String(file ?? '').slice(0, 200), [`${kind}At`]: new Date().toISOString() } }
      await write(SFILE, settings)
    })
    res.json(view(req))
  })
  app.delete('/api/codereg/layout/:kind', requireCode, requireIssuer, async (req, res) => {
    const kind = req.params.kind
    if (kind !== 'code' && kind !== 'price') return res.status(400).json({ error: '어떤 화면인지 알 수 없습니다.' })
    await serial(async () => {
      const k = layoutKey(req)
      const cur = { ...(settings.layouts?.[k] ?? {}) }
      delete cur[kind]
      delete cur[`${kind}File`]
      delete cur[`${kind}At`]
      settings.layouts = { ...(settings.layouts ?? {}), [k]: cur }
      await write(SFILE, settings)
    })
    res.json(view(req))
  })

  // ── 설정(발행 담당자) ─────────────────────────────────
  // ERP 조회 칸의 코드(담당자 사번·품목분류)를 더한다. 이미 있는 것은 새 값으로, 안 보낸 것은 그대로. 일련번호는 건드리지 않는다
  app.post('/api/codereg/codes', requireCode, requireIssuer, async (req, res) => {
    const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v).slice(0, 2000) : [])
    const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
    const people = obj(req.body?.people).map(([k, v]) => [text(k, 30), String(v ?? '')]).filter(([k, v]) => k && k !== '__proto__' && /^\d{4,12}$/.test(v))
    const classes = obj(req.body?.classes).filter(([k, c]) => /^\d{5}$/.test(k) && Array.isArray(c?.codes) && Array.isArray(c?.names))
    if (!people.length && !classes.length) return res.status(400).json({ error: '저장할 ERP 코드가 없습니다.' })
    await serial(async () => {
      settings.people = { ...settings.people, ...Object.fromEntries(people) }
      const next = { ...settings.classes }
      for (const [k, c] of classes) {
        const out = next[k] ? { codes: [...next[k].codes], names: [...next[k].names] } : { codes: ['', '', ''], names: ['', '', ''] }
        for (const i of [0, 1, 2]) {
          const code = String(c.codes[i] ?? '')
          const name = text(c.names[i], 60)
          if (/^\d{1,12}$/.test(code) && name) {
            out.codes[i] = code
            out.names[i] = name
          }
        }
        if (out.codes.some(Boolean)) next[k] = out
      }
      settings.classes = next
      await write(SFILE, settings)
    })
    res.json(view(req))
  })

  app.put('/api/codereg/settings', requireCode, requireIssuer, async (req, res) => {
    const b = req.body ?? {}
    let fail = null
    await serial(async () => {
      if (b.nextSerial !== undefined) {
        const n = Number(b.nextSerial)
        if (!Number.isInteger(n) || n < 1 || n > MAX_SERIAL) {
          fail = '다음 일련번호는 1~99999 사이의 숫자로 적어 주세요.'
          return
        }
        // 지금 다른 의뢰서가 쓰고 있는 번호만 막는다. 반려·취소로 비워진 번호나 빈 틈으로는 내려가도 된다(쓰인 번호는 발행 때 건너뜀)
        const holder = active().find((r) => Number(r.serial) === n)
        if (holder) {
          fail = `${String(n).padStart(5, '0')}번은 ‘${holder.name}’ 의뢰서가 쓰고 있습니다. 다른 번호로 정해 주세요.`
          return
        }
        settings.nextSerial = n
      }
      if (b.nextGoods !== undefined) {
        const g = String(b.nextGoods ?? '').trim().toUpperCase()
        if (!GOODS_RE.test(g)) {
          fail = '상품 다음 일련번호는 알파벳 1자리 + 숫자 4자리로 적어 주세요(예: O2961).'
          return
        }
        const holder = active().find((r) => r.serial === g)
        if (holder) {
          fail = `상품 번호 ${g}은(는) ‘${holder.name}’ 의뢰서가 쓰고 있습니다. 다른 번호로 정해 주세요.`
          return
        }
        settings.nextGoods = g
      }
      if (b.barcodePrefix !== undefined) {
        const p = String(b.barcodePrefix ?? '').replace(/\D/g, '')
        if (p && p.length !== 7) {
          fail = '바코드 앞자리는 숫자 7자리로 적어 주세요(비우면 기본값 8801237).'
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
}
