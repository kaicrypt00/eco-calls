// supabase/functions/eco-sync/index.ts
// Eco Calls — Verified Server-Side Sync Edge Function
// All database & storage mutations pass through here using Supabase server credentials.
// User writes are verified directly against Arc Testnet (5042002) RPC receipts/state.
// Admin off-chain writes require a valid EIP-191 signature from ADMIN_ONE or ADMIN_TWO.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import {
  createPublicClient,
  defineChain,
  decodeEventLog,
  fallback,
  formatUnits,
  http,
  parseAbiItem,
  verifyMessage,
  type Hex,
} from 'npm:viem@2.57.11'

const ARC_RPC_URL = Deno.env.get('ARC_RPC_URL') || 'https://arc-testnet-rpc.publicnode.com'
const ARC_RPC_FALLBACK_URL = 'https://rpc.testnet.arc.io'
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!

function resolveSupabaseSecretKey(): string {
  const secretKeysRaw = Deno.env.get('SUPABASE_SECRET_KEYS')
  if (secretKeysRaw) {
    try {
      const parsed = JSON.parse(secretKeysRaw) as Record<string, string>
      const key = parsed.default ?? Object.values(parsed).find(Boolean)
      if (key) return key
    } catch {
      // fall through to direct env var
    }
  }
  const direct = Deno.env.get('SUPABASE_SECRET_KEY')
  if (!direct) {
    throw new Error('Missing SUPABASE_SECRET_KEYS / SUPABASE_SECRET_KEY in Edge Function environment')
  }
  return direct
}

const SUPABASE_SECRET = resolveSupabaseSecretKey()

const BETTING_POOL_ADDRESS = (
  Deno.env.get('BETTING_POOL_ADDRESS') || '0x31E01cA9d1aFeb72544e45bee63130D22513a94F'
).toLowerCase() as `0x${string}`

const PROFILE_REGISTRY_ADDRESS = (
  Deno.env.get('PROFILE_REGISTRY_ADDRESS') || '0xD7b60891729bC02F8C786Dafb479CD6152f57925'
).toLowerCase() as `0x${string}`

const ACHIEVEMENT_REGISTRY_ADDRESS = (
  Deno.env.get('ACHIEVEMENT_REGISTRY_ADDRESS') || '0x2D39e86DB1c4AB8FdA71041A2EE3EC98899a17d2'
).toLowerCase() as `0x${string}`

const USDC_ADDRESS = '0x3600000000000000000000000000000000000000' as `0x${string}`

const ADMIN_WALLETS = new Set([
  '0x2e7497d98c8cae22180773c92d07d96f4d42f8b6',
  '0xed3eb5a8adaee1954013468b5dbb6e36aad93cd8',
])

const arc = defineChain({
  id: 5042002,
  name: 'Arc Testnet',
  nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: { default: { http: [ARC_RPC_URL, ARC_RPC_FALLBACK_URL] } },
  testnet: true,
})

const publicClient = createPublicClient({
  chain: arc,
  transport: fallback([http(ARC_RPC_URL), http(ARC_RPC_FALLBACK_URL)]),
})
const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET, {
  auth: { persistSession: false },
})

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

// ─── Minimal ABIs & Events ────────────────────────────────────────────────────
const POOL_READ_ABI = [
  {
    name: 'getPrediction',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'id', type: 'uint256' }],
    outputs: [
      {
        name: '',
        type: 'tuple',
        components: [
          { name: 'id', type: 'uint256' },
          { name: 'title', type: 'string' },
          { name: 'description', type: 'string' },
          { name: 'bannerUrl', type: 'string' },
          { name: 'deadline', type: 'uint256' },
          { name: 'status', type: 'uint8' },
          { name: 'yesPool', type: 'uint256' },
          { name: 'noPool', type: 'uint256' },
          { name: 'totalBettors', type: 'uint256' },
          { name: 'createdAt', type: 'uint256' },
        ],
      },
    ],
  },
  {
    name: 'getUserBet',
    type: 'function',
    stateMutability: 'view',
    inputs: [
      { name: 'id', type: 'uint256' },
      { name: 'user', type: 'address' },
    ],
    outputs: [
      { name: 'side', type: 'uint8' },
      { name: 'amount', type: 'uint256' },
      { name: 'claimed', type: 'bool' },
    ],
  },
  {
    name: 'getBettors',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'id', type: 'uint256' }],
    outputs: [{ name: '', type: 'address[]' }],
  },
] as const

const PROFILE_READ_ABI = [
  {
    name: 'getProfile',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'wallet', type: 'address' }],
    outputs: [
      { name: 'name', type: 'string' },
      { name: 'bio', type: 'string' },
      { name: 'pfpHash', type: 'string' },
      { name: 'xUsername', type: 'string' },
      { name: 'mintedAt', type: 'uint256' },
    ],
  },
] as const

const EVENTS = {
  PredictionCreated: parseAbiItem('event PredictionCreated(uint256 indexed id, string title, uint256 deadline, uint256 createdAt)'),
  BetPlaced: parseAbiItem('event BetPlaced(uint256 indexed predictionId, address indexed bettor, uint8 side, uint256 amount)'),
  WinningsClaimed: parseAbiItem('event WinningsClaimed(uint256 indexed predictionId, address indexed bettor, uint256 payout, uint256 fee)'),
  RefundClaimed: parseAbiItem('event RefundClaimed(uint256 indexed predictionId, address indexed bettor, uint256 amount)'),
  BettingLocked: parseAbiItem('event BettingLocked(uint256 indexed id, uint256 lockedAt)'),
  BettingUnlocked: parseAbiItem('event BettingUnlocked(uint256 indexed id, uint256 unlockedAt)'),
  DeadlineExtended: parseAbiItem('event DeadlineExtended(uint256 indexed id, uint256 newDeadline)'),
  PredictionRefunded: parseAbiItem('event PredictionRefunded(uint256 indexed id)'),
  WinnerDeclared: parseAbiItem('event WinnerDeclared(uint256 indexed predictionId, uint8 winningSide, uint256 winningPool, uint256 losingPool)'),
  ProfileMinted: parseAbiItem('event ProfileMinted(address indexed wallet, string name, uint256 mintedAt)'),
  ProfileUpdated: parseAbiItem('event ProfileUpdated(address indexed wallet, string name)'),
  BadgeMinted: parseAbiItem('event BadgeMinted(address indexed wallet, uint8 badge, uint256 betCount, uint256 mintedAt)'),
  Transfer: parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)'),
}

