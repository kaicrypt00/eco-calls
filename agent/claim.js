// agent/claim.js
// Eco Agent — Claim Script
// Triggered by GitHub Actions at 8:00 PM UTC daily (workflow: agent-claim.yml)
// or manually from GitHub Actions tab.
// Scans pending bets for Eco Agent. For each settled market:
//   WIN    → claimWinnings on-chain, update bets to 'won', update leaderboard & wallet_transactions
//   LOSS   → update bets to 'lost', update leaderboard (no on-chain tx needed)
//   REFUND → claimRefund on-chain, update bets to 'refunded' & wallet_transactions

import { createPublicClient, createWalletClient, fallback, http, formatUnits, defineChain } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { createClient } from '@supabase/supabase-js'

// ─── ENVIRONMENT ──────────────────────────────────────────────────────────────
const RAW_KEY = process.env.AGENT_WALLET_KEY || process.env.AGENT_PRIVATE_KEY
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://zxmfdvzkmeybujoowzgh.supabase.co'
const SUPABASE_SECRET = process.env.SUPABASE_SECRET_KEY
const RPC_URL = process.env.ARC_RPC_URL || 'https://arc-testnet-rpc.publicnode.com'
const RPC_FALLBACK_URL = 'https://rpc.testnet.arc.io'
const EXPLORER_URL = 'https://testnet.arcscan.app'
const BETTING_POOL_ADDRESS = process.env.BETTING_POOL_ADDRESS || '0x31E01cA9d1aFeb72544e45bee63130D22513a94F'
const MIN_GAS_GWEI = 20n

// Arc Testnet
const arc = defineChain({
  id: 5042002,
  name: 'Arc Testnet',
  nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL, RPC_FALLBACK_URL] } },
  blockExplorers: { default: { name: 'Arc Testnet Explorer', url: EXPLORER_URL } },
  testnet: true,
})

