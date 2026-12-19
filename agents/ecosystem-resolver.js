// agents/ecosystem-resolver.js
// Eco Calls — Ecosystem Resolver Agent
// Runs every 5 minutes via GitHub Actions (workflow: ecosystem-resolver.yml + Supabase pg_cron dispatch)
// Monitors Arc Mainnet (chain 5042) on-chain stats via Blockscout v2 API & Arc Mainnet RPC.
// When a condition triggers → calls lockBetting(id) on BettingPool on Arc Testnet (chain 5042002).
// DO NOT log the admin private key or API key.

import { createWalletClient, createPublicClient, fallback, http, formatUnits, defineChain } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { createClient } from '@supabase/supabase-js'

// ─── ARC TESTNET SETTLEMENT CONFIG (BettingPool chain: 5042002) ─────────────
const RPC_URL          = process.env.ARC_RPC_URL || 'https://arc-testnet-rpc.publicnode.com'
const RPC_FALLBACK_URL = 'https://rpc.testnet.arc.io'
const EXPLORER_URL     = 'https://testnet.arcscan.app'

const arc = defineChain({
  id: 5042002,
  name: 'Arc Testnet',
  nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL, RPC_FALLBACK_URL] } },
  blockExplorers: { default: { name: 'Arc Testnet Explorer', url: EXPLORER_URL } },
  testnet: true,
})

// ─── ARC MAINNET DATA SOURCE CONFIG (metrics chain: 5042) ─────────────────────
const MAINNET_RPC_URL      = process.env.ARC_MAINNET_RPC_URL || 'https://rpc.mainnet.arc.io'
const MAINNET_EXPLORER_URL = 'https://explorer.arc.io'

const arcMainnet = defineChain({
  id: 5042,
  name: 'Arc Mainnet',
  nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: { default: { http: [MAINNET_RPC_URL] } },
  blockExplorers: { default: { name: 'Arc Mainnet Explorer', url: MAINNET_EXPLORER_URL } },
})

const MIN_GAS_GWEI  = 20n

// ─── BLOCKSCOUT MAINNET API (Chain 5042) ──────────────────────────────────────
const BLOCKSCOUT_BASE = (process.env.BLOCKSCOUT_API_URL || 'https://api.blockscout.com/5042/api/v2').replace(/\/+$/, '')
const BLOCKSCOUT_KEY  = (process.env.BLOCKSCOUT_API_KEY || '').trim()

// ─── ENVIRONMENT — all from GitHub Secrets ────────────────────────────────────
const ADMIN_KEY    = process.env.RESOLVER_ADMIN_KEY
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://zxmfdvzkmeybujoowzgh.supabase.co'
const SUPABASE_KEY = process.env.SUPABASE_SECRET_KEY
const BETTING_POOL = process.env.BETTING_POOL_ADDRESS || '0x31E01cA9d1aFeb72544e45bee63130D22513a94F'

// ─── VALIDATE ENV — fail fast with clear message ──────────────────────────────
const missing = []
if (!ADMIN_KEY)    missing.push('RESOLVER_ADMIN_KEY')
if (!SUPABASE_KEY) missing.push('SUPABASE_SECRET_KEY')
if (!BETTING_POOL) missing.push('BETTING_POOL_ADDRESS')
if (missing.length > 0) {
  console.error('❌ Missing required GitHub Secrets:', missing.join(', '))
  console.error('   Add in: GitHub repo → Settings → Secrets and variables → Actions')
  process.exit(1)
}
if (!BLOCKSCOUT_KEY) {
  console.warn('⚠️  BLOCKSCOUT_API_KEY not set — using public API (rate limits may apply)')
}

// ─── MINIMAL ABI — lockBetting + getPrediction status pre-check ───────────────
const LOCK_ABI = [
  {
    name: 'lockBetting', type: 'function', stateMutability: 'nonpayable',
    inputs: [{ name: 'id', type: 'uint256' }],
    outputs: [],
  },
  {
    name: 'getPrediction', type: 'function', stateMutability: 'view',
    inputs: [{ name: 'id', type: 'uint256' }],
    outputs: [{
      name: '', type: 'tuple',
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
    }],
  },
]

