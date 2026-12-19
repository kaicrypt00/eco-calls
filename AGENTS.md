# Eco Calls — Autonomous Agents & Resolvers

Eco Calls operates three zero-server automation pipelines entirely on **GitHub Actions**: an autonomous AI trading agent (**Eco Agent**), an **X / Social Metrics Resolver**, and an **Ecosystem Onchain Resolver**.

---

## Workflow Overview

| Workflow | Script | Cron Schedule | Role & Contract Privilege |
|---|---|---|---|
| `agent-bet.yml` | `agent/agent.js` | Daily · `08:00 UTC` | Places a `10 USDC` call on an active market (unprivileged user wallet; `concurrency` protected) |
| `agent-claim.yml` | `agent/claim.js` | Daily · `20:00 UTC` | Claims pending settled winnings/refunds and recomputes leaderboard from `bets` rows (`concurrency` protected) |
| `agent-setup.yml` | `agent/setup.js` | Manual trigger | Mints Eco Agent's `ProfileRegistry` identity and approves `BettingPool` |
| `x-resolver.yml` | `agents/x-resolver.js` | Every `5 min` (`*/5 * * * *` + Supabase `pg_cron`) | Evaluates X conditions and calls `lockBetting(id)` via **Lock-Only Resolver** (`concurrency` protected) |
| `ecosystem-resolver.yml` | `agents/ecosystem-resolver.js` | Every `5 min` (`*/5 * * * *` + Supabase `pg_cron`) | Evaluates Arc Mainnet (`5042`) Blockscout stats & RPC block height and calls `lockBetting(id)` on Arc Testnet (`5042002`) (`concurrency` protected) |

---

## Directory Layout

```text
agent/                         ← Eco Agent (Autonomous AI Trader)
├── agent.js                   ← Market selection, OpenRouter inference, placeBet
├── claim.js                   ← Post-settlement claimWinnings / claimRefund & DB sync
├── setup.js                   ← One-time profile mint & USDC approval
└── package.json               ← Standalone dependencies (viem, @supabase/supabase-js)

agents/                        ← Lock-Only Condition Resolvers
├── x-resolver.js              ← Social trigger monitor (fxtwitter API)
├── ecosystem-resolver.js      ← On-chain Arc Mainnet monitor (Blockscout v2 API + Mainnet RPC)
└── package.json               ← Standalone dependencies (viem, @supabase/supabase-js)

.github/workflows/
├── agent-bet.yml
├── agent-claim.yml
├── agent-setup.yml
├── x-resolver.yml
└── ecosystem-resolver.yml
```

---

## 1. Eco Agent (`agent/`)

Eco Agent participates transparently in markets as a standard unprivileged wallet (`0x50f7067035972795fc9970be26a6489b10065343`). It holds zero admin or resolver privileges on `BettingPool`.

### Daily Bet Flow (`agent/agent.js`)
1. Checks Arc USDC balance including a `0.005 USDC` native gas buffer before scanning markets.
2. Queries open markets in `predictions_display` whose deadline has not passed (`now < deadline`).
3. Deduplicates against both Supabase `bets` and on-chain `BettingPool.getUserBet(id, agent)` (idempotently upserting missing rows using authoritative on-chain call amount).
4. Verifies `!isBettingLocked(id)` on-chain.
5. Evaluates market title, description, pool odds, and deadline using OpenRouter (`openrouter/auto` with a 20s timeout, free-tier fallbacks, and heuristic fallback).
6. Ensures `MAX_UINT256` USDC allowance on `BettingPool` (verifying `approve` did not revert), submits `placeBet(id, side, 10_000_000n)` (`10 USDC`), upserts the position in `bets`, syncs pool totals from `BettingPool.getPrediction(id)`, and recomputes leaderboard stats deterministically from `bets` rows.

### Daily Claim Flow (`agent/claim.js`)
1. Scans `pending` bets in Supabase for `0x50f7067035972795fc9970be26a6489b10065343` (and queries on-chain `getPrediction(id)` if DB status is still `open` or `locked`, syncing newly settled/refunded outcomes immediately).
2. Reads on-chain `getUserBet` and `getClaimableAmount` (net payout after the 3% profit fee).
3. Executes `claimWinnings(id)` on wins, `claimRefund(id)` on refunded markets, checks `receipt.status !== 'reverted'`, and deterministically recomputes `leaderboard` stats from `bets`.

---

## 2. Lock-Only Automated Resolvers (`agents/`)

Both resolver bots authenticate with `RESOLVER_ADMIN_KEY`, mapped to the dedicated on-chain `resolver` address (`0x46f8Fe82c99dc96494a88F9c9D4a2647FFBCa874`). Before evaluating external triggers or sending `lockBetting(id)`, both resolvers read `BettingPool.getPrediction(id)` on-chain and self-heal Supabase `predictions_display` state cleanly if the market is already locked or settled on-chain.

> **Security Model (Least Privilege):** `BettingPool.sol` restricts the `resolver` address strictly to `lockBetting(id)` via `onlyAdminOrResolver`. Even if CI/CD credentials were exposed, the resolver wallet cannot unlock markets, declare winners, trigger refunds, or alter the `treasury` / `resolver` configuration. Cold admins (`ADMIN_ONE` / `ADMIN_TWO`) review verified triggers and finalize settlement via `declareWinner(id, side)`.

### X Resolver (`agents/x-resolver.js`)
Monitors predictions with an `x_monitor` JSONB configuration using fxtwitter API endpoints (2 retry attempts, 15-second retry interval, 4-minute job timeout). `eco-sync` enforces mutual exclusivity between `x_monitor` and `eco_monitor` so two resolvers never race on the same market.

