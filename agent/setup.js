// agent/setup.js
// Eco Agent — Setup & Identity Script
// Run ONCE via GitHub Actions (workflow: agent-setup.yml → "Run workflow" button)
// or locally with: node setup.js
// Creates Eco Agent's on-chain profile and Supabase records.
// DO NOT log the private key.

import { createPublicClient, createWalletClient, fallback, http, defineChain } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { createClient } from '@supabase/supabase-js'

// ─── ENVIRONMENT (from GitHub Secrets / env) ──────────────────────────────
const RAW_KEY = process.env.AGENT_WALLET_KEY || process.env.AGENT_PRIVATE_KEY
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://zxmfdvzkmeybujoowzgh.supabase.co'
const SUPABASE_SECRET = process.env.SUPABASE_SECRET_KEY
const BETTING_POOL_ADDRESS = process.env.BETTING_POOL_ADDRESS || '0x31E01cA9d1aFeb72544e45bee63130D22513a94F'
const PROFILE_REGISTRY_ADDRESS = process.env.PROFILE_REGISTRY_ADDRESS || '0xD7b60891729bC02F8C786Dafb479CD6152f57925'

// ─── AGENT PROFILE DETAILS ────────────────────────────────────────────────
const AGENT_NAME = 'Eco Agent'
const AGENT_BIO = 'Autonomous AI Prediction Market Trader on Eco Calls.'
const AGENT_X_USERNAME = 'ecoagent001'
const AGENT_PFP_URL = '/agent-avatar.svg'

// ─── ARC TESTNET CHAIN CONFIG ─────────────────────────────────────────────
const RPC_URL = process.env.ARC_RPC_URL || 'https://arc-testnet-rpc.publicnode.com'
const RPC_FALLBACK_URL = 'https://rpc.testnet.arc.io'
const EXPLORER_URL = 'https://testnet.arcscan.app'

const arc = defineChain({
  id: 5042002,
  name: 'Arc Testnet',
  nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL, RPC_FALLBACK_URL] } },
  blockExplorers: { default: { name: 'Arc Testnet Explorer', url: EXPLORER_URL } },
  testnet: true,
})

const USDC_ADDRESS = '0x3600000000000000000000000000000000000000'
const MIN_GAS_GWEI = 20n

// Minimal ABIs
const PROFILE_REGISTRY_ABI = [
  {
    name: 'mintProfile', type: 'function', stateMutability: 'nonpayable',
    inputs: [
      { name: '_name', type: 'string' },
      { name: '_bio', type: 'string' },
      { name: '_pfpHash', type: 'string' },
      { name: '_xUsername', type: 'string' },
    ],
    outputs: [],
  },
  {
    name: 'hasProfile', type: 'function', stateMutability: 'view',
    inputs: [{ name: 'wallet', type: 'address' }],
    outputs: [{ type: 'bool' }],
  },
]

const ERC20_ABI = [
  {
    name: 'balanceOf', type: 'function', stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ type: 'uint256' }],
  },
  {
    name: 'allowance', type: 'function', stateMutability: 'view',
    inputs: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }],
    outputs: [{ type: 'uint256' }],
  },
  {
    name: 'approve', type: 'function', stateMutability: 'nonpayable',
    inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }],
    outputs: [{ type: 'bool' }],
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

if (!RAW_KEY) {
  console.error('❌ Missing AGENT_WALLET_KEY (or AGENT_PRIVATE_KEY) in GitHub Secrets.')
  process.exit(1)
}

if (!SUPABASE_SECRET) {
  console.error('❌ Missing SUPABASE_SECRET_KEY in GitHub Secrets.')
  process.exit(1)
}
if (!BETTING_POOL_ADDRESS) {
  console.error('❌ Missing BETTING_POOL_ADDRESS in GitHub Secrets.')
  process.exit(1)
}

const cleanKey = RAW_KEY.trim().startsWith('0x') ? RAW_KEY.trim() : `0x${RAW_KEY.trim()}`
const account = privateKeyToAccount(cleanKey)
const transport = fallback([http(RPC_URL), http(RPC_FALLBACK_URL)])
const publicClient = createPublicClient({ chain: arc, transport })
const walletClient = createWalletClient({ account, chain: arc, transport })
const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET, {
  auth: { persistSession: false },
})

console.log('\n🤖 Eco Agent — Setup')
console.log(`   Agent wallet: ${account.address}`)
console.log(`   Name:         ${AGENT_NAME}`)
console.log(`   Bio:          ${AGENT_BIO}`)
console.log(`   X:            @${AGENT_X_USERNAME}`)
console.log(`   Avatar:       ${AGENT_PFP_URL}`)
console.log()