const BADGE_NAMES = ['Starter', 'Caller', 'Oracle', 'OG']

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  })
}

function isSafePfpUrl(url: string): boolean {
  if (!url) return true
  if (/^https:\/\//i.test(url)) return true
  return /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(url)
}

function isSafeBannerUrl(url: string): boolean {
  if (!url) return true
  if (url.startsWith('/') && !url.startsWith('//')) return true
  return /^https:\/\//i.test(url)
}

function extractSafeBannerPath(url: string): string | null {
  if (!url || !url.includes('/banners/')) return null
  const raw = url.split('/banners/')[1]?.split(/[?#]/)[0]?.replace(/^\/+/, '') ?? ''
  if (!raw || raw.includes('..') || raw.includes('\\')) return null
  return raw
}

function isValidTxHash(val: unknown): val is Hex {
  return typeof val === 'string' && /^0x[0-9a-fA-F]{64}$/.test(val)
}

function parsePositiveId(val: unknown): number {
  const n = Number(val)
  if (!Number.isInteger(n) || n <= 0) throw new Error('Invalid predictionId')
  return n
}

function statusEnumToDb(s: number): 'open' | 'locked' | 'yes_wins' | 'no_wins' | 'refunded' {
  switch (s) {
    case 1: return 'locked'
    case 2: return 'yes_wins'
    case 3: return 'no_wins'
    case 4: return 'refunded'
    default: return 'open'
  }
}

async function waitForReceipt(txHash: Hex) {
  let receipt = await publicClient.getTransactionReceipt({ hash: txHash }).catch(() => null)
  if (!receipt) {
    receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 8_000 })
  }
  if (receipt.status !== 'success') {
    throw new Error('Transaction reverted or failed on-chain')
  }
  return receipt
}

function decodeFromLogs<T extends keyof typeof EVENTS>(
  logs: { address: string; data: Hex; topics: Hex[] }[],
  contractAddress: string,
  eventName: T,
) {
  const target = contractAddress.toLowerCase()
  for (const log of logs) {
    if (log.address.toLowerCase() !== target) continue
    try {
      const decoded = decodeEventLog({
        abi: [EVENTS[eventName]],
        data: log.data,
        topics: log.topics as [Hex, ...Hex[]],
      })
      if (decoded.eventName === eventName) {
        return decoded.args as Record<string, unknown>
      }
    } catch {
      // non-matching log
    }
  }
  return null
}

async function recomputeLeaderboardForWallet(walletLower: string) {
  const [{ data: betRows, error: betsErr }, { data: profileRow }, { data: existingLb }] = await Promise.all([
    supabase
      .from('bets')
      .select('amount, result, payout')
      .eq('wallet_address', walletLower),
    supabase
      .from('profiles')
      .select('name, pfp_url')
      .eq('wallet_address', walletLower)
      .maybeSingle(),
    supabase
      .from('leaderboard')
      .select('name, pfp_url, is_agent')
      .eq('wallet_address', walletLower)
      .maybeSingle(),
  ])

  if (betsErr) throw new Error(`Failed to recompute leaderboard: ${betsErr.message}`)

  let totalCalls = 0
  let wins = 0
  let losses = 0
  let totalVolume = 0
  let totalPnl = 0

  for (const b of betRows ?? []) {
    const amt = Number(b.amount ?? 0)
    const pay = Number(b.payout ?? 0)
    totalCalls += 1
    totalVolume += amt
    if (b.result === 'won') {
      wins += 1
      totalPnl += Math.max(0, pay) - amt
    } else if (b.result === 'lost') {
      losses += 1
      totalPnl -= amt
    }
  }

  const settledCount = wins + losses
  const winRate = settledCount > 0 ? Number(((wins / settledCount) * 100).toFixed(2)) : 0

  const { error: upsertErr } = await supabase.from('leaderboard').upsert(
    {
      wallet_address: walletLower,
      name: profileRow?.name ?? existingLb?.name ?? '',
      pfp_url: profileRow?.pfp_url ?? existingLb?.pfp_url ?? '',
      total_calls: totalCalls,
      wins,
      losses,
      win_rate: winRate,
      total_volume: Number(totalVolume.toFixed(6)),
      total_pnl: Number(totalPnl.toFixed(6)),
      is_agent: existingLb?.is_agent ?? false,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'wallet_address' },
  )
  if (upsertErr) throw new Error(`Leaderboard upsert failed: ${upsertErr.message}`)
}

async function insertWalletTxOnce(row: {
  wallet_address: string
  type: string
  label: string
  amount: number | null
  tx_hash: string
}) {
  const { error } = await supabase.from('wallet_transactions').insert({
    wallet_address: row.wallet_address.toLowerCase(),
    type: row.type,
    label: row.label,
    amount: row.amount,
    tx_hash: row.tx_hash,
    created_at: new Date().toISOString(),
  })
  // Ignore unique violation on duplicate replay
  if (error && error.code !== '23505') {
    throw new Error(`wallet_transactions insert failed: ${error.message}`)
  }
}

interface AdminAuth {
  address: string
  expiresAt: string
  signature: Hex
}

async function verifyAdminSession(auth: AdminAuth | undefined): Promise<string> {
  if (!auth?.address || !auth?.expiresAt || !auth?.signature) {
    throw new Error('Missing admin session signature')
  }
  const addrLower = auth.address.toLowerCase()
  if (!ADMIN_WALLETS.has(addrLower)) {
    throw new Error('Address is not an authorized admin')
  }
  const expMs = new Date(auth.expiresAt).getTime()
  if (Number.isNaN(expMs) || Date.now() > expMs) {
    throw new Error('Admin session expired — please sign again')
  }
  // Cap session lifetime to max 60 min from now to prevent overly long tokens
  if (expMs - Date.now() > 60 * 60 * 1000) {
    throw new Error('Invalid admin session expiry window')
  }
  const message = `Eco Calls Admin Session\nAddress: ${addrLower}\nExpires: ${auth.expiresAt}`
  const ok = await verifyMessage({
    address: addrLower as `0x${string}`,
    message,
    signature: auth.signature,
  })
  if (!ok) throw new Error('Invalid admin signature')
  return addrLower
}

async function verifySessionWalletAuth(
  walletLower: string,
  action: string,
  txHash: string,
  signature: Hex | undefined,
) {
  if (!signature) throw new Error('Missing wallet signature')
  const message = `Eco Calls Sync\nAction: ${action}\nWallet: ${walletLower}\nTx: ${txHash}`
  const ok = await verifyMessage({
    address: walletLower as `0x${string}`,
    message,
    signature,
  })
  if (!ok) throw new Error('Invalid session wallet signature')
}

async function runInChunks<T>(items: readonly T[], size: number, fn: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(fn))
  }
}

