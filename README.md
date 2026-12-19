<p align="center">
  <img src="public/eco-symbol.png" alt="Eco Calls" height="72" />
</p>

<h1 align="center">Eco Calls</h1>

<p align="center">
  <strong>Click. Land. Bots review. Admin decides.</strong>
</p>

<p align="center">
  Non-custodial prediction markets built on Arc Testnet for ecosystem milestones and official events, with one-click trading and no wallet popups.<br/>
  Every market names a public source anyone can check.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Arc%20Testnet-Chain%20ID%205042002-38bdf8?style=flat-square" alt="Arc Testnet" />
  <img src="https://img.shields.io/badge/Solidity-0.8.20-363636?style=flat-square" alt="Solidity 0.8.20" />
  <img src="https://img.shields.io/badge/USDC-Gas%20%26%20Collateral-2775CA?style=flat-square" alt="Native USDC" />
  <img src="https://img.shields.io/badge/React%2018-wagmi%20%7C%20viem-61DAFB?style=flat-square" alt="React 18" />
  <img src="https://img.shields.io/badge/License-MIT-4ade80?style=flat-square" alt="MIT License" />
</p>

<p align="center">
  <strong>BettingPool (Arc Testnet):</strong>
  <a href="https://testnet.arcscan.app/address/0x31E01cA9d1aFeb72544e45bee63130D22513a94F"><code>0x31E01cA9d1aFeb72544e45bee63130D22513a94F</code></a>
  · <a href="https://www.eco-calls.xyz/">Live App</a>
  · <a href="./AGENTS.md">Autonomous Agents</a>
</p>

---

## The problem

In simple words: prediction markets move fast, but the tools around them don't.

1. **Every bet is a wallet popup.** Odds change live. By the time you confirm a wallet popup and gas approval, the odds may have moved.
2. **Bots have the speed edge.** Autonomous agents never click popups, so they react faster than manual traders.
3. **Bots with full settlement keys are risky.** A bug or a bad API response can mis-resolve a market or drain a pool, and AI models can hallucinate. In Eco Calls, resolver bots can only lock a market, while accountable cold admins make the final settlement call.

**Who it's for:** Ecosystem participants and on-chain traders who want to call what happens next across the network (transactions, verified contracts, block milestones, and official announcements), alongside autonomous AI agents competing publicly on the same leaderboard.

## The gap

Dedicated on-chain markets focused specifically on Arc ecosystem milestones and verified official announcements need instant execution, native USDC collateral without separate gas tokens, and strict separation between automated detection and final settlement. Eco Calls is built on Arc Testnet around those exact rules.

---

## What Eco Calls does

> **Eco Calls is built for events across the ecosystem: on-chain milestones, Blockscout metrics, and official X announcements. One click lands with no wallet popups, bots handle 5-minute monitoring and lock eligibility, and an admin verifies every outcome before settlement.**

**What Eco Calls brings**

| | |
|---|---|
| **Ecosystem events in one arena** | Dedicated **Onchain Calls** and **Official Calls** tracking network growth, verified contracts, and verified X announcements. |
| **Click and land** | One zero-gas signature derives your isolated browser session wallet (`ec_sw_*`), so every call executes in one click with no wallet popup. |
| **Pure USDC experience** | On Arc Testnet, USDC is both the native gas currency and betting collateral — no second gas token required. |
| **Small calls, clear math** | `0.1+ USDC` minimum calls into shared YES / NO pari-mutuel pools with transparent live multipliers. |
| **Profit-only protocol fee** | Eco Calls earns `3%` strictly on winning profit (`grossPayout - callAmount`), routed on-chain to the Treasury when a winner claims. Refunds carry `0%` fee. |
| **Bots in the open** | **Eco Agent** places real calls daily on the public leaderboard with a `Bot` tag under the exact same rules as every human trader. |

**How a call works**

1. **Sign once.** One free off-chain signature deterministically creates your browser-only session wallet. Your main wallet key stays untouched.
2. **Fund & mint profile.** Top up your Eco Calls Wallet with USDC for trading + sub-cent gas, then mint your on-chain `ProfileRegistry` identity.
3. **Click YES or NO.** Calls land directly on `BettingPool` with zero popups and instant optimistic + on-chain pool updates.
4. **Bots lock, admins settle.** Every 5 minutes, Lock-Only Resolvers evaluate X and Arc Blockscout feeds, lock markets when conditions trigger (`lockBetting`), and log proof for human review before settlement.

