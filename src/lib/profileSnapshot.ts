import { formatUnits } from 'viem'
import { supabase, type DbBet, type DbPrediction } from './supabase'
import { invokeEcoSync } from './ecoSync'
import { seedCachedUserBetsFromRows } from './userBetCache'
import { publicClient } from '../contexts/SessionWalletContext'
import { BETTING_POOL_ADDRESS, USDC_DECIMALS } from '../constants'
import { BETTING_POOL_ABI } from '../abis'

export const EVENT_PROFILE_SNAPSHOT_UPDATED = 'ecocalls:profile-snapshot-updated'
const SNAPSHOT_PREFIX = 'eco_profile_snapshot_'
const PAGE_SIZE = 20

export interface BetChainState {
  claimed: boolean
  canClaimWinnings: boolean
  canClaimRefund: boolean
  claimableAmount: string
  grossAmount?: string
  feeAmount?: string
  onChainStatus: number
}

export interface ProfileSnapshot {
  bets: DbBet[]
  titles: Record<number, string>
  chainStates: Record<string, BetChainState>
  ts: number
}

export function readProfileSnapshot(walletAddr: string | null | undefined): ProfileSnapshot | null {
  if (!walletAddr) return null
  try {
    const raw = localStorage.getItem(SNAPSHOT_PREFIX + walletAddr.toLowerCase())
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<ProfileSnapshot>
    if (!parsed || !Array.isArray(parsed.bets)) return null
    return {
      bets: parsed.bets,
      titles: parsed.titles && typeof parsed.titles === 'object' ? parsed.titles : {},
      chainStates: parsed.chainStates && typeof parsed.chainStates === 'object' ? parsed.chainStates : {},
      ts: typeof parsed.ts === 'number' ? parsed.ts : Date.now(),
    }
  } catch {
    return null
  }
}

export function writeProfileSnapshot(
  walletAddr: string | null | undefined,
  patch: Partial<Omit<ProfileSnapshot, 'ts'>>,
): void {
  if (!walletAddr) return
  try {
    const existing = readProfileSnapshot(walletAddr)
    const next: ProfileSnapshot = {
      bets: patch.bets ?? existing?.bets ?? [],
      titles: { ...(existing?.titles ?? {}), ...(patch.titles ?? {}) },
      chainStates: patch.chainStates ?? existing?.chainStates ?? {},
      ts: Date.now(),
    }
    localStorage.setItem(SNAPSHOT_PREFIX + walletAddr.toLowerCase(), JSON.stringify(next))
  } catch { /* storage full */ }
}

export function pruneStaleChainStates(
  betRows: DbBet[],
  rawStates: Record<string, BetChainState>,
  predictions: ReadonlyArray<Pick<DbPrediction, 'id' | 'status'>> | null | undefined,
): { cleanStates: Record<string, BetChainState>; hasUnverified: boolean } {
  const predStatusMap: Record<number, string> = {}
  if (predictions) {
    for (const pr of predictions) predStatusMap[pr.id] = pr.status
  }
  const cleanStates: Record<string, BetChainState> = {}
  let hasUnverified = false

  for (const b of betRows) {
    const key = String(b.prediction_id)
    const st = rawStates[key]
    const predStatus = predStatusMap[b.prediction_id]
    const predSettled = predStatus === 'yes_wins' || predStatus === 'no_wins' || predStatus === 'refunded'
    const betWonOrRefunded = b.result === 'won' || b.result === 'refunded'

    const isStale =
      !st ||
      ((predSettled || betWonOrRefunded) && st.onChainStatus < 2) ||
      (b.result === 'won' && !st.claimed && !st.canClaimWinnings)

    if (isStale) {
      hasUnverified = true
    } else {
      cleanStates[key] = st
    }
  }
  return { cleanStates, hasUnverified }
}

const inFlightByWallet = new Map<string, Promise<ProfileSnapshot | null>>()

/**
 * Fetches page-0 bets, missing titles, and live on-chain claimable state for open/unclaimed
 * markets, updates `eco_profile_snapshot_<wallet>`, and broadcasts EVENT_PROFILE_SNAPSHOT_UPDATED.
 */