function computeBetSettlement(
  statusNum: number,
  sideNum: number,
  amtRaw: bigint,
  yesPoolRaw: bigint,
  noPoolRaw: bigint,
): { result: 'pending' | 'won' | 'lost' | 'refunded'; payout: number } {
  const amtNum = Number(formatUnits(amtRaw, 6))
  if (statusNum === 4) {
    return { result: 'refunded', payout: amtNum }
  }
  if (statusNum === 2 || statusNum === 3) {
    const winningSideNum = statusNum === 2 ? 1 : 2
    const winningPoolRaw = statusNum === 2 ? yesPoolRaw : noPoolRaw
    if (sideNum === winningSideNum && winningPoolRaw > 0n) {
      const totalPoolRaw = yesPoolRaw + noPoolRaw
      const gross = (amtRaw * totalPoolRaw) / winningPoolRaw
      const profit = gross > amtRaw ? gross - amtRaw : 0n
      const fee = (profit * 300n) / 10_000n
      return { result: 'won', payout: Number(formatUnits(gross - fee, 6)) }
    }
    return { result: 'lost', payout: 0 }
  }
  return { result: 'pending', payout: 0 }
}

const BANNER_EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

async function settleMarketFromChain(predictionId: number) {
  const [onChain, { data: existingPred }, bettors, { data: existingBetRows }] = await Promise.all([
    publicClient.readContract({
      address: BETTING_POOL_ADDRESS,
      abi: POOL_READ_ABI,
      functionName: 'getPrediction',
      args: [BigInt(predictionId)],
    }),
    supabase
      .from('predictions_display')
      .select('id, banner_url, no_deadline, category, x_monitor, eco_monitor, settled_at, created_at')
      .eq('id', predictionId)
      .maybeSingle(),
    publicClient.readContract({
      address: BETTING_POOL_ADDRESS,
      abi: POOL_READ_ABI,
      functionName: 'getBettors',
      args: [BigInt(predictionId)],
    }),
    supabase
      .from('bets')
      .select('wallet_address, tx_hash, created_at')
      .eq('prediction_id', predictionId),
  ])

  const statusNum = Number(onChain.status)
  const dbStatus = statusEnumToDb(statusNum)
  const yesPool = Number(formatUnits(onChain.yesPool, 6))
  const noPool = Number(formatUnits(onChain.noPool, 6))
  const isFinished = statusNum === 2 || statusNum === 3 || statusNum === 4

  const upsertPayload = {
    id: predictionId,
    title: onChain.title,
    description: onChain.description,
    banner_url: existingPred?.banner_url ?? onChain.bannerUrl ?? '',
    deadline: new Date(Number(onChain.deadline) * 1000).toISOString(),
    no_deadline: existingPred?.no_deadline ?? false,
    status: dbStatus,
    yes_pool: yesPool,
    no_pool: noPool,
    category: existingPred?.category ?? 'community_calls',
    winner: statusNum === 2 ? 'YES' : statusNum === 3 ? 'NO' : null,
    settled_at: isFinished ? (existingPred?.settled_at ?? new Date().toISOString()) : null,
    x_monitor: existingPred?.x_monitor ?? null,
    eco_monitor: existingPred?.eco_monitor ?? null,
    created_at: existingPred?.created_at ??
      (Number(onChain.createdAt) > 0
        ? new Date(Number(onChain.createdAt) * 1000).toISOString()
        : new Date().toISOString()),
  }

  const { error: predErr } = await supabase
    .from('predictions_display')
    .upsert(upsertPayload, { onConflict: 'id' })
  if (predErr) throw new Error(`predictions_display upsert failed: ${predErr.message}`)

  const existingBetMap = new Map<string, { txHash: string; createdAt: string | null }>()
  for (const row of existingBetRows ?? []) {
    existingBetMap.set(String(row.wallet_address).toLowerCase(), {
      txHash: String(row.tx_hash || ''),
      createdAt: row.created_at ? String(row.created_at) : null,
    })
  }

  const touchedWallets = new Set<string>(existingBetMap.keys())
  await runInChunks(bettors, 12, async (bettor) => {
    const walletLower = bettor.toLowerCase()
    touchedWallets.add(walletLower)
    const [sideNum, amtRaw] = await publicClient.readContract({
      address: BETTING_POOL_ADDRESS,
      abi: POOL_READ_ABI,
      functionName: 'getUserBet',
      args: [BigInt(predictionId), bettor],
    })
    if (Number(sideNum) === 0 || amtRaw === 0n) return

    const sideStr = Number(sideNum) === 1 ? 'YES' : 'NO'
    const amtNum = Number(formatUnits(amtRaw, 6))
    const { result, payout: payoutNum } = computeBetSettlement(
      statusNum,
      Number(sideNum),
      amtRaw,
      onChain.yesPool,
      onChain.noPool,
    )
    const prevBet = existingBetMap.get(walletLower)

    const { error: upsertBetErr } = await supabase.from('bets').upsert(
      {
        prediction_id: predictionId,
        wallet_address: walletLower,
        side: sideStr,
        amount: amtNum,
        result,
        payout: payoutNum,
        tx_hash: prevBet?.txHash || `chain-sync-${predictionId}-${walletLower}`,
        created_at: prevBet?.createdAt || new Date().toISOString(),
      },
      { onConflict: 'prediction_id,wallet_address' },
    )
    if (upsertBetErr) throw new Error(`bets upsert failed for ${walletLower}: ${upsertBetErr.message}`)
  })

  await runInChunks([...touchedWallets], 10, recomputeLeaderboardForWallet)

  return { dbStatus, yesPool, noPool, bettorCount: bettors.length }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS })
  }
  if (req.method !== 'POST') {
    return json(405, { error: 'Method not allowed' })
  }

  // Global per-IP rate limit: 15 requests per 60 seconds
  const rightMostForwarded = req.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim()
  const clientIp =
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-real-ip') ||
    rightMostForwarded ||
    'unknown'
  const { data: allowed, error: rlErr } = await supabase.rpc('check_rate_limit', {
    p_key: `ip:${clientIp}`,
    p_limit: 15,
    p_window_seconds: 60,
  })
  if (rlErr) {
    console.warn('[eco-sync] rate limit RPC unavailable:', rlErr.message)
  } else if (allowed === false) {
    return new Response(
      JSON.stringify({ error: 'Too many requests — please wait a moment and try again.' }),
      {
        status: 429,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', 'Retry-After': '60' },
      },
    )
  }

  try {
    const body = await req.json()
    const action = String(body?.action || '')

    // ── 1. USER BET ───────────────────────────────────────────────────────────
    if (action === 'bet') {
      const txHash = body.txHash
      if (!isValidTxHash(txHash)) return json(400, { error: 'Invalid txHash' })

      const receipt = await waitForReceipt(txHash)
      const args = decodeFromLogs(receipt.logs, BETTING_POOL_ADDRESS, 'BetPlaced')
      if (!args) return json(400, { error: 'BetPlaced event not found in transaction' })

      const predictionId = Number(args.predictionId)
      const bettor = String(args.bettor).toLowerCase()
      const side = Number(args.side) === 1 ? 'YES' : 'NO'
      const amountNum = Number(formatUnits(args.amount as bigint, 6))

      // Read authoritative market & user state directly from chain (race & replay proof)
      const [onChainPred, userBet] = await Promise.all([
        publicClient.readContract({
          address: BETTING_POOL_ADDRESS,
          abi: POOL_READ_ABI,
          functionName: 'getPrediction',
          args: [BigInt(predictionId)],
        }),
        publicClient.readContract({
          address: BETTING_POOL_ADDRESS,
          abi: POOL_READ_ABI,
          functionName: 'getUserBet',
          args: [BigInt(predictionId), bettor as `0x${string}`],
        }),
      ])
      const yesPool = Number(formatUnits(onChainPred.yesPool, 6))
      const noPool = Number(formatUnits(onChainPred.noPool, 6))
      const [chainSideNum, chainAmtRaw] = userBet
      const effectiveSideNum = Number(chainSideNum) > 0 ? Number(chainSideNum) : Number(args.side)
      const effectiveAmtRaw = chainAmtRaw > 0n ? chainAmtRaw : (args.amount as bigint)
      const { result: betResult, payout: betPayout } = computeBetSettlement(
        Number(onChainPred.status),
        effectiveSideNum,
        effectiveAmtRaw,
        onChainPred.yesPool,
        onChainPred.noPool,
      )

      const { error: betErr } = await supabase.from('bets').upsert(
        {
          prediction_id: predictionId,
          wallet_address: bettor,
          side,
          amount: amountNum,
          result: betResult,
          payout: betPayout,
          tx_hash: txHash,
          created_at: new Date().toISOString(),
        },
        { onConflict: 'prediction_id,wallet_address' },
      )
      if (betErr) throw new Error(`bets upsert failed: ${betErr.message}`)

      const { error: poolErr } = await supabase
        .from('predictions_display')
        .update({ yes_pool: yesPool, no_pool: noPool })
        .eq('id', predictionId)
      if (poolErr) throw new Error(`pool update failed: ${poolErr.message}`)

      await insertWalletTxOnce({
        wallet_address: bettor,
        type: 'bet',
        label: `Called ${amountNum} USDC ${side} – ${onChainPred.title.slice(0, 40)}`,
        amount: amountNum,
        tx_hash: txHash,
      })

      await recomputeLeaderboardForWallet(bettor)
      return json(200, { ok: true, predictionId, yesPool, noPool, side, amount: amountNum })
    }

    // ── 2. USER CLAIM / REFUND ────────────────────────────────────────────────
    if (action === 'claim') {
      const txHash = body.txHash
      if (!isValidTxHash(txHash)) return json(400, { error: 'Invalid txHash' })

      const receipt = await waitForReceipt(txHash)
      const winArgs = decodeFromLogs(receipt.logs, BETTING_POOL_ADDRESS, 'WinningsClaimed')
      const refArgs = winArgs ? null : decodeFromLogs(receipt.logs, BETTING_POOL_ADDRESS, 'RefundClaimed')
      if (!winArgs && !refArgs) {
        return json(400, { error: 'Claim or Refund event not found in transaction' })
      }

      const isRefund = Boolean(refArgs)
      const args = (refArgs ?? winArgs)!
      const predictionId = Number(args.predictionId)
      const bettor = String(args.bettor).toLowerCase()
      const payoutRaw = (isRefund ? args.amount : args.payout) as bigint
      const payoutNum = Number(formatUnits(payoutRaw, 6))

      const [onChainPred, userBet, { data: existingBet }] = await Promise.all([
        publicClient.readContract({
          address: BETTING_POOL_ADDRESS,
          abi: POOL_READ_ABI,
          functionName: 'getPrediction',
          args: [BigInt(predictionId)],
        }),
        publicClient.readContract({
          address: BETTING_POOL_ADDRESS,
          abi: POOL_READ_ABI,
          functionName: 'getUserBet',
          args: [BigInt(predictionId), bettor as `0x${string}`],
        }),
        supabase
          .from('bets')
          .select('id')
          .eq('prediction_id', predictionId)
          .eq('wallet_address', bettor)
          .maybeSingle(),
      ])

      const resultVal = isRefund ? 'refunded' : 'won'
      if (existingBet) {
        const { error: updErr } = await supabase
          .from('bets')
          .update({ result: resultVal, payout: payoutNum })
          .eq('prediction_id', predictionId)
          .eq('wallet_address', bettor)
        if (updErr) throw new Error(`bets claim update failed: ${updErr.message}`)
      } else {
        const [sideNum, amtRaw] = userBet
        const sideStr = Number(sideNum) === 1 ? 'YES' : 'NO'
        const amtNum = amtRaw > 0n ? Number(formatUnits(amtRaw, 6)) : payoutNum
        const { error: insErr } = await supabase.from('bets').upsert(
          {
            prediction_id: predictionId,
            wallet_address: bettor,
            side: sideStr,
            amount: amtNum,
            result: resultVal,
            payout: payoutNum,
            tx_hash: txHash,
            created_at: new Date().toISOString(),
          },
          { onConflict: 'prediction_id,wallet_address' },
        )
        if (insErr) throw new Error(`bets claim heal upsert failed: ${insErr.message}`)
      }

      await insertWalletTxOnce({
        wallet_address: bettor,
        type: isRefund ? 'refund' : 'claim',
        label: isRefund
          ? `Claimed refund – ${onChainPred.title.slice(0, 40)}`
          : `Claimed ${payoutNum.toFixed(2)} USDC winnings – ${onChainPred.title.slice(0, 40)}`,
        amount: payoutNum,
        tx_hash: txHash,
      })

      await recomputeLeaderboardForWallet(bettor)
      return json(200, { ok: true, predictionId, isRefund, payout: payoutNum })
    }

    // ── 3. HEAL STALE OR MISSING BET FROM CHAIN ───────────────────────────────
    if (action === 'heal_bet') {
      const predictionId = parsePositiveId(body.predictionId)
      const walletLower = String(body.walletAddress || '').toLowerCase()
      if (!/^0x[0-9a-f]{40}$/.test(walletLower)) {
        return json(400, { error: 'Invalid walletAddress' })
      }
      const [onChainPred, userBet, { data: existingBet }] = await Promise.all([
        publicClient.readContract({
          address: BETTING_POOL_ADDRESS,
          abi: POOL_READ_ABI,
          functionName: 'getPrediction',
          args: [BigInt(predictionId)],
        }),
        publicClient.readContract({
          address: BETTING_POOL_ADDRESS,
          abi: POOL_READ_ABI,
          functionName: 'getUserBet',
          args: [BigInt(predictionId), walletLower as `0x${string}`],
        }),
        supabase
          .from('bets')
          .select('id, result')
          .eq('prediction_id', predictionId)
          .eq('wallet_address', walletLower)
          .maybeSingle(),
      ])

      const [sideNum, amtRaw, claimed] = userBet
      if (Number(sideNum) === 0 || amtRaw === 0n) {
        return json(200, { ok: true, skipped: true })
      }
      const statusNum = Number(onChainPred.status)
      const sideStr = Number(sideNum) === 1 ? 'YES' : 'NO'
      const amtNum = Number(formatUnits(amtRaw, 6))
      const { result, payout: payoutNum } = computeBetSettlement(
        statusNum,
        Number(sideNum),
        amtRaw,
        onChainPred.yesPool,
        onChainPred.noPool,
      )

      if (!existingBet) {
        const { error: insErr } = await supabase.from('bets').upsert(
          {
            prediction_id: predictionId,
            wallet_address: walletLower,
            side: sideStr,
            amount: amtNum,
            result,
            payout: payoutNum,
            tx_hash: `chain-sync-${predictionId}-${walletLower}`,
            created_at: new Date().toISOString(),
          },
          { onConflict: 'prediction_id,wallet_address', ignoreDuplicates: true },
        )
        if (insErr) throw new Error(`heal_bet upsert failed: ${insErr.message}`)
        await supabase
          .from('predictions_display')
          .update({
            yes_pool: Number(formatUnits(onChainPred.yesPool, 6)),
            no_pool: Number(formatUnits(onChainPred.noPool, 6)),
          })
          .eq('id', predictionId)
        await recomputeLeaderboardForWallet(walletLower)
      } else if (claimed || statusNum >= 2) {
        await supabase
          .from('bets')
          .update({ result, payout: payoutNum })
          .eq('prediction_id', predictionId)
          .eq('wallet_address', walletLower)
        await recomputeLeaderboardForWallet(walletLower)
      }
      return json(200, { ok: true, result, payout: payoutNum })
    }

    // ── 4. MINT / UPDATE PROFILE / CHAIN RECOVERY ─────────────────────────────
    if (action === 'sync_profile_from_chain') {
      const walletLower = String(body.walletAddress || '').toLowerCase()
      if (!/^0x[0-9a-f]{40}$/.test(walletLower)) {
        return json(400, { error: 'Invalid walletAddress' })
      }
      const [{ data: existingProf }, onChainProf] = await Promise.all([
        supabase
          .from('profiles')
          .select('*')
          .eq('wallet_address', walletLower)
          .maybeSingle(),
        publicClient.readContract({
          address: PROFILE_REGISTRY_ADDRESS,
          abi: PROFILE_READ_ABI,
          functionName: 'getProfile',
          args: [walletLower as `0x${string}`],
        }),
      ])
      const [onChainName, onChainBio, onChainPfp, onChainX, onChainMintedAt] = onChainProf

      if (existingProf) {
        let syncedProfile = existingProf
        if (
          onChainName &&
          (existingProf.name !== onChainName ||
            (existingProf.bio ?? '') !== onChainBio ||
            (existingProf.x_username ?? '') !== onChainX)
        ) {
          const updatedRow = {
            ...existingProf,
            name: onChainName,
            bio: onChainBio,
            x_username: onChainX,
          }
          await supabase
            .from('profiles')
            .update({ name: onChainName, bio: onChainBio, x_username: onChainX })
            .eq('wallet_address', walletLower)
          await supabase
            .from('leaderboard')
            .update({ name: onChainName, updated_at: new Date().toISOString() })
            .eq('wallet_address', walletLower)
          syncedProfile = updatedRow
        }
        await supabase.from('leaderboard').upsert(
          {
            wallet_address: walletLower,
            name: syncedProfile.name ?? '',
            pfp_url: syncedProfile.pfp_url ?? '',
            total_calls: 0,
            wins: 0,
            losses: 0,
            win_rate: 0,
            total_pnl: 0,
            total_volume: 0,
            is_agent: false,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'wallet_address', ignoreDuplicates: true },
        )
        return json(200, { ok: true, profile: syncedProfile })
      }

      if (!onChainName) return json(404, { error: 'Profile not found on-chain' })

      const row = {
        wallet_address: walletLower,
        name: onChainName,
        bio: onChainBio,
        pfp_url: onChainPfp || '',
        x_username: onChainX,
        minted_at: Number(onChainMintedAt) > 0
          ? new Date(Number(onChainMintedAt) * 1000).toISOString()
          : new Date().toISOString(),
      }
      await supabase.from('profiles').upsert(row, { onConflict: 'wallet_address' })
      await supabase.from('leaderboard').upsert(
        {
          wallet_address: walletLower,
          name: onChainName,
          pfp_url: onChainPfp || '',
          total_calls: 0,
          wins: 0,
          losses: 0,
          win_rate: 0,
          total_pnl: 0,
          total_volume: 0,
          is_agent: false,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'wallet_address', ignoreDuplicates: true },
      )
      return json(200, { ok: true, profile: row })
    }

    if (action === 'mint_profile' || action === 'update_profile') {
      const txHash = body.txHash
      const walletLower = String(body.walletAddress || '').toLowerCase()
      const pfpUrl = typeof body.pfpUrl === 'string' ? body.pfpUrl : ''
      const signature = body.signature as Hex | undefined

      if (!isValidTxHash(txHash) || !/^0x[0-9a-f]{40}$/.test(walletLower)) {
        return json(400, { error: 'Invalid txHash or walletAddress' })
      }
      if (!isSafePfpUrl(pfpUrl)) {
        return json(400, { error: 'Invalid pfpUrl format (only HTTPS or JPEG/PNG/WebP/GIF allowed)' })
      }
      if (pfpUrl.length > 500_000) {
        return json(400, { error: 'Profile image too large' })
      }

      // Signature from sessionWallet ensures payload (pfpUrl) cannot be replayed/spoofed
      await verifySessionWalletAuth(walletLower, action, txHash, signature)

      const receipt = await waitForReceipt(txHash)
      const eventName = action === 'mint_profile' ? 'ProfileMinted' : 'ProfileUpdated'
      const args = decodeFromLogs(receipt.logs, PROFILE_REGISTRY_ADDRESS, eventName)
      if (!args || String(args.wallet).toLowerCase() !== walletLower) {
        return json(400, { error: `${eventName} event for wallet not found in tx` })
      }

      // Read authoritative profile fields from ProfileRegistry contract
      const [onChainName, onChainBio, , onChainX, onChainMintedAt] = await publicClient.readContract({
        address: PROFILE_REGISTRY_ADDRESS,
        abi: PROFILE_READ_ABI,
        functionName: 'getProfile',
        args: [walletLower as `0x${string}`],
      })

      const mintedIso =
        Number(onChainMintedAt) > 0
          ? new Date(Number(onChainMintedAt) * 1000).toISOString()
          : new Date().toISOString()

      const { error: profErr } = await supabase.from('profiles').upsert(
        {
          wallet_address: walletLower,
          name: onChainName,
          bio: onChainBio,
          pfp_url: pfpUrl,
          x_username: onChainX,
          minted_at: mintedIso,
        },
        { onConflict: 'wallet_address' },
      )
      if (profErr) throw new Error(`profiles upsert failed: ${profErr.message}`)

      // Preserve stats while syncing name & pfp_url on leaderboard
      const { data: existingLb } = await supabase
        .from('leaderboard')
        .select('wallet_address')
        .eq('wallet_address', walletLower)
        .maybeSingle()

      if (existingLb) {
        await supabase
          .from('leaderboard')
          .update({ name: onChainName, pfp_url: pfpUrl, updated_at: new Date().toISOString() })
          .eq('wallet_address', walletLower)
      } else {
        await supabase.from('leaderboard').insert({
          wallet_address: walletLower,
          name: onChainName,
          pfp_url: pfpUrl,
          total_calls: 0,
          wins: 0,
          losses: 0,
          win_rate: 0,
          total_pnl: 0,
          total_volume: 0,
          is_agent: false,
          updated_at: new Date().toISOString(),
        })
      }

      if (action === 'mint_profile') {
        await insertWalletTxOnce({
          wallet_address: walletLower,
          type: 'profile_creation',
          label: `Minted Profile: ${onChainName}`,
          amount: null,
          tx_hash: txHash,
        })
      }

      return json(200, { ok: true, name: onChainName })
    }

    // ── 5. BADGE MINT LOG ─────────────────────────────────────────────────────
    if (action === 'badge') {
      const txHash = body.txHash
      if (!isValidTxHash(txHash)) return json(400, { error: 'Invalid txHash' })
      const receipt = await waitForReceipt(txHash)
      const args = decodeFromLogs(receipt.logs, ACHIEVEMENT_REGISTRY_ADDRESS, 'BadgeMinted')
      if (!args) return json(400, { error: 'BadgeMinted event not found in tx' })

      const walletLower = String(args.wallet).toLowerCase()
      const badgeId = Number(args.badge)
      const badgeName = BADGE_NAMES[badgeId] ?? `Badge #${badgeId}`

      await insertWalletTxOnce({
        wallet_address: walletLower,
        type: 'claim',
        label: `Minted ${badgeName} badge`,
        amount: null,
        tx_hash: txHash,
      })
      return json(200, { ok: true })
    }

    // ── 6. USDC WITHDRAWAL LOG ────────────────────────────────────────────────
    if (action === 'withdraw') {
      const txHash = body.txHash
      const signature = body.signature as Hex | undefined
      if (!isValidTxHash(txHash)) return json(400, { error: 'Invalid txHash' })
      const receipt = await waitForReceipt(txHash)
      const args = decodeFromLogs(receipt.logs, USDC_ADDRESS, 'Transfer')
      if (!args) return json(400, { error: 'USDC Transfer event not found in tx' })

      const fromAddr = String(args.from).toLowerCase()
      const toAddr = String(args.to).toLowerCase()
      await verifySessionWalletAuth(fromAddr, action, txHash, signature)
      const amtNum = Number(formatUnits(args.value as bigint, 6))
      const shortTo = `${toAddr.slice(0, 6)}...${toAddr.slice(-4)}`

      await insertWalletTxOnce({
        wallet_address: fromAddr,
        type: 'withdrawal',
        label: `Withdrew ${amtNum} USDC to ${shortTo}`,
        amount: amtNum,
        tx_hash: txHash,
      })
      return json(200, { ok: true })
    }

    // ── 7. ADMIN ON-CHAIN ACTIONS ─────────────────────────────────────────────
    if (action === 'create_prediction') {
      const adminAddr = await verifyAdminSession(body.adminAuth)
      const txHash = body.txHash
      if (!isValidTxHash(txHash)) return json(400, { error: 'Invalid txHash' })

      const receipt = await waitForReceipt(txHash)
      if (!ADMIN_WALLETS.has(receipt.from.toLowerCase())) {
        return json(403, { error: 'Transaction sender is not an admin wallet' })
      }
      const args = decodeFromLogs(receipt.logs, BETTING_POOL_ADDRESS, 'PredictionCreated')
      if (!args) return json(400, { error: 'PredictionCreated event not found in tx' })

      const predId = Number(args.id)
      const onChainPred = await publicClient.readContract({
        address: BETTING_POOL_ADDRESS,
        abi: POOL_READ_ABI,
        functionName: 'getPrediction',
        args: [BigInt(predId)],
      })

      const category = body.category === 'official_calls' ? 'official_calls' : 'community_calls'
      const noDeadline = Boolean(body.noDeadline)
      const rawBanner = typeof body.bannerUrl === 'string' ? body.bannerUrl : onChainPred.bannerUrl
      if (!isSafeBannerUrl(rawBanner)) {
        return json(400, { error: 'Invalid bannerUrl (only HTTPS or local / paths allowed)' })
      }
      const bannerUrl = rawBanner
      const xMonitor = body.xMonitor ?? null
      const ecoMonitor = body.ecoMonitor ?? null

      const { error: insErr } = await supabase.from('predictions_display').upsert(
        {
          id: predId,
          title: onChainPred.title,
          description: onChainPred.description,
          banner_url: bannerUrl || '',
          deadline: new Date(Number(onChainPred.deadline) * 1000).toISOString(),
          no_deadline: noDeadline,
          status: statusEnumToDb(Number(onChainPred.status)),
          yes_pool: Number(formatUnits(onChainPred.yesPool, 6)),
          no_pool: Number(formatUnits(onChainPred.noPool, 6)),
          category,
          winner: null,
          settled_at: null,
          x_monitor: xMonitor,
          eco_monitor: ecoMonitor,
          created_at: new Date(Number(onChainPred.createdAt) * 1000).toISOString(),
        },
        { onConflict: 'id' },
      )
      if (insErr) throw new Error(`predictions_display upsert failed: ${insErr.message}`)

      await insertWalletTxOnce({
        wallet_address: adminAddr,
        type: 'admin_action',
        label: `Created prediction #${predId}: ${onChainPred.title.slice(0, 45)}`,
        amount: null,
        tx_hash: txHash,
      })

      return json(200, { ok: true, id: predId })
    }

    if (
      action === 'lock_prediction' ||
      action === 'unlock_prediction' ||
      action === 'extend_deadline' ||
      action === 'refund_prediction' ||
      action === 'declare_winner'
    ) {
      const txHash = body.txHash
      if (!isValidTxHash(txHash)) return json(400, { error: 'Invalid txHash' })
      const receipt = await waitForReceipt(txHash)
      if (!ADMIN_WALLETS.has(receipt.from.toLowerCase())) {
        return json(403, { error: 'Transaction sender is not an admin wallet' })
      }

      let predId: number | null = null
      if (action === 'lock_prediction') {
        const a = decodeFromLogs(receipt.logs, BETTING_POOL_ADDRESS, 'BettingLocked')
        if (a) predId = Number(a.id)
      } else if (action === 'unlock_prediction') {
        const a = decodeFromLogs(receipt.logs, BETTING_POOL_ADDRESS, 'BettingUnlocked')
        if (a) predId = Number(a.id)
      } else if (action === 'extend_deadline') {
        const a = decodeFromLogs(receipt.logs, BETTING_POOL_ADDRESS, 'DeadlineExtended')
        if (a) predId = Number(a.id)
      } else if (action === 'refund_prediction') {
        const a = decodeFromLogs(receipt.logs, BETTING_POOL_ADDRESS, 'PredictionRefunded')
        if (a) predId = Number(a.id)
      } else if (action === 'declare_winner') {
        const win = decodeFromLogs(receipt.logs, BETTING_POOL_ADDRESS, 'WinnerDeclared')
        const ref = win ? null : decodeFromLogs(receipt.logs, BETTING_POOL_ADDRESS, 'PredictionRefunded')
        if (win) predId = Number(win.predictionId)
        else if (ref) predId = Number(ref.id)
      }

      if (!predId) return json(400, { error: 'Matching contract event not found in transaction' })

      const synced = await settleMarketFromChain(predId)

      const { data: predRow } = await supabase
        .from('predictions_display')
        .select('title')
        .eq('id', predId)
        .maybeSingle()
      const titleSlice = (predRow?.title || `#${predId}`).slice(0, 40)

      await insertWalletTxOnce({
        wallet_address: receipt.from.toLowerCase(),
        type: 'admin_action',
        label: `${action.replace('_', ' ')} #${predId}: ${titleSlice}`,
        amount: null,
        tx_hash: txHash,
      })

      return json(200, { ok: true, id: predId, ...synced })
    }

    // ── 8. ADMIN SIGNATURE-PROTECTED OFF-CHAIN / RECOVERY ACTIONS ─────────────
    await verifyAdminSession(body.adminAuth)

    if (action === 'sync_prediction') {
      const predId = parsePositiveId(body.predictionId)
      const synced = await settleMarketFromChain(predId)
      return json(200, { ok: true, id: predId, ...synced })
    }

    if (action === 'upload_banner') {
      const rawBase64 = String(body.base64 || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '')
      const contentType = String(body.contentType || 'image/jpeg')
      const ext = BANNER_EXT_BY_MIME[contentType]
      if (!rawBase64 || rawBase64.length > 7_000_000) {
        return json(400, { error: 'Invalid or oversized banner payload (max 5MB)' })
      }
      if (!ext) {
        return json(400, { error: 'Unsupported image MIME type' })
      }
      const binStr = atob(rawBase64)
      if (binStr.length > 5 * 1024 * 1024) {
        return json(400, { error: 'Banner exceeds 5MB limit' })
      }
      const bytes = new Uint8Array(binStr.length)
      for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i)

      const path = `banner_${Date.now()}_${crypto.randomUUID().slice(0, 6)}.${ext}`
      const { error: upErr } = await supabase.storage.from('banners').upload(path, bytes, {
        upsert: true,
        contentType,
      })
      if (upErr) throw new Error(`Banner upload failed: ${upErr.message}`)
      const { data: pub } = supabase.storage.from('banners').getPublicUrl(path)
      return json(200, { ok: true, publicUrl: pub.publicUrl })
    }

    if (action === 'update_banner') {
      const predId = parsePositiveId(body.predictionId)
      const bannerUrl = String(body.bannerUrl || '')
      if (!isSafeBannerUrl(bannerUrl)) {
        return json(400, { error: 'Invalid bannerUrl (only HTTPS or local / paths allowed)' })
      }
      const oldBannerUrl = String(body.oldBannerUrl || '')
      if (oldBannerUrl !== bannerUrl) {
        const oldPath = extractSafeBannerPath(oldBannerUrl)
        if (oldPath) await supabase.storage.from('banners').remove([oldPath])
      }
      const { error } = await supabase
        .from('predictions_display')
        .update({ banner_url: bannerUrl })
        .eq('id', predId)
      if (error) throw new Error(`Banner DB update failed: ${error.message}`)
      return json(200, { ok: true })
    }

    if (action === 'set_x_monitor') {
      const predId = parsePositiveId(body.predictionId)
      const updatePayload: Record<string, unknown> = { x_monitor: body.xMonitor ?? null }
      if (body.xMonitor != null) updatePayload.eco_monitor = null
      const { error } = await supabase
        .from('predictions_display')
        .update(updatePayload)
        .eq('id', predId)
      if (error) throw new Error(`x_monitor update failed: ${error.message}`)
      return json(200, { ok: true })
    }

    if (action === 'set_eco_monitor') {
      const predId = parsePositiveId(body.predictionId)
      const updatePayload: Record<string, unknown> = { eco_monitor: body.ecoMonitor ?? null }
      if (body.ecoMonitor != null) updatePayload.x_monitor = null
      const { error } = await supabase
        .from('predictions_display')
        .update(updatePayload)
        .eq('id', predId)
      if (error) throw new Error(`eco_monitor update failed: ${error.message}`)
      return json(200, { ok: true })
    }

    if (action === 'remove_from_history') {
      const predId = parsePositiveId(body.predictionId)
      const bannerUrl = String(body.bannerUrl || '')
      // Only allow removing settled/refunded markets
      const { data: row } = await supabase
        .from('predictions_display')
        .select('status')
        .eq('id', predId)
        .maybeSingle()
      if (!row || !['yes_wins', 'no_wins', 'refunded'].includes(row.status)) {
        return json(400, { error: 'Only settled or refunded markets can be removed from history' })
      }
      const { data: affectedBets } = await supabase
        .from('bets')
        .select('wallet_address')
        .eq('prediction_id', predId)
      const affectedWallets = [...new Set((affectedBets ?? []).map((b) => String(b.wallet_address).toLowerCase()))]

      const oldPath = extractSafeBannerPath(bannerUrl)
      if (oldPath) await supabase.storage.from('banners').remove([oldPath])
      const { error: delLogsErr } = await supabase.from('x_monitor_logs').delete().eq('prediction_id', predId)
      if (delLogsErr) throw new Error(`x_monitor_logs delete failed: ${delLogsErr.message}`)
      const { error: delBetsErr } = await supabase.from('bets').delete().eq('prediction_id', predId)
      if (delBetsErr) throw new Error(`bets delete failed: ${delBetsErr.message}`)
      const { error: delPredErr } = await supabase.from('predictions_display').delete().eq('id', predId)
      if (delPredErr) throw new Error(`predictions_display delete failed: ${delPredErr.message}`)

      await runInChunks(affectedWallets, 10, recomputeLeaderboardForWallet)
      return json(200, { ok: true })
    }

    if (action === 'save_template') {
      const title = String(body.title || '').trim()
      const description = String(body.description || '').trim()
      if (!title) return json(400, { error: 'Template title required' })
      const { error } = await supabase.from('templates').insert({ title, description })
      if (error) throw new Error(`Template save failed: ${error.message}`)
      return json(200, { ok: true })
    }

    if (action === 'delete_template') {
      const templateId = parsePositiveId(body.templateId)
      const { error } = await supabase.from('templates').delete().eq('id', templateId)
      if (error) throw new Error(`Template delete failed: ${error.message}`)
      return json(200, { ok: true })
    }

    return json(400, { error: `Unknown action: ${action}` })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[eco-sync] error:', message)
    return json(400, { error: message })
  }
})