// ─── CLIENTS ──────────────────────────────────────────────────────────────────
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: false },
})
const account = privateKeyToAccount(
  ADMIN_KEY.trim().startsWith('0x') ? ADMIN_KEY.trim() : `0x${ADMIN_KEY.trim()}`
)
const transport     = fallback([http(RPC_URL), http(RPC_FALLBACK_URL)])
const walletClient  = createWalletClient({ account, chain: arc, transport })
const publicClient  = createPublicClient({ chain: arc, transport })
const mainnetClient = createPublicClient({ chain: arcMainnet, transport: http(MAINNET_RPC_URL) })

async function getMaxFeePerGas() {
  try {
    const fee  = await publicClient.estimateFeesPerGas()
    const base = fee.maxFeePerGas ?? MIN_GAS_GWEI * 10n ** 9n
    const min  = MIN_GAS_GWEI * 10n ** 9n
    return base < min ? min : base * 2n
  } catch {
    return MIN_GAS_GWEI * 10n ** 9n
  }
}

// ─── RETRY HELPER ─────────────────────────────────────────────────────────────
// If Blockscout API is down or rate-limited: wait 10s, retry up to 3 times.
// Keeps worst-case backoff well under the 4-min workflow timeout / 5-min cadence.
async function withRetry(fn, maxAttempts = 3, delayMs = 10_000, label = '') {
  let lastErr
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn()
    } catch (err) {
      lastErr = err
      if (attempt < maxAttempts) {
        console.warn(`  ♻️  ${label} attempt ${attempt}/${maxAttempts} failed: ${err.message} — retrying in ${delayMs / 1000}s`)
        await new Promise(r => setTimeout(r, delayMs))
      }
    }
  }
  console.error(`  ❌ ${label} failed after ${maxAttempts} attempts: ${lastErr.message}`)
  throw lastErr
}

// ─── BLOCKSCOUT HELPERS ───────────────────────────────────────────────────────
const BS_HEADERS = {
  'User-Agent': 'EcoCallsEcoResolver/1.0',
  'Accept': 'application/json',
}

function bsUrl(path) {
  const sep = path.includes('?') ? '&' : '?'
  return BLOCKSCOUT_KEY
    ? `${BLOCKSCOUT_BASE}${path}${sep}apikey=${encodeURIComponent(BLOCKSCOUT_KEY)}`
    : `${BLOCKSCOUT_BASE}${path}`
}

async function fetchBlockscoutJson(path) {
  const res = await fetch(bsUrl(path), {
    headers: BS_HEADERS,
    signal: AbortSignal.timeout(15_000),
  })
  if (res.status === 402 || res.status === 401) {
    throw new Error(`Blockscout ${path} HTTP ${res.status} — verify BLOCKSCOUT_API_KEY in GitHub Secrets`)
  }
  if (!res.ok) throw new Error(`Blockscout ${path} HTTP ${res.status}`)
  return res.json()
}

let cachedStats = null
async function fetchArcStats() {
  if (cachedStats) return cachedStats
  cachedStats = await withRetry(() => fetchBlockscoutJson('/stats'), 3, 10_000, 'Blockscout /stats')
  return cachedStats
}

let cachedContractCounters = null
async function fetchContractCounters() {
  if (cachedContractCounters) return cachedContractCounters
  try {
    const counters = await withRetry(
      () => fetchBlockscoutJson('/smart-contracts/counters'),
      3, 10_000, 'Blockscout /smart-contracts/counters',
    )
    cachedContractCounters = counters
    return counters
  } catch {
    const d = await withRetry(
      () => fetchBlockscoutJson('/smart-contracts'),
      3, 10_000, 'Blockscout /smart-contracts',
    )
    const pageCount = Array.isArray(d.items) ? d.items.length : 0
    const approxVerified = d.next_page_params?.smart_contract_id
      ? Number(d.next_page_params.smart_contract_id) + pageCount
      : pageCount
    cachedContractCounters = { verified_smart_contracts: approxVerified, smart_contracts: null }
    return cachedContractCounters
  }
}

