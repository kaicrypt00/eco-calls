/**
 * Eco Calls — Eco Agent Autonomous Betting Agent
 * Runs daily at 8:00 AM UTC via GitHub Actions (workflow: agent-bet.yml).
 * Places 1 bet of 10 USDC per run on the open market with the earliest deadline.
 * Uses OpenRouter free models for strict YES/NO decision with fallback resilience.
 *
 * Gas strategy (Arc Testnet): maxFeePerGas = max(baseFee × 2, 20 Gwei)
 * Arc is EIP-1559 compatible; fees change with network load — never hardcode.
 */

import { createWalletClient, createPublicClient, fallback, http, parseUnits, formatUnits, defineChain } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { createClient } from '@supabase/supabase-js'

// ─── ARC TESTNET CONFIG ───────────────────────────────────────────────────────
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

const USDC_ADDRESS  = '0x3600000000000000000000000000000000000000'
const BET_AMOUNT_USDC = '10'    // 10 USDC per bet
const BETS_PER_RUN  = 1
const MIN_GAS_GWEI  = 20n       // Arc minimum gas (Gwei)

// ─── ENVIRONMENT ──────────────────────────────────────────────────────────────
const RAW_KEY            = process.env.AGENT_WALLET_KEY || process.env.AGENT_PRIVATE_KEY
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY
const SUPABASE_URL       = process.env.SUPABASE_URL || 'https://zxmfdvzkmeybujoowzgh.supabase.co'
const SUPABASE_SECRET    = process.env.SUPABASE_SECRET_KEY
// BettingPool contract address (Arc Testnet)
const BETTING_POOL       = process.env.BETTING_POOL_ADDRESS || '0x31E01cA9d1aFeb72544e45bee63130D22513a94F'

// Side constants: 1 = YES, 2 = NO (matches BettingPool contract)
const SIDE = { YES: 1, NO: 2 }

const ERC20_ABI = [
  { name: 'balanceOf', type: 'function', stateMutability: 'view',    inputs: [{ name: 'account', type: 'address' }],                                      outputs: [{ name: '', type: 'uint256' }] },
  { name: 'allowance', type: 'function', stateMutability: 'view',    inputs: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }],  outputs: [{ name: '', type: 'uint256' }] },
  { name: 'approve',   type: 'function', stateMutability: 'nonpayable', inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ name: '', type: 'bool' }] },
]

const BETTING_POOL_ABI = [
  { name: 'placeBet',      type: 'function', stateMutability: 'nonpayable', inputs: [{ name: 'id', type: 'uint256' }, { name: 'side', type: 'uint8' }, { name: 'amount', type: 'uint256' }], outputs: [] },
  { name: 'isBettingLocked', type: 'function', stateMutability: 'view',    inputs: [{ name: 'id', type: 'uint256' }], outputs: [{ name: '', type: 'bool' }] },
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
  // getUserBet — used to verify on-chain whether agent already placed a bet on a market
  // Returns (side: uint8, amount: uint256, claimed: bool). side > 0 means already bet.
  { name: 'getUserBet',    type: 'function', stateMutability: 'view',       inputs: [{ name: 'id', type: 'uint256' }, { name: 'user', type: 'address' }], outputs: [{ name: 'side', type: 'uint8' }, { name: 'amount', type: 'uint256' }, { name: 'claimed', type: 'bool' }] },
]

// ─── GAS HELPER (Arc Testnet: EIP-1559, fees fluctuate) ──────────────────────
// Strategy: maxFeePerGas = max(baseFee × 2, 20 Gwei)
// Never pass a fixed gas limit — let viem auto-estimate per transaction.
async function getMaxFeePerGas(publicClient) {
  try {
    const fee  = await publicClient.estimateFeesPerGas()
    const base = fee.maxFeePerGas ?? (MIN_GAS_GWEI * 10n ** 9n)
    const min  = MIN_GAS_GWEI * 10n ** 9n
    return base < min ? min : base * 2n
  } catch {
    return MIN_GAS_GWEI * 10n ** 9n
  }
}

