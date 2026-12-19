import { useState } from 'react'
import { type DbPrediction } from '../lib/supabase'
import PredictionCard from './PredictionCard'
import { IconTrophy } from './Icons'

interface SettledTabProps {
  predictions: DbPrediction[] | null
  onUpdate?: () => void
}

type SettledFilter = 'all' | 'yes_wins' | 'no_wins' | 'refunded'

const SETTLED_PAGE_SIZE = 6

export default function SettledTab({ predictions, onUpdate }: SettledTabProps) {
  const [filter, setFilter] = useState<SettledFilter>('all')
  const [visibleCount, setVisibleCount] = useState(SETTLED_PAGE_SIZE)

  const settled = (predictions ?? [])
    .filter(p => p.status === 'yes_wins' || p.status === 'no_wins' || p.status === 'refunded')
    .sort((a, b) => new Date(b.settled_at ?? 0).getTime() - new Date(a.settled_at ?? 0).getTime())

  if (predictions === null) {
    return (
      <div className="prediction-grid">
        {[0, 1, 2].map(i => (
          <div key={i} className="glass-card skeleton" style={{ height: 280 }} />
        ))}
      </div>
    )
  }

  if (settled.length === 0) {
    return (
      <div
        className="glass-card"
        style={{
          textAlign: 'center',
          padding: '64px 24px',
          borderRadius: 20,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
        }}
      >
        <div
          style={{
            width: 64,
            height: 64,
            borderRadius: 16,
            background: 'rgba(54, 97, 132, 0.16)',
            border: '1px solid rgba(107, 158, 200, 0.28)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 20,
            color: 'var(--accent-bright)',
          }}
        >
          <IconTrophy size={30} />
        </div>
        <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, marginBottom: 8, color: 'var(--text-primary)' }}>
          No settled calls yet
        </h3>
        <p style={{ color: 'var(--text-secondary)', fontSize: 14, margin: 0 }}>
          Settled and refunded predictions will appear here once finalized.
        </p>
      </div>
    )
  }

  const yesWins  = settled.filter(p => p.status === 'yes_wins').length
  const noWins   = settled.filter(p => p.status === 'no_wins').length
  const refunded = settled.filter(p => p.status === 'refunded').length

  const displayed = filter === 'all' ? settled : settled.filter(p => p.status === filter)
  const visible = displayed.slice(0, visibleCount)
  const hasMore = displayed.length > visibleCount

  return (
    <>
      {/* Interactive filter stats grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))',
          gap: 10,
          marginBottom: 24,
        }}
      >
        {[
          { key: 'all' as const,      label: 'Total Settled', value: settled.length },
          { key: 'yes_wins' as const, label: 'YES Wins',      value: yesWins },
          { key: 'no_wins' as const,  label: 'NO Wins',       value: noWins },
          { key: 'refunded' as const, label: 'Refunded',      value: refunded },
        ].map(s => {
          const active = filter === s.key
          return (
            <button
              key={s.label}
              type="button"
              onClick={() => { setFilter(s.key); setVisibleCount(SETTLED_PAGE_SIZE) }}
              className="glass-card settled-stat-card"
              style={{
                padding: '12px 16px',
                minHeight: 64,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: 4,
                textAlign: 'left',
                cursor: 'pointer',
                borderColor: active ? 'rgba(107, 158, 200, 0.7)' : undefined,
                background: active ? 'rgba(54, 97, 132, 0.25)' : undefined,
              }}
            >
              <div style={{ fontSize: 11, color: active ? 'var(--accent-bright)' : 'var(--text-tertiary)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                {s.label}
              </div>
              <div className="font-mono tabular-nums" style={{ fontSize: 22, fontWeight: 700, color: 'var(--text-primary)' }}>
                {s.value}
              </div>
            </button>
          )
        })}
      </div>

      {displayed.length === 0 ? (
        <div className="glass-card" style={{ textAlign: 'center', padding: '56px 24px', borderRadius: 20 }}>
          <p style={{ color: 'var(--text-secondary)', fontSize: 14, margin: 0 }}>
            No {filter === 'refunded' ? 'refunded' : filter === 'yes_wins' ? 'YES winning' : 'NO winning'} markets yet.
          </p>
        </div>
      ) : (
        <>
          <div className="prediction-grid">
            {visible.map(p => <PredictionCard key={p.id} prediction={p} onUpdate={onUpdate} />)}
          </div>
          {(hasMore || visibleCount > SETTLED_PAGE_SIZE) && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 12, marginTop: 32 }}>
              {hasMore && (
                <button
                  type="button"
                  onClick={() => setVisibleCount(c => c + SETTLED_PAGE_SIZE)}
                  className="btn-secondary"
                  style={{ padding: '10px 28px', minHeight: 44, fontSize: 13, fontWeight: 700 }}
                >
                  Show More (+{Math.min(SETTLED_PAGE_SIZE, displayed.length - visibleCount)})
                </button>
              )}
              {visibleCount > SETTLED_PAGE_SIZE && (
                <button
                  type="button"
                  onClick={() => setVisibleCount(SETTLED_PAGE_SIZE)}
                  className="btn-secondary"
                  style={{ padding: '10px 22px', minHeight: 44, fontSize: 13 }}
                >
                  Show Less
                </button>
              )}
            </div>
          )}
        </>
      )}
    </>
  )
}