// ─── CONDITION CHECKER ────────────────────────────────────────────────────────
// Supported Arc Mainnet condition_types:
//   total_transactions  — /stats → total_transactions
//   total_addresses     — /stats → total_addresses
//   daily_transactions  — /stats → transactions_today
//   daily_gas_used      — /stats → gas_used_today
//   total_blocks        — Arc Mainnet RPC eth_blockNumber (fallback: /stats → total_blocks)
//   verified_contracts  — /smart-contracts/counters → verified_smart_contracts
//   total_contracts     — /smart-contracts/counters → smart_contracts
async function checkEcoCondition(monitor) {
  const { condition_type, threshold } = monitor
  const target = Number(threshold ?? '0')
  if (!Number.isFinite(target) || target <= 0) {
    return { error: `Invalid numeric threshold: ${threshold}` }
  }

  if (condition_type === 'total_blocks') {
    let current
    let field = 'mainnet_rpc_block_number'
    try {
      const blockNum = await withRetry(
        () => mainnetClient.getBlockNumber(),
        3, 10_000, 'Arc Mainnet RPC getBlockNumber',
      )
      current = Number(blockNum)
    } catch {
      const stats = await fetchArcStats()
      current = Number(stats.total_blocks ?? 0)
      field = 'blockscout_total_blocks'
    }
    const triggered = current >= target
    return {
      triggered,
      currentValue: current.toLocaleString('en-US'),
      rawData: { current, target, field, chain: 'arc-mainnet' },
      updatedMonitor: { ...monitor, last_value: current, last_checked_at: new Date().toISOString() },
    }
  }

  if (['total_transactions', 'total_addresses', 'daily_transactions', 'daily_gas_used'].includes(condition_type)) {
    const stats = await fetchArcStats()

    const fieldMap = {
      total_transactions: 'total_transactions',
      total_addresses:    'total_addresses',
      daily_transactions: 'transactions_today',
      daily_gas_used:     'gas_used_today',
    }

    const rawVal = stats[fieldMap[condition_type]]
    const current = Number(rawVal ?? '0')
    if (!Number.isFinite(current)) {
      return { error: `Invalid value returned for ${fieldMap[condition_type]}` }
    }
    const triggered = current >= target

    return {
      triggered,
      currentValue: current.toLocaleString('en-US'),
      rawData: { current, target, field: fieldMap[condition_type], chain: 'arc-mainnet' },
      updatedMonitor: { ...monitor, last_value: current, last_checked_at: new Date().toISOString() },
    }
  }

  if (condition_type === 'verified_contracts' || condition_type === 'total_contracts') {
    const counters = await fetchContractCounters()
    const field = condition_type === 'verified_contracts' ? 'verified_smart_contracts' : 'smart_contracts'
    const rawVal = counters?.[field]
    if (rawVal == null) {
      return { error: `${field} unavailable from Blockscout /smart-contracts/counters` }
    }
    const current = Number(rawVal)
    const triggered = current >= target
    return {
      triggered,
      currentValue: current.toLocaleString('en-US'),
      rawData: { current, target, field, chain: 'arc-mainnet' },
      updatedMonitor: { ...monitor, last_value: current, last_checked_at: new Date().toISOString() },
    }
  }

  return { error: `Unknown eco condition_type: ${condition_type}` }
}