// ─── AI DECISION ENGINE (OpenRouter Free Models) ──────────────────────────────
async function getAIDecision(market) {
  const yesPool = parseFloat(market.yes_pool || 0)
  const noPool  = parseFloat(market.no_pool  || 0)
  const total   = yesPool + noPool
  const yesPct  = total > 0 ? ((yesPool / total) * 100).toFixed(1) : '50.0'
  const noPct   = total > 0 ? ((noPool  / total) * 100).toFixed(1) : '50.0'

  const deadline = market.no_deadline
    ? 'No deadline'
    : new Date(market.deadline).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

  const prompt =
    `You are Eco Agent, an autonomous AI prediction market trader on Eco Calls.\n` +
    `Analyze this prediction market:\n\n` +
    `Market: "${market.title}"\n` +
    `Description: "${market.description || 'No description provided.'}"\n` +
    `Current pool odds: ${yesPct}% YES (${yesPool} USDC), ${noPct}% NO (${noPool} USDC)\n` +
    `Deadline: ${deadline}\n\n` +
    `Evaluate market probability and odds.\n` +
    `Respond with strictly one word: YES or NO`

  // OpenRouter free models — auto-router picks an active free model with explicit fallbacks.
  const FREE_MODELS = [
    'openrouter/auto',                          // OpenRouter auto-router: always picks a live free model
    'google/gemma-4-31b-it:free',               // Google Gemma 4 31B — instruction tuned
    'qwen/qwen3.8-27b:free',                    // Qwen 3.8 27B — strong reasoning
    'nvidia/nemotron-3-ultra-550b-a55b:free',   // NVIDIA Nemotron Ultra — 1M context
    'google/gemma-2-9b-it:free',                // Google Gemma 2 9B — reliable fallback
    'meta-llama/llama-3.2-3b-instruct:free',    // Llama 3.2 3B — lightweight fallback
  ]

  if (OPENROUTER_API_KEY) {
    for (const model of FREE_MODELS) {
      try {
        const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://www.eco-calls.xyz/',
            'X-Title': 'Eco Agent',
          },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: prompt }],
            max_tokens: 10,
            temperature: 0.2,
          }),
          signal: AbortSignal.timeout(20_000),
        })

        if (res.ok) {
          const data = await res.json()
          const raw  = (data.choices?.[0]?.message?.content || '').trim().toUpperCase()
          const match = raw.match(/^\W*(YES|NO)\b/)
          if (match?.[1] === 'YES') { console.log(`🤖 AI decision from [${model}]: YES`); return 'YES' }
          if (match?.[1] === 'NO')  { console.log(`🤖 AI decision from [${model}]: NO`);  return 'NO'  }
          console.warn(`⚠️ Model [${model}] returned "${raw}". Trying next fallback...`)
        } else {
          const errText = await res.text().catch(() => '')
          console.warn(`⚠️ OpenRouter notice for [${model}] (${res.status}): ${errText.slice(0, 100)}. Trying fallback...`)
        }
      } catch (e) {
        console.warn(`⚠️ Fetch failed for [${model}]: ${e.message}`)
      }
    }
  }

  // Heuristic fallback: bet where crowd is leaning, or YES when even
  console.log('📊 AI endpoints exhausted or API key not present. Using heuristic fallback.')
  const yp = parseFloat(market.yes_pool || 0)
  const np = parseFloat(market.no_pool  || 0)
  if (yp > np * 1.3) return 'YES'
  if (np > yp * 1.3) return 'NO'
  return yp <= np ? 'YES' : 'NO'
}

