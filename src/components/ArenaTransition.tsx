import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

type TransitionPhase = 'idle' | 'warping' | 'revealing'

interface ArenaTransitionContextValue {
  enterArena: (to?: string) => void
  isTransitioning: boolean
}

const ArenaTransitionContext = createContext<ArenaTransitionContextValue>({
  enterArena: () => {},
  isTransitioning: false,
})

const NAVIGATE_AT_MS = 860
const REVEAL_MS = 440

const STAR_COLORS = [
  'rgba(255, 255, 255, 0.94)',
  'rgba(56, 189, 248, 0.96)',
  'rgba(107, 158, 200, 0.96)',
  'rgba(168, 204, 232, 0.94)',
]

interface WarpStar {
  x: number
  y: number
  z: number
  color: string
  thickness: number
}

function WarpStarfieldCanvas({ startedAt, phase }: { startedAt: number; phase: TransitionPhase }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const phaseRef = useRef(phase)

  useEffect(() => {
    phaseRef.current = phase
  }, [phase])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    let w = canvas.clientWidth || window.innerWidth
    let h = canvas.clientHeight || window.innerHeight

    const syncSize = () => {
      w = canvas.clientWidth || window.innerWidth
      h = canvas.clientHeight || window.innerHeight
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.fillStyle = '#010814'
      ctx.fillRect(0, 0, w, h)
    }
    syncSize()
    window.addEventListener('resize', syncSize)

    const count = w < 640 ? 160 : 280
    const maxDepth = Math.max(w, h)
    const stars: WarpStar[] = Array.from({ length: count }, (_, idx) => ({
      x: (Math.random() - 0.5) * w * 1.4,
      y: (Math.random() - 0.5) * h * 1.4,
      z: Math.random() * maxDepth + 20,
      color: STAR_COLORS[idx % STAR_COLORS.length],
      thickness: 0.9 + (idx % 3) * 0.55,
    }))

    let rafId = 0
    let lastTime = performance.now()
    const render = (now: number) => {
      const elapsed = Math.max(0, now - startedAt)
      const dtScale = Math.min(3, Math.max(0.25, (now - lastTime) / 16.6667))
      lastTime = now

      let baseSpeed = 10
      if (phaseRef.current !== 'revealing') {
        const t = Math.min(1, elapsed / NAVIGATE_AT_MS)
        baseSpeed = 10 + Math.sin(t * Math.PI * 0.5) * 48
      } else {
        const t = Math.min(1, Math.max(0, (elapsed - NAVIGATE_AT_MS) / REVEAL_MS))
        baseSpeed = 58 * (1 - t * 0.85)
      }
      const speed = baseSpeed * dtScale

      ctx.fillStyle = elapsed < 260 ? 'rgba(1, 8, 20, 0.42)' : 'rgba(1, 8, 20, 0.28)'
      ctx.fillRect(0, 0, w, h)

      const cx = w / 2
      const cy = h / 2
      const focal = Math.min(w, h) * 0.42

      for (const s of stars) {
        const prevZ = s.z
        s.z -= speed
        if (s.z <= 12) {
          s.x = (Math.random() - 0.5) * w * 1.4
          s.y = (Math.random() - 0.5) * h * 1.4
          s.z = maxDepth
          continue
        }

        const k = focal / s.z
        const px = s.x * k + cx
        const py = s.y * k + cy

        const pk = focal / (prevZ + baseSpeed * 0.95)
        const ppx = s.x * pk + cx
        const ppy = s.y * pk + cy

        if (px < -40 || px > w + 40 || py < -40 || py > h + 40) continue

        const depthFactor = Math.max(0.2, 1 - s.z / maxDepth)
        ctx.beginPath()
        ctx.moveTo(ppx, ppy)
        ctx.lineTo(px, py)
        ctx.strokeStyle = s.color
        ctx.globalAlpha = Math.min(1, 0.28 + depthFactor * 0.85)
        ctx.lineWidth = s.thickness * (0.75 + depthFactor * 1.45)
        ctx.lineCap = 'round'
        ctx.stroke()
      }
      ctx.globalAlpha = 1

      if (phaseRef.current !== 'idle') {
        rafId = window.requestAnimationFrame(render)
      }
    }

    rafId = window.requestAnimationFrame(render)
    return () => {
      window.cancelAnimationFrame(rafId)
      window.removeEventListener('resize', syncSize)
    }
  }, [startedAt])

  return <canvas ref={canvasRef} className="arena-warp-canvas" aria-hidden="true" />
}

export function ArenaTransitionProvider({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [phase, setPhase] = useState<TransitionPhase>('idle')
  const [targetPath, setTargetPath] = useState<string | null>(null)
  const [navDispatched, setNavDispatched] = useState(false)
  const [startedAt, setStartedAt] = useState(0)
  const timersRef = useRef<number[]>([])

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id)
    timersRef.current = []
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  // Wait until the destination route has actually mounted AND painted at least 2 frames
  // while the curtain is still 100% opaque, before starting the reveal fade-out.
  useEffect(() => {
    if (phase !== 'warping' || !navDispatched || !targetPath) return
    if (location.pathname !== targetPath) return

    let cancelled = false
    let raf2 = 0
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        if (cancelled) return
        setPhase('revealing')
        const endTimer = window.setTimeout(() => {
          clearTimers()
          setPhase('idle')
          setTargetPath(null)
          setNavDispatched(false)
        }, REVEAL_MS)
        timersRef.current.push(endTimer)
      })
    })

    return () => {
      cancelled = true
      window.cancelAnimationFrame(raf1)
      window.cancelAnimationFrame(raf2)
    }
  }, [clearTimers, phase, navDispatched, targetPath, location.pathname])

  const enterArena = useCallback(
    (to = '/calls') => {
      if (phase !== 'idle') return

      clearTimers()
      setTargetPath(to)
      setNavDispatched(false)
      setStartedAt(performance.now())
      setPhase('warping')

      const tNav = window.setTimeout(() => {
        setNavDispatched(true)
        navigate(to)
      }, NAVIGATE_AT_MS)

      // Safety fallback in case navigation is blocked or unchanged route
      const tFallback = window.setTimeout(() => {
        setPhase('idle')
        setTargetPath(null)
        setNavDispatched(false)
      }, NAVIGATE_AT_MS + REVEAL_MS + 600)

      timersRef.current = [tNav, tFallback]
    },
    [clearTimers, navigate, phase]
  )

  return (
    <ArenaTransitionContext.Provider value={{ enterArena, isTransitioning: phase !== 'idle' }}>
      {children}
      {phase !== 'idle' && (
        <div
          aria-hidden="true"
          className={`arena-portal-overlay ${phase === 'revealing' ? 'arena-portal-revealing' : ''}`}
        >
          <WarpStarfieldCanvas startedAt={startedAt} phase={phase} />
          <div className="arena-warp-vortex" />
        </div>
      )}
    </ArenaTransitionContext.Provider>
  )
}

export function useArenaTransition() {
  return useContext(ArenaTransitionContext)
}