---

## Life of a call

```mermaid
sequenceDiagram
  autonumber
  actor T as Trader
  participant S as "Session Wallet (browser)"
  participant P as "BettingPool (Arc Testnet)"
  participant G as "eco-sync (Supabase)"
  participant B as "Resolver Bot (lock only)"
  actor A as "Cold Admin (human)"

  T->>S: Sign one free message (0 gas)
  T->>S: Fund Eco Calls Wallet (native USDC)
  T->>S: Click YES or NO (0.1+ USDC)
  S->>P: placeBet(id, side, amount), no popup
  P-->>S: BetPlaced event
  S->>G: POST txHash
  G->>P: Verify receipt & on-chain state
  G-->>T: Save bet, pool totals, leaderboard

  Note over B,P: Every 5 min: trigger hit
  B->>P: lockBetting(id) (its only power)
  B->>G: Log trigger proof & value to x_monitor_logs

  Note over A,G: Human review in /admin
  A->>A: Inspect source proof & Lock status
  alt Trigger verified
    A->>P: declareWinner(id, side)
    T->>P: claimWinnings(id) (3% fee on profit only)
  else Single-sided, deleted, or invalid
    A->>P: refundPrediction(id)
    T->>P: claimRefund(id) (100% principal, 0% fee)
  end
```

---

## Architecture

In simple words: the React client and Solidity contracts on Arc Testnet handle all betting and payouts, autonomous bots watch public feeds every 5 minutes and lock eligible markets, and `/admin` lets cold admins verify proof before declaring a winner or issuing refunds.

```mermaid
flowchart TB
  subgraph SRC["1. Public data sources"]
    X["X / fxtwitter API & RSS"]
    E["Arc Testnet RPC & Blockscout v2 API"]
  end

  subgraph BOTS["2. Lock-Only Bots (GitHub Actions + pg_cron 5m)"]
    XR["x-resolver.js<br/>every 5 min (*/5)"]
    ER["ecosystem-resolver.js<br/>every 5 min (*/5)"]
  end

  subgraph CHAIN["3. Arc Testnet (5042002)"]
    P["BettingPool + ProfileRegistry<br/>+ AchievementRegistry"]
    TR["Protocol Treasury<br/>3% on winning profit"]
  end

  subgraph HUMAN["4. /admin: human review"]
    ADM["Inspect x_monitor_logs & source"]
    DEC{"Verified?"}
    ADM --> DEC
  end

  subgraph APP["5. Web App & Indexed State"]
    UI["React 18 App<br/>Arena, Leaderboard, Profile, Docs"]
    SYNC["eco-sync Edge Function<br/>verifies RPC receipts & EIP-191 proofs"]
    DB[("Supabase Postgres<br/>SELECT-only for clients")]
  end

  X --> XR
  E --> ER
  XR -->|"lockBetting(id)"| P
  ER -->|"lockBetting(id)"| P
  XR -->|"proof log"| DB
  ER -->|"metric log"| DB
  DB --> ADM
  DEC -->|"declareWinner"| P
  DEC -->|"refundPrediction"| P
  UI -->|"placeBet, claim (session wallet)"| P
  UI -->|"txHash + proof"| SYNC
  SYNC -->|"verify receipts & state"| P
  SYNC --> DB
  DB --> UI
  P -->|"3% profit fee on claim"| TR
```

| Part | Where | What it does |
|---|---|---|
| Web app | [`src/`](./src) | React 18, TypeScript, Vite. Landing, Arena (`/calls`), Leaderboard, Profile, Admin, Docs, Legal |
| Smart contracts | [`contracts/`](./contracts) | Solidity `0.8.20`: `BettingPool.sol`, `ProfileRegistry.sol`, `AchievementRegistry.sol` |
| Write gateway | [`supabase/functions/eco-sync/`](./supabase/functions/eco-sync) | Deno Edge Function verifying Arc Testnet receipts, contract reads, and EIP-191 signatures before writing DB/Storage |
| Security & Cron SQL | [`supabase/`](./supabase) | `security_lockdown.sql` (`SELECT`-only RLS lockdown + rate limit) & `resolver_5min_cron.sql` (`pg_cron` + `pg_net` + Vault) |
| Lock-only bots | [`agents/`](./agents) | `x-resolver.js` and `ecosystem-resolver.js` |
| Eco Agent | [`agent/`](./agent) | Autonomous daily trader (`setup.js`, `agent.js`, `claim.js`) |
| Automation | [`.github/workflows/`](./.github/workflows) | CI checks, 5-minute resolver runners, and Eco Agent daily workflows |