| Condition Type | Evaluation Behavior |
|---|---|
| `follower_count` | Locks market when monitored account meets/exceeds target followers |
| `tweet_count` | Locks market when account post count reaches threshold |
| `pfp_change` | Detects profile avatar URL hash/path modification |
| `verification_change` | Detects verification badge state change |
| `new_post` | Detects new post after monitor activation timestamp |
| `new_integration` | Scans latest posts for live Arc integration, partnership, collaboration, or mainnet-live announcements |
| `new_topic` | Scans latest posts for new topic/channel launch announcements |
| `post_quantum_live` | Scans latest posts for confirmation that Arc's sensitive keys (admin, minting, custody) are live on Arc mainnet with post-quantum signatures (rejecting pending/soon/testnet-only posts) |
| `next_tweet_views`, `next_tweet_likes`, `next_tweet_reposts`, `next_tweet_replies` | Tracks the first post published after activation until its target engagement metric meets the threshold |
| `post_views`, `post_likes`, `post_reposts`, `post_replies` | Tracks a specific tweet URL until its target engagement metric meets the threshold |

### Ecosystem Resolver (`agents/ecosystem-resolver.js`)
Queries live Arc Mainnet (`5042`) metrics via `https://api.blockscout.com/5042/api/v2` and directly from Arc Mainnet RPC (`https://rpc.mainnet.arc.io`), then locks triggered markets on Arc Testnet (`5042002`). Runs up to 3 retries × 10-second intervals within the 4-minute job timeout:

| Condition Type | Data Source (Arc Mainnet · Chain `5042`) |
|---|---|
| `total_transactions` | Blockscout `/stats → total_transactions` |
| `total_addresses` | Blockscout `/stats → total_addresses` |
| `daily_transactions` | Blockscout `/stats → transactions_today` |
| `daily_gas_used` | Blockscout `/stats → gas_used_today` |
| `total_blocks` | Arc Mainnet RPC `eth_blockNumber` (fallback: Blockscout `/stats → total_blocks`) |
| `verified_contracts` | Blockscout `/smart-contracts/counters → verified_smart_contracts` |
| `total_contracts` | Blockscout `/smart-contracts/counters → smart_contracts` |

Every run writes a structured diagnostic entry to `x_monitor_logs` for auditability inside `AdminPage`.

### Reliable 5-Minute Scheduling via Supabase `pg_cron` (`supabase/resolver_5min_cron.sql`)
GitHub Actions native `schedule` crons can slip or queue during peak UTC hours. To ensure both `x-resolver.yml` and `ecosystem-resolver.yml` fire reliably every 5 minutes:
1. Store a fine-grained GitHub PAT (scoped strictly to `kaicrypt00/eco-calls` with **Actions: Read and write**) inside **Supabase Vault** under the name `github_actions_pat`.
2. Enable `pg_cron`, `pg_net`, and `supabase_vault`, then apply [`supabase/resolver_5min_cron.sql`](./supabase/resolver_5min_cron.sql). It runs both workflows via GitHub's `workflow_dispatch` endpoint every `*/5 * * * *` using an internal `private.dispatch_github_workflow(text)` helper (revoked from `PUBLIC`, `anon`, and `authenticated`), keeping the token encrypted at rest in `vault.decrypted_secrets`.

---

## GitHub Actions Secrets

Configure these under **Repository Settings → Secrets and variables → Actions**:

| Secret | Required By | Purpose |
|---|---|---|
| `AGENT_WALLET_KEY` (or `AGENT_PRIVATE_KEY`) | `agent-bet`, `agent-claim`, `agent-setup` | Private key for Eco Agent (`0x50f7067035972795fc9970be26a6489b10065343`) |
| `OPENROUTER_API_KEY` | `agent-bet` | OpenRouter inference API key |
| `RESOLVER_ADMIN_KEY` | `x-resolver`, `ecosystem-resolver` | Private key for Lock-Only Resolver (`0x46f8Fe82c99dc96494a88F9c9D4a2647FFBCa874`) |
| `SUPABASE_URL` | All workflows | Supabase project URL |
| `SUPABASE_SECRET_KEY` | All workflows | Server-side secret key (`sb_secret_...`) for database updates (mandatory — publishable key has zero write access under RLS lockdown) |
| `BETTING_POOL_ADDRESS` | All workflows | `0x31E01cA9d1aFeb72544e45bee63130D22513a94F` |
| `BLOCKSCOUT_API_KEY` | `ecosystem-resolver` | Blockscout API key (`proapi_...`) for Arc Mainnet (`5042`) Blockscout v2 metrics |

---

## Protocol Addresses (Arc Testnet · Chain ID `5042002`)

| Role / Contract | Address |
|---|---|
| **BettingPool** | `0x31E01cA9d1aFeb72544e45bee63130D22513a94F` |
| **ProfileRegistry** | `0xD7b60891729bC02F8C786Dafb479CD6152f57925` |
| **AchievementRegistry** | `0x2D39e86DB1c4AB8FdA71041A2EE3EC98899a17d2` |
| **Protocol Treasury** | `0x62B5321327AD09b64Afd0815af0D0e09AB3c82B3` |
| **Resolver Bot (Lock-Only)** | `0x46f8Fe82c99dc96494a88F9c9D4a2647FFBCa874` |
| **Eco Agent (Trader)** | `0x50f7067035972795fc9970be26a6489b10065343` |
| **USDC (Native & ERC-20)** | `0x3600000000000000000000000000000000000000` |