export async function syncProfileSnapshotForWallet(
  walletAddr: string,
  cachedPredictions: ReadonlyArray<Pick<DbPrediction, 'id' | 'title' | 'status'>> | null | undefined,
  healedIds?: Set<number>,
): Promise<ProfileSnapshot | null> {
  if (!walletAddr) return null
  const walletLower = walletAddr.toLowerCase()
  const existing = inFlightByWallet.get(walletLower)
  if (existing) return existing

  const run = (async (): Promise<ProfileSnapshot | null> => {
    try {
      const { data } = await supabase
        .from('bets')
        .select('*')
        .eq('wallet_address', walletLower)
        .order('created_at', { ascending: false })
        .range(0, PAGE_SIZE - 1)
      if (!data) return null

      const betRows = data as DbBet[]
      seedCachedUserBetsFromRows(walletLower, betRows)

      const prevSnap = readProfileSnapshot(walletLower)
      const titles: Record<number, string> = { ...(prevSnap?.titles ?? {}) }
      if (cachedPredictions) {
        for (const pr of cachedPredictions) titles[pr.id] = pr.title
      }

      const missingIds = [...new Set(betRows.map(b => b.prediction_id))].filter(id => !titles[id])
      if (missingIds.length > 0) {
        const { data: predTitles } = await supabase
          .from('predictions_display')
          .select('id,title')
          .in('id', missingIds)
        if (predTitles) {
          ;(predTitles as { id: number; title: string }[]).forEach(p => { titles[p.id] = p.title })
        }
      }

      const prevStates = prevSnap?.chainStates ?? {}
      const chainStates: Record<string, BetChainState> = {}
      const toCheck: DbBet[] = []

      for (const b of betRows) {
        const key = String(b.prediction_id)
        const prevSt = prevStates[key]
        // Skip RPC only for rows already proven lost (settled) or claimed on-chain
        const alreadyFinal =
          (prevSt?.claimed === true) ||
          (b.result === 'lost' && prevSt && prevSt.onChainStatus >= 2)
        if (alreadyFinal && prevSt) {
          chainStates[key] = prevSt
        } else {
          toCheck.push(b)
        }
      }

      const patchedBets = [...betRows]
      if (toCheck.length > 0) {
        const addrHex = walletLower as `0x${string}`
        await Promise.all(toCheck.map(async b => {
          try {
            const [betData, predData] = await Promise.all([
              publicClient.readContract({
                address: BETTING_POOL_ADDRESS,
                abi: BETTING_POOL_ABI,
                functionName: 'getUserBet',
                args: [BigInt(b.prediction_id), addrHex],
              }),
              publicClient.readContract({
                address: BETTING_POOL_ADDRESS,
                abi: BETTING_POOL_ABI,
                functionName: 'getPrediction',
                args: [BigInt(b.prediction_id)],
              }),
            ])
            const [, betAmt, claimed] = betData as [number, bigint, boolean]
            const predStatus = Number((predData as { status: number }).status)

            let nextState: BetChainState
            if (claimed) {
              nextState = {
                claimed: true,
                canClaimWinnings: false,
                canClaimRefund: false,
                claimableAmount: '0',
                onChainStatus: predStatus,
              }
            } else if (betAmt > 0n && (predStatus === 4 || b.result === 'refunded')) {
              nextState = {
                claimed: false,
                canClaimWinnings: false,
                canClaimRefund: true,
                claimableAmount: formatUnits(betAmt, USDC_DECIMALS),
                onChainStatus: 4,
              }
            } else if (predStatus === 2 || predStatus === 3) {
              let formatted = '0'
              let grossFormatted = '0'
              let feeFormatted = '0'
              try {
                const breakdown = await publicClient.readContract({
                  address: BETTING_POOL_ADDRESS,
                  abi: BETTING_POOL_ABI,
                  functionName: 'getClaimableBreakdown',
                  args: [BigInt(b.prediction_id), addrHex],
                })
                const [grossRaw, feeRaw, netRaw] = breakdown as [bigint, bigint, bigint]
                grossFormatted = formatUnits(grossRaw, USDC_DECIMALS)
                feeFormatted = formatUnits(feeRaw, USDC_DECIMALS)
                formatted = formatUnits(netRaw, USDC_DECIMALS)
              } catch {
                const amt = await publicClient.readContract({
                  address: BETTING_POOL_ADDRESS,
                  abi: BETTING_POOL_ABI,
                  functionName: 'getClaimableAmount',
                  args: [BigInt(b.prediction_id), addrHex],
                })
                formatted = formatUnits(amt, USDC_DECIMALS)
              }
              nextState = parseFloat(formatted) > 0
                ? {
                    claimed: false,
                    canClaimWinnings: true,
                    canClaimRefund: false,
                    claimableAmount: formatted,
                    grossAmount: grossFormatted,
                    feeAmount: feeFormatted,
                    onChainStatus: predStatus,
                  }
                : {
                    claimed: false,
                    canClaimWinnings: false,
                    canClaimRefund: false,
                    claimableAmount: '0',
                    onChainStatus: predStatus,
                  }
            } else {
              nextState = {
                claimed: false,
                canClaimWinnings: false,
                canClaimRefund: false,
                claimableAmount: '0',
                onChainStatus: predStatus,
              }
            }

            chainStates[String(b.prediction_id)] = nextState

            if (
              b.result === 'pending' &&
              betAmt > 0n &&
              (claimed || predStatus >= 2) &&
              !healedIds?.has(b.prediction_id)
            ) {
              healedIds?.add(b.prediction_id)
              const idx = patchedBets.findIndex(r => r.id === b.id)
              if (idx >= 0) {
                if (nextState.canClaimRefund || predStatus === 4) {
                  patchedBets[idx] = { ...patchedBets[idx], result: 'refunded', payout: Number(b.amount) }
                } else if (nextState.canClaimWinnings) {
                  patchedBets[idx] = { ...patchedBets[idx], result: 'won', payout: parseFloat(nextState.claimableAmount || '0') }
                } else if (!nextState.claimed) {
                  patchedBets[idx] = { ...patchedBets[idx], result: 'lost', payout: 0 }
                }
              }
              invokeEcoSync({
                action: 'heal_bet',
                predictionId: b.prediction_id,
                walletAddress: walletLower,
              }).catch(() => {})
            }
          } catch {
            const fallback = prevStates[String(b.prediction_id)]
            if (fallback) chainStates[String(b.prediction_id)] = fallback
          }
        }))
      }

      const snap: ProfileSnapshot = { bets: patchedBets, titles, chainStates, ts: Date.now() }
      writeProfileSnapshot(walletLower, snap)
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(EVENT_PROFILE_SNAPSHOT_UPDATED, { detail: { wallet: walletLower } }))
      }
      return snap
    } catch {
      return null
    } finally {
      inFlightByWallet.delete(walletLower)
    }
  })()

  inFlightByWallet.set(walletLower, run)
  return run
}