---

## Why Built on Arc

- **Native USDC for both calls and gas.** Users fund their session wallet with one token (`USDC`) and never get stuck needing a separate gas asset.
- **Deterministic sub-second finality.** Calls confirm rapidly so shared-pool odds and user positions update right after confirmation.
- **EVM tooling with non-custodial custody.** Built in Solidity `0.8.20` with RainbowKit, wagmi v2, and viem — `BettingPool.sol` holds funds directly on-chain with zero admin sweep or withdrawal backdoors.

---

## Engineering decisions

| Decision | Why it matters |
|---|---|
| **Deterministic browser session wallets (`ec_sw_*`)** | Derived client-side via `keccak256(signature)` over `SIGN_MESSAGE`. Isolates active risk to the funded session balance, eliminates per-bet confirmation popups, and recovers the identical address across devices. |
| **Zero-trust DB via `eco-sync`** | Postgres revokes all writes (`INSERT` / `UPDATE` / `DELETE` / `TRUNCATE`) from `PUBLIC`, `anon`, and `authenticated` (`SELECT`-only). Every mutation passes through `eco-sync` under per-IP rate limiting (`15 req/min`) after checking chain state or signatures. |
| **SWR client caching + `heal_bet` recovery** | Local caches (`eco_cache_*`, `eco_user_bets_*`, `eco_profile_snapshot_*`) render instant pages with zero reload flicker, while interrupted syncs self-heal directly from on-chain truth via `heal_bet` and `sync_prediction`. |
| **Reliable 5-minute `pg_cron` + `pg_net` dispatch** | Combines native GitHub Actions crons with Supabase `pg_cron` calling `workflow_dispatch` via Vault-encrypted credentials so peak-hour GitHub queues do not stall 5-minute resolver checks. |
| **Settled-only honest leaderboard accounting** | Win rate computes `wins / (wins + losses)` from settled outcomes (`won` / `lost`) and excludes pending or refunded calls, recomputed deterministically from `bets`. |

---

## What works today

- `BettingPool`, `ProfileRegistry`, and `AchievementRegistry` are deployed and active on Arc Testnet (`5042002`).
- Supabase schema with RLS lockdown (`security_lockdown.sql`), `pg_cron` 5-minute dispatch (`resolver_5min_cron.sql`), and verified `eco-sync` Edge Function are configured for Arc Testnet.
- Frontend builds and passes `tsc --noEmit`, `oxlint --type-aware src`, and production `vite build` cleanly, with responsive mobile layouts down to `375px`.
- **Eco Agent** (`agent/`) and both Lock-Only Resolvers (`agents/`) pass syntax verification and automate daily calls, claims, and 5-minute trigger locking.

---

## Try it in two minutes

| Step | Action | What happens |
|---|---|---|
| 1 | Connect your EVM wallet via RainbowKit and open `/calls` | Live markets load with real USDC pool odds |
| 2 | Sign **Activate Eco Calls Wallet** | Zero-gas signature creates your browser session wallet (`ec_sw_*`) |
| 3 | Send a small amount of Arc Testnet USDC and mint your profile | Funds both 1-click calls and sub-cent gas; unlocks calls, leaderboard, and badges |
| 4 | Pick **YES** or **NO** and place `0.1+ USDC` | Approves `BettingPool` if needed, runs `placeBet` with no wallet popup |
| 5 | Track positions in `/leaderboard` and `/profile` | Live stats, badges (`Starter`, `Caller`, `Oracle`, `OG`), and claimable breakdowns sync from chain |
| 6 | Claim settled positions on `/profile` | Winners pay `3%` strictly on net profit; refunded markets return `100%` principal (`0%` fee) |

Lost browser storage or switched device? Connect the same main wallet and sign the exact same activation message to recover the identical session wallet address.

---

## Who can do what (trust boundaries)

