/**
 * wagmi configuration — Eco Calls
 * Arc Testnet only. Chain ID: 5042002. USDC is both gas and betting token.
 */

import { fallback, http, createConfig } from 'wagmi'
import { defineChain } from 'viem'
import { injected, walletConnect } from 'wagmi/connectors'

export const ARC_RPC_URL = import.meta.env.VITE_ARC_RPC_URL || 'https://arc-testnet-rpc.publicnode.com'
export const ARC_RPC_FALLBACK_URL = 'https://rpc.testnet.arc.io'
export const EXPLORER_URL = 'https://testnet.arcscan.app'

export const arc = defineChain({
  id: 5042002,
  name: 'Arc Testnet',
  nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: {
    default: { http: [ARC_RPC_URL, ARC_RPC_FALLBACK_URL] },
  },
  blockExplorers: {
    default: { name: 'Arc Testnet Explorer', url: EXPLORER_URL },
  },
  testnet: true,
})

export const config = createConfig({
  chains: [arc],
  connectors: [
    injected(),
    walletConnect({ projectId: import.meta.env.VITE_WALLETCONNECT_PROJECT_ID ?? '' }),
  ],
  transports: {
    [arc.id]: fallback([http(ARC_RPC_URL), http(ARC_RPC_FALLBACK_URL)]),
  },
})