// ─── MAIN RUN ─────────────────────────────────────────────────────────────────
async function main() {
  console.log('\n🤖 Eco Agent — Daily Bet Run')
  console.log(`   BettingPool: ${BETTING_POOL}`)

  if (!RAW_KEY) {
    console.error('❌ AGENT_WALLET_KEY (or AGENT_PRIVATE_KEY) not set in environment.')
    process.exit(1)
  }
  if (!SUPABASE_SECRET) {
    console.error('❌ SUPABASE_SECRET_KEY not set in environment.')
    process.exit(1)
  }
  if (!BETTING_POOL) {
    console.error('❌ BETTING_POOL_ADDRESS not set in environment.')
    process.exit(1)
  }

  const cleanKey    = RAW_KEY.trim().startsWith('0x') ? RAW_KEY.trim() : `0x${RAW_KEY.trim()}`
  const account     = privateKeyToAccount(cleanKey)
  const transport   = fallback([http(RPC_URL), http(RPC_FALLBACK_URL)])
  const publicClient  = createPublicClient({ chain: arc, transport })
  const walletClient  = createWalletClient({ account, chain: arc, transport })
  const supabase    = createClient(SUPABASE_URL, SUPABASE_SECRET, { auth: { persistSession: false } })

  console.log(`   Wallet: ${account.address}`)
  console.log(`   Bet size: ${BET_AMOUNT_USDC} USDC\n`)

  // 1. Check USDC Balance
  const rawBalance = await publicClient.readContract({
    address: USDC_ADDRESS, abi: ERC20_ABI,
    functionName: 'balanceOf', args: [account.address],
  })
  const balance     = parseFloat(formatUnits(rawBalance, 6))
  const minRequired = parseFloat(BET_AMOUNT_USDC) * BETS_PER_RUN + 0.005 // +0.005 USDC Arc native gas buffer
  console.log(`💰 USDC Balance: ${balance.toFixed(4)} (Need at least ${minRequired.toFixed(3)} USDC incl. gas)`)

  if (balance < minRequired) {
    console.error(`❌ Insufficient USDC balance (${balance.toFixed(4)} < ${minRequired.toFixed(3)}). Top up wallet ${account.address} on Arc Testnet.`)
    process.exit(1)  // exit(1) so GitHub Actions flags it as FAILED — sends email notification
  }

  // 2. Fetch Open Markets from Supabase
  const { data: markets, error: mError } = await supabase
    .from('predictions_display')
    .select('id, title, description, status, yes_pool, no_pool, deadline, no_deadline')
    .eq('status', 'open')
    .order('deadline', { ascending: true })
    .limit(30)

  if (mError) {
    console.error(`❌ Supabase error loading markets: ${mError.message}`)
    process.exit(1)
  }

  if (!markets || markets.length === 0) {
    console.log('✓ No open markets found. Exiting.')
    process.exit(0)
  }

  console.log(`📋 Open markets in Supabase: ${markets.length}`)

  // 3. Filter out markets already bet on
  //    DUAL CHECK: Supabase bets table AND on-chain getUserBet
  //    The on-chain check is the source of truth — prevents TX reverts if
  //    Supabase bets table is out of sync with on-chain state.
  const { data: existingBets } = await supabase
    .from('bets')
    .select('prediction_id')
    .eq('wallet_address', account.address.toLowerCase())

  const supabaseBettedIds = new Set((existingBets || []).map(b => String(b.prediction_id)))
  console.log(`   Already bet (Supabase): ${supabaseBettedIds.size} market(s) → [${[...supabaseBettedIds].join(', ') || 'none'}]`)

  const now = Date.now()
  const eligible = []

  for (const m of markets) {
    // Skip if recorded in Supabase bets
    if (supabaseBettedIds.has(String(m.id))) {
      console.log(`   ⏭  Market #${m.id} — skipped (already in Supabase bets)`)
      continue
    }

    // Skip if deadline already passed
    if (!m.no_deadline && m.deadline) {
      const dl = new Date(m.deadline).getTime()
      if (now >= dl) {
        console.log(`   ⏭  Market #${m.id} — skipped (deadline passed)`)
        continue
      }
    }

    // On-chain check 1: isBettingLocked
    try {
      const locked = await publicClient.readContract({
        address: BETTING_POOL, abi: BETTING_POOL_ABI,
        functionName: 'isBettingLocked', args: [BigInt(m.id)],
      })
      if (locked) {
        console.log(`   ⏭  Market #${m.id} — skipped (betting locked on-chain)`)
        continue
      }
    } catch {
      // If view call fails, still try — the write will revert if truly locked
    }

    // On-chain check 2: getUserBet — catches bets placed on-chain but missing from Supabase
    try {
      const [betSide, betAmtRaw] = await publicClient.readContract({
        address: BETTING_POOL, abi: BETTING_POOL_ABI,
        functionName: 'getUserBet', args: [BigInt(m.id), account.address],
      })
      if (Number(betSide) > 0 && betAmtRaw > 0n) {
        console.log(`   ⏭  Market #${m.id} — skipped (bet exists on-chain, side=${betSide}, Supabase was out of sync)`)
        // Backfill Supabase safely via idempotent upsert using authoritative on-chain stake
        const { error: backfillErr } = await supabase.from('bets').upsert({
          prediction_id:  m.id,
          wallet_address: account.address.toLowerCase(),
          side:           Number(betSide) === 1 ? 'YES' : 'NO',
          amount:         parseFloat(formatUnits(betAmtRaw, 6)),
          result:         'pending',
          payout:         0,
          tx_hash:        'backfilled-from-chain',
        }, { onConflict: 'prediction_id,wallet_address', ignoreDuplicates: true })
        if (backfillErr) console.warn(`   ⚠️ Backfill upsert failed: ${backfillErr.message}`)
        else             console.log(`   ✅ Backfilled Market #${m.id} bet into Supabase`)
        continue
      }
    } catch (e) {
      // Proceed if getUserBet read encounters a transient RPC error
      console.warn(`   ⚠️ getUserBet check failed for market #${m.id}: ${e.message}`)
    }

    eligible.push(m)
    console.log(`   ✅ Market #${m.id} — eligible`)
  }

  console.log(`\n📊 Eligible new markets: ${eligible.length}`)
  if (eligible.length === 0) {
    console.log('✓ All open markets already called by Eco Agent. Done.')
    process.exit(0)
  }

  // 4. Select earliest deadline market
  const targetMarket = eligible[0]
  console.log(`\n🎯 Target Market #${targetMarket.id}: "${targetMarket.title}"`)

  // 5. Get AI Decision
  const decision = await getAIDecision(targetMarket)
  const sideNum  = decision === 'YES' ? SIDE.YES : SIDE.NO
  console.log(`🤖 Eco Agent Decision: ${decision}`)

  // 6. Ensure USDC Spend Allowance
  const rawBet    = parseUnits(BET_AMOUNT_USDC, 6)
  const allowance = await publicClient.readContract({
    address: USDC_ADDRESS, abi: ERC20_ABI,
    functionName: 'allowance', args: [account.address, BETTING_POOL],
  })

  if (allowance < rawBet) {
    console.log('📝 Approving USDC spend for BettingPool...')
    const maxFeePerGas = await getMaxFeePerGas(publicClient)
    const MAX_UINT256  = 2n ** 256n - 1n
    const approveTx = await walletClient.writeContract({
      address: USDC_ADDRESS, abi: ERC20_ABI,
      functionName: 'approve', args: [BETTING_POOL, MAX_UINT256],
      maxFeePerGas,
    })
    const approveReceipt = await publicClient.waitForTransactionReceipt({ hash: approveTx })
    if (approveReceipt.status === 'reverted') {
      throw new Error(`USDC approval reverted on-chain (${approveTx})`)
    }
    console.log(`✓ Approved. Tx: ${approveTx}`)
  } else {
    console.log(`✓ USDC allowance sufficient (${formatUnits(allowance, 6)} USDC approved)`)
  }

  // 7. Execute Bet On-Chain
  //    Arc gas: maxFeePerGas = max(baseFee × 2, 20 Gwei) — dynamically computed.
  //    No hardcoded gas limit — viem auto-estimates per transaction.
  console.log(`💸 Placing ${BET_AMOUNT_USDC} USDC on ${decision} for Market #${targetMarket.id}...`)
  const maxFeePerGas = await getMaxFeePerGas(publicClient)
  console.log(`   maxFeePerGas: ${formatUnits(maxFeePerGas, 9)} Gwei`)

  const txHash = await walletClient.writeContract({
    address: BETTING_POOL, abi: BETTING_POOL_ABI,
    functionName: 'placeBet', args: [BigInt(targetMarket.id), sideNum, rawBet],
    maxFeePerGas,
  })

  console.log(`   Tx submitted: ${txHash}`)
  console.log(`   Waiting for confirmation...`)
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash })

  if (receipt.status === 'reverted') {
    throw new Error(`Bet transaction reverted on-chain. Tx: ${txHash}\n   Explorer: ${EXPLORER_URL}/tx/${txHash}`)
  }

  console.log(`✅ Bet confirmed! Block: ${receipt.blockNumber}`)
  console.log(`   Explorer: ${EXPLORER_URL}/tx/${txHash}`)

  // 8. Record in Supabase — all three tables
  const wallet     = account.address.toLowerCase()
  const betAmtNum  = parseFloat(BET_AMOUNT_USDC)
  const timestamp  = new Date().toISOString()

  // 8a. Upsert into bets table — FATAL on error (idempotent on prediction_id + wallet_address)
  const { error: betError } = await supabase.from('bets').upsert({
    prediction_id:  targetMarket.id,
    wallet_address: wallet,
    side:           decision,
    amount:         betAmtNum,
    result:         'pending',
    payout:         0,
    tx_hash:        txHash,
    created_at:     timestamp,
  }, { onConflict: 'prediction_id,wallet_address' })
  if (betError) {
    // Bet is already on-chain — throw so the error is visible in GitHub Actions logs
    throw new Error(`❌ bets table upsert FAILED after confirmed on-chain tx ${txHash}: ${betError.message} (code: ${betError.code})`)
  }
  console.log('✅ Recorded in bets table')

  // 8b. Recompute leaderboard deterministically from bets rows (consistent with eco-sync)
  const { data: betRows, error: lbReadErr } = await supabase
    .from('bets')
    .select('amount, result, payout')
    .eq('wallet_address', wallet)

  if (lbReadErr) {
    console.warn(`⚠️ Leaderboard recompute read error: ${lbReadErr.message}`)
  } else {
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
    const settled = wins + losses
    const winRate = settled > 0 ? Number(((wins / settled) * 100).toFixed(2)) : 0

    const { error: lbErr } = await supabase.from('leaderboard').upsert({
      wallet_address: wallet,
      name:           'Eco Agent',
      pfp_url:        '/agent-avatar.svg',
      total_calls:    totalCalls,
      wins,
      losses,
      win_rate:       winRate,
      total_pnl:      Number(totalPnl.toFixed(6)),
      total_volume:   Number(totalVolume.toFixed(6)),
      is_agent:       true,
      updated_at:     timestamp,
    }, { onConflict: 'wallet_address' })
    if (lbErr) console.warn(`⚠️ Leaderboard upsert error: ${lbErr.message}`)
    else        console.log('✅ Leaderboard recomputed & updated')
  }

  // 8c. Update predictions_display pool directly from authoritative on-chain pools
  let updatePayload = decision === 'YES'
    ? { yes_pool: parseFloat(targetMarket.yes_pool || 0) + betAmtNum }
    : { no_pool:  parseFloat(targetMarket.no_pool  || 0) + betAmtNum }
  try {
    const onChainPred = await publicClient.readContract({
      address: BETTING_POOL, abi: BETTING_POOL_ABI,
      functionName: 'getPrediction', args: [BigInt(targetMarket.id)],
    })
    updatePayload = {
      yes_pool: parseFloat(formatUnits(onChainPred.yesPool, 6)),
      no_pool:  parseFloat(formatUnits(onChainPred.noPool, 6)),
    }
  } catch (e) {
    console.warn(`⚠️ On-chain pool read fallback used: ${e.message}`)
  }

  const { error: poolErr } = await supabase
    .from('predictions_display').update(updatePayload).eq('id', targetMarket.id)
  if (poolErr) console.warn(`⚠️ Pool update error: ${poolErr.message}`)
  else         console.log('✅ Pool synced in predictions_display')

  // 8d. wallet_transactions — best-effort, never fatal
  try {
    await supabase.from('wallet_transactions').insert({
      wallet_address: wallet,
      type:           'bet',
      label:          `Called ${BET_AMOUNT_USDC} USDC ${decision} — "${targetMarket.title.slice(0, 40)}..."`,
      amount:         betAmtNum,
      tx_hash:        txHash,
      created_at:     timestamp,
    })
  } catch (e) {
    console.warn(`⚠️ wallet_transactions insert skipped: ${e.message}`)
  }

  console.log('\n📊 All Supabase records written.')
  console.log('🏁 Eco Agent run complete!')
}

main().catch(err => {
  console.error('\n💥 Fatal agent error:', err.message)
  process.exit(1)
})