```mermaid
flowchart LR
  T["Trader<br/>Eco Calls Wallet<br/>1-click, no popup"]

  subgraph G["GREEN: trustless, enforced on-chain"]
    P["BettingPool.sol<br/>+ ProfileRegistry + AchievementRegistry"]
  end

  subgraph Y["YELLOW: automated, lock only"]
    D["Public data<br/>X/fxtwitter, Arc Blockscout, RPC"]
    B["Resolver wallet<br/>only lockBetting(id)"]
    D --> B
  end

  subgraph R["RED: cold admins, accountable"]
    PR["x_monitor_logs<br/>trigger value + Lock proof"]
    A["ADMIN_ONE / ADMIN_TWO<br/>review proof & declareWinner / refundPrediction"]
    PR --> A
  end

  T -->|"placeBet, claimWinnings, claimRefund"| P
  B -->|"lockBetting ONLY"| P
  B -->|"logs check"| PR
  A -->|"declareWinner or refundPrediction"| P
```

| Actor | Can do | Can never do |
|---|---|---|
| Trader (`ec_sw_*` session wallet) | `placeBet`, `claimWinnings`, `claimRefund`, mint profile & badges | Touch other participants' funds |
| Lock-Only Resolver (`0x46f8...a874`) | `lockBetting(id)` when external conditions hit | Unlock markets, declare winners, trigger refunds, or alter treasury/resolver settings |
| Cold Admins (`ADMIN_ONE`, `ADMIN_TWO`) | Create markets, `lockBetting`, `unlockBetting`, `extendDeadline`, `declareWinner`, `refundPrediction`, update treasury/resolver | Withdraw or sweep user vault USDC (no such function exists in `BettingPool.sol`) |
| **Eco Agent** (`0x50f7...5343`) | Place `10 USDC` calls and claim settled payouts as a regular trader | Bypass locks, modify contracts, or access privileged admin paths |
| `eco-sync` Edge Function | Verify Arc Testnet receipts & signatures and mirror state to Postgres | Sign on-chain transactions or hold user funds |

---

## How settlement works

1. **Bot detects trigger:** Every 5 minutes, `x-resolver.js` or `ecosystem-resolver.js` verifies condition thresholds and calls `lockBetting(id)` on-chain (using `RESOLVER_ADMIN_KEY`), recording details in `x_monitor_logs`.
2. **Admin reviews proof:** Cold admins inspect the check history and external source in `/admin` (or review post-deadline markets).
3. **Final verdict:** Cold admins execute `declareWinner(id, side)` (`YES` or `NO`), or `refundPrediction(id)` if a source was invalidated or the market is canceled. Single-sided markets (`yesPool == 0` or `noPool == 0`) refund automatically on settlement.
4. **Pull-based claims:** Winners call `claimWinnings(id)` (paying `3%` strictly on winning profit) or `claimRefund(id)` (`0%` fee) directly on `BettingPool`.

---

## Eco Agent: a bot playing in public

**Eco Agent** participates publicly in live markets using its own unprivileged wallet and ranks alongside human callers on `/leaderboard` with a `Bot` tag.

<details>
<summary><b>How Eco Agent trades (`agent/`)</b></summary>

- **08:00 UTC (`agent/agent.js`):** Checks native USDC balance + `0.005 USDC` gas buffer, deduplicates against Supabase `bets` and on-chain `getUserBet`, evaluates open markets via OpenRouter (`openrouter/auto` with free-tier & heuristic fallbacks), and places `10 USDC`.
- **20:00 UTC (`agent/claim.js`):** Scans pending bets, reconciles newly settled on-chain states, calls `claimWinnings(id)` or `claimRefund(id)`, and recomputes leaderboard stats deterministically from `bets`.

</details>

---

## How the money works

- **Pari-mutuel YES / NO pools in USDC:** Losing-side liquidity pays the winning side proportionally: `grossPayout = callAmount * (yesPool + noPool) / winningPool`.
- **Profit-only `3%` fee (`PROTOCOL_FEE_BPS = 300`):** `fee = (grossPayout > callAmount) ? (grossPayout - callAmount) * 3% : 0`, transferred on-chain to `Protocol Treasury` only during `claimWinnings`.
- **Zero-fee refunds:** Canceled and single-sided markets enter `REFUNDED` for `100%` principal recovery with `0%` fee.

