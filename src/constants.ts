/**
 * Eco Calls — Contract addresses and constants
 * Arc Testnet, Chain ID: 5042002
 */

export const USDC_ADDRESS = '0x3600000000000000000000000000000000000000' as const

export const PROFILE_REGISTRY_ADDRESS = (import.meta.env.VITE_PROFILE_REGISTRY_ADDRESS || '0xD7b60891729bC02F8C786Dafb479CD6152f57925') as `0x${string}`
export const BETTING_POOL_ADDRESS     = (import.meta.env.VITE_BETTING_POOL_ADDRESS || '0x31E01cA9d1aFeb72544e45bee63130D22513a94F') as `0x${string}`
export const ACHIEVEMENT_REGISTRY_ADDRESS = (import.meta.env.VITE_ACHIEVEMENT_REGISTRY_ADDRESS || '0x2D39e86DB1c4AB8FdA71041A2EE3EC98899a17d2') as `0x${string}`

export const ADMIN_WALLETS = [
  '0x2e7497d98c8cae22180773c92d07d96f4d42f8b6',
  '0xed3eb5a8adaee1954013468b5dbb6e36aad93cd8',
] as const

export const AGENT_WALLET = '0x50f7067035972795fc9970be26a6489b10065343' as const

// Min bet: 0.1 USDC = 100_000 (6 decimals)
export const MIN_BET_RAW = 100_000n
export const MIN_BET_DISPLAY = '0.1'

// Gas
export const MIN_GAS_GWEI = 20n
export const MAX_UINT256 = 2n ** 256n - 1n

// Session wallet
export const SESSION_WALLET_PREFIX = 'ec_sw_'
export const SIGN_MESSAGE = `Eco Calls: Activate your Eco Calls Wallet.\nThis creates a secure session wallet for seamless betting without transaction popups.\nThis signature is deterministic and costs no gas. Your main wallet funds and assets cannot be accessed through this signature.`

// Events
export const EVENT_SESSION_WALLET_READY = 'eco:session-wallet-ready'
export const EVENT_BET_PLACED = 'eco-bet-placed'

// Supabase (modern publishable key only — no legacy anon key)
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL ?? ''
export const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? ''

// USDC decimals (ERC-20 view on Arc — always 6)
export const USDC_DECIMALS = 6

// Arc Testnet chain ID
export const ARC_CHAIN_ID = 5042002
