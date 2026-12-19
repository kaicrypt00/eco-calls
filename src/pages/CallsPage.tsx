import { useState, useEffect, useMemo } from 'react'
import { useAccount } from 'wagmi'
import { supabase, type DbPrediction } from '../lib/supabase'
import { useDataCache } from '../contexts/DataPrefetchContext'
import { useSessionWallet } from '../contexts/SessionWalletContext'
import { seedCachedUserBetsFromRows } from '../lib/userBetCache'
import { safeImageUrl } from '../utils/format'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import PredictionCard from '../components/PredictionCard'
import SettledTab from '../components/SettledTab'
import ErrorBoundary from '../components/ErrorBoundary'
import SoundToggleButton from '../components/SoundToggleButton'
import { IconTarget } from '../components/Icons'

type Tab = 'all_calls' | 'community_calls' | 'official_calls' | 'settled'

const TABS: { id: Tab; label: string }[] = [
  { id: 'all_calls',       label: 'All Calls' },
  { id: 'community_calls', label: 'Onchain Calls' },
  { id: 'official_calls',  label: 'Official Calls' },
  { id: 'settled',         label: 'Settled' },
]

const HEADINGS: Record<Tab, string> = {
  all_calls:       'Active Calls',
  community_calls: 'Onchain Calls',
  official_calls:  'Official Calls',
  settled:         'Settled',
}

const SETTLED_STATUSES = ['yes_wins', 'no_wins', 'refunded']

const sortByCreatedDesc = (list: DbPrediction[]) =>
  [...list].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())

export default function CallsPage() {
  const { allPredictions, refetchPredictions } = useDataCache()
  const { address }                            = useAccount()
  const { sessionWallet }                      = useSessionWallet()
  const activeWallet                           = (sessionWallet?.address ?? address)?.toLowerCase() ?? null
  const [tab, setTab]                          = useState<Tab>('all_calls')
  const [visibleCount, setVisibleCount]        = useState(4)

  const predictions = useMemo(
    () => (allPredictions ? sortByCreatedDesc(allPredictions) : null),
    [allPredictions],
  )

  useEffect(() => { setVisibleCount(4) }, [tab])

  // Background refresh without blanking cached predictions
  useEffect(() => {
    void refetchPredictions()
  }, [refetchPredictions])

  // Warm localStorage bet cache for active wallet so cards show user calls immediately
  useEffect(() => {
    if (!activeWallet) return
    let cancelled = false
    supabase
      .from('bets')
      .select('prediction_id,side,amount,tx_hash')
      .eq('wallet_address', activeWallet)
      .then(({ data }) => {
        if (!cancelled && data) seedCachedUserBetsFromRows(activeWallet, data)
      })
    return () => { cancelled = true }
  }, [activeWallet])

  const isLoading = predictions === null

  const activePredictions = useMemo(
    () => (predictions ?? []).filter(p => !SETTLED_STATUSES.includes(p.status) && p.status !== 'deleted'),
    [predictions],
  )

  // Warm browser image cache for banners across visible and paginated cards
  useEffect(() => {
    for (const pred of activePredictions) {
      const url = safeImageUrl(pred.banner_url)
      if (!url) continue
      const img = new Image()
      img.decoding = 'async'
      img.src = url
    }
  }, [activePredictions])

  const filteredPredictions =
    tab === 'community_calls' ? activePredictions.filter(p => p.category === 'community_calls') :
    tab === 'official_calls'  ? activePredictions.filter(p => p.category === 'official_calls')  :
    tab === 'all_calls'       ? activePredictions :
    []

  const visiblePredictions = filteredPredictions.slice(0, visibleCount)
  const hasMore = filteredPredictions.length > visibleCount

  return (
    <div className="page arena-page-enter" style={{ position: 'relative', zIndex: 1, minHeight: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <Navbar />

      {/* Main content */}
      <main style={{ flex: 1, padding: '20px 0 64px', width: '100%' }}>
        <div className="calls-page-wrap" style={{ maxWidth: 1200, margin: '0 auto', padding: '0 20px' }}>

            {/* Heading row */}
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              marginBottom: 20, flexWrap: 'wrap', gap: 10,
            }}>
              <h1 style={{
                fontSize: 'clamp(2rem, 4vw, 2.8rem)', fontWeight: 800,
                fontFamily: 'var(--font-display)',
                letterSpacing: '-0.5px', margin: 0,
                color: 'var(--text-primary)',
              }}>
                {HEADINGS[tab]}
              </h1>
              <SoundToggleButton />
            </div>

            {/* ── Tab bar — pill navigation ── */}
            <div style={{ marginBottom: 28 }}>
              <div className="calls-tab-nav">
                {TABS.map(t => (
                  <button
                    key={t.id}
                    onClick={() => { setTab(t.id); setVisibleCount(4) }}
                    className={tab === t.id ? 'active' : ''}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>


            {/* ── Tab content ── */}
            {tab === 'settled' ? (
              <SettledTab predictions={predictions} onUpdate={refetchPredictions} />

            ) : isLoading ? (
              /* Skeleton cards */
              <div className="prediction-grid">
                {[0, 1, 2, 3, 4, 5].map(i => (
                  <div key={i} className="glass-card" style={{ height: 220, padding: 24, display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="skeleton" style={{ height: 20, width: '70%', borderRadius: 6 }} />
                    <div className="skeleton" style={{ height: 14, width: '90%', borderRadius: 6 }} />
                    <div className="skeleton" style={{ height: 14, width: '55%', borderRadius: 6 }} />
                    <div style={{ flex: 1 }} />
                    <div className="skeleton" style={{ height: 40, borderRadius: 10 }} />
                  </div>
                ))}
              </div>

            ) : filteredPredictions.length === 0 ? (
              /* Empty state */
              <div className="glass-card" style={{
                textAlign: 'center',
                padding: '64px 24px',
                borderRadius: 20,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
              }}>
                <div style={{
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
                }}>
                  <IconTarget size={30} />
                </div>
                <h3 style={{
                  fontFamily: 'var(--font-display)',
                  fontSize: 20,
                  fontWeight: 700,
                  marginBottom: 8,
                  color: 'var(--text-primary)',
                }}>
                  No active calls
                </h3>
                <p style={{
                  color: 'var(--text-secondary)',
                  fontSize: 14,
                  margin: 0,
                }}>
                   No open predictions in this category yet.
                 </p>
              </div>

            ) : (
              <>
                <div className="prediction-grid">
                  {visiblePredictions.map(pred => (
                    <ErrorBoundary key={pred.id}>
                      <PredictionCard prediction={pred} onUpdate={refetchPredictions} />
                    </ErrorBoundary>
                  ))}
                </div>

                {/* Show More / Show Less controls */}
                {(hasMore || visibleCount > 4) && (
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexWrap: 'wrap',
                    gap: 12,
                    marginTop: 32,
                  }}>
                    {hasMore && (
                      <button
                        onClick={() => setVisibleCount(c => c + 4)}
                        className="btn-primary"
                        style={{ padding: '11px 28px', minHeight: 44 }}
                      >
                        Show More
                        <span className="font-mono" style={{ fontSize: 12, color: 'var(--accent-bright)', fontWeight: 600 }}>
                          +{Math.min(4, filteredPredictions.length - visibleCount)}
                        </span>
                      </button>
                    )}

                    {visibleCount > 4 && (
                      <button
                        onClick={() => setVisibleCount(4)}
                        className="btn-secondary"
                        style={{ padding: '11px 24px', minHeight: 44, fontSize: 13 }}
                      >
                        Show Less
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </main>

        <Footer />
    </div>
  )
}