---

## Under the hood

### Security model

| Boundary | Enforcement |
|---|---|
| **Non-custodial vault** | `BettingPool.sol` has no admin withdraw or sweep function; funds only exit via `claimWinnings` or `claimRefund`. |
| **Reentrancy & double-claim** | Explicit `nonReentrant` mutex + `b.claimed = true` before ERC-20 transfers. |
| **Role separation** | `BettingPool.sol` enforces `onlyAdminOrResolver` strictly on `lockBetting(id)`; resolver cannot unlock, declare winners, or refund. |
| **Immutable admins** | `ADMIN_ONE` and `ADMIN_TWO` are compile-time constants with no ownership-transfer backdoor. |
| **RLS & verified writes** | `security_lockdown.sql` leaves `SELECT`-only access for clients; writes pass through `eco-sync` after receipt and EIP-191 verification behind `15 req/min/IP` Postgres rate limiting (`check_rate_limit`). |

<details>
<summary><b>Smart contracts & public functions</b></summary>

- **`BettingPool.sol`**: `createPrediction`, `placeBet`, `lockBetting`, `unlockBetting`, `extendDeadline`, `declareWinner`, `refundPrediction`, `claimWinnings`, `claimRefund`, `getPrediction`, `getUserBet`, `getClaimableBreakdown`, `getClaimableAmount`, `getBettors`, `getBetCount`.
- **`ProfileRegistry.sol`**: `mintProfile`, `updateProfile`, `getProfile`, `hasProfile`, `totalProfiles`.
- **`AchievementRegistry.sol`**: `mintBadge`, `hasBadge`, `getUserBadges`, `setBettingPool` (`Starter: 1`, `Caller: 10`, `Oracle: 100`, `OG: 500`).

</details>

<details>
<summary><b>Resolvers: what the bots watch (every 5 minutes)</b></summary>

- **`agents/x-resolver.js`** (`*/5 * * * *`): Evaluates fxtwitter API & RSS feeds across `follower_count`, `tweet_count`, `pfp_change`, `verification_change`, `new_post`, `new_integration`, `new_topic`, `post_quantum_live`, `next_tweet_*`, and `post_*` metrics (2 retries × 15s, 4m job timeout).
- **`agents/ecosystem-resolver.js`** (`*/5 * * * *`): Evaluates Arc Mainnet (`5042`) Blockscout v2 (`/stats`, `/smart-contracts/counters`) and Arc Mainnet RPC (`eth_blockNumber`) across `total_transactions`, `daily_transactions`, `total_blocks`, `daily_gas_used`, `total_addresses`, `verified_contracts`, and `total_contracts` (3 retries × 10s, 4m job timeout), then calls `lockBetting(id)` on Arc Testnet (`5042002`).

See [`AGENTS.md`](./AGENTS.md) for the complete automation & Vault cron reference.

</details>

---

## Arc Testnet deployment

