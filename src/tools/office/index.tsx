// 사무업무(온비팀 전용) — 온라인비즈니스팀 사무 도구 모음. 첫 탭: 월별 자금수지계획(수금 및 지출 계획서).
// 자금수지계획은 원래 아티팩트(server/office/fundplan.html)를 서버가 로그인한 사람에게만 보내고, 여기서 화면 안에 띄운다.
import { ExternalLink, Landmark, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button, Spinner, Tabs } from '@/ui'

type Tab = 'fundplan'
const SRC: Record<Tab, string> = { fundplan: '/api/office/fundplan' }

export default function OfficeTool() {
  const [tab, setTab] = useState<Tab>('fundplan')
  const [key, setKey] = useState(0)
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-2">
        <Tabs<Tab> label="사무업무" value={tab} onValue={setTab} tabs={[{ value: 'fundplan', label: '자금수지계획', icon: Landmark }]} className="min-w-0 flex-1" />
        <Button size="sm" variant="ghost" icon={RefreshCw} onClick={() => setKey((k) => k + 1)}>
          다시 불러오기
        </Button>
        <Button size="sm" variant="ghost" icon={ExternalLink} onClick={() => window.open(SRC[tab], '_blank', 'noopener')}>
          새 창으로
        </Button>
      </div>
      <Frame key={`${tab}:${key}`} src={SRC[tab]} title="월별 자금수지계획" />
    </div>
  )
}

/** 같은 사이트의 페이지를 띄우고, 내용 높이에 맞춰 늘린다(안쪽 스크롤 없이 바깥 화면으로 내려 보게) */
function Frame({ src, title }: { src: string; title: string }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(900)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    const f = ref.current
    if (!f) return
    let ro: ResizeObserver | null = null
    const fit = () => {
      const doc = f.contentDocument
      if (!doc?.body) return
      setHeight(Math.max(600, doc.documentElement.scrollHeight))
    }
    const onLoad = () => {
      setLoaded(true)
      fit()
      const doc = f.contentDocument
      if (doc?.body) {
        ro = new ResizeObserver(fit)
        ro.observe(doc.body)
      }
    }
    f.addEventListener('load', onLoad)
    return () => {
      f.removeEventListener('load', onLoad)
      ro?.disconnect()
    }
  }, [])
  return (
    <div className="relative overflow-hidden rounded-xl border border-line bg-[#E9EDF1]">
      {!loaded && (
        <div className="absolute inset-0 flex items-start justify-center gap-2 pt-24 text-muted">
          <Spinner /> 불러오는 중
        </div>
      )}
      <iframe ref={ref} src={src} title={title} className="block w-full border-0" style={{ height }} />
    </div>
  )
}
