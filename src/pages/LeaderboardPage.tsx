import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase, type DbLeaderboard } from '../lib/supabase'
import { AGENT_WALLET } from '../constants'
import { useDataCache } from '../contexts/DataPrefetchContext'
import { safeImageUrl } from '../utils/format'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import {
  IconArrowLeft,
  IconChartBar,
  IconCpu,
  IconCrown,
  IconDollar,
  IconFlame,
  IconTarget,
  IconTrophy,
} from '../components/Icons'

function truncate(addr: string) {
  if (!addr) return ''
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`
}

interface ArenaStats {
  totalVolume: number
  callsMade: number
  activeCallers: number
  largestWin: number
  callsResolved: number
}

function BotTag() {
  return (
    <span
      className="badge badge-bot"
      style={{ padding: '2px 8px', fontSize: 9.5, gap: 4, verticalAlign: 'middle' }}
      title="Autonomous AI Bot"
    >
      <IconCpu size={10} /> BOT
    </span>
  )
}

function resolveAvatarUrl(entry: DbLeaderboard): string {
  const safe = safeImageUrl(entry.pfp_url)
  if (entry.is_agent && (!safe || safe.includes('agent-pfp.jpg'))) {
    return '/agent-avatar.svg'
  }
  return safe
}

/* ── Arena Stat Card ── */
function ArenaStatCard({
  icon,
  label,
  value,
  loading,
  accent,
  className,
}: {
  icon: React.ReactNode
  label: string
  value: string
  loading: boolean
  accent?: boolean
  className?: string
}) {
  return (
    <div
      className={`lb-stat-card${className ? ` ${className}` : ''}`}
      style={{
        background: accent
          ? 'linear-gradient(135deg, rgba(14,58,107,0.52) 0%, rgba(6,30,60,0.74) 100%)'
          : 'rgba(6,24,48,0.74)',
        backdropFilter: 'blur(14px)',
        WebkitBackdropFilter: 'blur(14px)',
        border: `1px solid ${accent ? 'rgba(90,138,176,0.42)' : 'rgba(54,97,132,0.26)'}`,
        borderRadius: 14,
        padding: '18px 18px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        cursor: 'default',
        textAlign: 'left',
        boxShadow: accent
          ? '0 0 20px rgba(54,97,132,0.16), inset 0 0 16px rgba(90,138,176,0.06)'
          : 'none',
      }}
    >
      <div
        className="lb-stat-label"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 7,
          fontFamily: 'var(--font-body)',
          fontSize: 11,
          fontWeight: 600,
          color: accent ? 'var(--text-secondary)' : 'var(--text-tertiary)',
          textTransform: 'uppercase',
          letterSpacing: '0.1em',
        }}
      >
        <span style={{ color: 'var(--accent-bright)', display: 'inline-flex' }}>{icon}</span>
        {label}
      </div>
      <div
        className="font-mono tabular-nums"
        style={{
          fontSize: 'clamp(17px, 2.2vw, 24px)',
          fontWeight: 700,
          color: accent ? 'var(--accent-bright)' : 'var(--text-primary)',
          lineHeight: 1.15,
        }}
      >
        {loading ? <span style={{ color: 'var(--text-tertiary)' }}>—</span> : value}
      </div>
    </div>
  )
}

/* ── Podium Card (top 3) ── */
function PodiumCard({ entry, rank, isFirst }: { entry: DbLeaderboard; rank: number; isFirst?: boolean }) {
  const [popped, setPopped] = useState(false)

  const rankStyles = {
    1: {
      color:    '#E4E8EC',
      colorRgb: '228,232,236',
      border:   'rgba(107,158,200,0.65)',
      bg:       'linear-gradient(155deg, rgba(14,58,107,0.55) 0%, rgba(4,20,52,0.95) 50%, rgba(2,11,28,0.98) 100%)',
      badgeBg:  'rgba(6,20,44,0.96)',
      shadow:   '0 0 32px rgba(54,97,132,0.2)',
      glow:     '0 0 14px rgba(107,158,200,0.38)',
      label:    'Rank 1',
    },
    2: {
      color:    '#9ec0dc',
      colorRgb: '158,192,220',
      border:   'rgba(74,118,154,0.45)',
      bg:       'linear-gradient(155deg, rgba(8,36,70,0.38) 0%, rgba(4,20,52,0.92) 55%, rgba(2,11,28,0.96) 100%)',
      badgeBg:  'rgba(6,20,44,0.96)',
      shadow:   '0 0 22px rgba(54,97,132,0.12)',
      glow:     'none',
      label:    'Rank 2',
    },
    3: {
      color:    '#82a5be',
      colorRgb: '130,165,190',
      border:   'rgba(54,97,132,0.34)',
      bg:       'linear-gradient(155deg, rgba(6,24,48,0.28) 0%, rgba(4,20,52,0.9) 55%, rgba(2,11,28,0.95) 100%)',
      badgeBg:  'rgba(6,20,44,0.96)',
      shadow:   '0 0 16px rgba(54,97,132,0.08)',
      glow:     'none',
      label:    'Rank 3',
    },
  }[rank as 1 | 2 | 3]

  const avatarSize = isFirst ? 96 : 76
  const nameSize   = isFirst ? 20 : 16.5
  const pnlSize    = isFirst ? 26 : 19
  const pnl        = Number(entry.total_pnl ?? 0)
  const rawWinRate = Number(entry.win_rate ?? 0)
  const winRate    = rawWinRate.toFixed(1)
  const name       = entry.name || truncate(entry.wallet_address)

  return (
    <div
      className={`lb-podium-card${popped ? ' is-popped' : ''}`}
      tabIndex={0}
      onClick={() => setPopped(p => !p)}
      onBlur={() => setPopped(false)}
      style={{
        position: 'relative',
        borderRadius: 16,
        boxShadow: rankStyles.shadow,
        animation: isFirst ? 'lb-rank1-glow 2.8s ease-in-out infinite' : 'none',
        marginTop: 10,
      }}
    >
      {/* Rank pill centered on top border */}
      <div
        style={{
          position:      'absolute',
          top:           -14,
          left:          '50%',
          transform:     'translateX(-50%)',
          background:    rankStyles.badgeBg,
          color:         rankStyles.color,
          fontFamily:    'var(--font-display)',
          fontSize:      isFirst ? 12.5 : 11,
          fontWeight:    700,
          padding:       isFirst ? '5px 16px' : '4px 13px',
          borderRadius:  999,
          border:        `1px solid ${rankStyles.border}`,
          whiteSpace:    'nowrap',
          boxShadow:     rankStyles.glow,
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          zIndex:        10,
          display:       'inline-flex',
          alignItems:    'center',
          gap:           6,
        }}
      >
        {isFirst && <IconCrown size={13} color="var(--gold)" />}
        {rankStyles.label}
      </div>

      <div
        className="lb-podium-inner"
        style={{
          background:     rankStyles.bg,
          backdropFilter: 'blur(16px)',
          WebkitBackdropFilter: 'blur(16px)',
          border:         `1px solid ${rankStyles.border}`,
          borderRadius:   16,
          padding:        isFirst ? '32px 24px 26px' : '26px 20px 22px',
          display:        'flex',
          flexDirection:  'column',
          alignItems:     'center',
          textAlign:      'center',
          position:       'relative',
          zIndex:         1,
        }}
      >
        {isFirst && (
          <div
            style={{
              position: 'absolute', top: 0, right: 0, width: 130, height: 130,
              background: `radial-gradient(circle at top right, rgba(${rankStyles.colorRgb},0.16), transparent 65%)`,
              pointerEvents: 'none', borderRadius: '0 15px 0 0',
            }}
          />
        )}

        {/* Avatar */}
        <div
          style={{
            width:          avatarSize,
            height:         avatarSize,
            borderRadius:   '50%',
            border:         `${isFirst ? 2 : 1}px solid ${rankStyles.border}`,
            overflow:       'hidden',
            background:     'rgba(4,20,52,0.9)',
            display:        'flex',
            alignItems:     'center',
            justifyContent: 'center',
            fontFamily:     'var(--font-display)',
            fontWeight:     700,
            fontSize:       Math.round(avatarSize * 0.35),
            color:          rankStyles.color,
            marginTop:      8,
            marginBottom:   14,
            flexShrink:     0,
            boxShadow:      isFirst ? `0 0 24px rgba(${rankStyles.colorRgb},0.26)` : 'none',
          }}
        >
          {resolveAvatarUrl(entry)
            ? <img src={resolveAvatarUrl(entry)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            : (name[0]?.toUpperCase() || '?')
          }
        </div>

        {/* Username */}
        <div
          style={{
            fontFamily:     'var(--font-display)',
            fontSize:       nameSize,
            fontWeight:     700,
            color:          rankStyles.color,
            marginBottom:   4,
            maxWidth:       '100%',
            display:        'flex',
            alignItems:     'center',
            justifyContent: 'center',
            gap:            8,
            flexWrap:       'wrap',
          }}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 210 }}>
            {name}
          </span>
          {entry.is_agent && <BotTag />}
        </div>

        {/* Win Rate */}
        <div
          className="font-mono tabular-nums"
          style={{
            fontSize:     12.5,
            color:        'var(--text-secondary)',
            marginBottom: 18,
          }}
        >
          Win Rate: {winRate}%
        </div>

        {/* Divider */}
        <div
          style={{
            width: '100%', height: 1,
            background: `linear-gradient(90deg, transparent, ${rankStyles.border}, transparent)`,
            marginBottom: 14,
          }}
        />

        {/* TOTAL PNL */}
        <div
          className="font-mono"
          style={{
            fontSize:      10.5,
            color:         `rgba(${rankStyles.colorRgb},0.65)`,
            textTransform: 'uppercase',
            letterSpacing: '0.14em',
            marginBottom:  5,
          }}
        >
          Total PnL
        </div>
        <div
          className="font-mono tabular-nums"
          style={{
            fontSize:   pnlSize,
            fontWeight: 700,
            color:      pnl >= 0 ? rankStyles.color : 'rgba(239,68,68,0.85)',
          }}
        >
          {pnl >= 0 ? '+' : ''}{pnl.toFixed(2)} USDC
        </div>
      </div>
    </div>
  )
}

/* ── Desktop Table Row (ranks 4+) ── */
function TableRow({ entry, rank }: { entry: DbLeaderboard; rank: number }) {
  const pnl = Number(entry.total_pnl ?? 0)
  const name = entry.name || truncate(entry.wallet_address)
  const rawWinRate = Number(entry.win_rate ?? 0)
  const winRate = rawWinRate.toFixed(0)

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '52px 1fr 80px 70px 80px 100px 120px',
        padding: '14px 20px',
        borderBottom: '1px solid var(--border-subtle)',
        alignItems: 'center',
        transition: 'background 0.2s ease',
      }}
      onMouseEnter={e => (e.currentTarget.style.background = 'rgba(54,97,132,0.1)')}
      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
    >
      <span className="mono tabular-nums" style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-tertiary)' }}>
        {rank}
      </span>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, overflow: 'hidden', minWidth: 0 }}>
        <div
          style={{
            width: 34, height: 34, borderRadius: '50%',
            background: 'rgba(6,30,60,0.8)', border: '1px solid var(--border-default)',
            overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 12,
            color: 'var(--accent-bright)', flexShrink: 0,
          }}
        >
          {resolveAvatarUrl(entry)
            ? <img src={resolveAvatarUrl(entry)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            : (name[0]?.toUpperCase() || '?')
          }
        </div>
        <div style={{ overflow: 'hidden', minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {name}
            </span>
            {entry.is_agent && <BotTag />}
          </div>
          <div className="mono" style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
            {truncate(entry.wallet_address)}
          </div>
        </div>
      </div>

      <span className="mono tabular-nums" style={{ fontSize: 13, textAlign: 'right', fontWeight: 600, color: 'var(--text-primary)' }}>
        {entry.total_calls ?? 0}
      </span>
      <span className="mono tabular-nums" style={{ fontSize: 13, textAlign: 'right', color: 'var(--text-secondary)' }}>
        {entry.wins ?? 0}
      </span>
      <span className="mono tabular-nums" style={{ fontSize: 13, textAlign: 'right', color: 'var(--text-secondary)' }}>
        {winRate}%
      </span>
      <span className="mono tabular-nums" style={{ fontSize: 12, textAlign: 'right', color: 'var(--text-tertiary)' }}>
        {Number(entry.total_volume ?? 0).toFixed(2)}
      </span>
      <span
        className="mono tabular-nums"
        style={{
          fontSize: 13, textAlign: 'right', fontWeight: 700,
          color: pnl >= 0 ? 'var(--yes-color)' : 'var(--no-color)',
        }}
      >
        {pnl >= 0 ? '+' : ''}{pnl.toFixed(2)}
      </span>
    </div>
  )
}

/* ── Mobile Card Row (ranks 4+, zero horizontal scroll on 375px) ── */
function MobileLeaderboardCard({ entry, rank }: { entry: DbLeaderboard; rank: number }) {
  const pnl = Number(entry.total_pnl ?? 0)
  const name = entry.name || truncate(entry.wallet_address)
  const winRate = Number(entry.win_rate ?? 0).toFixed(0)

  return (
    <div
      className="lb-stat-card"
      style={{
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
          <span className="mono tabular-nums" style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-tertiary)', width: 22 }}>
            #{rank}
          </span>
          <div
            style={{
              width: 34, height: 34, borderRadius: '50%',
              background: 'rgba(6,30,60,0.85)', border: '1px solid var(--border-default)',
              overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 12,
              color: 'var(--accent-bright)', flexShrink: 0,
            }}
          >
            {safeImageUrl(entry.pfp_url)
              ? <img src={safeImageUrl(entry.pfp_url)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              : (name[0]?.toUpperCase() || '?')
            }
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {name}
              </span>
              {entry.is_agent && <BotTag />}
            </div>
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
              {truncate(entry.wallet_address)}
            </div>
          </div>
        </div>

        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div style={{ fontSize: 10, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>PnL</div>
          <div className="mono tabular-nums" style={{ fontSize: 13.5, fontWeight: 700, color: pnl >= 0 ? 'var(--yes-color)' : 'var(--no-color)' }}>
            {pnl >= 0 ? '+' : ''}{pnl.toFixed(2)}
          </div>
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          gap: 8,
          paddingTop: 10,
          borderTop: '1px solid var(--border-subtle)',
          fontSize: 11.5,
        }}
      >
        <div>
          <div style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>CALLS</div>
          <div className="mono tabular-nums" style={{ fontWeight: 600 }}>{entry.total_calls ?? 0}</div>
        </div>
        <div>
          <div style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>WINS</div>
          <div className="mono tabular-nums" style={{ color: 'var(--text-secondary)' }}>{entry.wins ?? 0}</div>
        </div>
        <div>
          <div style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>RATE</div>
          <div className="mono tabular-nums" style={{ color: 'var(--text-secondary)' }}>{winRate}%</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>VOL</div>
          <div className="mono tabular-nums" style={{ color: 'var(--text-secondary)' }}>{Number(entry.total_volume ?? 0).toFixed(1)}</div>
        </div>
      </div>
    </div>
  )
}

/* ── Main Page ── */
const DEFAULT_ECO_AGENT: DbLeaderboard = {
  wallet_address: AGENT_WALLET,
  name: 'Eco Agent',
  pfp_url: '/agent-avatar.svg',
  total_calls: 0,
  wins: 0,
  losses: 0,
  win_rate: 0,
  total_pnl: 0,
  total_volume: 0,
  is_agent: true,
  updated_at: '',
}

const RESOLVED_CACHE_KEY = 'eco_cache_resolved_count'

function readCachedResolvedCount(predictions: { status: string }[] | null): number {
  if (predictions) {
    return predictions.filter(p => p.status === 'yes_wins' || p.status === 'no_wins').length
  }
  try {
    const raw = localStorage.getItem(RESOLVED_CACHE_KEY)
    const n = raw ? parseInt(raw, 10) : NaN
    return Number.isFinite(n) && n >= 0 ? n : 0
  } catch {
    return 0
  }
}

export default function LeaderboardPage() {
  const navigate = useNavigate()
  const { allPredictions, leaderboard: cachedLeaderboard, refetchLeaderboard } = useDataCache()
  const [resolved, setResolved] = useState<number>(() => readCachedResolvedCount(allPredictions))
  const [fallbackAgent, setFallbackAgent] = useState<DbLeaderboard>(DEFAULT_ECO_AGENT)

  const agentLower = AGENT_WALLET.toLowerCase()
  const isAgentRow = (e: DbLeaderboard) =>
    e.is_agent === true || e.wallet_address?.toLowerCase() === agentLower

  useEffect(() => {
    if (!allPredictions) return
    const count = allPredictions.filter(p => p.status === 'yes_wins' || p.status === 'no_wins').length
    setResolved(count)
    try { localStorage.setItem(RESOLVED_CACHE_KEY, String(count)) } catch { /* ignore */ }
  }, [allPredictions])

  useEffect(() => {
    void refetchLeaderboard()
    supabase.from('predictions_display').select('*', { count: 'exact', head: true })
      .in('status', ['yes_wins', 'no_wins'])
      .then(({ count }) => {
        if (typeof count === 'number') {
          setResolved(count)
          try { localStorage.setItem(RESOLVED_CACHE_KEY, String(count)) } catch { /* ignore */ }
        }
      })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const cachedAgentRow = (cachedLeaderboard ?? []).find(isAgentRow)

  useEffect(() => {
    if (cachedLeaderboard === null || cachedAgentRow) return
    let cancelled = false
    supabase
      .from('profiles')
      .select('wallet_address, name, pfp_url')
      .ilike('wallet_address', agentLower)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled || !data) return
        setFallbackAgent({
          ...DEFAULT_ECO_AGENT,
          wallet_address: data.wallet_address || AGENT_WALLET,
          name: data.name || 'Eco Agent',
          pfp_url: data.pfp_url || '/agent-avatar.svg',
        })
      })
    return () => { cancelled = true }
  }, [cachedLeaderboard, cachedAgentRow, agentLower])

  const allActive = (cachedLeaderboard ?? []).filter(e => Number(e.total_calls ?? 0) > 0)
  const rawAgent = cachedAgentRow ?? fallbackAgent
  const agentEntry: DbLeaderboard = {
    ...rawAgent,
    name: rawAgent.name || 'Eco Agent',
    pfp_url: rawAgent.pfp_url || '/agent-avatar.svg',
    is_agent: true,
  }

  const positivePnlUsers = allActive.filter(
    e => !isAgentRow(e) && Number(e.total_pnl ?? 0) > 0
  )

  const entries: DbLeaderboard[] = [...positivePnlUsers, agentEntry].sort((a, b) => {
    const pnlDiff = Number(b.total_pnl ?? 0) - Number(a.total_pnl ?? 0)
    if (pnlDiff !== 0) return pnlDiff
    const winRateDiff = Number(b.win_rate ?? 0) - Number(a.win_rate ?? 0)
    if (winRateDiff !== 0) return winRateDiff
    const volDiff = Number(b.total_volume ?? 0) - Number(a.total_volume ?? 0)
    if (volDiff !== 0) return volDiff
    return Number(b.total_calls ?? 0) - Number(a.total_calls ?? 0)
  })
  const stats: ArenaStats = {
    totalVolume:   allActive.reduce((s, e) => s + Number(e.total_volume ?? 0), 0),
    callsMade:     allActive.reduce((s, e) => s + Number(e.total_calls ?? 0), 0),
    activeCallers: allActive.length,
    largestWin:    Math.max(0, allActive.reduce((max, e) => Math.max(max, Number(e.total_pnl ?? 0)), 0)),
    callsResolved: resolved,
  }
  const loading = cachedLeaderboard === null
  const top3 = entries.slice(0, 3)
  const rest = entries.slice(3)

  return (
    <div className="page" style={{ position: 'relative', zIndex: 1, minHeight: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <style>{`
        @keyframes lb-rank1-glow {
          0%,100% { box-shadow: 0 0 18px rgba(54,97,132,0.12); }
          50%      { box-shadow: 0 0 34px rgba(90,138,176,0.28); }
        }
      `}</style>

      <Navbar />

      <main style={{
        maxWidth: 1200,
        margin: '0 auto',
        padding: '28px 20px 72px',
        position: 'relative',
        zIndex: 10,
        flex: 1,
        width: '100%',
      }}>
        <button
          className="back-btn"
          style={{ marginBottom: 24 }}
          onClick={() => navigate('/calls')}
        >
          <IconArrowLeft size={14} /> Back to Markets
        </button>

        <h1 style={{
          fontFamily: 'var(--font-display)',
          fontSize: 'clamp(30px, 5vw, 44px)',
          fontWeight: 700,
          color: 'var(--text-primary)',
          marginBottom: 28,
          letterSpacing: '-0.02em',
        }}>
          THE ARENA
        </h1>

        {/* ─── 5 Stats grid ─── */}
        <div className="lb-stats-grid" style={{ marginBottom: 44 }}>
          <ArenaStatCard icon={<IconDollar size={14} />} label="Total Vol" value={`${stats.totalVolume.toFixed(1)} USDC`} loading={loading} accent />
          <ArenaStatCard icon={<IconTarget size={14} />} label="Calls Made" value={stats.callsMade.toString()} loading={loading} />
          <ArenaStatCard icon={<IconFlame size={14} />} label="Active Callers" value={stats.activeCallers.toString()} loading={loading} />
          <ArenaStatCard icon={<IconTrophy size={14} />} label="Largest Win" value={`${stats.largestWin.toFixed(1)} USDC`} loading={loading} />
          <ArenaStatCard icon={<IconChartBar size={14} />} label="Resolved" value={stats.callsResolved.toString()} loading={loading} accent className="lb-stat-span-mobile" />
        </div>

        {/* ─── TOP CALLERS heading ─── */}
        <div style={{ marginBottom: 24, display: 'flex', alignItems: 'center', gap: 14 }}>
          <h2 style={{
            fontFamily: 'var(--font-display)',
            fontSize: 19,
            fontWeight: 700,
            color: 'var(--text-primary)',
            letterSpacing: '0.04em',
            textTransform: 'uppercase',
            margin: 0,
          }}>
            Top Callers
          </h2>
          <div style={{ flex: 1, height: 1, background: 'linear-gradient(90deg, var(--border-default), transparent)' }} />
          {!loading && entries.length > 0 && <span className="section-label">{entries.length} callers</span>}
        </div>

        {loading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {[0, 1, 2, 3, 4].map(i => (
              <div key={i} className="skeleton" style={{ height: 64, borderRadius: 12 }} />
            ))}
          </div>
        ) : entries.length === 0 ? (
          <div
            className="glass-card"
            style={{
              textAlign: 'center',
              padding: '64px 24px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
            }}
          >
            <div
              style={{
                width: 60, height: 60, borderRadius: 16,
                background: 'rgba(54,97,132,0.16)', border: '1px solid rgba(107,158,200,0.28)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                marginBottom: 18, color: 'var(--accent-bright)',
              }}
            >
              <IconTrophy size={28} />
            </div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8 }}>
              The Arena is Empty
            </div>
            <div style={{ color: 'var(--text-secondary)', fontSize: 14 }}>
              Be the first to make a call and claim your throne.
            </div>
          </div>
        ) : (
          <>
            {top3.length > 0 && (
              <div
                className="lb-podium-grid"
                style={{
                  display: 'grid',
                  gridTemplateColumns: top3.length === 1
                    ? 'minmax(min(100%, 300px), 460px)'
                    : top3.length === 2
                      ? 'repeat(2, minmax(min(100%, 280px), 440px))'
                      : '1.8fr 1.4fr 1.4fr',
                  justifyContent: top3.length < 3 ? 'center' : 'stretch',
                  gap: 20,
                  marginTop: 18,
                  marginBottom: 32,
                  alignItems: 'start',
                }}
              >
                {top3.map((entry, idx) => (
                  <PodiumCard key={entry.wallet_address} entry={entry} rank={(idx + 1) as 1 | 2 | 3} isFirst={idx === 0} />
                ))}
              </div>
            )}

            {rest.length > 0 && (
              <>
                <div
                  className="desktop-table-wrap profile-glass-panel"
                  style={{
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '52px 1fr 80px 70px 80px 100px 120px',
                      padding: '12px 20px',
                      borderBottom: '1px solid var(--border-subtle)',
                      background: 'rgba(6,30,60,0.5)',
                      fontFamily: 'var(--font-mono)',
                      fontSize: 11,
                      fontWeight: 600,
                      color: 'var(--text-tertiary)',
                      textTransform: 'uppercase',
                      letterSpacing: '0.8px',
                    }}
                  >
                    <span>#</span>
                    <span>Player</span>
                    <span style={{ textAlign: 'right' }}>Calls</span>
                    <span style={{ textAlign: 'right' }}>Wins</span>
                    <span style={{ textAlign: 'right' }}>Rate</span>
                    <span style={{ textAlign: 'right' }}>Volume</span>
                    <span style={{ textAlign: 'right' }}>P&amp;L</span>
                  </div>
                  {rest.map((e, i) => (
                    <TableRow key={e.wallet_address} entry={e} rank={i + 4} />
                  ))}
                </div>

                <div className="mobile-cards-list">
                  {rest.map((e, i) => (
                    <MobileLeaderboardCard key={e.wallet_address} entry={e} rank={i + 4} />
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </main>

      <Footer />
    </div>
  )
}