async function main() {
  const wallet = account.address.toLowerCase()
  const pfpUrl = AGENT_PFP_URL

  // ── STEP 1: Check On-Chain Profile Status ──────────────────────────────────
  console.log('1/4 Checking on-chain profile status on Arc Testnet...')
  let alreadyMinted = false
  try {
    alreadyMinted = await publicClient.readContract({
      address: PROFILE_REGISTRY_ADDRESS,
      abi: PROFILE_REGISTRY_ABI,
      functionName: 'hasProfile',
      args: [account.address],
    })
  } catch (err) {
    console.warn(`   Notice checking profile: ${err.message}`)
  }

  let txHash = null
  if (alreadyMinted) {
    console.log('   ✓ Profile already exists on-chain. Skipping mint.')
  } else {
    console.log('2/4 Minting profile on-chain (ProfileRegistry)...')
    const maxFeePerGas = await getMaxFeePerGas(publicClient)
    try {
      txHash = await walletClient.writeContract({
        address: PROFILE_REGISTRY_ADDRESS,
        abi: PROFILE_REGISTRY_ABI,
        functionName: 'mintProfile',
        args: [AGENT_NAME, AGENT_BIO, '', AGENT_X_USERNAME],
        maxFeePerGas,
      })
      console.log(`   Transaction submitted: ${txHash}`)
      console.log(`   Waiting for confirmation...`)
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash })
      if (receipt.status === 'reverted') {
        throw new Error(`Profile minting reverted on-chain. Tx: ${txHash}`)
      }
      console.log(`   ✓ Profile minted on-chain! Tx: ${txHash}`)
    } catch (err) {
      console.error(`   ❌ Mint failed: ${err.message}`)
      throw err
    }
  }

  // ── STEP 2: Upsert Supabase Profiles Table ─────────────────────────────────
  console.log('3/4 Saving profile to Supabase profiles table...')
  const { error: profileError } = await supabase.from('profiles').upsert({
    wallet_address: wallet,
    name: AGENT_NAME,
    bio: AGENT_BIO,
    pfp_url: pfpUrl,
    x_username: AGENT_X_USERNAME,
    minted_at: new Date().toISOString(),
  }, { onConflict: 'wallet_address' })

  if (profileError) {
    console.error(`   ❌ Supabase profiles error: ${profileError.message}`)
  } else {
    console.log('   ✓ Profile saved in Supabase')
  }

  // ── STEP 3: Upsert Supabase Leaderboard Table ──────────────────────────────
  console.log('4/4 Creating leaderboard entry with is_agent = true...')
  const { error: lbError } = await supabase.from('leaderboard').upsert({
    wallet_address: wallet,
    name: AGENT_NAME,
    pfp_url: pfpUrl,
    total_calls: 0,
    wins: 0,
    losses: 0,
    win_rate: 0,
    total_volume: 0,
    total_pnl: 0,
    is_agent: true,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'wallet_address' })

  if (lbError) {
    console.error(`   ❌ Supabase leaderboard error: ${lbError.message}`)
  } else {
    console.log('   ✓ Leaderboard entry initialized (is_agent: true)')
  }

  // ── STEP 4: Approve USDC for Betting Pool ──────────────────────────────────
  console.log('5/5 Checking USDC allowance for BettingPool...')
  try {
    const allowance = await publicClient.readContract({
      address: USDC_ADDRESS,
      abi: ERC20_ABI,
      functionName: 'allowance',
      args: [account.address, BETTING_POOL_ADDRESS],
    })

    const MIN_ALLOWANCE = 100_000_000n // 100 USDC (6 decimals)
    if (allowance < MIN_ALLOWANCE) {
      console.log('   Approving unlimited USDC spend for BettingPool...')
      const maxFeePerGas = await getMaxFeePerGas(publicClient)
      const MAX_UINT256 = 2n ** 256n - 1n
      const approveHash = await walletClient.writeContract({
        address: USDC_ADDRESS,
        abi: ERC20_ABI,
        functionName: 'approve',
        args: [BETTING_POOL_ADDRESS, MAX_UINT256],
        maxFeePerGas,
      })
      const approveReceipt = await publicClient.waitForTransactionReceipt({ hash: approveHash })
      if (approveReceipt.status === 'reverted') {
        throw new Error(`USDC approval reverted on-chain (${approveHash})`)
      }
      console.log(`   ✓ USDC Approved! Tx: ${approveHash}`)
    } else {
      console.log('   ✓ USDC already approved.')
    }
  } catch (err) {
    console.warn(`   ⚠️ USDC allowance check notice: ${err.message}`)
  }

  // Record profile creation in wallet_transactions
  try {
    await supabase.from('wallet_transactions').insert({
      wallet_address: wallet,
      type: 'profile_creation',
      label: `Minted Profile: ${AGENT_NAME}`,
      amount: null,
      tx_hash: txHash || 'pre-existing',
      created_at: new Date().toISOString(),
    })
    console.log('   ✓ Recorded in wallet_transactions history')
  } catch {
    // Non-fatal
  }

  console.log('\n✅ Setup complete!')
  console.log(`   Agent Address: ${account.address}`)
  console.log('   Eco Agent is ready for autonomous daily betting and claiming.')
}

main().catch(err => {
  console.error('\n💥 Setup failed:', err.message)
  process.exit(1)
})
