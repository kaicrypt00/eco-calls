// agents/x-resolver.js
// Eco Calls — X Resolver Agent
// Runs every 5 minutes via GitHub Actions (workflow: x-resolver.yml + Supabase pg_cron dispatch)
// Monitors X (Twitter) accounts for conditions set on predictions.
// When a condition triggers → calls lockBetting(id) on BettingPool on Arc Testnet.
// Uses fxtwitter API (no Twitter API key required).
// DO NOT log the admin private key.

import { createWalletClient, createPublicClient, fallback, http, formatUnits, defineChain } from 'viem'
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

const MIN_GAS_GWEI = 20n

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
const account  = privateKeyToAccount(
  ADMIN_KEY.trim().startsWith('0x') ? ADMIN_KEY.trim() : `0x${ADMIN_KEY.trim()}`
)
const transport    = fallback([http(RPC_URL), http(RPC_FALLBACK_URL)])
const walletClient = createWalletClient({ account, chain: arc, transport })
const publicClient = createPublicClient({ chain: arc, transport })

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
// On fxtwitter blip: wait 15s, retry once (2 attempts total).
// fxtwitter has no meaningful rate limit for our usage (~1 req/run).
// Failures are upstream X/Twitter connection blips — keep well under the 4-min timeout / 5-min cadence.
async function withRetry(fn, maxAttempts = 2, delayMs = 15_000, label = '') {
  let lastErr
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await fn()
      if (Array.isArray(result) && result.length === 0 && attempt < maxAttempts) {
        console.warn(`  ♻️  ${label} attempt ${attempt}/${maxAttempts} returned 0 items — retrying in ${delayMs / 1000}s`)
        await new Promise(r => setTimeout(r, delayMs))
        continue
      }
      return result
    } catch (err) {
      lastErr = err
      if (attempt < maxAttempts) {
        console.warn(`  ♻️  ${label} attempt ${attempt}/${maxAttempts} failed: ${err.message} — retrying in ${delayMs / 1000}s`)
        await new Promise(r => setTimeout(r, delayMs))
      }
    }
  }
  if (lastErr) {
    console.error(`  ❌ ${label} failed after ${maxAttempts} attempts: ${lastErr.message}`)
    throw lastErr
  }
  return []
}

// ─── FXTWITTER HELPERS ────────────────────────────────────────────────────────
const FX_HEADERS = {
  'User-Agent': 'EcoCallsResolver/1.0',
  'Accept': 'application/json',
}

