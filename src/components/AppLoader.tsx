import { useEffect, useState } from 'react'
import { useProfile } from '../contexts/ProfileContext'
import EcoLogo from './EcoLogo'

const LABELS = [
  'Initializing Arena',
  'Connecting Arc Client',
  'Fetching Calls & Leaderboard',
  'Almost Ready',
]

const SPARKLES = [
  { left: '18%', top: '28%', size: 2.5, delay: '0.2s' },
  { left: '32%', top: '46%', size: 2,   delay: '1.1s' },
  { left: '69%', top: '41%', size: 3,   delay: '0.6s' },
  { left: '82%', top: '30%', size: 2,   delay: '1.6s' },
  { left: '14%', top: '64%', size: 2,   delay: '0.9s' },
  { left: '76%', top: '69%', size: 2.5, delay: '1.9s' },
]

function getInitialProgress(): number {
  const win = window as unknown as { __ARC_LOAD_START__?: number }
  const startedAt = win.__ARC_LOAD_START__ ?? Date.now()
  const elapsed = Math.max(0, Date.now() - startedAt)
  return Math.min(82, Math.max(12, Math.round((elapsed / 1400) * 82)))
}

export default function AppLoader({ children }: { children?: React.ReactNode }) {
  const { appInitialized } = useProfile()
  const [visible, setVisible] = useState(() => !appInitialized)
  const [fadeOut, setFadeOut] = useState(() => appInitialized)
  const [labelIdx, setLabelIdx] = useState(0)
  const [progress, setProgress] = useState(() => (appInitialized ? 100 : getInitialProgress()))

  useEffect(() => {
    if (appInitialized) return
    const labelTimer = setInterval(() => {
      setLabelIdx(i => Math.min(i + 1, LABELS.length - 1))
    }, 850)
    const progTimer = setInterval(() => {
      setProgress(p => (p >= 92 ? p : Math.min(92, p + Math.max(2, Math.round((94 - p) * 0.14)))))
    }, 90)
    return () => {
      clearInterval(labelTimer)
      clearInterval(progTimer)
    }
  }, [appInitialized])

  useEffect(() => {
    if (appInitialized) {
      setLabelIdx(LABELS.length - 1)
      setProgress(100)
      const t = setTimeout(() => setFadeOut(true), 240)
      return () => clearTimeout(t)
    }
  }, [appInitialized])

  useEffect(() => {
    if (!fadeOut) return
    const fallback = setTimeout(() => setVisible(false), 650)
    return () => clearTimeout(fallback)
  }, [fadeOut])

  const handleTransitionEnd = () => {
    if (fadeOut) setVisible(false)
  }

  return (
    <>
      {visible && (
        <div
          onTransitionEnd={handleTransitionEnd}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 99999,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            background:
              'radial-gradient(ellipse 56% 48% at 0% 0%, rgba(56, 189, 248, 0.16) 0%, rgba(56, 189, 248, 0.04) 44%, transparent 72%), radial-gradient(ellipse 60% 50% at 100% 100%, rgba(74, 128, 176, 0.14) 0%, rgba(107, 158, 200, 0.05) 44%, transparent 74%), radial-gradient(circle at 50% 44%, rgba(56, 189, 248, 0.09) 0%, transparent 56%), #020617',
            opacity: fadeOut ? 0 : 1,
            transition: 'opacity 0.55s ease',
            pointerEvents: fadeOut ? 'none' : 'all',
          }}
        >
          {/* Top-Left & Bottom-Right Shade Boundary Curves */}
          <svg
            viewBox="0 0 1440 900"
            preserveAspectRatio="none"
            aria-hidden="true"
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
          >
            <defs>
              <linearGradient id="appLoaderCurveTL" x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#366184" stopOpacity="0" />
                <stop offset="50%" stopColor="#38bdf8" stopOpacity="0.52" />
                <stop offset="100%" stopColor="#a8cce8" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="appLoaderCurveBR" x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#38bdf8" stopOpacity="0" />
                <stop offset="50%" stopColor="#6B9EC8" stopOpacity="0.52" />
                <stop offset="100%" stopColor="#a8cce8" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d="M 0,255 C 180,220 305,120 375,0" fill="none" stroke="url(#appLoaderCurveTL)" strokeWidth="1.25" />
            <path d="M 1030,900 C 1110,775 1245,675 1440,635" fill="none" stroke="url(#appLoaderCurveBR)" strokeWidth="1.25" />
          </svg>

          {/* Outer Ambient Orbit Ring */}
          <div
            style={{
              position: 'absolute',
              width: 'min(500px, 86vw)',
              height: 'min(500px, 86vw)',
              borderRadius: '50%',
              border: '1px solid rgba(107, 158, 200, 0.1)',
              pointerEvents: 'none',
            }}
          />

          {/* Floating Crystal Sparkles */}
          {SPARKLES.map((s, idx) => (
            <div
              key={idx}
              style={{
                position: 'absolute',
                left: s.left,
                top: s.top,
                width: s.size,
                height: s.size,
                borderRadius: '50%',
                background: '#FFFFFF',
                boxShadow: '0 0 8px 2px rgba(56, 189, 248, 0.5), 0 0 14px 2px rgba(107, 158, 200, 0.35)',
                pointerEvents: 'none',
                willChange: 'transform, opacity',
                backfaceVisibility: 'hidden',
                animation: `loader-twinkle 3.4s ease-in-out ${s.delay} infinite`,
              }}
            />
          ))}

          {/* Orbital Logo Ring + Tilted Halo + Center Emblem */}
          <div
            style={{
              position: 'relative',
              width: 108,
              height: 108,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 24,
            }}
          >
            <div
              style={{
                position: 'absolute',
                width: 196,
                height: 64,
                borderRadius: '50%',
                border: '1px solid rgba(107, 158, 200, 0.26)',
                transform: 'rotate(-16deg)',
                boxShadow: '0 0 14px rgba(56, 189, 248, 0.14)',
                pointerEvents: 'none',
              }}
            />
            <div
              style={{
                position: 'absolute',
                width: 96,
                height: 96,
                borderRadius: '50%',
                background: 'conic-gradient(from 0deg, #a8cce8, #38bdf8, #366184, rgba(56,189,248,0.12), #a8cce8)',
                WebkitMask: 'radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 1.5px))',
                mask: 'radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 1.5px))',
                filter: 'drop-shadow(0 0 10px rgba(56, 189, 248, 0.42))',
                willChange: 'transform',
                backfaceVisibility: 'hidden',
                animation: 'app-loader-spin 2s linear infinite',
              }}
            />
            <div
              style={{
                position: 'absolute',
                width: 78,
                height: 78,
                boxSizing: 'border-box',
                borderRadius: '50%',
                border: '1px solid transparent',
                borderBottomColor: 'rgba(168, 204, 232, 0.45)',
                willChange: 'transform',
                backfaceVisibility: 'hidden',
                animation: 'app-loader-spin 2.8s linear infinite reverse',
              }}
            />
            <div
              style={{
                position: 'relative',
                zIndex: 1,
                width: 64,
                height: 64,
                boxSizing: 'border-box',
                borderRadius: '50%',
                background: 'radial-gradient(circle at 35% 30%, rgba(56, 189, 248, 0.16), #041126 76%)',
                border: '1px solid rgba(107, 158, 200, 0.34)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: 'inset 0 0 14px rgba(56, 189, 248, 0.16), 0 0 22px rgba(56, 189, 248, 0.22)',
              }}
            >
              <EcoLogo size={34} style={{ transform: 'translateY(-1px)', filter: 'drop-shadow(0 0 8px rgba(56, 189, 248, 0.35))' }} />
            </div>
          </div>

          {/* Brand Wordmark */}
          <div
            style={{
              fontFamily: 'var(--font-display, "Space Grotesk", sans-serif)',
              fontSize: 'clamp(28px, 4vw, 34px)',
              fontWeight: 700,
              letterSpacing: '-0.03em',
              marginBottom: 6,
              background: 'linear-gradient(180deg, #FFFFFF 0%, #E4E8EC 74%, #98A9BA 100%)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              backgroundClip: 'text',
              position: 'relative',
            }}
          >
            Eco Calls
          </div>

          <div
            style={{
              fontFamily: 'var(--font-body, "Inter", sans-serif)',
              fontSize: 13.5,
              color: '#98A9BA',
              marginBottom: 24,
              letterSpacing: '0.02em',
              position: 'relative',
            }}
          >
            Ecosystem Prediction Markets · Built on Arc
          </div>

          {/* Single Monotonic Left-to-Right Progress Bar */}
          <div
            style={{
              width: 'min(270px, 74vw)',
              height: 4,
              borderRadius: 999,
              background: 'rgba(8, 22, 46, 0.9)',
              border: '1px solid rgba(107, 158, 200, 0.28)',
              overflow: 'hidden',
              marginBottom: 14,
              position: 'relative',
            }}
          >
            <div
              style={{
                height: '100%',
                width: `${progress}%`,
                borderRadius: 999,
                background: 'linear-gradient(90deg, #366184 0%, #38bdf8 55%, #a8cce8 100%)',
                boxShadow: '0 0 10px rgba(56, 189, 248, 0.45)',
                transition: 'width 0.16s ease-out',
              }}
            />
          </div>

          <div
            style={{
              fontFamily: 'var(--font-mono, "JetBrains Mono", monospace)',
              fontSize: 10.5,
              fontWeight: 600,
              color: '#98A9BA',
              letterSpacing: '0.18em',
              textTransform: 'uppercase',
            }}
          >
            LOADING — {LABELS[labelIdx].toUpperCase()}
          </div>

          <style>{`
            @keyframes app-loader-spin {
              0% { transform: rotate(0deg) translateZ(0); }
              100% { transform: rotate(360deg) translateZ(0); }
            }
            @keyframes loader-twinkle {
              0%, 100% { opacity: 0.28; transform: translateZ(0) scale(0.9); }
              50% { opacity: 1; transform: translateZ(0) scale(1.25); }
            }
          `}</style>
        </div>
      )}
      {children}
    </>
  )
}