// ─── CONDITION DISPLAY LABELS ─────────────────────────────────────────────────
const ECO_CONDITION_LABELS = {
  total_transactions: 'Total Transactions',
  total_addresses:    'Total Unique Addresses',
  daily_transactions: 'Daily Transactions (24h)',
  daily_gas_used:     'Daily Gas Used (24h)',
  total_blocks:       'Total Blocks',
  verified_contracts: 'Verified Smart Contracts',
  total_contracts:    'Total Deployed Contracts',
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────
async function run() {
  console.log('════════════════════════════════════════')
  console.log(' ECOSYSTEM RESOLVER — Eco Calls')
  console.log(` Started:    ${new Date().toISOString()}`)
  console.log(`   Admin:    ${account.address}`)
  console.log(`   Metrics:  Arc Mainnet (5042)`)
  console.log(`   Locking:  Arc Testnet (5042002)`)
  console.log('════════════════════════════════════════\n')

  const { data: predictions, error: fetchError } = await supabase
    .from('predictions_display')
    .select('id, title, status, deadline, eco_monitor')
    .eq('status', 'open')
    .not('eco_monitor', 'is', null)

  if (fetchError) {
    console.error('Failed to fetch predictions:', fetchError.message)
    process.exit(1)
  }

  if (!predictions || predictions.length === 0) {
    console.log('No predictions with Ecosystem monitoring active. Nothing to do.')
    return
  }

  console.log(`Found ${predictions.length} prediction(s) to monitor:\n`)

  for (const pred of predictions) {
    const monitor   = pred.eco_monitor
    const condition = monitor.condition_type ?? 'unknown'
    const condLabel = ECO_CONDITION_LABELS[condition] ?? condition.replace(/_/g, ' ')

    console.log(`─── Prediction #${pred.id}: ${pred.title.slice(0, 60)}`)
    console.log(`    Arc Mainnet · ${condLabel}`)

    // On-chain pre-check — if already locked/settled on-chain, heal DB instead of looping a reverting lockBetting tx
    try {
      const onChainPred = await publicClient.readContract({
        address: BETTING_POOL,
        abi: LOCK_ABI,
        functionName: 'getPrediction',
        args: [BigInt(pred.id)],
      })
      const sNum = Number(onChainPred.status)
      if (sNum !== 0) {
        const dbStatus = sNum === 1 ? 'locked' : sNum === 2 ? 'yes_wins' : sNum === 3 ? 'no_wins' : 'refunded'
        console.log(`    🔄 Already ${dbStatus} on-chain — syncing DB status cleanly`)
        const patch = {
          status: dbStatus,
          yes_pool: parseFloat(formatUnits(onChainPred.yesPool, 6)),
          no_pool: parseFloat(formatUnits(onChainPred.noPool, 6)),
          ...(sNum >= 2 ? {
            winner: sNum === 2 ? 'YES' : sNum === 3 ? 'NO' : null,
            settled_at: new Date().toISOString(),
          } : {}),
        }
        await supabase.from('predictions_display').update(patch).eq('id', pred.id).eq('status', 'open')
        await supabase.from('x_monitor_logs').insert({
          prediction_id:  pred.id,
          handle:         'arc-mainnet',
          condition_type: condition,
          current_value:  `Already ${dbStatus} on-chain`,
          threshold:      String(monitor.threshold ?? ''),
          triggered:      false,
          action_taken:   `Synced status (${dbStatus}) from chain — skipped lockBetting`,
          checked_at:     new Date().toISOString(),
        })
        continue
      }
    } catch (e) {
      console.warn(`    ⚠️  On-chain status pre-check skipped: ${e?.message ?? e}`)
    }

    // Deadline check — skip predictions whose deadline has already passed
    if (pred.deadline) {
      const deadlineTs = new Date(pred.deadline).getTime()
      if (!isNaN(deadlineTs) && Date.now() > deadlineTs) {
        console.log('    ⏰ Deadline passed — bet is auto-locked, skipping resolver check')
        // Sync Supabase status to 'locked' so it no longer shows as 'open' on next run
        const { error: dlLockErr } = await supabase
          .from('predictions_display')
          .update({ status: 'locked' })
          .eq('id', pred.id)
          .eq('status', 'open') // only update if still open (safe no-op otherwise)
        if (dlLockErr) console.warn(`    ⚠️  Failed to update status to locked in DB: ${dlLockErr.message}`)
        await supabase.from('x_monitor_logs').insert({
          prediction_id:  pred.id,
          handle:         'arc-mainnet',
          condition_type: condition,
          current_value:  'Deadline passed — bet auto-locked',
          threshold:      String(monitor.threshold ?? ''),
          triggered:      false,
          action_taken:   'Deadline passed — status set to locked in DB',
          checked_at:     new Date().toISOString(),
        })
        continue
      }
    }

    // Rate limit: 1s between Blockscout calls
    await new Promise(r => setTimeout(r, 1000))

    const result = await checkEcoCondition(monitor).catch(e => ({ error: e.message }))

    if (result.error) {
      console.log(`    ⚠️  Error: ${result.error}`)
      await supabase.from('x_monitor_logs').insert({
        prediction_id:  pred.id,
        handle:         'arc-mainnet',
        condition_type: condition,
        current_value:  'Error',
        threshold:      String(monitor.threshold ?? ''),
        triggered:      false,
        action_taken:   null,
        error:          result.error,
        checked_at:     new Date().toISOString(),
      })
      continue
    }

    // ── Professional status display ──────────────────────────────────────────
    const target  = monitor.threshold ? Number(monitor.threshold) : null
    const tgtFmt  = target && Number.isFinite(target) ? target.toLocaleString('en-US') : '—'
    const curNum  = Number((result.currentValue || '0').replace(/[^0-9.]/g, ''))
    const pct     = target ? Math.min(100, Math.round((curNum / target) * 100)) : null

    console.log(`    Current:  ${result.currentValue}`)
    console.log(`    Target:   ${tgtFmt}`)
    if (pct !== null) console.log(`    Progress: ${pct}%`)
    console.log(`    Status:   ${result.triggered ? '🔒 TRIGGERED' : '👀 monitoring'}`)

    // Persist updated eco_monitor state (last_value, last_checked_at)
    if (result.updatedMonitor && JSON.stringify(result.updatedMonitor) !== JSON.stringify(monitor)) {
      const { error: updateErr } = await supabase
        .from('predictions_display')
        .update({ eco_monitor: result.updatedMonitor })
        .eq('id', pred.id)
      if (updateErr) console.warn(`    ⚠️  Failed to update eco_monitor state: ${updateErr.message}`)
    }

    // Always log the check result — but mark triggered=false here (before on-chain lock attempt)
    // A second log with triggered=true is written only after lockBetting confirms on-chain.
    await supabase.from('x_monitor_logs').insert({
      prediction_id:  pred.id,
      handle:         'arc-mainnet',
      condition_type: condition,
      current_value:  result.currentValue,
      threshold:      String(monitor.threshold ?? ''),
      triggered:      false,
      action_taken:   result.triggered ? 'Condition met — attempting on-chain lock' : null,
      raw_data:       result.rawData ?? null,
      checked_at:     new Date().toISOString(),
    })

    if (result.triggered) {
      try {
        console.log(`    🔒 Locking prediction #${pred.id} on Arc Testnet...`)
        const maxFeePerGas = await getMaxFeePerGas()
        const txHash = await walletClient.writeContract({
          address:         BETTING_POOL,
          abi:             LOCK_ABI,
          functionName:    'lockBetting',
          args:            [BigInt(pred.id)],
          maxFeePerGas,
        })
        console.log(`    ⏳ Waiting for lock tx: ${txHash}`)

        const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 120_000 })

        if (receipt.status === 'success') {
          console.log(`    ✅ Locked! Block: ${receipt.blockNumber} Tx: ${txHash}`)
          console.log(`       ${EXPLORER_URL}/tx/${txHash}`)

          const { error: lockDbErr } = await supabase
            .from('predictions_display')
            .update({ status: 'locked' })
            .eq('id', pred.id)
          if (lockDbErr) {
            console.error(`    ❌ On-chain lock succeeded but DB update failed: ${lockDbErr.message}`)
            console.error(`       Manual fix needed: set predictions_display id=${pred.id} status='locked'`)
          }

          await supabase.from('x_monitor_logs').insert({
            prediction_id:  pred.id,
            handle:         'arc-mainnet',
            condition_type: condition,
            current_value:  result.currentValue,
            threshold:      String(monitor.threshold ?? ''),
            triggered:      true,
            action_taken:   `Locked on-chain — tx: ${txHash}`,
            raw_data: {
              ...(result.rawData && typeof result.rawData === 'object' ? result.rawData : {}),
              tx_hash: txHash,
              proof_url: condition === 'total_blocks'
                ? `${MAINNET_EXPLORER_URL}/blocks`
                : condition === 'verified_contracts'
                  ? `${MAINNET_EXPLORER_URL}/verified-contracts`
                  : MAINNET_EXPLORER_URL,
              proof_label: 'Arc Mainnet Explorer',
            },
            checked_at:     new Date().toISOString(),
          })
        } else {
          console.error(`    ❌ Lock tx reverted: ${txHash}`)
          await supabase.from('x_monitor_logs').insert({
            prediction_id:  pred.id,
            handle:         'arc-mainnet',
            condition_type: condition,
            current_value:  result.currentValue,
            triggered:      false,
            action_taken:   null,
            error:          `Lock tx reverted: ${txHash}`,
            checked_at:     new Date().toISOString(),
          })
        }
      } catch (e) {
        const errMsg = e?.shortMessage ?? e?.message ?? 'Unknown error'
        console.error(`    ❌ Lock failed: ${errMsg}`)
        await supabase.from('x_monitor_logs').insert({
          prediction_id:  pred.id,
          handle:         'arc-mainnet',
          condition_type: condition,
          current_value:  result.currentValue,
          triggered:      false,
          action_taken:   null,
          error:          `Lock tx failed: ${errMsg}`,
          checked_at:     new Date().toISOString(),
        })
      }
    }

    console.log()
  }

  console.log('════════════════════════════════════════')
  console.log(` Done: ${new Date().toISOString()}`)
  console.log('════════════════════════════════════════')
}

run().catch(e => {
  console.error('Fatal error:', e)
  process.exit(1)
})

