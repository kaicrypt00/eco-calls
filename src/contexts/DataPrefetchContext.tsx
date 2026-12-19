import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from 'react'
import { useAccount } from 'wagmi'
import { supabase, type DbPrediction, type DbLeaderboard } from '../lib/supabase'
import { EVENT_CACHE_INVALIDATED } from '../lib/ecoSync'
import { EVENT_BET_PLACED } from '../constants'
import { syncProfileSnapshotForWallet } from '../lib/profileSnapshot'
import { useSessionWallet } from './SessionWalletContext'

const CACHE_TTL = 5 * 60 * 1000 // 5 minutes

// ── localStorage helpers ────────────────────────────────────────────────────
function setCached(key: string, data: unknown) {
  try {
    localStorage.setItem(`eco_cache_${key}`, JSON.stringify({ data, ts: Date.now() }))
  } catch { /* storage full */ }
}

export function getCached<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(`eco_cache_${key}`)
    if (!raw) return null
    const { data, ts } = JSON.parse(raw) as { data: T; ts: number }
    if (Date.now() - ts > CACHE_TTL) return null
    return data
  } catch { return null }
}

// ── Context shape ────────────────────────────────────────────────────────────
interface DataCacheValue {
  allPredictions: DbPrediction[] | null
  leaderboard: DbLeaderboard[] | null
  dataReady: boolean
  refetchPredictions: () => Promise<void>
  refetchLeaderboard: () => Promise<void>
  warmCache: () => Promise<void>
}

const DataCacheContext = createContext<DataCacheValue | null>(null)