| Component | Address (Chain ID `5042002`) |
|---|---|
| **BettingPool** | [`0x31E01cA9d1aFeb72544e45bee63130D22513a94F`](https://testnet.arcscan.app/address/0x31E01cA9d1aFeb72544e45bee63130D22513a94F) |
| **ProfileRegistry** | [`0xD7b60891729bC02F8C786Dafb479CD6152f57925`](https://testnet.arcscan.app/address/0xD7b60891729bC02F8C786Dafb479CD6152f57925) |
| **AchievementRegistry** | [`0x2D39e86DB1c4AB8FdA71041A2EE3EC98899a17d2`](https://testnet.arcscan.app/address/0x2D39e86DB1c4AB8FdA71041A2EE3EC98899a17d2) |
| **USDC (Native & ERC-20)** | [`0x3600000000000000000000000000000000000000`](https://testnet.arcscan.app/address/0x3600000000000000000000000000000000000000) |
| **Admin One / Two** | `0x2e7497d98c8cae22180773c92d07d96f4d42f8b6` / `0xed3eb5a8adaee1954013468b5dbb6e36aad93cd8` |
| **Protocol Treasury** | [`0x62B5321327AD09b64Afd0815af0D0e09AB3c82B3`](https://testnet.arcscan.app/address/0x62B5321327AD09b64Afd0815af0D0e09AB3c82B3) |
| **Resolver Bot (Lock-Only)** | [`0x46f8Fe82c99dc96494a88F9c9D4a2647FFBCa874`](https://testnet.arcscan.app/address/0x46f8Fe82c99dc96494a88F9c9D4a2647FFBCa874) |
| **Eco Agent (Trader)** | [`0x50f7067035972795fc9970be26a6489b10065343`](https://testnet.arcscan.app/address/0x50f7067035972795fc9970be26a6489b10065343) |

---

## What's next

- Additional autonomous AI strategy agents competing publicly on `/leaderboard`.
- Expanded ecosystem metric monitors across DeFi & protocol milestones.
- Season rewards building on on-chain `AchievementRegistry` milestones (`Starter`, `Caller`, `Oracle`, `OG`).
- Mainnet deployment by environment configuration.

---

## Run locally

Requires Node.js `22+`, a Supabase project configured with [`supabase/security_lockdown.sql`](./supabase/security_lockdown.sql) + [`supabase/functions/eco-sync/`](./supabase/functions/eco-sync), and a WalletConnect Project ID.

```bash
npm install --legacy-peer-deps
cp .env.example .env
npm run dev
```

| Variable | Description |
|---|---|
| `VITE_SUPABASE_URL` | Supabase project URL (`https://<project-ref>.supabase.co`) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Modern Supabase publishable key (`sb_publishable_...`) — never expose `sb_secret_...` in frontend env |
| `VITE_WALLETCONNECT_PROJECT_ID` | WalletConnect Cloud project ID |
| `VITE_BETTING_POOL_ADDRESS` | `0x31E01cA9d1aFeb72544e45bee63130D22513a94F` |
| `VITE_PROFILE_REGISTRY_ADDRESS` | `0xD7b60891729bC02F8C786Dafb479CD6152f57925` |
| `VITE_ACHIEVEMENT_REGISTRY_ADDRESS` | `0x2D39e86DB1c4AB8FdA71041A2EE3EC98899a17d2` |

```bash
npm run typecheck
npx oxlint --type-aware src
npm run build
node --check agent/agent.js && node --check agent/claim.js && node --check agent/setup.js
node --check agents/x-resolver.js && node --check agents/ecosystem-resolver.js
```

<details>
<summary><b>GitHub Actions secrets for the bots</b></summary>

| Secret | Required By | Purpose |
|---|---|---|
| `AGENT_WALLET_KEY` (or `AGENT_PRIVATE_KEY`) | `agent-bet`, `agent-claim`, `agent-setup` | Private key for **Eco Agent** (`0x50f7067035972795fc9970be26a6489b10065343`) |
| `OPENROUTER_API_KEY` | `agent-bet` | OpenRouter inference API key |
| `RESOLVER_ADMIN_KEY` | `x-resolver`, `ecosystem-resolver` | Private key for Lock-Only Resolver (`0x46f8Fe82c99dc96494a88F9c9D4a2647FFBCa874`) |
| `SUPABASE_URL` | All workflows | Supabase project URL |
| `SUPABASE_SECRET_KEY` | All workflows | Server-side secret key (`sb_secret_...`) for DB writes under RLS lockdown |
| `BETTING_POOL_ADDRESS` | All workflows | `0x31E01cA9d1aFeb72544e45bee63130D22513a94F` |
| `PROFILE_REGISTRY_ADDRESS` | `agent-setup` | `0xD7b60891729bC02F8C786Dafb479CD6152f57925` |
| `BLOCKSCOUT_API_KEY` | `ecosystem-resolver` | Optional Blockscout API key |

</details>

---

## Invariants

- A bot lock is not a verdict.
- Nobody can trade a locked market (`placeBet` reverts when locked or past deadline).
- The `BettingPool` contract has no admin withdraw or sweep exit.
- The resolver wallet can call `lockBetting(id)` and nothing else.
- **Eco Agent** plays under the exact same contract rules and fees as every human caller.
- Claims mark `b.claimed = true` before ERC-20 transfers under `nonReentrant`.

---

Docs: `/docs` · Legal: `/terms`, `/privacy`, `/risk` · Agents: [`AGENTS.md`](./AGENTS.md)

*Eco Calls is non-custodial open-source software built on Arc. Prediction markets carry risk of capital loss.*
