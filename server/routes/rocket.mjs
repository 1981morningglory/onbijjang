// 쿠팡로켓 입고,마감관리 — '쿠팡정산마감' 화면이 팀 전체와 함께 쓰는 자료.
// - 제품 마스터(SKU ID → 품번·배수): 한 사람이 올리면 모두 같은 마스터로 변환한다.
// - ERP 고정값(사업장·담당자·사번·부서·거래처 코드 등): 회사 자료라 코드에 두지 않고 여기에만 저장한다.
// 쿠팡 입고 파일 자체는 서버로 오지 않는다(브라우저에서 변환).
// 저장: 데이터 폴더 rocket/settle.json
import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'

const FIXED_KEYS = ['site', 'siteCode', 'whCode', 'person', 'empNo', 'dept', 'deptCode', 'client', 'clientCode']
const MAX_ITEMS = 100000

export default async function rocketRoutes(app, ctx) {
  const { requireTool, currentUser, DATA_DIR } = ctx
  const need = requireTool('rocket', ['staff', 'admin'], '쿠팡로켓 입고,마감관리를 쓸 권한이 없습니다. 관리자에게 허용을 요청해 주세요.')
  const DIR = path.join(DATA_DIR, 'rocket')
  const FILE = path.join(DIR, 'settle.json')
  await fsp.mkdir(DIR, { recursive: true })

  const blank = () => ({ fixed: Object.fromEntries(FIXED_KEYS.map((k) => [k, ''])), master: null })
  let data = blank()
  try {
    const saved = JSON.parse(await fsp.readFile(FILE, 'utf8'))
    data = { fixed: { ...data.fixed, ...(saved.fixed ?? {}) }, master: saved.master ?? null }
  } catch {
    // 처음이면 빈 값
  }

  let chain = Promise.resolve()
  const save = (next) => {
    const run = async () => {
      const tmp = `${FILE}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
      await fsp.writeFile(tmp, JSON.stringify(next), 'utf8')
      await fsp.rename(tmp, FILE)
      data = next
    }
    const p = chain.then(run, run)
    chain = p.catch(() => {})
    return p
  }
  const who = (req) => {
    const u = currentUser?.(req)
    return u?.name || u?.username || '관리자'
  }
  const text = (v, max = 80) => String(v ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max)

  app.get('/api/rocket/settle', need, (_req, res) => res.json(data))

  app.put('/api/rocket/settle/fixed', need, async (req, res) => {
    const body = req.body?.fixed
    if (!body || typeof body !== 'object') return res.status(400).json({ error: '고정값 형식이 올바르지 않습니다.' })
    const fixed = Object.fromEntries(FIXED_KEYS.map((k) => [k, text(body[k], 40)]))
    await save({ ...data, fixed })
    res.json(data)
  })

  app.put('/api/rocket/settle/master', need, async (req, res) => {
    const items = req.body?.items
    if (!items || typeof items !== 'object' || Array.isArray(items)) return res.status(400).json({ error: '마스터 형식이 올바르지 않습니다.' })
    const entries = Object.entries(items)
    if (!entries.length) return res.status(400).json({ error: '마스터에 SKU가 하나도 없습니다.' })
    if (entries.length > MAX_ITEMS) return res.status(400).json({ error: `마스터 SKU는 ${MAX_ITEMS.toLocaleString()}개까지 올릴 수 있습니다.` })
    const map = {}
    for (const [sku, v] of entries) {
      const k = text(sku, 40)
      if (!k) continue
      const mult = Number(v?.mult)
      map[k] = { pn: text(v?.pn, 40), mult: Number.isFinite(mult) ? mult : 0 }
    }
    await save({ ...data, master: { name: text(req.body?.name, 200) || '마스터', at: Date.now(), by: who(req), items: map } })
    res.json(data)
  })
}