// ── Provider ─────────────────────────────────────────────────────────────────
export function DataPrefetchProvider({ children }: { children: ReactNode }) {
  const [allPredictions, setAllPredictions] = useState<DbPrediction[] | null>(
    () => getCached<DbPrediction[]>('predictions_all')
  )
  const [leaderboard, setLeaderboard] = useState<DbLeaderboard[] | null>(
    () => getCached<DbLeaderboard[]>('leaderboard_top50')
  )
  // dataReady: true once both fetches have resolved (or cache hit on mount)
  const [predictionsReady, setPredictionsReady] = useState(
    () => !!getCached<DbPrediction[]>('predictions_all')
  )
  const [leaderboardReady, setLeaderboardReady] = useState(
    () => !!getCached<DbLeaderboard[]>('leaderboard_top50')
  )
  const dataReady = predictionsReady && leaderboardReady
  const { address } = useAccount()
  const { sessionWallet } = useSessionWallet()
  const activeWallet = (sessionWallet?.address ?? address)?.toLowerCase() ?? null
  const activeWalletRef = useRef<string | null>(activeWallet)
  const allPredictionsRef = useRef<DbPrediction[] | null>(allPredictions)
  const warmingRef = useRef(false)

  useEffect(() => { activeWalletRef.current = activeWallet }, [activeWallet])
  useEffect(() => { allPredictionsRef.current = allPredictions }, [allPredictions])

  const refetchPredictions = useCallback(async () => {
    const { data, error } = await supabase
      .from('predictions_display')
      .select('*')
      .not('status', 'eq', 'deleted')
      .order('deadline', { ascending: true })
    if (error) {
      console.error('[DataPrefetchContext] predictions fetch error:', error.message)
      setAllPredictions(prev => prev ?? [])
    } else if (data) {
      setAllPredictions(data as DbPrediction[])
      setCached('predictions_all', data)
    }
    setPredictionsReady(true)
  }, [])

  const refetchLeaderboard = useCallback(async () => {
    const { data, error } = await supabase
      .from('leaderboard')
      .select('*')
      .order('total_pnl', { ascending: false })
      .limit(1000)
    if (error) {
      console.error('[DataPrefetchContext] leaderboard fetch error:', error.message)
      setLeaderboard(prev => prev ?? [])
    } else if (data) {
      setLeaderboard(data as DbLeaderboard[])
      setCached('leaderboard_top50', data)
    }
    setLeaderboardReady(true)
  }, [])

  const warmCache = useCallback(async () => {
    if (warmingRef.current) return
    warmingRef.current = true
    try {
      await Promise.all([
        getCached('predictions_all') ? Promise.resolve() : refetchPredictions(),
        getCached('leaderboard_top50') ? Promise.resolve() : refetchLeaderboard(),
      ])
    } finally {
      warmingRef.current = false
    }
  }, [refetchPredictions, refetchLeaderboard])

  // Cold start: consume the already-in-flight window.__prefetch__ promises fired from
  // index.html before React even mounted, falling back to a fresh fetch if absent.
  // When cache is already warm, render immediately and silently refresh in background (SWR).
  useEffect(() => {
    const pre = (window as unknown as { __prefetch__?: { predictions?: Promise<unknown>; leaderboard?: Promise<unknown> } }).__prefetch__

    if (!allPredictions) {
      const p = pre?.predictions
      if (p) {
        p.then((data) => {
          if (Array.isArray(data) && data.length > 0) {
            setAllPredictions(data as DbPrediction[])
            setCached('predictions_all', data)
          }
          setPredictionsReady(true)
        }).catch(() => { setPredictionsReady(true) })
      } else {
        void refetchPredictions()
      }
    } else {
      void refetchPredictions()
    }

    if (!leaderboard) {
      const p = pre?.leaderboard
      if (p) {
        p.then((data) => {
          if (Array.isArray(data) && data.length > 0) {
            setLeaderboard(data as DbLeaderboard[])
            setCached('leaderboard_top50', data)
          }
          setLeaderboardReady(true)
        }).catch(() => { setLeaderboardReady(true) })
      } else {
        void refetchLeaderboard()
      }
    } else {
      void refetchLeaderboard()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Pre-hydrate user bets & claimable states as soon as session/main wallet is ready
  useEffect(() => {
    if (activeWallet) {
      void syncProfileSnapshotForWallet(activeWallet, allPredictionsRef.current)
    }
  }, [activeWallet])

  useEffect(() => {
    const syncActiveProfile = () => {
      if (activeWalletRef.current) {
        void syncProfileSnapshotForWallet(activeWalletRef.current, allPredictionsRef.current)
      }
    }
    const onCacheInvalidated = () => {
      void refetchPredictions()
      void refetchLeaderboard()
      syncActiveProfile()
    }
    window.addEventListener(EVENT_CACHE_INVALIDATED, onCacheInvalidated)
    window.addEventListener(EVENT_BET_PLACED, syncActiveProfile)
    return () => {
      window.removeEventListener(EVENT_CACHE_INVALIDATED, onCacheInvalidated)
      window.removeEventListener(EVENT_BET_PLACED, syncActiveProfile)
    }
  }, [refetchPredictions, refetchLeaderboard])

  // Global Realtime + throttled window-focus reconciliation
  useEffect(() => {
    let predTimer: ReturnType<typeof setTimeout> | null = null
    let lbTimer: ReturnType<typeof setTimeout> | null = null
    let profileTimer: ReturnType<typeof setTimeout> | null = null
    let lastFocusRefresh = Date.now()

    const scheduleProfileSync = () => {
      if (!activeWalletRef.current) return
      if (profileTimer) clearTimeout(profileTimer)
      profileTimer = setTimeout(() => {
        if (activeWalletRef.current) {
          void syncProfileSnapshotForWallet(activeWalletRef.current, allPredictionsRef.current)
        }
      }, 150)
    }
    const schedulePredictions = () => {
      if (predTimer) clearTimeout(predTimer)
      predTimer = setTimeout(() => {
        void refetchPredictions().then(scheduleProfileSync)
      }, 150)
    }
    const scheduleLeaderboard = () => {
      if (lbTimer) clearTimeout(lbTimer)
      lbTimer = setTimeout(() => { void refetchLeaderboard() }, 300)
    }

    const chBuilder = supabase
      .channel(`global-cache-sync-${activeWallet || 'anon'}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'predictions_display' }, schedulePredictions)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leaderboard' }, scheduleLeaderboard)

    if (activeWallet) {
      chBuilder.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bets', filter: `wallet_address=eq.${activeWallet}` },
        scheduleProfileSync,
      )
    }

    const ch = chBuilder.subscribe()

    const onFocus = () => {
      if (Date.now() - lastFocusRefresh < 15_000) return
      lastFocusRefresh = Date.now()
      void refetchPredictions()
      void refetchLeaderboard()
      scheduleProfileSync()
    }
    window.addEventListener('focus', onFocus)

    return () => {
      if (predTimer) clearTimeout(predTimer)
      if (lbTimer) clearTimeout(lbTimer)
      if (profileTimer) clearTimeout(profileTimer)
      window.removeEventListener('focus', onFocus)
      supabase.removeChannel(ch)
    }
  }, [activeWallet, refetchPredictions, refetchLeaderboard])

  return (
    <DataCacheContext.Provider value={{
      allPredictions,
      leaderboard,
      dataReady,
      refetchPredictions,
      refetchLeaderboard,
      warmCache,
    }}>
      {children}
    </DataCacheContext.Provider>
  )
}

// ── Hooks ─────────────────────────────────────────────────────────────────────
export function useDataCache() {
  const ctx = useContext(DataCacheContext)
  if (!ctx) throw new Error('useDataCache must be used within DataPrefetchProvider')
  return ctx
}

// Keep old export for backward compatibility
export function useDataPrefetch() { return useContext(DataCacheContext) }