async function fetchUserProfile(handle) {
  try {
    const res = await fetch(`https://api.fxtwitter.com/${handle.replace('@', '')}`, {
      headers: FX_HEADERS,
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    return data?.user ?? null
  } catch (e) {
    console.warn(`  ⚠️  fetchUserProfile(@${handle}) failed: ${e.message}`)
    return null
  }
}

async function fetchTweet(handle, tweetId) {
  try {
    const res = await fetch(`https://api.fxtwitter.com/${handle.replace('@', '')}/status/${tweetId}`, {
      headers: FX_HEADERS,
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    return data?.tweet ?? null
  } catch (e) {
    console.warn(`  ⚠️  fetchTweet(${handle}/${tweetId}) failed: ${e.message}`)
    return null
  }
}

// ─── RSS FEED (only reliable way to get tweet list) ───────────────────────────
function parseRssTweets(xml, handle) {
  const items = []
  const itemRegex = /<item>([\s\S]*?)<\/item>/g
  let match
  while ((match = itemRegex.exec(xml)) !== null) {
    const itemXml = match[1]
    const linkMatch  = itemXml.match(/<link>(https?:\/\/[^<]+)<\/link>/)
    const pubMatch   = itemXml.match(/<pubDate>([^<]+)<\/pubDate>/)
    const titleMatch = itemXml.match(/<title><!\[CDATA\[([^\]]*)\]\]><\/title>/) ||
                       itemXml.match(/<title>([^<]*)<\/title>/)
    // Also grab description — fxtwitter puts the FULL tweet text here (title may be truncated)
    const descMatch  = itemXml.match(/<description><!\[CDATA\[([^\]]*)\]\]><\/description>/) ||
                       itemXml.match(/<description>([^<]*)<\/description>/)

    if (!linkMatch) continue
    const url = linkMatch[1].trim()
    const urlLower = url.toLowerCase()
    // Keep all posts in the feed — including reposts from other accounts (@arc reposts show
    // the ORIGINAL author's URL, e.g. x.com/SomeProject/status/..., not x.com/arc/status/...)
    if ((!urlLower.includes('x.com/') && !urlLower.includes('twitter.com/')) || !urlLower.includes('/status/')) continue

    const statusMatch = url.match(/\/status\/(\d+)/)
    if (!statusMatch) continue

    // Extract the original author handle from the URL (needed for fxtwitter API fetch)
    const authorMatch = url.match(/(?:x\.com|twitter\.com)\/([^/]+)\/status\//i)
    const tweetAuthor = authorMatch ? authorMatch[1] : handle.replace('@', '')

    const id          = statusMatch[1]
    const pubDate     = pubMatch ? pubMatch[1].trim() : null
    const timestamp   = pubDate ? Math.floor(new Date(pubDate).getTime() / 1000) : 0
    const title       = titleMatch ? titleMatch[1].trim() : ''
    // Use description (full body) when available — richer than title, includes full repost text
    const rawDesc     = descMatch  ? descMatch[1].trim()  : ''
    // Strip HTML tags from description (fxtwitter wraps text in <p>, <br>, etc.)
    const description = rawDesc.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    // Combined full text — description tends to have more content on reposts
    const fullText    = description.length > title.length ? description : title

    items.push({ id, url, title, fullText, pubDate, timestamp, tweetAuthor })
  }
  return items
}

async function fetchTweetsViaRss(handle) {
  try {
    const res = await fetch(`https://fxtwitter.com/${handle.replace('@', '')}/feed.xml`, {
      headers: { 'User-Agent': 'EcoCallsResolver/1.0', 'Accept': 'application/rss+xml, application/xml, text/xml' },
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const xml    = await res.text()
    const tweets = parseRssTweets(xml, handle.replace('@', ''))
    tweets.sort((a, b) => b.timestamp - a.timestamp)
    return tweets
  } catch (e) {
    console.warn(`  ⚠️  fetchTweetsViaRss(@${handle}) failed: ${e.message}`)
    return []
  }
}

// ─── PRE-FILTERS ──────────────────────────────────────────────────────────────
// These are QUICK CHECKS only — they decide whether to even attempt full analysis.
// They do NOT make the final live/not-live decision; that happens per-entity below.
// Pre-filter only checks: "does this post mention Arc + any live signal at all?"
// Contradiction words in other parts of the same post are handled per-entity.

function mentionsArc(text, handle = '') {
  if (String(handle || '').replace(/^@+/, '').toLowerCase() === 'arc') return true
  return /\barc\b|#arc\b|@arc\b/i.test(String(text || ''))
}

function isLiveIntegration(text, handle = '') {
  if (!text) return false
  const clean = String(text).replace(/https?:\/\/\S+/gi, ' ').replace(/\s+/g, ' ').trim()
  if (!mentionsArc(clean, handle)) return false
  return (
    // Integrations
    /\b(?:is|are)\s+(?:now\s+|officially\s+)?live\s+on\s+arc\b/i.test(clean) ||
    /\b(?:now\s+|officially\s+)?live\s+on\s+arc(?:\s+(?:mainnet|testnet))?\b/i.test(clean) ||
    /\b(?:launched|deployed|shipped|integrated|building|built)\s+on\s+arc(?:\s+(?:mainnet|testnet))?\b/i.test(clean) ||
    /\bfully\s+migrated.{0,40}\barc\b/i.test(clean) ||
    /\bnow\s+(?:supports|integrated\s+with)\s+arc\b/i.test(clean) ||
    /\bofficially\s+live.{0,30}\barc\b/i.test(clean) ||
    // Partnerships & Collaborations
    /\b(?:has|have|just|proudly|officially|newly)?\s*partnered\s+with\b/i.test(clean) ||
    /\bpartner(?:s|ing)\s+with\b/i.test(clean) ||
    /\b(?:new|strategic|official|global|major|exciting)?\s*partnership\s+(?:with|between)\b/i.test(clean) ||
    /\b(?:has|have|just|proudly|officially|newly)?\s*collaborat(?:ed|es|ing)\s+with\b/i.test(clean) ||
    /\b(?:in\s+|new\s+|strategic\s+|official\s+)?collaboration\s+(?:with|between)\b/i.test(clean) ||
    /\b(?:excited|proud|thrilled|happy|delighted)\s+to\s+(?:announce|reveal|share|welcome).{0,65}\b(?:partner(?:ship|ed|ing)?|collaborat(?:ion|ing|ed)?)\b/i.test(clean) ||
    /\bannouncing\s+(?:our|a|the)?\s*(?:new\s+)?(?:strategic\s+)?(?:partner(?:ship|s)?|collaboration)\b/i.test(clean) ||
    /\b(?:teamed|teaming)\s+up\s+with\b|\bjoined\s+forces\s+with\b|\b(?:entered|formed|signed)\s+(?:a|an)\s+(?:strategic\s+)?(?:partnership|collaboration)\b/i.test(clean) ||
    // Mainnet Live launches
    /\b(?:arc\s+)?mainnet\s+(?:is\s+)?(?:now\s+|officially\s+)?live\b/i.test(clean) ||
    /\b(?:now\s+|officially\s+)?live\s+on\s+(?:arc\s+)?mainnet\b/i.test(clean) ||
    /\b(?:activated|shipped|deployed|enabled|rolled\s+out|available)\s+on\s+(?:arc\s+)?mainnet\b/i.test(clean)
  )
}

function isNewArcTopic(text) {
  if (!text) return false
  const t = text.toLowerCase()
  if (!t.includes('community.arc.io') && !t.includes('arc house')) return false
  return (
    /(?:is|are)\s+(?:now\s+)?live/i.test(t)        ||
    /live\s+on\s+arc|live!/i.test(t)               ||
    /new.*(?:group|community|club|topic)/i.test(t) ||
    /launched|announcing/i.test(t)
  )
}

function hasQuantumPendingOrFuture(segment) {
  const t = String(segment || '').toLowerCase()
  return /coming\s+soon|live\s+coming|coming\s+to\s+(?:arc\s+)?mainnet|live\s+soon|soon\s+(?:to\s+be\s+)?live|soon\s+on\s+(?:arc\s+)?mainnet|\bpending\b|in\s+progress|work\s+in\s+progress|under\s+(?:review|audit|testing|development)|in\s+development|being\s+(?:tested|built|upgraded|prepared|audited|rolled\s+out)|will\s+(?:soon\s+)?(?:be\s+)?(?:live|active|upgraded|migrated|enabled|enforced|launched|deployed|rolled\s+out|using|transition(?:ed)?)|going\s+(?:to\s+)?(?:be\s+)?(?:live|upgrade)|set\s+to\s+(?:go\s+live|upgrade|launch|roll\s+out)|slated\s+(?:for|to)|planned\s+(?:for|to)|plan(?:s|ning)?\s+to\b|aim(?:s|ing)?\s+to\b|intend(?:s|ing)?\s+to\b|hope(?:s|ing)?\s+to\b|expect(?:ed|ing)?\s+to\b|target(?:ed|ing)?\s+(?:for|to)|would\s+(?:like|love)\s+to|\b(?:could|might|would|should)\s+(?:be\s+)?(?:live|upgrade|use|enable|launch)|not\s+yet\s+(?:live|active|upgraded|enabled|operational|on\s+mainnet)|isn'?t\s+(?:yet\s+)?live|aren'?t\s+(?:yet\s+)?live|pre-?mainnet|\bupcoming\b|\broadmap\b|\brumored\b|\brumoured\b|\bin\s+the\s+future\b|\bnext\s+(?:week|month|quarter|year|phase|step)\b|\bq[1-4]\s+20\d\d\b/.test(t)
}

function isPostQuantumMainnetLive(text, handle = '') {
  if (!text) return false
  const clean = String(text).replace(/https?:\/\/\S+/gi, ' ').replace(/\s+/g, ' ').trim()
  if (!mentionsArc(clean, handle)) return false

  const pqRe = /\b(?:post[-\s]?quantum|quantum[-\s]?(?:resistant|safe|secure|proof)|pq\s+(?:sig(?:nature)?s?|keys?|signing))\b/i
  if (!pqRe.test(clean)) return false

  const keyScopeRe = /\b(?:keys?|signatures?|sigs?|admin|mint(?:ing)?|custody|custodial|treasury|signers?|signing|multisig|authorities|authority)\b/i
  if (!keyScopeRe.test(clean)) return false

  const sentences = clean
    .split(/(?<=[.!?\n])\s+/)
    .map(s => s.trim())
    .filter(Boolean)

  for (let i = 0; i < sentences.length; i++) {
    const cur = sentences[i]
    if (!pqRe.test(cur)) continue

    const prev = i > 0 ? sentences[i - 1] : ''
    const next = i + 1 < sentences.length ? sentences[i + 1] : ''
    const pairNext = next && /\b(?:arc\s+)?mainnet\b/i.test(next) && !pqRe.test(next)
    const combined = pairNext ? `${cur} ${next}` : cur

    if (!/\b(?:arc\s+)?mainnet\b/i.test(combined)) continue

    // Reject testnet-only announcements that do not explicitly confirm live on Arc mainnet
    if (
      /\btestnet\b/i.test(combined) &&
      !/\b(?:now\s+|officially\s+|already\s+|actively\s+)?live\s+on\s+(?:arc\s+)?mainnet\b/i.test(combined)
    ) {
      continue
    }

    const activeConfirmRe =
      /\b(?:is|are|have\s+been|has\s+been)\s+(?:now\s+|officially\s+|actively\s+|fully\s+)?(?:live|active|upgraded|migrated|enabled|enforced|operational|secured|protected|using\s+post[-\s]?quantum)\b|\b(?:now\s+|officially\s+|actively\s+)?(?:live|active)\s+on\s+(?:arc\s+)?mainnet\b|\bactively\s+using\s+(?:post[-\s]?quantum|quantum[-\s]?(?:resistant|safe|secure|proof)|pq)\b|\bupgraded\b.{0,80}\b(?:to|with)\s+(?:post[-\s]?quantum|quantum[-\s]?(?:resistant|safe|secure|proof)|pq)\b/i
    if (!activeConfirmRe.test(combined)) continue

    if (hasQuantumPendingOrFuture(combined) || hasContradiction(combined)) continue
    if (prev && /\b(?:roadmap|upcoming|coming\s+soon|planned|future|soon)\b/i.test(prev) && !/\bnow\s+(?:live|active)\b/i.test(combined)) {
      continue
    }
    if (keyScopeRe.test(combined)) return true
  }

  return false
}

// ─── PER-ENTITY CONTEXT HELPERS ───────────────────────────────────────────────
// After extracting entity names, we check the ~100 chars AROUND each entity
// in the full post to decide if THAT specific entity is live or coming-soon.
// This handles mixed posts like:
//   "X is live on Arc! And Y will be live soon." → X counts, Y does not.
//   "X is live on Arc and in between Y is live too" → both count.

// Get the surrounding text window (~100 chars) around where entityName appears
function getEntityContext(text, entityName) {
  if (entityName.startsWith('_')) return text // generic marker — use whole text
  const idx = text.toLowerCase().indexOf(entityName.toLowerCase())
  if (idx === -1) return text // fallback: use whole text
  const start = Math.max(0, idx - 100)
  const end   = Math.min(text.length, idx + entityName.length + 100)
  return text.slice(start, end)
}

// Check if a local context window contains contradiction / future-speculation words
// (milestone is NOT live/confirmed yet — it's coming soon, rumored, or planned)
function hasContradiction(contextText) {
  const t = contextText.toLowerCase()
  return /coming\s+soon|will\s+(?:soon\s+)?(?:be\s+live|launch|partner|collaborate)|going\s+to\s+(?:partner|collaborate|launch)|coming\s+to\s+arc|arc\s+studio|soon\s+on\s+arc|launching\s+soon|planned\s+for|plan(?:s|ning)?\s+to\s+(?:launch|integrate|partner|collaborate)|hope(?:s|ing)?\s+to\s+(?:partner|collaborate)|expect(?:ed|ing)?\s+to\b|\b(?:could|might|would|should)\s+(?:partner|collaborate)\b|will\s+launch|not\s+yet\s+live|not\s+(?:a|an)\s+(?:official\s+)?(?:partnership|collaboration)|no\s+(?:partnership|collaboration)|upcoming|rumored|rumoured|in\s+the\s+future|next\s+week|next\s+month|in\s+talks|would\s+love\s+to|under\s+development|in\s+development|roadmap|target\s+date|targeted\s+for/.test(t)
}

// ─── ENTITY EXTRACTORS ────────────────────────────────────────────────────────
// Extract ALL entity names that appear near a live integration, partnership,
// collaboration, or mainnet-live signal in the post.
// Contradictions are NOT checked here — they are checked per-entity in the caller.

function extractIntegrationEntities(text, handle = '') {
  const found = new Set()
  const t = text.replace(/https?:\/\/\S+/gi, ' ').replace(/\s+/g, ' ').trim() // strip URLs first

  // Pattern: "@Handle is [now] live / launched / deployed / building on Arc"
  for (const m of t.matchAll(/([@\w][\w.-]{1,30})\s+(?:is|are|has)\s+(?:now\s+)?(?:live|launched|deployed|building)\s+on\s+arc/gi)) {
    const name = m[1].replace(/^@/, '').trim().toLowerCase()
    if (name && !/^(it|this|that|the|we|now|officially|just|arc)$/.test(name)) found.add(name)
  }
  // Pattern: "Project now supports / integrated with Arc"
  for (const m of t.matchAll(/([@\w][\w.-]{1,30})\s+now\s+(?:supports|integrated\s+with)\s+arc/gi)) {
    const name = m[1].replace(/^@/, '').trim().toLowerCase()
    if (name && !/^(it|this|that|the|we|arc)$/.test(name)) found.add(name)
  }
  // Pattern: "[Now] live on Arc [mainnet]: ProjectName" or "Live on Arc — ProjectName"
  for (const m of t.matchAll(/(?:now\s+)?live\s+on\s+arc[\w\s,-]{0,15}[:\-–—]\s*([\w@][\w.\-\s]{1,30})/gi)) {
    const name = m[1].replace(/@/g, '').trim().toLowerCase().split(/\s+and\s+|\s*[,&]\s*/)[0]
    if (name && name.length > 1) found.add(name)
  }
  // Pattern: "@A and @B are [both] [now] live on Arc" — multi-entity in one tweet
  for (const m of t.matchAll(/([@\w][\w.-]{1,20})\s+and\s+([@\w][\w.-]{1,20})\s+are\s+(?:both\s+)?(?:now\s+)?live\s+on\s+arc/gi)) {
    found.add(m[1].replace(/^@/, '').toLowerCase())
    found.add(m[2].replace(/^@/, '').toLowerCase())
  }
  // Pattern: "X, Y and Z are live on Arc" (3+ entities comma-separated)
  const multiMatch = t.match(/((?:[@\w][\w.-]{1,20}(?:\s*[,&]\s*|\s+and\s+)){2,})are\s+(?:both\s+)?(?:now\s+)?live\s+on\s+arc/i)
  if (multiMatch) {
    for (const name of multiMatch[1].split(/\s*[,&]\s*|\s+and\s+/).map(n => n.replace(/@/g, '').trim().toLowerCase()).filter(n => n.length > 1)) {
      found.add(name)
    }
  }
  // Partnership & collaboration patterns
  const partnerPatterns = [
    /\bpartner(?:ed|s|ing)?\s+with\s+([@\w][\w.&\- ]{1,32}?)(?=\s+(?:to|for|on|in|and|,|\.|!|\?|$))/gi,
    /\b(?:partnership|collaboration)\s+(?:with|between)\s+([@\w][\w.&\- ]{1,32}?)(?=\s+(?:to|for|on|in|and|,|\.|!|\?|$))/gi,
    /\bcollaborat(?:ed|es|ing)\s+with\s+([@\w][\w.&\- ]{1,32}?)(?=\s+(?:to|for|on|in|and|,|\.|!|\?|$))/gi,
    /\b(?:teamed|teaming)\s+up\s+with\s+([@\w][\w.&\- ]{1,32}?)(?=\s+(?:to|for|on|in|and|,|\.|!|\?|$))/gi,
    /\bjoined\s+forces\s+with\s+([@\w][\w.&\- ]{1,32}?)(?=\s+(?:to|for|on|in|and|,|\.|!|\?|$))/gi,
  ]
  for (const re of partnerPatterns) {
    for (const m of t.matchAll(re)) {
      const name = m[1].replace(/^@/, '').trim().toLowerCase()
      if (name && name.length > 1 && !/^(us|them|arc|a|an|the)$/.test(name)) found.add(name)
    }
  }
  // Generic fallback for mainnet live or ecosystem announcements without a parsed external entity
  if (found.size === 0 && isLiveIntegration(t, handle)) found.add('_arc_milestone_')
  return [...found]
}

function extractTopicEntities(text) {
  const found = new Set()
  const t = text.replace(/https?:\/\/\S+/gi, ' ')

  // "New Arc House group: GroupName [is/are live]" / "Arc House topic: GroupName"
  for (const m of t.matchAll(/(?:new\s+)?arc\s+house\s+(?:group|topic|community|club|space)[:\-–—\s]+([^\n!.,?@]{2,40}?)(?:\s+(?:is|are)\s+(?:now\s+)?live|$)/gi)) {
    const name = m[1].trim().toLowerCase()
    if (name && name.length > 1) found.add(name)
  }
  // "GroupName is/are [now] live on Arc House" — split "and" into two entities
  for (const m of t.matchAll(/([^\n]{2,40}?)\s+(?:is|are)\s+(?:now\s+)?live\s+on\s+arc\s+house/gi)) {
    const raw = m[1].trim().toLowerCase()
    if (/\s+and\s+/.test(raw)) {
      for (const part of raw.split(/\s+and\s+/).map(s => s.trim()).filter(s => s.length > 1)) {
        if (!/^(it|this|that|the|a|an)$/.test(part)) found.add(part)
      }
    } else {
      if (raw.length > 1 && !/^(it|this|that|the|a|an)$/.test(raw)) found.add(raw)
    }
  }
  // "community.arc.io/groups/name" slug — most reliable signal if present
  for (const m of t.matchAll(/community\.arc\.io\/(?:groups?|topics?|clubs?)\/([^\s/?#"']+)/gi)) {
    found.add(m[1].toLowerCase())
  }
  // Generic fallback
  if (found.size === 0 && isNewArcTopic(text)) found.add('_arc_house_topic_')
  return [...found]
}

// ─── CONDITION CHECKERS ───────────────────────────────────────────────────────
async function checkCondition(prediction, monitor) {
  const {
    condition_type,
    handle,
    threshold,
    tweet_id,
    last_tweet_id,
    last_pfp_url,
    last_verified,
    activation_timestamp,
  } = monitor

  // ── GROUP A: Account-level conditions ──────────────────────────────────────
  if (['follower_count', 'tweet_count', 'pfp_change', 'verification_change'].includes(condition_type)) {
    const user = await fetchUserProfile(handle)
    if (!user) return { error: `fxtwitter returned null profile for @${handle}` }

    if (condition_type === 'follower_count') {
      const current = user.followers ?? 0
      return {
        triggered: current >= parseInt(threshold),
        currentValue: `${current.toLocaleString()} followers`,
        rawData: { followers: current },
        updatedMonitor: monitor,
      }
    }

    if (condition_type === 'tweet_count') {
      const current = user.tweets ?? 0
      return {
        triggered: current >= parseInt(threshold),
        currentValue: `${current.toLocaleString()} tweets`,
        rawData: { tweets: current },
        updatedMonitor: monitor,
      }
    }

    if (condition_type === 'pfp_change') {
      const currentPfp = user.avatar_url ?? user.avatar ?? ''
      if (!last_pfp_url) {
        return {
          triggered: false,
          currentValue: 'Baseline PFP recorded',
          rawData: { pfp: currentPfp },
          updatedMonitor: { ...monitor, last_pfp_url: currentPfp },
        }
      }
      const changed = currentPfp !== last_pfp_url && currentPfp !== ''
      return {
        triggered: changed,
        currentValue: changed ? 'PFP changed' : 'No PFP change',
        rawData: { previous_pfp: last_pfp_url, current_pfp: currentPfp },
        updatedMonitor: changed ? { ...monitor, last_pfp_url: currentPfp } : monitor,
      }
    }

    if (condition_type === 'verification_change') {
      const currentVerified = user.verification?.verified ?? user.verified ?? false
      if (last_verified === null || last_verified === undefined) {
        return {
          triggered: false,
          currentValue: `Verified: ${currentVerified} (baseline recorded)`,
          rawData: { verified: currentVerified },
          updatedMonitor: { ...monitor, last_verified: currentVerified },
        }
      }
      const changed = currentVerified !== last_verified
      return {
        triggered: changed,
        currentValue: changed ? `Verification changed to ${currentVerified}` : `Verified: ${currentVerified} (no change)`,
        rawData: { previous: last_verified, current: currentVerified },
        updatedMonitor: changed ? { ...monitor, last_verified: currentVerified } : monitor,
      }
    }
  }

  // ── new_post: triggers when @handle posts any tweet after activation ────────
  if (condition_type === 'new_post') {
    const activationTs = activation_timestamp ?? 0
    const tweets = await fetchTweetsViaRss(handle)

    if (tweets.length === 0) {
      return { error: `No tweets found via RSS for @${handle}` }
    }

    const latestTweet = tweets[0]
    const latestId    = latestTweet.id

    if (!last_tweet_id) {
      console.log(`    📝 Baseline recorded: latest tweet ID = ${latestId} (${latestTweet.pubDate})`)
      return {
        triggered: false,
        currentValue: `Baseline recorded: ${latestId}`,
        rawData: { tweet_id: latestId, timestamp: latestTweet.timestamp },
        updatedMonitor: { ...monitor, last_tweet_id: latestId },
      }
    }

    const isNew = latestId !== last_tweet_id && latestTweet.timestamp >= activationTs
    console.log(`    📊 new_post: latest=${latestId} | baseline=${last_tweet_id} | activationTs=${activationTs} | tweetTs=${latestTweet.timestamp} | isNew=${isNew}`)

    return {
      triggered: isNew,
      currentValue: isNew ? `New tweet: ${latestId} (${latestTweet.pubDate})` : `No new post (latest: ${latestId})`,
      rawData: {
        latest_tweet_id: latestId,
        last_tweet_id,
        timestamp: latestTweet.timestamp,
        activation_timestamp: activationTs,
        title: latestTweet.title?.slice(0, 100),
      },
      updatedMonitor: isNew ? { ...monitor, last_tweet_id: latestId } : monitor,
    }
  }

  // ── new_integration: counts @arc posts announcing live-on-mainnet launches ──
  if (condition_type === 'new_integration') {
    const target     = parseInt(threshold ?? '1', 10)
    const foundIds   = Array.isArray(monitor.found_integration_tweet_ids) ? monitor.found_integration_tweet_ids : []
    // Entity-level dedup: track which specific integrations we already counted (by name)
    const foundNames = new Set(Array.isArray(monitor.found_integration_names) ? monitor.found_integration_names : [])
    let   foundCount = typeof monitor.found_integration_count === 'number' ? monitor.found_integration_count : 0
    let   lastMatch  = monitor.last_integration_tweet ?? null
    // Post URL history — each confirmed match gets its tweet URL saved for verification
    const foundPosts = Array.isArray(monitor.found_integration_posts) ? [...monitor.found_integration_posts] : []

    const tweets = await withRetry(
      () => fetchTweetsViaRss(handle),
      undefined, undefined, `fetchTweetsViaRss(@${handle})`  // 2 attempts, 15s gap
    )
    const activationTs = activation_timestamp ?? 0
    const candidateTweets = tweets.filter(t => t.timestamp >= activationTs && !foundIds.includes(t.id))
    const lastScanned = tweets[0] ? { id: tweets[0].id, text: (tweets[0].fullText ?? tweets[0].title ?? '').slice(0, 100), date: tweets[0].pubDate } : null

    const newlyFoundIds = []
    for (const tweet of candidateTweets) {
      // Use fullText (RSS description) as full post body — richer than title alone
      const postText = tweet.fullText ?? tweet.title ?? ''
      const isRepost = tweet.tweetAuthor && tweet.tweetAuthor.toLowerCase() !== handle.replace('@', '').toLowerCase()
      console.log(`    📄 Checking ${isRepost ? `repost from @${tweet.tweetAuthor}` : 'own tweet'} [${tweet.id}]: "${postText.slice(0, 60)}"`)

      // Step 1: Quick pre-filter — if full RSS text shows no live ecosystem signal, skip fast
      if (!isLiveIntegration(postText, handle)) {
        newlyFoundIds.push(tweet.id)
        continue
      }

      // Step 2: Fetch complete tweet body via fxtwitter API for deepest verification
      // Use tweetAuthor from URL — for reposts this is the ORIGINAL author, not @arc
      let verifiedText = postText
      try {
        await new Promise(r => setTimeout(r, 1500)) // rate limit
        const tweetHandle = tweet.tweetAuthor ?? handle.replace('@', '')
        const fullTweet = await fetchTweet(tweetHandle, tweet.id)
        if (fullTweet?.text) verifiedText = fullTweet.text
      } catch (_) { /* fall back to RSS text */ }

      // Step 3: Re-validate on 100% of the text — catches contradictions in later sentences
      if (!isLiveIntegration(verifiedText, handle)) {
        console.log(`    ⚠️  Skipping — full post contradicts live claim: "${verifiedText.slice(0, 80)}"`)
        newlyFoundIds.push(tweet.id)
        continue
      }

      // Step 4: Extract specific integration / partnership / mainnet-live entities in this post
      const entities = extractIntegrationEntities(verifiedText, handle)
      console.log(`    🔍 Milestone candidate entities: [${entities.join(', ')}] in: "${verifiedText.slice(0, 80)}"`)

      // Step 5: Per-entity dedup + local contradiction check
      for (const entity of entities) {
        if (foundNames.has(entity)) {
          console.log(`    ⏭️  Already counted milestone "${entity}", skipping`)
          continue
        }
        // Check the LOCAL context of this specific entity — not the whole post
        const ctx = getEntityContext(verifiedText, entity)
        if (hasContradiction(ctx)) {
          console.log(`    ⚠️  "${entity}" context says coming-soon/speculation, skipping: "${ctx.slice(0, 80)}"`)
          continue
        }
        foundNames.add(entity)
        foundCount++
        if (!lastMatch) lastMatch = { id: tweet.id, url: tweet.url, text: verifiedText.slice(0, 100), date: tweet.pubDate, entity }
        // Save tweet URL for admin verification — shows which exact post confirmed this milestone
        foundPosts.push({ url: tweet.url, entity, text: verifiedText.slice(0, 120), date: tweet.pubDate })
        console.log(`    🤝 New ecosystem milestone confirmed: "${entity}" · ${verifiedText.slice(0, 60)}`)
        if (foundCount >= target) break
      }

      newlyFoundIds.push(tweet.id)
      if (foundCount >= target) break
      if (candidateTweets.indexOf(tweet) < candidateTweets.length - 1) {
        await new Promise(r => setTimeout(r, 1000))
      }
    }

    const allFoundIds = [...foundIds, ...newlyFoundIds]
    const triggered   = foundCount >= target
    const latestMatchedUrl = foundPosts[foundPosts.length - 1]?.url ?? lastMatch?.url ?? null
    const statusLine  = lastMatch
      ? `Found ${foundCount} of ${target} · Last: ${(lastMatch.text ?? '').slice(0, 60)}`
      : `Found ${foundCount} of ${target} · No integrations/partnerships yet`

    return {
      triggered,
      currentValue: statusLine,
      rawData: {
        found_count: foundCount,
        target,
        proof_url: latestMatchedUrl,
        last_match: lastMatch,
        last_scanned: lastScanned,
        found_names: [...foundNames],
        found_posts: foundPosts,
      },
      updatedMonitor: {
        ...monitor,
        found_integration_count:     foundCount,
        found_integration_tweet_ids: allFoundIds,
        found_integration_names:     [...foundNames],
        found_integration_posts:     foundPosts,
        last_integration_tweet:      lastMatch,
      },
    }
  }

  // ── new_topic: counts @arc posts (originals + reposts) announcing new Arc   ──
  // ── House community topics/groups that are LIVE right now                   ──
  if (condition_type === 'new_topic') {
    const target     = parseInt(threshold ?? '1', 10)
    const foundIds   = Array.isArray(monitor.found_topic_tweet_ids) ? monitor.found_topic_tweet_ids : []
    // Entity-level dedup: track which specific topic groups we already counted
    const foundNames = new Set(Array.isArray(monitor.found_topic_names) ? monitor.found_topic_names : [])
    let   foundCount = typeof monitor.found_topic_count === 'number' ? monitor.found_topic_count : 0
    let   lastMatch  = monitor.last_topic_tweet ?? null
    // Post URL history — each confirmed match gets its tweet URL saved for verification
    const foundPosts = Array.isArray(monitor.found_topic_posts) ? [...monitor.found_topic_posts] : []

    const tweets = await withRetry(
      () => fetchTweetsViaRss(handle),
      undefined, undefined, `fetchTweetsViaRss(@${handle})`  // 2 attempts, 15s gap
    )
    const activationTs = activation_timestamp ?? 0
    const candidateTweets = tweets.filter(t => t.timestamp >= activationTs && !foundIds.includes(t.id))
    const lastScanned = tweets[0] ? { id: tweets[0].id, text: (tweets[0].fullText ?? tweets[0].title ?? '').slice(0, 100), date: tweets[0].pubDate } : null

    const newlyFoundIds = []
    for (const tweet of candidateTweets) {
      const postText = tweet.fullText ?? tweet.title ?? ''
      const isRepost = tweet.tweetAuthor && tweet.tweetAuthor.toLowerCase() !== handle.replace('@', '').toLowerCase()
      console.log(`    📄 Checking ${isRepost ? `repost from @${tweet.tweetAuthor}` : 'own tweet'} [${tweet.id}]: "${postText.slice(0, 60)}"`)

      // Step 1: Quick pre-filter on full RSS text
      if (!isNewArcTopic(postText)) {
        newlyFoundIds.push(tweet.id)
        continue
      }

      // Step 2: Fetch complete tweet body via API
      // Use tweetAuthor from URL — for reposts this is the ORIGINAL author, not @arc
      let verifiedText = postText
      try {
        await new Promise(r => setTimeout(r, 1500))
        const tweetHandle = tweet.tweetAuthor ?? handle.replace('@', '')
        const fullTweet = await fetchTweet(tweetHandle, tweet.id)
        if (fullTweet?.text) verifiedText = fullTweet.text
      } catch (_) { /* fall back to RSS text */ }

      // Step 3: Re-validate on complete text — full contradiction check
      if (!isNewArcTopic(verifiedText)) {
        console.log(`    ⚠️  Skipping — full post contradicts live topic claim: "${verifiedText.slice(0, 80)}"`)
        newlyFoundIds.push(tweet.id)
        continue
      }

      // Step 4: Extract specific group/topic names from full text
      const entities = extractTopicEntities(verifiedText)
      console.log(`    🔍 Topic candidate entities: [${entities.join(', ')}] in: "${verifiedText.slice(0, 80)}"`)

      // Step 5: Per-entity dedup + local contradiction check
      // For each found entity, we look at the ~100 chars AROUND it in the full post.
      // This handles: "X is live on Arc House! Y will be live soon." → X counts, Y does NOT.
      // If a repost or new tweet mentions the same group again → skipped by foundNames dedup.
      for (const entity of entities) {
        if (foundNames.has(entity)) {
          console.log(`    ⏭️  Already counted topic "${entity}", skipping`)
          continue
        }
        // Check the LOCAL context of this specific entity — not the whole post
        const ctx = getEntityContext(verifiedText, entity)
        if (hasContradiction(ctx)) {
          console.log(`    ⚠️  "${entity}" context says coming-soon/not-live yet, skipping: "${ctx.slice(0, 80)}"`)
          continue
        }
        foundNames.add(entity)
        foundCount++
        if (!lastMatch) lastMatch = { id: tweet.id, text: verifiedText.slice(0, 100), date: tweet.pubDate, entity }
        // Save tweet URL for admin verification — shows which exact post confirmed this entity
        foundPosts.push({ url: tweet.url, entity, text: verifiedText.slice(0, 120), date: tweet.pubDate })
        console.log(`    🏠 New Arc House topic confirmed: "${entity}" · ${verifiedText.slice(0, 60)}`)
        if (foundCount >= target) break
      }

      newlyFoundIds.push(tweet.id)
      if (foundCount >= target) break
      if (candidateTweets.indexOf(tweet) < candidateTweets.length - 1) {
        await new Promise(r => setTimeout(r, 1000))
      }
    }

    const allFoundIds = [...foundIds, ...newlyFoundIds]
    const triggered   = foundCount >= target
    const statusLine  = lastMatch
      ? `Found ${foundCount} of ${target} · Last: ${(lastMatch.text ?? '').slice(0, 60)}`
      : `Found ${foundCount} of ${target} · No topics yet`

    return {
      triggered,
      currentValue: statusLine,
      rawData: { found_count: foundCount, target, last_match: lastMatch, last_scanned: lastScanned, found_names: [...foundNames], found_posts: foundPosts },
      updatedMonitor: {
        ...monitor,
        found_topic_count:     foundCount,
        found_topic_tweet_ids: allFoundIds,
        found_topic_names:     [...foundNames],
        found_topic_posts:     foundPosts,
        last_topic_tweet:      lastMatch,
      },
    }
  }

  // ── post_quantum_live: confirms sensitive keys upgraded/active with PQ sigs live on Arc mainnet ──
  if (condition_type === 'post_quantum_live') {
    const checkedIds = Array.isArray(monitor.post_quantum_checked_ids) ? monitor.post_quantum_checked_ids : []
    const tweets = await withRetry(
      () => fetchTweetsViaRss(handle),
      undefined, undefined, `fetchTweetsViaRss(@${handle})`
    )
    const activationTs = activation_timestamp ?? 0
    const candidateTweets = tweets.filter(t => t.timestamp >= activationTs && !checkedIds.includes(t.id))
    const lastScanned = tweets[0]
      ? { id: tweets[0].id, text: (tweets[0].fullText ?? tweets[0].title ?? '').slice(0, 100), date: tweets[0].pubDate }
      : null

    const newlyCheckedIds = []
    let matchedPost = monitor.last_post_quantum_tweet ?? null
    let triggered = Boolean(matchedPost)

    if (!triggered) {
      for (const tweet of candidateTweets) {
        const postText = tweet.fullText ?? tweet.title ?? ''
        const isRepost = tweet.tweetAuthor && tweet.tweetAuthor.toLowerCase() !== handle.replace('@', '').toLowerCase()
        console.log(`    📄 Checking ${isRepost ? `repost from @${tweet.tweetAuthor}` : 'own tweet'} [${tweet.id}] for PQ live: "${postText.slice(0, 60)}"`)

        // Quick pre-filter: must at least mention quantum / post-quantum or PQ before fetching full tweet body
        if (!/\b(?:post[-\s]?quantum|quantum[-\s]?(?:resistant|safe|secure|proof)|pq\s+(?:sig(?:nature)?s?|keys?|signing))\b/i.test(postText)) {
          newlyCheckedIds.push(tweet.id)
          continue
        }

        let verifiedText = postText
        try {
          await new Promise(r => setTimeout(r, 1500))
          const tweetHandle = tweet.tweetAuthor ?? handle.replace('@', '')
          const fullTweet = await fetchTweet(tweetHandle, tweet.id)
          if (fullTweet?.text) verifiedText = fullTweet.text
        } catch (_) { /* fall back to RSS text */ }

        newlyCheckedIds.push(tweet.id)

        if (isPostQuantumMainnetLive(verifiedText, handle)) {
          matchedPost = {
            id: tweet.id,
            url: tweet.url,
            text: verifiedText.slice(0, 140),
            date: tweet.pubDate,
          }
          triggered = true
          console.log(`    🛡️ Post-quantum keys live on Arc mainnet confirmed: ${tweet.url}`)
          break
        } else {
          console.log(`    ⏭️  Mentions quantum but not confirmed live on Arc mainnet (pending/soon/testnet-only): "${verifiedText.slice(0, 80)}"`)
        }

        if (candidateTweets.indexOf(tweet) < candidateTweets.length - 1) {
          await new Promise(r => setTimeout(r, 1000))
        }
      }
    }

    const allCheckedIds = [...checkedIds, ...newlyCheckedIds]
    const statusLine = matchedPost
      ? `Confirmed live on Arc mainnet: ${(matchedPost.text ?? '').slice(0, 65)}`
      : `Monitoring @${handle} · Not yet confirmed live on Arc mainnet`

    return {
      triggered,
      currentValue: statusLine,
      rawData: {
        proof_url: matchedPost?.url ?? null,
        matched_post: matchedPost,
        reason: matchedPost ? `Post-quantum sensitive keys confirmed live on Arc mainnet (${matchedPost.text})` : null,
        last_scanned: lastScanned,
      },
      updatedMonitor: {
        ...monitor,
        post_quantum_checked_ids: allCheckedIds,
        last_post_quantum_tweet: matchedPost,
      },
    }
  }

  // ── GROUP B: Next tweet after activation ────────────────────────────────────
  if (['next_tweet_views', 'next_tweet_likes', 'next_tweet_reposts', 'next_tweet_replies'].includes(condition_type)) {
    const activationTs = activation_timestamp ?? 0
    let trackingId = monitor.tracking_tweet_id ?? null

    if (!trackingId) {
      const tweets = await fetchTweetsViaRss(handle)
      const afterActivation = tweets.filter(t => t.timestamp >= activationTs)
      if (afterActivation.length === 0) {
        return {
          triggered: false,
          currentValue: 'Waiting for new tweet after activation',
          rawData: { latest_tweet_id: tweets[0]?.id },
          updatedMonitor: monitor,
        }
      }
      const target = afterActivation[afterActivation.length - 1]
      trackingId = target.id
      console.log(`  Found target tweet for @${handle}: ${trackingId} (${target.pubDate})`)
    }

    const tweet = await fetchTweet(handle, trackingId)
    if (!tweet) return { error: `Could not fetch tweet ${trackingId}` }

    const metricMap = {
      next_tweet_views:   { key: 'views',    label: 'views'   },
      next_tweet_likes:   { key: 'likes',    label: 'likes'   },
      next_tweet_reposts: { key: 'retweets', label: 'reposts' },
      next_tweet_replies: { key: 'replies',  label: 'replies' },
    }
    const { key, label } = metricMap[condition_type]
    const current = tweet[key] ?? 0

    return {
      triggered: current >= parseInt(threshold),
      currentValue: `${current.toLocaleString()} ${label}`,
      rawData: { tweet_id: trackingId, [key]: current },
      updatedMonitor: { ...monitor, tracking_tweet_id: trackingId },
    }
  }

  // ── GROUP C: Specific tweet by URL ─────────────────────────────────────────
  if (['post_views', 'post_likes', 'post_reposts', 'post_replies'].includes(condition_type)) {
    if (!tweet_id) return { error: 'tweet_id missing for specific tweet condition' }

    const tweet = await fetchTweet(handle, tweet_id)
    if (!tweet) return { error: `Could not fetch tweet ${tweet_id} from @${handle}` }

    const metricMap = {
      post_views:   { key: 'views',    label: 'views'   },
      post_likes:   { key: 'likes',    label: 'likes'   },
      post_reposts: { key: 'retweets', label: 'reposts' },
      post_replies: { key: 'replies',  label: 'replies' },
    }
    const { key, label } = metricMap[condition_type]
    const current = tweet[key] ?? 0

    return {
      triggered: current >= parseInt(threshold),
      currentValue: `${current.toLocaleString()} ${label}`,
      rawData: { tweet_id, [key]: current },
      updatedMonitor: monitor,
    }
  }

  return { error: `Unknown condition_type: ${condition_type}` }
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────
async function run() {
  console.log('════════════════════════════════════════')
  console.log(' X RESOLVER — Eco Calls')
  console.log(` Started: ${new Date().toISOString()}`)
  console.log(`   Admin: ${account.address}`)
  console.log(`   Chain: Arc Testnet (5042002)`)
  console.log('════════════════════════════════════════\n')

  const { data: predictions, error: fetchError } = await supabase
    .from('predictions_display')
    .select('id, title, status, deadline, x_monitor')
    .eq('status', 'open')
    .not('x_monitor', 'is', null)

  if (fetchError) {
    console.error('Failed to fetch predictions:', fetchError.message)
    process.exit(1)
  }

  if (!predictions || predictions.length === 0) {
    console.log('No predictions with X monitoring active. Nothing to do.')
    return
  }

  console.log(`Found ${predictions.length} prediction(s) to monitor:\n`)

  for (const pred of predictions) {
    const monitor   = pred.x_monitor
    const handle    = monitor.handle    ?? 'unknown'
    const condition = monitor.condition_type ?? 'unknown'

    console.log(`─── Prediction #${pred.id}: ${pred.title.slice(0, 60)}`)
    console.log(`    @${handle} · ${condition}`)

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
          prediction_id: pred.id,
          handle,
          condition_type: condition,
          current_value: `Already ${dbStatus} on-chain`,
          threshold: String(monitor.threshold ?? ''),
          triggered: false,
          action_taken: `Synced status (${dbStatus}) from chain — skipped lockBetting`,
          checked_at: new Date().toISOString(),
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
        // Sync Supabase status to 'locked' so it doesn't loop on next run
        const { error: dlLockErr } = await supabase
          .from('predictions_display')
          .update({ status: 'locked' })
          .eq('id', pred.id)
          .eq('status', 'open')
        if (dlLockErr) console.warn(`    ⚠️  Failed to update status to locked in DB: ${dlLockErr.message}`)
        await supabase.from('x_monitor_logs').insert({
          prediction_id: pred.id,
          handle,
          condition_type: condition,
          current_value: 'Deadline passed — bet auto-locked',
          threshold: String(monitor.threshold ?? ''),
          triggered: false,
          action_taken: 'Deadline passed — status set to locked in DB',
          checked_at: new Date().toISOString(),
        })
        continue
      }
    }

    // Rate-limit: 1.5s between API calls to avoid fxtwitter blocks
    await new Promise(r => setTimeout(r, 1500))

    const result = await checkCondition(pred, monitor).catch(e => ({ error: e?.message ?? String(e) }))

    if (result.error) {
      console.log(`    ⚠️  Error: ${result.error}`)
      await supabase.from('x_monitor_logs').insert({
        prediction_id: pred.id,
        handle,
        condition_type: condition,
        current_value: 'Error',
        threshold: String(monitor.threshold ?? ''),
        triggered: false,
        action_taken: null,
        error: result.error,
        checked_at: new Date().toISOString(),
      })
      continue
    }

    const thresholdDisplay = (monitor.threshold !== undefined && monitor.threshold !== null && monitor.threshold !== '')
      ? monitor.threshold
      : 'change detected'

    // ── Professional status display per condition type ──────────────────────
    if (condition === 'follower_count' || condition === 'tweet_count') {
      const tgt    = monitor.threshold ? parseInt(monitor.threshold).toLocaleString() : '—'
      const curNum = parseInt((result.currentValue || '0').replace(/[^0-9]/g, ''))
      const pct    = monitor.threshold ? Math.round((curNum / parseInt(monitor.threshold)) * 100) : null
      console.log(`    Current:  ${result.currentValue}`)
      console.log(`    Target:   ${tgt}`)
      if (pct !== null) console.log(`    Progress: ${pct}%`)
    } else if (condition === 'new_post') {
      console.log(`    Status:   ${result.currentValue}`)
      if (monitor.last_tweet_id) console.log(`    Baseline: tweet ID ${monitor.last_tweet_id}`)
    } else if (condition === 'new_integration') {
      const rd = result.rawData ?? {}
      console.log(`    Found:    ${rd.found_count ?? 0} of ${rd.target ?? '?'} integrations live on mainnet`)
      if (rd.last_match) console.log(`    Last:     ${(rd.last_match.text ?? '').slice(0, 70)}`)
      else               console.log(`    Last:     none yet`)
    } else if (condition === 'new_topic') {
      const rd = result.rawData ?? {}
      console.log(`    Found:    ${rd.found_count ?? 0} of ${rd.target ?? '?'} Arc House topics live`)
      if (rd.last_match) console.log(`    Last:     ${(rd.last_match.text ?? '').slice(0, 70)}`)
      else               console.log(`    Last:     none yet`)
    } else if (condition === 'post_quantum_live') {
      console.log(`    Status:   ${result.currentValue}`)
      if (result.rawData?.proof_url) console.log(`    Proof:    ${result.rawData.proof_url}`)
    } else if (condition === 'pfp_change' || condition === 'verification_change') {
      console.log(`    Status:   ${result.currentValue}`)
    } else if (condition.startsWith('next_tweet') || condition.startsWith('post_')) {
      const tgt = monitor.threshold ? parseInt(monitor.threshold).toLocaleString() : '—'
      console.log(`    Current:  ${result.currentValue}`)
      console.log(`    Target:   ${tgt}`)
      if (monitor.tracking_tweet_id) console.log(`    Tracking: tweet ID ${monitor.tracking_tweet_id}`)
    } else {
      console.log(`    Current:  ${result.currentValue}`)
      console.log(`    Target:   ${thresholdDisplay}`)
    }
    console.log(`    Status:   ${result.triggered ? '🔒 TRIGGERED' : '👀 monitoring'}`)

    // Persist updated monitor state (last_tweet_id, tracking_tweet_id, last_pfp_url, etc.)
    if (result.updatedMonitor && JSON.stringify(result.updatedMonitor) !== JSON.stringify(monitor)) {
      const { error: updateErr } = await supabase
        .from('predictions_display')
        .update({ x_monitor: result.updatedMonitor })
        .eq('id', pred.id)
      if (updateErr) console.warn(`    ⚠️  Failed to update x_monitor state: ${updateErr.message}`)
    }

    // Always log the check result — but mark triggered=false here (before on-chain lock attempt)
    // A second log with triggered=true is written only after lockBetting confirms on-chain.
    await supabase.from('x_monitor_logs').insert({
      prediction_id: pred.id,
      handle,
      condition_type: condition,
      current_value: result.currentValue,
      threshold: String(monitor.threshold ?? ''),
      triggered: false,
      action_taken: result.triggered ? 'Condition met — attempting on-chain lock' : null,
      raw_data: result.rawData ?? null,
      checked_at: new Date().toISOString(),
    })

    if (result.triggered) {
      try {
        console.log(`    🔒 Locking prediction #${pred.id} on Arc Testnet...`)
        const maxFeePerGas = await getMaxFeePerGas()
        const txHash = await walletClient.writeContract({
          address: BETTING_POOL,
          abi: LOCK_ABI,
          functionName: 'lockBetting',
          args: [BigInt(pred.id)],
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
            prediction_id: pred.id,
            handle,
            condition_type: condition,
            current_value: result.currentValue,
            threshold: String(monitor.threshold ?? ''),
            triggered: true,
            action_taken: `Locked on-chain — tx: ${txHash}`,
            raw_data: { ...(result.rawData && typeof result.rawData === 'object' ? result.rawData : {}), tx_hash: txHash },
            checked_at: new Date().toISOString(),
          })
        } else {
          console.error(`    ❌ Lock tx reverted: ${txHash}`)
          await supabase.from('x_monitor_logs').insert({
            prediction_id: pred.id,
            handle,
            condition_type: condition,
            current_value: result.currentValue,
            triggered: false,
            action_taken: null,
            error: `Lock tx reverted: ${txHash}`,
            checked_at: new Date().toISOString(),
          })
        }
      } catch (e) {
        const errMsg = e?.shortMessage ?? e?.message ?? 'Unknown error'
        console.error(`    ❌ Lock failed: ${errMsg}`)
        await supabase.from('x_monitor_logs').insert({
          prediction_id: pred.id,
          handle,
          condition_type: condition,
          current_value: result.currentValue,
          triggered: false,
          action_taken: null,
          error: `Lock tx failed: ${errMsg}`,
          checked_at: new Date().toISOString(),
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