const BETTING_POOL_ABI = [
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
  {
    name: 'getUserBet', type: 'function', stateMutability: 'view',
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
    name: 'getClaimableAmount', type: 'function', stateMutability: 'view',
    inputs: [
      { name: 'id', type: 'uint256' },
      { name: 'user', type: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    name: 'claimWinnings', type: 'function', stateMutability: 'nonpayable',
    inputs: [{ name: 'id', type: 'uint256' }],
    outputs: [],
  },
  {
    name: 'claimRefund', type: 'function', stateMutability: 'nonpayable',
    inputs: [{ name: 'id', type: 'uint256' }],
    outputs: [],
  },
]

async function getMaxFeePerGas(publicClient) {
  try {
    const fee = await publicClient.estimateFeesPerGas()
    const base = fee.maxFeePerGas ?? MIN_GAS_GWEI * 10n ** 9n
    const min = MIN_GAS_GWEI * 10n ** 9n
    return base < min ? min : base * 2n
  } catch {
    return MIN_GAS_GWEI * 10n ** 9n
  }
}

if (!RAW_KEY || !SUPABASE_SECRET || !BETTING_POOL_ADDRESS) {
  console.error('❌ Missing required secrets: AGENT_WALLET_KEY, SUPABASE_SECRET_KEY, BETTING_POOL_ADDRESS')
  process.exit(1)
}

const cleanKey = RAW_KEY.trim().startsWith('0x') ? RAW_KEY.trim() : `0x${RAW_KEY.trim()}`
const account = privateKeyToAccount(cleanKey)
const transport = fallback([http(RPC_URL), http(RPC_FALLBACK_URL)])
const publicClient = createPublicClient({ chain: arc, transport })
const walletClient = createWalletClient({ account, chain: arc, transport })
const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET, { auth: { persistSession: false } })

console.log('\n🤖 Eco Agent — Claim Run')
console.log(`   Wallet: ${account.address}\n`)

async function main() {
  const wallet = account.address.toLowerCase()

  const { data: pending, error } = await supabase
    .from('bets')
    .select('prediction_id, side, amount, result')
    .eq('wallet_address', wallet)
    .eq('result', 'pending')

  if (error) {
    console.error('❌ Supabase error fetching pending bets:', error.message)
    return
  }

  if (!pending?.length) {
    console.log('✓ No pending bets. Nothing to claim.')
    return
  }

  console.log(`📋 Checking ${pending.length} pending bet(s)...\n`)

  for (const bet of pending) {
    try {
      await checkAndClaim(bet, wallet)
      await new Promise(r => setTimeout(r, 1500))
    } catch (err) {
      console.error(`❌ Error on market #${bet.prediction_id}: ${err.message}`)
    }
  }

  console.log('\n🏁 Claim run complete.')
}

async function checkAndClaim(bet, wallet) {
  const { data: market } = await supabase
    .from('predictions_display')
    .select('status, title')
    .eq('id', bet.prediction_id)
    .single()

  if (!market) {
    console.log(`⚠️ Market #${bet.prediction_id} not found in DB. Skipping.`)
    return
  }

  let effectiveStatus = market.status
  const id = BigInt(bet.prediction_id)

  // Always check on-chain status if DB still shows 'open' or 'locked' (catches settled markets ahead of DB sync)
  if (!['yes_wins', 'no_wins', 'refunded'].includes(effectiveStatus)) {
    try {
      const onChainPred = await publicClient.readContract({
        address: BETTING_POOL_ADDRESS,
        abi: BETTING_POOL_ABI,
        functionName: 'getPrediction',
        args: [id],
      })
      const sNum = Number(onChainPred.status)
      if (sNum === 2 || sNum === 3 || sNum === 4) {
        effectiveStatus = sNum === 2 ? 'yes_wins' : sNum === 3 ? 'no_wins' : 'refunded'
        await supabase.from('predictions_display').update({
          status: effectiveStatus,
          winner: sNum === 2 ? 'YES' : sNum === 3 ? 'NO' : null,
          yes_pool: parseFloat(formatUnits(onChainPred.yesPool, 6)),
          no_pool: parseFloat(formatUnits(onChainPred.noPool, 6)),
          settled_at: new Date().toISOString(),
        }).eq('id', bet.prediction_id)
        console.log(`🔄 Synced on-chain settlement (${effectiveStatus}) for market #${bet.prediction_id}`)
      }
    } catch (err) {
      console.warn(`⚠️ Could not read on-chain prediction #${bet.prediction_id}: ${err.message}`)
    }
  }

  const isSettled = ['yes_wins', 'no_wins'].includes(effectiveStatus)
  const isRefunded = effectiveStatus === 'refunded'

  if (!isSettled && !isRefunded) {
    console.log(`⏳ Market #${bet.prediction_id} ("${market.title.slice(0, 35)}..."): status=${effectiveStatus} — not yet settled.`)
    return
  }

  let onChainSide = 0
  let onChainAmount = 0n
  let alreadyClaimed = false

  try {
    const res = await publicClient.readContract({
      address: BETTING_POOL_ADDRESS,
      abi: BETTING_POOL_ABI,
      functionName: 'getUserBet',
      args: [id, account.address],
    })
    onChainSide = Number(res[0])
    onChainAmount = res[1]
    alreadyClaimed = Boolean(res[2])
  } catch (err) {
    console.warn(`⚠️ Could not read on-chain bet for market #${bet.prediction_id}: ${err.message}`)
    return
  }

  if (onChainSide === 0) {
    console.log(`⚠️ No on-chain bet found for market #${bet.prediction_id}. Skipping.`)
    return
  }

  const betAmt = parseFloat(formatUnits(onChainAmount, 6))

  if (alreadyClaimed) {
    let healedPayout = betAmt
    if (!isRefunded) {
      try {
        const predData = await publicClient.readContract({
          address: BETTING_POOL_ADDRESS,
          abi: BETTING_POOL_ABI,
          functionName: 'getPrediction',
          args: [id],
        })
        const winningPoolRaw = Number(predData.status) === 2 ? predData.yesPool : predData.noPool
        const totalPoolRaw = predData.yesPool + predData.noPool
        if (winningPoolRaw > 0n) {
          const gross = (onChainAmount * totalPoolRaw) / winningPoolRaw
          const profit = gross > onChainAmount ? gross - onChainAmount : 0n
          const fee = (profit * 300n) / 10_000n
          healedPayout = parseFloat(formatUnits(gross - fee, 6))
        } else {
          healedPayout = 0
        }
      } catch (err) {
        console.warn(`⚠️ Could not recompute payout for already-claimed market #${bet.prediction_id}: ${err.message}`)
        return
      }
    }
    const { error: healErr } = await supabase.from('bets')
      .update({
        result: isRefunded ? 'refunded' : 'won',
        payout: healedPayout,
      })
      .eq('prediction_id', bet.prediction_id)
      .eq('wallet_address', wallet)
    if (!healErr) await recomputeLeaderboard(wallet)
    console.log(`✓ "${market.title.slice(0, 35)}...": already claimed on-chain (payout=${healedPayout} USDC)`)
    return
  }

  const maxFeePerGas = await getMaxFeePerGas(publicClient)

  // ── REFUND ─────────────────────────────────────────────────────────────
  if (isRefunded) {
    console.log(`↩️ "${market.title.slice(0, 35)}...": claiming refund...`)
    const txHash = await walletClient.writeContract({
      address: BETTING_POOL_ADDRESS,
      abi: BETTING_POOL_ABI,
      functionName: 'claimRefund',
      args: [id],
      maxFeePerGas,
    })
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash })
    if (receipt.status === 'reverted') {
      throw new Error(`Refund claim reverted on-chain (${txHash})`)
    }
    const refundAmt = betAmt
    await supabase.from('bets')
      .update({ result: 'refunded', payout: refundAmt })
      .eq('prediction_id', bet.prediction_id)
      .eq('wallet_address', wallet)

    await recomputeLeaderboard(wallet)

    try {
      const { error: txErr } = await supabase.from('wallet_transactions').insert({
        wallet_address: wallet,
        type: 'refund',
        label: `Claimed refund — ${market.title.slice(0, 40)}`,
        amount: refundAmt,
        tx_hash: txHash,
        created_at: new Date().toISOString(),
      })
      if (txErr) console.warn(`⚠️ wallet_transactions insert skipped: ${txErr.message}`)
    } catch (e) {
      console.warn(`⚠️ wallet_transactions insert skipped: ${e.message}`)
    }

    console.log(`✅ Refund claimed! Tx: ${txHash}`)
    return
  }

  // ── WIN OR LOSS ────────────────────────────────────────────────────────
  const winningSide = effectiveStatus === 'yes_wins' ? 1 : 2
  const agentWon = onChainSide === winningSide

  if (!agentWon) {
    await supabase.from('bets')
      .update({ result: 'lost', payout: 0 })
      .eq('prediction_id', bet.prediction_id)
      .eq('wallet_address', wallet)
    await recomputeLeaderboard(wallet)
    console.log(`📉 "${market.title.slice(0, 35)}...": LOST — ${betAmt} USDC`)
    return
  }

  // Claimable winnings
  const claimable = await publicClient.readContract({
    address: BETTING_POOL_ADDRESS,
    abi: BETTING_POOL_ABI,
    functionName: 'getClaimableAmount',
    args: [id, account.address],
  })

  if (claimable === 0n) {
    console.log(`⚠️ "${market.title.slice(0, 35)}...": won but 0 claimable.`)
    return
  }

  const payout = parseFloat(formatUnits(claimable, 6))
  console.log(`🏆 "${market.title.slice(0, 35)}...": WON! Claiming ${payout.toFixed(4)} USDC...`)

  const txHash = await walletClient.writeContract({
    address: BETTING_POOL_ADDRESS,
    abi: BETTING_POOL_ABI,
    functionName: 'claimWinnings',
    args: [id],
    maxFeePerGas,
  })
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash })
  if (receipt.status === 'reverted') {
    throw new Error(`Winnings claim reverted on-chain (${txHash})`)
  }
  console.log(`✅ Winnings claimed! Tx: ${txHash}`)

  await supabase.from('bets')
    .update({ result: 'won', payout })
    .eq('prediction_id', bet.prediction_id)
    .eq('wallet_address', wallet)

  await recomputeLeaderboard(wallet)

  try {
    const { error: txErr } = await supabase.from('wallet_transactions').insert({
      wallet_address: wallet,
      type: 'claim',
      label: `Claimed ${payout.toFixed(2)} USDC winnings — ${market.title.slice(0, 40)}`,
      amount: payout,
      tx_hash: txHash,
      created_at: new Date().toISOString(),
    })
    if (txErr) console.warn(`⚠️ wallet_transactions insert skipped: ${txErr.message}`)
  } catch (e) {
    console.warn(`⚠️ wallet_transactions insert skipped: ${e.message}`)
  }
}

async function recomputeLeaderboard(wallet) {
  const { data: betRows, error: betsErr } = await supabase
    .from('bets')
    .select('amount, result, payout')
    .eq('wallet_address', wallet)
  if (betsErr) return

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
  const winRate = settled > 0 ? parseFloat(((wins / settled) * 100).toFixed(2)) : 0

  await supabase.from('leaderboard').upsert({
    wallet_address: wallet,
    name: 'Eco Agent',
    pfp_url: '/agent-avatar.svg',
    total_calls: totalCalls,
    wins,
    losses,
    win_rate: winRate,
    total_volume: Number(totalVolume.toFixed(6)),
    total_pnl: Number(totalPnl.toFixed(6)),
    is_agent: true,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'wallet_address' })
}

main().catch(err => {
  console.error('\n💥 Claim fatal error:', err.message)
  process.exit(1)
})
