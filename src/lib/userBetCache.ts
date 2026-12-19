export interface CachedUserBet {
  side: 'YES' | 'NO'
  amount: number
  txHash?: string
}

const STORAGE_PREFIX = 'eco_user_bets_'

function readMap(wallet: string): Record<string, CachedUserBet> {
  if (!wallet) return {}
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + wallet.toLowerCase())
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, CachedUserBet>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeMap(wallet: string, map: Record<string, CachedUserBet>): void {
  if (!wallet) return
  try {
    localStorage.setItem(STORAGE_PREFIX + wallet.toLowerCase(), JSON.stringify(map))
  } catch { /* storage full */ }
}

export function getCachedUserBet(wallet: string | null | undefined, predictionId: number): CachedUserBet | null {
  if (!wallet || !predictionId) return null
  const entry = readMap(wallet)[String(predictionId)]
  if (!entry || (entry.side !== 'YES' && entry.side !== 'NO') || !(Number(entry.amount) > 0)) {
    return null
  }
  return {
    side: entry.side,
    amount: Number(entry.amount),
    ...(entry.txHash ? { txHash: entry.txHash } : {}),
  }
}

export function setCachedUserBet(wallet: string | null | undefined, predictionId: number, bet: CachedUserBet | null): void {
  if (!wallet || !predictionId) return
  const map = readMap(wallet)
  if (bet) {
    const prev = map[String(predictionId)]
    map[String(predictionId)] = {
      side: bet.side,
      amount: bet.amount,
      ...(bet.txHash || prev?.txHash ? { txHash: bet.txHash || prev?.txHash } : {}),
    }
  } else {
    delete map[String(predictionId)]
  }
  writeMap(wallet, map)
}

export function seedCachedUserBetsFromRows(
  wallet: string | null | undefined,
  rows: ReadonlyArray<{ prediction_id: number; side: string; amount: number; tx_hash?: string | null }>,
): void {
  if (!wallet || !rows.length) return
  const map = readMap(wallet)
  for (const r of rows) {
    const sideUpper = String(r.side || '').toUpperCase()
    if (sideUpper !== 'YES' && sideUpper !== 'NO') continue
    const amt = Number(r.amount)
    if (!(amt > 0)) continue
    const prev = map[String(r.prediction_id)]
    map[String(r.prediction_id)] = {
      side: sideUpper,
      amount: amt,
      ...(r.tx_hash || prev?.txHash ? { txHash: r.tx_hash || prev?.txHash } : {}),
    }
  }
  writeMap(wallet, map)
}
