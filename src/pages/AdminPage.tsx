import { useState, useEffect } from 'react'
import { useAccount, useSwitchChain, useWalletClient } from 'wagmi'
import { useNavigate } from 'react-router-dom'
import { useSessionWallet, getMaxFeePerGas, publicClient } from '../contexts/SessionWalletContext'
import { arc, EXPLORER_URL } from '../config'
import { useToast } from '../contexts/ToastContext'
import { supabase, type DbPrediction, type DbTemplate, type DbXMonitorLog, type XMonitorConfig } from '../lib/supabase'
import { invokeEcoSync, getAdminAuth, invalidateClientCaches, fileToBase64 } from '../lib/ecoSync'
import { safeImageUrl } from '../utils/format'
import { BETTING_POOL_ADDRESS, ACHIEVEMENT_REGISTRY_ADDRESS, ADMIN_WALLETS } from '../constants'

type ResolverPrediction = Pick<DbPrediction, 'id' | 'title' | 'deadline' | 'x_monitor' | 'eco_monitor' | 'status' | 'category'>
import { BETTING_POOL_ABI, ACHIEVEMENT_REGISTRY_ABI } from '../abis'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import {
  IconAlertTriangle,
  IconBolt,
  IconBook,
  IconChartBar,
  IconCheck,
  IconCpu,
  IconEdit,
  IconExternalLink,
  IconLock,
  IconRadar,
  IconRefund,
  IconShield,
  IconSparkle,
  IconTarget,
  IconTrophy,
  IconXMark,
} from '../components/Icons'

type AdminTab = 'predictions' | 'resolver'
type PredictionSubTab = 'active' | 'history'

const X_CONDITION_GROUPS = [
  {
    label: 'Account',
    options: [
      { value: 'new_post', label: 'New Post Appeared' },
      { value: 'follower_count', label: 'Follower Count' },
      { value: 'tweet_count', label: 'Total Posts Count (All-Time)' },
      { value: 'pfp_change', label: 'Profile Picture Changed' },
      { value: 'verification_change', label: 'Verification Changed' },
    ],
  },
  {
    label: 'Arc Ecosystem (via X)',
    options: [
      { value: 'new_integration', label: 'Integration / Partnership / Mainnet Live' },
      { value: 'new_topic', label: 'New Arc House Topic Live' },
      { value: 'post_quantum_live', label: 'Post-Quantum Keys Live on Mainnet' },
    ],
  },
  {
    label: 'Next Tweet (after activation)',
    options: [
      { value: 'next_tweet_views', label: 'Next Tweet Views' },
      { value: 'next_tweet_likes', label: 'Next Tweet Likes' },
      { value: 'next_tweet_reposts', label: 'Next Tweet Reposts' },
      { value: 'next_tweet_replies', label: 'Next Tweet Replies' },
    ],
  },
  {
    label: 'Specific Tweet (needs URL)',
    options: [
      { value: 'post_views', label: 'Post Views' },
      { value: 'post_likes', label: 'Post Likes' },
      { value: 'post_reposts', label: 'Post Reposts' },
      { value: 'post_replies', label: 'Post Replies' },
    ],
  },
] as const

const ECO_CONDITION_GROUPS = [
  {
    label: 'Arc Mainnet Activity',
    options: [
      { value: 'total_transactions', label: 'Total Transactions', placeholder: 'e.g. 70000000' },
      { value: 'daily_transactions', label: 'Daily Transactions (24h)', placeholder: 'e.g. 1000000' },
      { value: 'total_blocks', label: 'Total Blocks', placeholder: 'e.g. 40000000' },
      { value: 'daily_gas_used', label: 'Daily Gas Used (24h)', placeholder: 'e.g. 150000000000' },
    ],
  },
  {
    label: 'Adoption & Contracts',
    options: [
      { value: 'total_addresses', label: 'Total Unique Addresses', placeholder: 'e.g. 5000000' },
      { value: 'verified_contracts', label: 'Verified Smart Contracts', placeholder: 'e.g. 200000' },
      { value: 'total_contracts', label: 'Total Deployed Contracts', placeholder: 'e.g. 5000000' },
    ],
  },
] as const

const X_CONDITION_LABELS: Record<string, string> = {
  new_post: 'New Post',
  pfp_change: 'Profile Picture Change',
  verification_change: 'Verification Change',
  follower_count: 'Followers',
  tweet_count: 'Total Posts Count (All-Time)',
  next_tweet_views: 'Next Tweet Views',
  next_tweet_likes: 'Next Tweet Likes',
  next_tweet_reposts: 'Next Tweet Reposts',
  next_tweet_replies: 'Next Tweet Replies',
  post_views: 'Specific Post Views',
  post_likes: 'Specific Post Likes',
  post_reposts: 'Specific Post Reposts',
  post_replies: 'Specific Post Replies',
  new_integration: 'Integration / Partnership / Mainnet Live',
  new_topic: 'New Arc House Topic Live',
  post_quantum_live: 'Post-Quantum Keys Live on Mainnet',
}

const ECO_CONDITION_LABELS: Record<string, string> = Object.fromEntries(
  ECO_CONDITION_GROUPS.flatMap(g => g.options.map(o => [o.value, o.label])),
)

function getEcoThresholdPlaceholder(conditionType: string): string {
  for (const group of ECO_CONDITION_GROUPS) {
    const match = group.options.find(o => o.value === conditionType)
    if (match) return match.placeholder
  }
  return 'e.g. 70000000'
}

function needsXNumericThreshold(conditionType: string): boolean {
  return !['pfp_change', 'new_post', 'verification_change', 'new_integration', 'new_topic', 'post_quantum_live'].includes(conditionType)
}

function isXCountCondition(conditionType: string): boolean {
  return conditionType === 'new_integration' || conditionType === 'new_topic'
}

function needsXTweetUrl(conditionType: string): boolean {
  return ['post_views', 'post_likes', 'post_reposts', 'post_replies'].includes(conditionType)
}

function extractTweetStatusId(url: string): string {
  const match = url.trim().match(/status\/(\d+)/)
  return match ? match[1] : url.trim()
}

function buildXMonitorPayload({
  handle,
  conditionType,
  threshold,
  tweetUrl,
  hasDeadline,
}: {
  handle: string
  conditionType: string
  threshold: string
  tweetUrl: string
  hasDeadline: boolean
}) {
  const cleanHandle = handle.replace(/^@+/, '').replace(/[^a-zA-Z0-9_]/g, '').trim()
  const tweetId = tweetUrl.trim() ? extractTweetStatusId(tweetUrl) : null
  return {
    handle: cleanHandle,
    condition_type: conditionType,
    threshold: threshold.trim() || null,
    tweet_id: tweetId,
    has_deadline: hasDeadline,
    activation_timestamp: Math.floor(Date.now() / 1000),
    last_tweet_id: null,
    last_pfp_url: null,
    last_verified: null,
    tracking_tweet_id: null,
    found_integration_count: 0,
    found_integration_tweet_ids: [],
    last_integration_tweet: null,
    found_topic_count: 0,
    found_topic_tweet_ids: [],
    last_topic_tweet: null,
    post_quantum_checked_ids: [],
    last_post_quantum_tweet: null,
  }
}

function buildEcoMonitorPayload({
  conditionType,
  threshold,
}: {
  conditionType: string
  threshold: string
}) {
  return {
    condition_type: conditionType,
    threshold: threshold.trim(),
    activation_timestamp: Math.floor(Date.now() / 1000),
    last_value: null,
    last_checked_at: null,
  }
}

function calcMonitorPct(current: number, target: number | null): number | null {
  if (!target || target <= 0) return null
  if (current >= target) return 100
  return Math.min(99, Math.floor((current / target) * 100))
}

type ResolverRawData = {
  proof_url?: string | null
  proof_label?: string | null
  reason?: string | null
  tx_hash?: string | null
  tweet_id?: string | null
  latest_tweet_id?: string | null
  matched_post?: { url?: string | null; text?: string | null } | null
  last_match?: { id?: string | null; url?: string | null; text?: string | null } | null
  found_posts?: { url?: string | null; text?: string | null; entity?: string | null }[] | null
}

function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const u = new URL(url.trim())
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null
  } catch {
    return null
  }
}

function extractTriggerProof(
  log: DbXMonitorLog,
  pred?: Pick<DbPrediction, 'x_monitor' | 'eco_monitor'> | null,
): { summary: string; proofUrl: string | null; proofLabel: string; txHash: string | null } {
  const raw = (log.raw_data && typeof log.raw_data === 'object' ? log.raw_data : {}) as ResolverRawData
  const isEco = log.handle === 'arc-mainnet' || log.handle === 'arc-testnet' || log.handle === 'arc-ecosystem'
  const cleanH = String(log.handle || '').replace(/^@+/, '').trim()
  const xm = pred?.x_monitor

  const lastFoundPostUrl = raw.found_posts?.length ? raw.found_posts[raw.found_posts.length - 1]?.url : null
  const xmFoundPosts = xm?.found_integration_posts?.length
    ? xm.found_integration_posts
    : (xm?.found_topic_posts ?? [])
  const xmLastPostUrl = xmFoundPosts.length ? xmFoundPosts[xmFoundPosts.length - 1]?.url : null
  const tweetId = raw.tweet_id || raw.latest_tweet_id || raw.last_match?.id || xm?.tracking_tweet_id || xm?.tweet_id
  const isDeadline = log.condition_type === 'deadline_expired'

  let proofUrl = safeExternalUrl(
    raw.proof_url
    ?? raw.matched_post?.url
    ?? lastFoundPostUrl
    ?? raw.last_match?.url
    ?? xm?.last_integration_tweet?.url
    ?? xm?.last_post_quantum_tweet?.url
    ?? xmLastPostUrl
    ?? (tweetId && cleanH && !isEco ? `https://x.com/${cleanH}/status/${tweetId}` : null),
  )

  let proofLabel = raw.proof_label || 'View X Post'
  if (isDeadline) {
    proofLabel = 'Deadline Reached'
  } else if (isEco) {
    if (!proofUrl) {
      proofUrl = log.condition_type === 'total_blocks'
        ? 'https://explorer.arc.io/blocks'
        : log.condition_type === 'verified_contracts'
          ? 'https://explorer.arc.io/verified-contracts'
          : 'https://explorer.arc.io'
    }
    proofLabel = raw.proof_label ? `Verify on ${raw.proof_label}` : 'Verify on Arc Mainnet Explorer'
  } else if (!proofUrl && cleanH) {
    proofUrl = safeExternalUrl(`https://x.com/${cleanH}`)
    proofLabel = `View @${cleanH}`
  }

  const txFromAction = log.action_taken?.match(/tx:\s*(0x[a-fA-F0-9]{64})/)?.[1] ?? null
  const txHash = raw.tx_hash || txFromAction

  const baseVal = raw.reason || log.current_value || log.action_taken || 'Condition triggered'
  const summary =
    !isDeadline && !raw.reason && log.threshold && !baseVal.includes(log.threshold)
      ? `${baseVal} (target: ${log.threshold})`
      : baseVal

  return { summary, proofUrl, proofLabel, txHash }
}

function ResolverProofStrip({
  log,
  pred,
}: {
  log: DbXMonitorLog
  pred?: Pick<DbPrediction, 'x_monitor' | 'eco_monitor'> | null
}) {
  const { summary, proofUrl, proofLabel, txHash } = extractTriggerProof(log, pred)
  return (
    <div style={{
      marginTop: 8,
      padding: '8px 11px',
      borderRadius: 9,
      background: 'rgba(74, 222, 128, 0.06)',
      border: '1px solid rgba(74, 222, 128, 0.22)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: '6px 12px',
      fontSize: 11.5,
    }}>
      <span style={{ color: 'var(--text-secondary)', lineHeight: 1.45, flex: '1 1 220px', wordBreak: 'break-word' }}>
        <strong style={{ color: 'var(--yes-color)', marginRight: 6 }}>Triggered:</strong>
        {summary}
      </span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
        {proofUrl && (
          <a
            href={proofUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono"
            style={{ color: 'var(--accent-bright)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}
          >
            {proofLabel} <IconExternalLink size={10} />
          </a>
        )}
        {txHash && (
          <a
            href={`${EXPLORER_URL}/tx/${txHash}`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono"
            style={{ color: 'var(--yes-color)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}
          >
            Lock TX <IconExternalLink size={10} />
          </a>
        )}
      </span>
    </div>
  )
}

const STATUS_COLORS: Record<string, { bg: string; color: string; border: string }> = {
  open:     { bg: 'rgba(74,222,128,0.12)',  color: '#4ade80', border: 'rgba(74,222,128,0.35)'  },
  locked:   { bg: 'rgba(251,191,36,0.12)',  color: '#fbbf24', border: 'rgba(251,191,36,0.35)'  },
  yes_wins: { bg: 'rgba(74,222,128,0.15)',  color: '#4ade80', border: 'rgba(74,222,128,0.4)'   },
  no_wins:  { bg: 'rgba(248,113,113,0.15)', color: '#f87171', border: 'rgba(248,113,113,0.4)'  },
  refunded: { bg: 'rgba(142,159,176,0.12)', color: '#8e9fb0', border: 'rgba(142,159,176,0.3)'  },
}

function StatusBadge({ status, isLocked }: { status: string; isLocked?: boolean }) {
  const displayStatus = isLocked ? 'locked' : status
  const c = STATUS_COLORS[displayStatus] ?? STATUS_COLORS.open
  const label = isLocked ? 'LOCKED' :
                status === 'yes_wins' ? 'YES WINS' :
                status === 'no_wins'  ? 'NO WINS' :
                status === 'open'     ? 'LIVE' : status.toUpperCase()
  return (
    <span style={{
      padding: '4px 10px', borderRadius: 999, fontSize: 10.5, fontWeight: 700,
      letterSpacing: '0.07em', textTransform: 'uppercase', flexShrink: 0,
      background: c.bg, color: c.color, border: `1px solid ${c.border}`,
      fontFamily: 'var(--font-mono)', display: 'inline-flex', alignItems: 'center', gap: 5,
    }}>
      {status === 'open' && !isLocked && (
        <span className="live-dot" style={{ width: 6, height: 6 }} />
      )}
      {isLocked && <IconLock size={10} />}
      {status === 'yes_wins' && !isLocked && <IconCheck size={10} />}
      {status === 'no_wins' && !isLocked && <IconXMark size={10} />}
      {label}
    </span>
  )
}

function AdminModal({
  title,
  icon,
  children,
  onClose,
}: {
  title: string
  icon?: React.ReactNode
  children: React.ReactNode
  onClose: () => void
}) {
  return (
    <div
      className="modal-overlay"
      style={{ alignItems: 'center', padding: 20, zIndex: 9999 }}
      onClick={onClose}
    >
      <div
        className="modal-box"
        style={{
          background: 'rgba(5, 20, 44, 0.96)',
          border: '1px solid rgba(107, 158, 200, 0.34)',
          padding: '24px 26px',
          maxHeight: 'calc(100dvh - 40px)',
          overflowY: 'auto',
          animation: 'adminModalIn 200ms ease both',
        }}
        onClick={e => e.stopPropagation()}
      >
        <div className="modal-header" style={{ marginBottom: 16 }}>
          <h2 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 17.5 }}>
            {icon && <span style={{ color: 'var(--accent-bright)', display: 'inline-flex' }}>{icon}</span>}
            <span>{title}</span>
          </h2>
          <button onClick={onClose} className="modal-close" aria-label="Close modal">
            <IconXMark size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

export default function AdminPage() {
  const { address, status, chainId } = useAccount()
  const navigate = useNavigate()
  const { data: walletClient } = useWalletClient()
  const { switchChainAsync } = useSwitchChain()
  useSessionWallet() // keep context active
  const { showPending, showConfirmed, showFailed, dismiss } = useToast()

  const isAdmin = address ? ADMIN_WALLETS.includes(address.toLowerCase() as typeof ADMIN_WALLETS[number]) : false
  useEffect(() => {
    if (status !== 'reconnecting' && status !== 'connecting' && !isAdmin) navigate('/')
  }, [isAdmin, status, navigate])

  // Helper: call contract via connected main admin wallet (required for onlyAdmin)
  const adminWriteContract = async (
    params: { address: `0x${string}`; abi: never; functionName: string; args?: unknown[]; maxFeePerGas?: bigint }
  ): Promise<`0x${string}`> => {
    if (!walletClient) throw new Error('Main admin wallet not connected')
    if (chainId !== arc.id) {
      try {
        await switchChainAsync({ chainId: arc.id })
      } catch {
        throw new Error(`Please switch your wallet to Arc Testnet (Chain ID ${arc.id}) first`)
      }
    }
    return walletClient.writeContract({ ...params, chain: arc, account: walletClient.account })
  }

  const [tab, setTab] = useState<AdminTab>('predictions')
  const [predSubTab, setPredSubTab] = useState<PredictionSubTab>('active')
  const [predictions, setPredictions] = useState<DbPrediction[]>([])
  const [templates, setTemplates]     = useState<DbTemplate[]>([])
  const [resolverLogs, setResolverLogs] = useState<DbXMonitorLog[]>([])
  // Resolver tab state
  const [resolverSubTab, setResolverSubTab] = useState<'watching' | 'history'>('watching')
  const [openPredsForResolver, setOpenPredsForResolver] = useState<ResolverPrediction[]>([])
  const [resolverHistoryLogs, setResolverHistoryLogs] = useState<(DbXMonitorLog & { prediction_title?: string })[]>([])
  const [resolverLastRanAt, setResolverLastRanAt] = useState<Date | null>(null)
  const [resolverExpandedId, setResolverExpandedId] = useState<number | null>(null)
  const [resolverConfigForm, setResolverConfigForm] = useState<{
    handle: string; condition_type: string; threshold: string; tweet_url: string;
  }>({ handle: '', condition_type: '', threshold: '', tweet_url: '' })
  const [resolverActivating, setResolverActivating] = useState<number | null>(null)
  const [resolverType, setResolverType] = useState<'x' | 'eco' | ''>('')
  const [ecoConfigForm, setEcoConfigForm] = useState<{ condition_type: string; threshold: string }>({ condition_type: '', threshold: '' })
  const [resolverCategoryFilter, setResolverCategoryFilter] = useState<'all' | 'community_calls' | 'official_calls'>('all')
  const [resolverSearch, setResolverSearch] = useState('')
  const [loading, setLoading]         = useState(false)
  const [onChainLocks, setOnChainLocks] = useState<Record<number, boolean>>({})
  const [linkedAchievementPool, setLinkedAchievementPool] = useState<string | null>(null)
  const [linkingAchievementPool, setLinkingAchievementPool] = useState(false)
  const [importMarketId, setImportMarketId] = useState('')
  const [isBusy, setIsBusy]           = useState(false)

  // Modals
  const [lockModal, setLockModal]       = useState<DbPrediction | null>(null)
  const [declareModal, setDeclareModal] = useState<DbPrediction | null>(null)
  const [extendModal, setExtendModal]   = useState<{ pred: DbPrediction; newDeadline: string } | null>(null)
  const [deleteModal, setDeleteModal]   = useState<DbPrediction | null>(null)
  const [refundModal, setRefundModal]   = useState<DbPrediction | null>(null)
  const [bannerModal, setBannerModal]   = useState<DbPrediction | null>(null)
  const [editBannerFile, setEditBannerFile] = useState<File | null>(null)
  const [editBannerPreview, setEditBannerPreview] = useState<string | null>(null)
  const [editBannerUrl, setEditBannerUrl] = useState('')
  const [savingBanner, setSavingBanner] = useState(false)

  // Create form state
  const [cTitle, setCTitle]           = useState('')
  const [cDesc, setCDesc]             = useState('')
  const [descFocused, setDescFocused] = useState(false)
  const [cBannerFile, setCBannerFile] = useState<File | null>(null)
  const [bannerPreview, setBannerPreview] = useState<string | null>(null)
  const [cDeadline, setCDeadline]     = useState('')
  const [cNoDeadline, setCNoDeadline] = useState(false)
  const [cCategory, setCCategory]     = useState<'community_calls'|'official_calls'>('community_calls')
  const [cMonitorMode, setCMonitorMode] = useState<'none'|'x'|'eco'>('none')
  const [cHandle, setCHandle]         = useState('')
  const [cCondition, setCCondition]   = useState('follower_count')
  const [cThreshold, setCThreshold]   = useState('')
  const [cTweetUrl, setCTweetUrl]     = useState('')
  const [cEcoCondition, setCEcoCondition] = useState('total_transactions')
  const [cEcoThreshold, setCEcoThreshold] = useState('')
  const [creating, setCreating]       = useState(false)
  const [showPreview, setShowPreview] = useState(false)
  const [showTemplatesDropdown, setShowTemplatesDropdown] = useState(false)
  const [formErrors, setFormErrors]   = useState<Record<string, string>>({})

  const toLocalDatetimeInput = (ms: number) => {
    const d = new Date(ms - new Date().getTimezoneOffset() * 60_000)
    return d.toISOString().slice(0, 16)
  }
  const minDatetime = toLocalDatetimeInput(Date.now() + 60_000)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [resolverBalance, setResolverBalance] = useState<number | null>(null)
  const [pendingCreateSync, setPendingCreateSync] = useState<{
    txHash: `0x${string}`
    title: string
    category: 'community_calls' | 'official_calls'
    noDeadline: boolean
    bannerUrl: string
    xMonitor: Record<string, unknown> | null
    ecoMonitor?: Record<string, unknown> | null
    savedAt: number
  } | null>(() => {
    try {
      const raw = localStorage.getItem('arc_pending_admin_create')
      if (!raw) return null
      const parsed = JSON.parse(raw) as Partial<{
        txHash: `0x${string}`
        title: string
        category: 'community_calls' | 'official_calls'
        noDeadline: boolean
        bannerUrl: string
        xMonitor: Record<string, unknown> | null
        ecoMonitor?: Record<string, unknown> | null
        savedAt: number
      }>
      if (
        parsed &&
        typeof parsed.txHash === 'string' &&
        parsed.txHash.startsWith('0x') &&
        typeof parsed.title === 'string'
      ) {
        return {
          txHash: parsed.txHash,
          title: parsed.title,
          category: parsed.category === 'official_calls' ? 'official_calls' : 'community_calls',
          noDeadline: Boolean(parsed.noDeadline),
          bannerUrl: typeof parsed.bannerUrl === 'string' ? parsed.bannerUrl : '',
          xMonitor: parsed.xMonitor && typeof parsed.xMonitor === 'object' ? parsed.xMonitor : null,
          ecoMonitor: parsed.ecoMonitor && typeof parsed.ecoMonitor === 'object' ? parsed.ecoMonitor : null,
          savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
        }
      }
      return null
    } catch {
      return null
    }
  })

  const persistPendingCreateSync = (next: typeof pendingCreateSync) => {
    setPendingCreateSync(next)
    try {
      if (next) localStorage.setItem('arc_pending_admin_create', JSON.stringify(next))
      else localStorage.removeItem('arc_pending_admin_create')
    } catch { /* storage full */ }
  }

  const fetchAll = async (silent = false) => {
    if (!silent) setLoading(true)
    const [{ data: preds, error: predsErr }, { data: tmpl }, { data: logs }, { data: triggered }] = await Promise.all([
      supabase.from('predictions_display').select('*').order('id', { ascending: false }),
      supabase.from('templates').select('*').order('created_at', { ascending: false }),
      supabase.from('x_monitor_logs').select('*').order('checked_at', { ascending: false }).limit(80),
      supabase.from('x_monitor_logs').select('*').eq('triggered', true).order('checked_at', { ascending: false }).limit(50),
    ])
    if (predsErr) {
      setFetchError(predsErr.message)
    } else {
      setFetchError(null)
    }
    const titleMap: Record<number, string> = {}
    if (preds) {
      const typedPreds = preds as DbPrediction[]
      setPredictions(typedPreds)
      typedPreds.forEach(pr => { titleMap[pr.id] = pr.title })
      // Sync on-chain isBettingLocked state
      const activePreds = typedPreds.filter(pr => ['open', 'locked'].includes(pr.status))
      if (activePreds.length > 0) {
        Promise.allSettled(
          activePreds.map(pr => publicClient.readContract({
            address: BETTING_POOL_ADDRESS,
            abi: BETTING_POOL_ABI,
            functionName: 'isBettingLocked',
            args: [BigInt(pr.id)],
          }))
        ).then(results => {
          const locks: Record<number, boolean> = {}
          activePreds.forEach((pr, idx) => {
            const res = results[idx]
            if (res.status === 'fulfilled') locks[pr.id] = res.value
          })
          setOnChainLocks(locks)
        }).catch(() => {})
      }
    }
    if (tmpl)  setTemplates(tmpl as DbTemplate[])
    if (logs) {
      setResolverLogs(logs as DbXMonitorLog[])
      if (logs.length > 0) setResolverLastRanAt(new Date((logs[0] as DbXMonitorLog).checked_at))
    }
    if (triggered) {
      setResolverHistoryLogs(
        (triggered as DbXMonitorLog[]).map(l => ({
          ...l,
          prediction_title: titleMap[l.prediction_id] || `#${l.prediction_id}`,
        }))
      )
    }
    if (ACHIEVEMENT_REGISTRY_ADDRESS) {
      publicClient.readContract({
        address: ACHIEVEMENT_REGISTRY_ADDRESS,
        abi: ACHIEVEMENT_REGISTRY_ABI,
        functionName: 'bettingPool',
      }).then(addr => setLinkedAchievementPool(String(addr))).catch(() => {})
    }
    publicClient.getBalance({ address: '0x46f8Fe82c99dc96494a88F9c9D4a2647FFBCa874' })
      .then(bal => setResolverBalance(Number(bal / 10n ** 12n) / 1_000_000))
      .catch(() => {})
    if (!silent) setLoading(false)
  }

  const loadResolverData = async () => {
    const { data: preds } = await supabase
      .from('predictions_display')
      .select('id, title, deadline, x_monitor, eco_monitor, status, category')
      .eq('status', 'open')
      .order('created_at', { ascending: false })
    setOpenPredsForResolver((preds as ResolverPrediction[]) || [])

    const { data: latestLogs } = await supabase
      .from('x_monitor_logs')
      .select('*')
      .order('checked_at', { ascending: false })
      .limit(100)
    setResolverLogs(latestLogs as DbXMonitorLog[] || [])

    const { data: triggered } = await supabase
      .from('x_monitor_logs')
      .select('*')
      .eq('triggered', true)
      .order('checked_at', { ascending: false })
      .limit(50)
    if (triggered && triggered.length > 0) {
      const predIds = [...new Set(triggered.map((l: DbXMonitorLog) => l.prediction_id))]
      const { data: predTitles } = await supabase
        .from('predictions_display')
        .select('id, title')
        .in('id', predIds)
      const titleMap: Record<number, string> = {}
      if (predTitles) (predTitles as { id: number; title: string }[]).forEach(p => { titleMap[p.id] = p.title })
      setResolverHistoryLogs(
        (triggered as DbXMonitorLog[]).map(l => ({
          ...l,
          prediction_title: titleMap[l.prediction_id] || `#${l.prediction_id}`,
        }))
      )
    } else {
      setResolverHistoryLogs([])
    }
    if (latestLogs && latestLogs.length > 0) {
      setResolverLastRanAt(new Date((latestLogs[0] as DbXMonitorLog).checked_at))
    }
  }

  useEffect(() => { if (isAdmin) fetchAll() }, [isAdmin])
  useEffect(() => { if (isAdmin && tab === 'resolver') loadResolverData() }, [isAdmin, tab])

  // Realtime subscription on predictions_display
  useEffect(() => {
    const ch = supabase.channel('admin-predictions-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'predictions_display' }, () => {
        fetchAll(true) // silent=true: don't flash loading skeletons on live bet updates
      })
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [])

  // Handle banner selection with preview & cleanup
  const handleBannerFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 5 * 1024 * 1024) {
      setFormErrors(prev => ({ ...prev, banner: 'File exceeds 5MB limit' }))
      return
    }
    setFormErrors(prev => { const n = { ...prev }; delete n.banner; return n })
    setCBannerFile(file)
    setBannerPreview(prev => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev)
      return URL.createObjectURL(file)
    })
  }

  const clearBanner = () => {
    if (bannerPreview && bannerPreview.startsWith('blob:')) URL.revokeObjectURL(bannerPreview)
    setCBannerFile(null)
    setBannerPreview(null)
  }

  const handleSaveTemplate = async () => {
    if (!cTitle.trim()) {
      showFailed('Enter a title to save template')
      return
    }
    if (!walletClient || !address) { showFailed('Connect your main wallet first'); return }
    try {
      const adminAuth = await getAdminAuth(walletClient, address)
      await invokeEcoSync({
        action: 'save_template',
        adminAuth,
        title: cTitle.trim(),
        description: cDesc.trim(),
      })
      showConfirmed(undefined, 'Template saved!')
      const { data } = await supabase.from('templates').select('*').order('created_at', { ascending: false })
      if (data) setTemplates(data as DbTemplate[])
    } catch (e) {
      showFailed((e as Error).message?.slice(0, 90) ?? 'Template save failed')
    }
  }

  const handleDeleteTemplate = async (tmplId: string) => {
    if (!walletClient || !address) { showFailed('Connect your main wallet first'); return }
    try {
      const adminAuth = await getAdminAuth(walletClient, address)
      await invokeEcoSync({ action: 'delete_template', adminAuth, templateId: tmplId })
      setTemplates(prev => prev.filter(t => t.id !== tmplId))
    } catch (e) {
      showFailed((e as Error).message?.slice(0, 90) ?? 'Template delete failed')
    }
  }

  const handleLoadTemplate = (tmpl: DbTemplate) => {
    setCTitle(tmpl.title)
    setCDesc(tmpl.description)
    setShowTemplatesDropdown(false)
  }

  const validateForm = () => {
    const errs: Record<string, string> = {}
    const titleTrimmed = cTitle.trim()
    if (!titleTrimmed) errs.title = 'Title is required'
    else if (new TextEncoder().encode(titleTrimmed).length > 120) errs.title = 'Title must be 120 UTF-8 bytes or less (fewer emojis/chars)'
    if (!cDesc.trim()) errs.description = 'Description & resolution criteria is required'
    if (!cNoDeadline) {
      if (!cDeadline) {
        errs.deadline = 'Select a deadline or choose No Deadline'
      } else {
        const dl = new Date(cDeadline).getTime()
        if (dl <= Date.now()) {
          errs.deadline = 'Deadline must be in the future'
        }
      }
    }
    if (cMonitorMode === 'x') {
      const cleanHandle = cHandle.replace(/^@+/, '').replace(/[^a-zA-Z0-9_]/g, '').trim()
      if (!cleanHandle) errs.xmonitor = 'X handle is required when X Monitor is enabled'
      if (!['pfp_change', 'new_post', 'verification_change'].includes(cCondition)) {
        const parsedThresh = Number(cThreshold.trim())
        if (!cThreshold.trim() || !Number.isInteger(parsedThresh) || parsedThresh <= 0) {
          errs.xmonitor = isXCountCondition(cCondition)
            ? 'Target count must be a positive whole number'
            : 'Threshold must be a positive whole number'
        }
      }
      if (needsXTweetUrl(cCondition) && !/status\/\d+/.test(cTweetUrl.trim()) && !/^\d+$/.test(cTweetUrl.trim())) {
        errs.xmonitor = 'Enter a valid tweet URL (or numeric status ID) for post-specific conditions'
      }
    }
    if (cMonitorMode === 'eco') {
      if (!cEcoCondition) {
        errs.ecomonitor = 'Select an Arc Mainnet metric for the Ecosystem Monitor'
      } else {
        const parsedEco = Number(cEcoThreshold.trim())
        if (!cEcoThreshold.trim() || !Number.isFinite(parsedEco) || parsedEco <= 0) {
          errs.ecomonitor = 'Enter a positive target value for the Ecosystem Monitor'
        }
      }
    }
    return errs
  }

  const syncCreatedPrediction = async (
    payload: NonNullable<typeof pendingCreateSync>,
    authOverride?: Awaited<ReturnType<typeof getAdminAuth>>,
  ) => {
    if (!walletClient || !address) throw new Error('Connect your main wallet first')
    const adminAuth = authOverride ?? await getAdminAuth(walletClient, address)
    await invokeEcoSync({
      action: 'create_prediction',
      adminAuth,
      txHash: payload.txHash,
      category: payload.category,
      noDeadline: payload.noDeadline,
      bannerUrl: payload.bannerUrl || '',
      xMonitor: payload.xMonitor,
      ecoMonitor: payload.ecoMonitor ?? null,
    })
    persistPendingCreateSync(null)
    invalidateClientCaches()
    setCTitle('')
    setCDesc('')
    clearBanner()
    setCDeadline('')
    setCNoDeadline(false)
    setCMonitorMode('none')
    setCHandle('')
    setCThreshold('')
    setCTweetUrl('')
    setCEcoCondition('total_transactions')
    setCEcoThreshold('')
    setShowPreview(false)
    await fetchAll()
  }

  const handleRetryPendingCreateSync = async () => {
    if (!pendingCreateSync || !walletClient || !address) {
      showFailed('Connect your main wallet first')
      return
    }
    setCreating(true)
    showPending('Retrying database sync for confirmed market...')
    try {
      await syncCreatedPrediction(pendingCreateSync)
      showConfirmed(pendingCreateSync.txHash, 'Market synced to database!')
    } catch (e) {
      showFailed((e as Error).message?.slice(0, 100) ?? 'Retry sync failed')
    } finally {
      setCreating(false)
    }
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (pendingCreateSync) {
      showFailed('A confirmed on-chain market is awaiting database sync above. Retry or dismiss it first.')
      return
    }
    const errs = validateForm()
    if (Object.keys(errs).length > 0) {
      setFormErrors(errs)
      if (errs.xmonitor) showFailed(errs.xmonitor)
      else if (errs.ecomonitor) showFailed(errs.ecomonitor)
      else if (errs.description) showFailed(errs.description)
      else if (errs.title) showFailed(errs.title)
      return
    }
    setFormErrors({})

    if (!walletClient || !address) { showFailed('Connect your main wallet first'); return }
    setCreating(true)
    showPending('Publishing prediction on-chain...')

    let confirmedHash: `0x${string}` | null = null
    try {
      const adminAuth = await getAdminAuth(walletClient, address)
      let bannerUrl = ''

      const deadlineTs = cNoDeadline
        ? Math.floor(new Date('2099-01-01').getTime() / 1000)
        : Math.floor(new Date(cDeadline).getTime() / 1000)

      const maxFeePerGas = await getMaxFeePerGas()
      const hash = await adminWriteContract({
        address: BETTING_POOL_ADDRESS,
        abi: BETTING_POOL_ABI as never,
        functionName: 'createPrediction',
        args: [cTitle.trim(), cDesc.trim(), bannerUrl || '', BigInt(deadlineTs)],
        maxFeePerGas,
      })

      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status === 'reverted') throw new Error('Transaction reverted on-chain')
      confirmedHash = hash
      showConfirmed(hash, 'Prediction published on-chain!')

      const xMonitorData = cMonitorMode === 'x'
        ? buildXMonitorPayload({
            handle: cHandle,
            conditionType: cCondition,
            threshold: cThreshold,
            tweetUrl: cTweetUrl,
            hasDeadline: !cNoDeadline,
          })
        : null

      const ecoMonitorData = cMonitorMode === 'eco'
        ? buildEcoMonitorPayload({
            conditionType: cEcoCondition,
            threshold: cEcoThreshold,
          })
        : null

      const pendingPayload = {
        txHash: hash,
        title: cTitle.trim(),
        category: cCategory,
        noDeadline: cNoDeadline,
        bannerUrl: bannerUrl || '',
        xMonitor: xMonitorData,
        ecoMonitor: ecoMonitorData,
        savedAt: Date.now(),
      }
      persistPendingCreateSync(pendingPayload)

      // Upload banner file ONLY after on-chain confirmation so rejected/failed TXs never orphan Storage files
      if (cBannerFile) {
        const uploadToastId = showPending('Uploading banner image...')
        try {
          const ext = cBannerFile.name.split('.').pop() || 'jpg'
          const base64 = await fileToBase64(cBannerFile)
          const upRes = await invokeEcoSync<{ ok: boolean; publicUrl: string }>({
            action: 'upload_banner',
            adminAuth,
            base64,
            contentType: cBannerFile.type || 'image/jpeg',
            ext,
          })
          dismiss(uploadToastId)
          bannerUrl = upRes.publicUrl
          pendingPayload.bannerUrl = bannerUrl
          persistPendingCreateSync({ ...pendingPayload })
        } catch {
          dismiss(uploadToastId)
          showFailed('Banner upload failed — saving call without banner (you can edit banner later)')
        }
      }

      await syncCreatedPrediction(pendingPayload, adminAuth)
    } catch (e) {
      if (confirmedHash) {
        showFailed('On-chain TX succeeded, but DB sync failed. Click "Retry Database Sync" — do not re-publish.')
      } else {
        showFailed((e as Error).message?.slice(0, 100) ?? 'Creation failed')
      }
    } finally {
      setCreating(false)
    }
  }

  const syncAdminTxWithHint = async <T extends { ok?: boolean } = { ok: boolean }>(
    action: string,
    txHash: `0x${string}`,
    predId: number,
  ): Promise<T | null> => {
    try {
      const res = await invokeEcoSync<T>({ action, txHash })
      invalidateClientCaches()
      return res
    } catch {
      invalidateClientCaches()
      showFailed(`On-chain TX succeeded ✓ — DB sync delayed. Click "Sync from Chain" on #${predId}.`)
      return null
    }
  }

  // Lock Betting Action
  const doLock = async (pred: DbPrediction) => {
    if (!walletClient) { showFailed('Connect your main wallet first'); return }
    setIsBusy(true)
    showPending('Locking betting on-chain...')
    setLockModal(null)
    try {
      const maxFeePerGas = await getMaxFeePerGas()
      const hash = await adminWriteContract({
        address: BETTING_POOL_ADDRESS,
        abi: BETTING_POOL_ABI as never,
        functionName: 'lockBetting',
        args: [BigInt(pred.id)],
        maxFeePerGas,
      })
      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status === 'reverted') throw new Error('Transaction reverted on-chain')
      const res = await syncAdminTxWithHint('lock_prediction', hash, pred.id)
      if (res) showConfirmed(hash, `Locked call #${pred.id}!`)
      await fetchAll()
    } catch (e) {
      showFailed((e as Error).message?.slice(0, 90) ?? 'Lock failed')
    } finally {
      setIsBusy(false)
    }
  }

  // Unlock Betting Action
  const doUnlock = async (pred: DbPrediction) => {
    if (!walletClient) { showFailed('Connect your main wallet first'); return }
    setIsBusy(true)
    showPending('Unlocking betting on-chain...')
    try {
      const maxFeePerGas = await getMaxFeePerGas()
      const hash = await adminWriteContract({
        address: BETTING_POOL_ADDRESS,
        abi: BETTING_POOL_ABI as never,
        functionName: 'unlockBetting',
        args: [BigInt(pred.id)],
        maxFeePerGas,
      })
      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status === 'reverted') throw new Error('Transaction reverted on-chain')
      const res = await syncAdminTxWithHint('unlock_prediction', hash, pred.id)
      if (res) showConfirmed(hash, `Unlocked call #${pred.id}!`)
      await fetchAll()
    } catch (e) {
      showFailed((e as Error).message?.slice(0, 90) ?? 'Unlock failed')
    } finally {
      setIsBusy(false)
    }
  }

  // Declare Winner Action (Settlement)
  const doDeclare = async (pred: DbPrediction, side: 'YES' | 'NO') => {
    if (!walletClient) { showFailed('Connect your main wallet first'); return }
    setIsBusy(true)
    showPending(`Declaring ${side} wins on-chain...`)
    setDeclareModal(null)

    try {
      const sideNum = side === 'YES' ? 1n : 2n
      const maxFeePerGas = await getMaxFeePerGas()
      const hash = await adminWriteContract({
        address: BETTING_POOL_ADDRESS,
        abi: BETTING_POOL_ABI as never,
        functionName: 'declareWinner',
        args: [BigInt(pred.id), sideNum],
        maxFeePerGas,
      })
      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status === 'reverted') throw new Error('Transaction reverted on-chain')

      const res = await syncAdminTxWithHint<{ ok: boolean; dbStatus: string }>('declare_winner', hash, pred.id)
      if (res) {
        if (res.dbStatus === 'refunded') {
          showConfirmed(hash, 'Empty opposing pool: market was refunded on-chain.')
        } else {
          showConfirmed(hash, `${side} wins declared!`)
        }
      }
      await fetchAll()
    } catch (e) {
      showFailed((e as Error).message?.slice(0, 90) ?? 'Declare failed')
    } finally {
      setIsBusy(false)
    }
  }

  // Extend Deadline Action
  const doExtend = async (pred: DbPrediction, newDateIso: string) => {
    if (!walletClient) { showFailed('Connect your main wallet first'); return }
    if (!newDateIso) return
    const newMs = new Date(newDateIso).getTime()
    const currentMs = pred.deadline ? new Date(pred.deadline).getTime() : 0
    if (Number.isNaN(newMs) || newMs <= Date.now()) {
      showFailed('New deadline must be in the future')
      return
    }
    if (!Number.isNaN(currentMs) && newMs <= currentMs) {
      showFailed('New deadline must be later than the existing deadline')
      return
    }
    setIsBusy(true)
    showPending('Extending deadline on-chain...')
    setExtendModal(null)
    try {
      const ts = BigInt(Math.floor(newMs / 1000))
      const maxFeePerGas = await getMaxFeePerGas()
      const hash = await adminWriteContract({
        address: BETTING_POOL_ADDRESS,
        abi: BETTING_POOL_ABI as never,
        functionName: 'extendDeadline',
        args: [BigInt(pred.id), ts],
        maxFeePerGas,
      })
      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status === 'reverted') throw new Error('Transaction reverted on-chain')
      const res = await syncAdminTxWithHint('extend_deadline', hash, pred.id)
      if (res) showConfirmed(hash, `Deadline extended on #${pred.id}!`)
      await fetchAll()
    } catch (e) {
      showFailed((e as Error).message?.slice(0, 90) ?? 'Extend failed')
    } finally {
      setIsBusy(false)
    }
  }

  // Remove from History — verified Admin signature required
  const doDelete = async (pred: DbPrediction) => {
    if (!walletClient || !address) { showFailed('Connect your main wallet first'); return }
    setIsBusy(true)
    showPending('Removing from history...')
    setDeleteModal(null)
    try {
      const adminAuth = await getAdminAuth(walletClient, address)
      await invokeEcoSync({
        action: 'remove_from_history',
        adminAuth,
        predictionId: pred.id,
        bannerUrl: pred.banner_url || '',
      })
      invalidateClientCaches()
      showConfirmed(undefined, `Market #${pred.id} removed from history!`)
      await fetchAll()
    } catch (e) {
      showFailed((e as Error).message?.slice(0, 90) ?? 'Remove failed')
    } finally {
      setIsBusy(false)
    }
  }

  // Refund Market — marks OPEN or LOCKED market REFUNDED on-chain & reconciles DB
  const doRefund = async (pred: DbPrediction) => {
    if (!walletClient) { showFailed('Connect your main wallet first'); return }
    setIsBusy(true)
    showPending('Marking market as refunded on-chain...')
    setRefundModal(null)
    try {
      const maxFeePerGas = await getMaxFeePerGas()
      const hash = await adminWriteContract({
        address: BETTING_POOL_ADDRESS,
        abi: BETTING_POOL_ABI as never,
        functionName: 'refundPrediction',
        args: [BigInt(pred.id)],
        maxFeePerGas,
      })
      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status === 'reverted') throw new Error('Transaction reverted on-chain')
      const res = await syncAdminTxWithHint('refund_prediction', hash, pred.id)
      if (res) showConfirmed(hash, `Market #${pred.id} refunded — all bettors can now claim back!`)
      await fetchAll()
    } catch (e) {
      showFailed((e as Error).message?.slice(0, 90) ?? 'Refund failed')
    } finally {
      setIsBusy(false)
    }
  }

  // Sync or import any market ID directly from Arc Testnet contract truth
  const syncPredictionById = async (predictionId: number) => {
    if (!walletClient || !address) { showFailed('Connect your main wallet first'); return }
    if (!Number.isInteger(predictionId) || predictionId <= 0) {
      showFailed('Enter a valid numeric market ID (> 0)')
      return
    }
    setIsBusy(true)
    showPending(`Syncing #${predictionId} from Arc Testnet...`)
    try {
      const adminAuth = await getAdminAuth(walletClient, address)
      const res = await invokeEcoSync<{ ok: boolean; dbStatus: string; bettorCount: number }>({
        action: 'sync_prediction',
        adminAuth,
        predictionId,
      })
      invalidateClientCaches()
      showConfirmed(undefined, `Synced #${predictionId} (${res.dbStatus}, ${res.bettorCount} bettors)`)
      setImportMarketId('')
      await fetchAll()
    } catch (e) {
      showFailed((e as Error).message?.slice(0, 90) ?? 'Sync failed')
    } finally {
      setIsBusy(false)
    }
  }

  const doSyncFromChain = (pred: DbPrediction) => syncPredictionById(pred.id)

  // One-time sync: point AchievementRegistry to current BettingPool
  const handleLinkAchievementPool = async () => {
    if (!walletClient) { showFailed('Connect your main admin wallet first'); return }
    if (!ACHIEVEMENT_REGISTRY_ADDRESS) { showFailed('AchievementRegistry address missing'); return }
    setLinkingAchievementPool(true)
    showPending('Linking BettingPool to AchievementRegistry...')
    try {
      const maxFeePerGas = await getMaxFeePerGas()
      const hash = await adminWriteContract({
        address: ACHIEVEMENT_REGISTRY_ADDRESS,
        abi: ACHIEVEMENT_REGISTRY_ABI as never,
        functionName: 'setBettingPool',
        args: [BETTING_POOL_ADDRESS],
        maxFeePerGas,
      })
      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status === 'reverted') throw new Error('Transaction reverted on-chain')
      setLinkedAchievementPool(BETTING_POOL_ADDRESS)
      showConfirmed(hash, 'AchievementRegistry linked to BettingPool!')
    } catch (e) {
      showFailed((e as Error).message?.slice(0, 90) ?? 'Failed to link AchievementRegistry')
    } finally {
      setLinkingAchievementPool(false)
    }
  }

  // Banner Update & Remove Handlers
  const handleUpdateBanner = async (pred: DbPrediction) => {
    if (!walletClient || !address) { showFailed('Connect your main wallet first'); return }
    setSavingBanner(true)
    showPending('Updating banner...')
    try {
      const adminAuth = await getAdminAuth(walletClient, address)
      let finalUrl = editBannerUrl.trim()
      if (editBannerFile) {
        const ext = editBannerFile.name.split('.').pop() || 'jpg'
        const base64 = await fileToBase64(editBannerFile)
        const upRes = await invokeEcoSync<{ ok: boolean; publicUrl: string }>({
          action: 'upload_banner',
          adminAuth,
          base64,
          contentType: editBannerFile.type || 'image/jpeg',
          ext,
        })
        finalUrl = upRes.publicUrl
      }

      await invokeEcoSync({
        action: 'update_banner',
        adminAuth,
        predictionId: pred.id,
        bannerUrl: finalUrl || '',
        oldBannerUrl: pred.banner_url || '',
      })
      invalidateClientCaches()

      showConfirmed(undefined, `Banner updated for prediction #${pred.id}!`)
      if (editBannerPreview && editBannerPreview.startsWith('blob:')) URL.revokeObjectURL(editBannerPreview)
      setBannerModal(null)
      setEditBannerFile(null)
      setEditBannerPreview(null)
      setEditBannerUrl('')
      await fetchAll()
    } catch (e) {
      showFailed((e as Error).message?.slice(0, 90) ?? 'Banner update failed')
    } finally {
      setSavingBanner(false)
    }
  }

  const handleRemoveBanner = async (pred: DbPrediction) => {
    if (!walletClient || !address) { showFailed('Connect your main wallet first'); return }
    setSavingBanner(true)
    showPending('Removing banner...')
    try {
      const adminAuth = await getAdminAuth(walletClient, address)
      await invokeEcoSync({
        action: 'update_banner',
        adminAuth,
        predictionId: pred.id,
        bannerUrl: '',
        oldBannerUrl: pred.banner_url || '',
      })
      invalidateClientCaches()

      showConfirmed(undefined, `Banner removed for prediction #${pred.id}!`)
      if (editBannerPreview && editBannerPreview.startsWith('blob:')) URL.revokeObjectURL(editBannerPreview)
      setBannerModal(null)
      setEditBannerFile(null)
      setEditBannerPreview(null)
      setEditBannerUrl('')
      await fetchAll()
    } catch (e) {
      showFailed((e as Error).message?.slice(0, 90) ?? 'Remove failed')
    } finally {
      setSavingBanner(false)
    }
  }

  if (!isAdmin) return null

  const activePredictions = predictions.filter(p => ['open', 'locked'].includes(p.status))
  const historyPredictions = predictions.filter(p => ['yes_wins', 'no_wins', 'refunded'].includes(p.status))

  return (
    <div className="page" style={{ position: 'relative', zIndex: 1, minHeight: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <Navbar />
      <main style={{ flex: 1, width: '100%' }}>
        <div className="container" style={{ padding: '32px 20px 80px', maxWidth: 1280 }}>

          {/* Header */}
          <div style={{ marginBottom: 26, display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
            <div>
              <div className="font-mono" style={{ fontSize: 11, letterSpacing: '0.16em', color: 'var(--accent-bright)', textTransform: 'uppercase', marginBottom: 6 }}>
                Eco Calls · Arena Operations
              </div>
              <h1 style={{ fontSize: 'clamp(26px, 3.8vw, 34px)', fontWeight: 700, letterSpacing: '-0.02em', margin: 0, fontFamily: 'var(--font-display)', color: 'var(--text-primary)', lineHeight: 1.15 }}>
                Admin Console
              </h1>
              <div className="font-mono" title={address ?? ''} style={{ fontSize: 12, color: 'var(--text-tertiary)', marginTop: 8, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <IconShield size={13} color="var(--accent-bright)" />
                <span>Admin:</span>
                <span style={{ color: 'var(--text-secondary)' }}>
                  {address ? `${address.slice(0, 8)}…${address.slice(-6)}` : '—'}
                </span>
              </div>
            </div>

            {/* Quick KPI Stat Cards */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(105px, 1fr))', gap: 10, width: 'min(100%, 400px)' }}>
              {[
                { label: 'Active', value: activePredictions.length, color: 'var(--yes-color)', icon: <IconTarget size={13} color="var(--yes-color)" /> },
                { label: 'Locked', value: activePredictions.filter(p => onChainLocks[p.id] || p.status === 'locked').length, color: 'var(--pending)', icon: <IconLock size={13} color="var(--pending)" /> },
                { label: 'Settled', value: historyPredictions.length, color: 'var(--accent-bright)', icon: <IconTrophy size={13} color="var(--accent-bright)" /> },
              ].map(s => (
                <div key={s.label} className="glass-card" style={{
                  padding: '12px 14px',
                  borderRadius: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: 10, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.08em', fontWeight: 700 }}>
                      {s.label}
                    </span>
                    {s.icon}
                  </div>
                  <div className="font-mono tabular-nums" style={{ fontSize: 20, fontWeight: 700, color: s.color, lineHeight: 1 }}>
                    {s.value}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Alerts & Achievement Sync Banner */}
          {fetchError && (
            <div style={{
              marginBottom: 16, padding: '12px 18px', borderRadius: '0 12px 12px 0',
              background: 'rgba(248,113,113,0.08)', borderLeft: '3px solid var(--no-color)',
              borderTop: '1px solid rgba(248,113,113,0.28)', borderRight: '1px solid rgba(248,113,113,0.28)', borderBottom: '1px solid rgba(248,113,113,0.28)',
              color: '#fca5a5', fontSize: 13, display: 'flex', alignItems: 'center', gap: 10,
            }}>
              <IconAlertTriangle size={16} color="#f87171" />
              <span>Database fetch issue: {fetchError}</span>
            </div>
          )}
          {resolverBalance !== null && resolverBalance < 0.05 && (
            <div style={{
              marginBottom: 16, padding: '12px 18px', borderRadius: '0 12px 12px 0',
              background: 'rgba(251,191,36,0.08)', borderLeft: '3px solid var(--pending)',
              borderTop: '1px solid rgba(251,191,36,0.28)', borderRight: '1px solid rgba(251,191,36,0.28)', borderBottom: '1px solid rgba(251,191,36,0.28)',
              color: '#fde68a', fontSize: 13, display: 'flex', alignItems: 'center', gap: 10,
            }}>
              <IconAlertTriangle size={16} color="#fbbf24" />
              <span>Resolver wallet balance is low ({resolverBalance.toFixed(4)} USDC). Top up <code>0x46f8Fe82...a874</code> for automated locking gas.</span>
            </div>
          )}
          {ACHIEVEMENT_REGISTRY_ADDRESS && linkedAchievementPool && linkedAchievementPool.toLowerCase() !== BETTING_POOL_ADDRESS.toLowerCase() && (
            <div className="glass-card" style={{
              marginBottom: 22, padding: '14px 20px', borderRadius: 14,
              background: 'linear-gradient(135deg, rgba(251,191,36,0.1), rgba(6,18,38,0.88))',
              border: '1px solid rgba(251,191,36,0.38)',
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 14,
            }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#fbbf24', marginBottom: 3, display: 'flex', alignItems: 'center', gap: 7 }}>
                  <IconAlertTriangle size={15} color="#fbbf24" />
                  <span>AchievementRegistry Sync Required: Link Active BettingPool</span>
                </div>
                <div className="font-mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Registered: {linkedAchievementPool.slice(0, 10)}... → Active Pool: {BETTING_POOL_ADDRESS.slice(0, 10)}...
                </div>
              </div>
              <button
                onClick={handleLinkAchievementPool}
                disabled={linkingAchievementPool || isBusy}
                className="btn-primary"
                style={{ padding: '9px 18px', minHeight: 40, fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap' }}
              >
                <IconBolt size={14} />
                <span>{linkingAchievementPool ? 'Linking…' : 'Link Pool to Achievements'}</span>
              </button>
            </div>
          )}

          {/* Primary Top Tab Navigation */}
          <div style={{ marginBottom: 24 }}>
            <div className="calls-tab-nav" style={{ width: 'fit-content' }}>
              {[
                { id: 'predictions', label: 'Predictions & Markets', icon: IconChartBar },
                { id: 'resolver',    label: 'Automated Resolvers',   icon: IconCpu },
              ].map(({ id, label, icon: TabIcon }) => (
                <button
                  key={id}
                  onClick={() => setTab(id as AdminTab)}
                  className={tab === id ? 'active' : ''}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 42 }}
                >
                  <TabIcon size={15} />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* ══════════════════════════════════════════════════════════════════════ */}
          {/* TAB 1: PREDICTIONS & MANAGEMENT                                        */}
          {/* ══════════════════════════════════════════════════════════════════════ */}
          {tab === 'predictions' && (
            <>
            <div className="admin-layout-grid" style={{ display: 'grid', gridTemplateColumns: 'minmax(min(100%, 350px), 420px) minmax(0, 1fr)', gap: 24, alignItems: 'start' }}>

              {/* ── LEFT COLUMN: Create Form first, Saved Templates cleanly below ── */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>

                {/* Create Prediction Form */}
                <div className="glass-card" style={{ padding: 22, borderRadius: 16 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 18, paddingBottom: 14, borderBottom: '1px solid var(--border-subtle)' }}>
                    <div style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ width: 28, height: 28, borderRadius: 8, background: 'rgba(54,97,132,0.22)', border: '1px solid rgba(107,158,200,0.32)', color: 'var(--accent-bright)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                        <IconSparkle size={14} />
                      </span>
                      <span>Create Prediction</span>
                    </div>
                    {templates.length > 0 && (
                      <div style={{ position: 'relative' }}>
                        <button
                          type="button"
                          onClick={() => setShowTemplatesDropdown(s => !s)}
                          style={{
                            background: 'rgba(54,97,132,0.18)', border: '1px solid rgba(107,158,200,0.3)',
                            color: 'var(--accent-bright)', borderRadius: 8, padding: '6px 11px', minHeight: 34, fontSize: 11.5,
                            fontWeight: 600, cursor: 'pointer',
                          }}
                        >
                          Load Template ▾
                        </button>
                        {showTemplatesDropdown && (
                          <div style={{
                            position: 'absolute', right: 0, top: '100%', marginTop: 6, zIndex: 100,
                            background: 'rgba(4,16,38,0.98)', border: '1px solid rgba(107,158,200,0.35)',
                            borderRadius: 10, width: 250, boxShadow: '0 14px 36px rgba(0,0,0,0.75)',
                            overflow: 'hidden', padding: 4, backdropFilter: 'blur(16px)',
                          }}>
                            {templates.map(t => (
                              <div
                                key={t.id}
                                onClick={() => handleLoadTemplate(t)}
                                style={{
                                  padding: '9px 12px', fontSize: 12, cursor: 'pointer', borderRadius: 7,
                                  color: 'var(--text-primary)', transition: 'background 150ms',
                                }}
                                onMouseEnter={e => e.currentTarget.style.background = 'rgba(54,97,132,0.28)'}
                                onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                              >
                                {t.title.slice(0, 38)}{t.title.length > 38 ? '…' : ''}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {pendingCreateSync && (
                    <div style={{
                      marginBottom: 16, padding: '12px 14px', borderRadius: 10,
                      background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.4)',
                      display: 'flex', flexDirection: 'column', gap: 8,
                    }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: '#fbbf24', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <IconAlertTriangle size={14} color="#fbbf24" />
                        <span>On-Chain Market Confirmed — Pending DB Sync</span>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                        &ldquo;{pendingCreateSync.title}&rdquo; is already on Arc Testnet (<span className="font-mono">{pendingCreateSync.txHash.slice(0, 10)}…</span>). Retry database sync without creating a duplicate.
                      </div>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          onClick={handleRetryPendingCreateSync}
                          disabled={creating}
                          style={{
                            flex: 1, padding: '8px 10px', minHeight: 36, borderRadius: 8, fontSize: 11.5, fontWeight: 700,
                            background: 'rgba(245,158,11,0.22)', border: '1px solid rgba(245,158,11,0.5)',
                            color: '#fef3c7', cursor: creating ? 'not-allowed' : 'pointer',
                            display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                          }}
                        >
                          <IconRefund size={12} />
                          <span>{creating ? 'Syncing...' : 'Retry Database Sync'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => persistPendingCreateSync(null)}
                          disabled={creating}
                          style={{
                            padding: '8px 12px', minHeight: 36, borderRadius: 8, fontSize: 11.5,
                            background: 'transparent', border: '1px solid rgba(148,163,184,0.3)',
                            color: 'var(--text-tertiary)', cursor: creating ? 'not-allowed' : 'pointer',
                          }}
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  )}

                  <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 15 }}>

                    {/* Title */}
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6, display: 'flex', justifyContent: 'space-between', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                        <span>Title *</span>
                        <span className="font-mono tabular-nums" style={{ color: cTitle.length > 110 ? 'var(--pending)' : 'var(--text-tertiary)' }}>
                          {cTitle.length}/120
                        </span>
                      </label>
                      <input
                        value={cTitle}
                        onChange={e => {
                          setCTitle(e.target.value.slice(0, 120))
                          if (formErrors.title) setFormErrors(prev => { const n = { ...prev }; delete n.title; return n })
                        }}
                        placeholder="e.g. Will Arc reach 100M total transactions this month?"
                        maxLength={120}
                        style={{
                          padding: '10px 13px', borderRadius: 9,
                          background: 'rgba(2,10,24,0.72)', border: formErrors.title ? '1px solid var(--no-color)' : '1px solid rgba(90,138,176,0.28)',
                          color: 'var(--text-primary)', fontSize: 13, minHeight: 42,
                        }}
                      />
                      {formErrors.title && <div style={{ fontSize: 11, color: 'var(--no-color)', marginTop: 4 }}>{formErrors.title}</div>}
                    </div>

                    {/* Description */}
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                        <span>Description &amp; Resolution Criteria *</span>
                        <span className="font-mono" style={{ fontSize: 10, fontWeight: 500, color: descFocused ? 'var(--accent-bright)' : 'var(--text-tertiary)', textTransform: 'none', letterSpacing: '0.02em' }}>
                          {descFocused ? 'Expanded · Click outside to compact' : 'Click to expand'}
                          {cDesc.length > 0 ? ` · ${cDesc.length}` : ''}
                        </span>
                      </label>
                      <textarea
                        value={cDesc}
                        onFocus={() => setDescFocused(true)}
                        onBlur={() => setDescFocused(false)}
                        onChange={e => {
                          setCDesc(e.target.value)
                          if (formErrors.description) setFormErrors(prev => { const n = { ...prev }; delete n.description; return n })
                        }}
                        placeholder="Define clear criteria for YES and NO outcomes..."
                        rows={descFocused ? 9 : 4}
                        style={{
                          padding: '10px 13px', borderRadius: 9,
                          background: 'rgba(2,10,24,0.72)',
                          border: formErrors.description
                            ? '1px solid var(--no-color)'
                            : descFocused
                              ? '1px solid rgba(107,158,200,0.65)'
                              : '1px solid rgba(90,138,176,0.28)',
                          boxShadow: descFocused ? '0 0 0 3px rgba(77,128,170,0.14)' : 'none',
                          color: 'var(--text-primary)', fontSize: 13, lineHeight: 1.55,
                          resize: 'vertical',
                          minHeight: descFocused ? 236 : 108,
                          transition: 'min-height 0.22s ease, border-color 0.18s ease, box-shadow 0.18s ease',
                        }}
                      />
                      {formErrors.description && <div style={{ fontSize: 11, color: 'var(--no-color)', marginTop: 4 }}>{formErrors.description}</div>}
                    </div>

                    {/* Banner Image Upload (Compact) */}
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6, display: 'block', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                        Banner Image (Optional)
                      </label>
                      {bannerPreview ? (
                        <div style={{
                          position: 'relative', borderRadius: 10, overflow: 'hidden',
                          border: '1px solid rgba(90,138,176,0.34)', background: 'rgba(2,10,24,0.45)',
                        }}>
                          <img src={bannerPreview} alt="Banner preview" style={{ width: '100%', height: 'auto', maxHeight: 200, objectFit: 'contain', display: 'block' }} />
                          <button
                            type="button"
                            onClick={clearBanner}
                            style={{
                              position: 'absolute', top: 6, right: 6, background: 'rgba(1,13,31,0.88)',
                              border: '1px solid rgba(255,255,255,0.22)', borderRadius: 7, color: '#fff',
                              padding: '4px 10px', minHeight: 30, fontSize: 11.5, cursor: 'pointer',
                              display: 'inline-flex', alignItems: 'center', gap: 4,
                            }}
                          >
                            <IconXMark size={12} /> Remove
                          </button>
                        </div>
                      ) : (
                        <label
                          htmlFor="admin-banner-upload"
                          style={{
                            border: '1.5px dashed rgba(90,138,176,0.34)', borderRadius: 10, padding: '9px 14px',
                            minHeight: 44, background: 'rgba(2,10,24,0.45)', cursor: 'pointer',
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap',
                          }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--accent-bright)', fontSize: 12.5, fontWeight: 600 }}>
                            <IconSparkle size={14} /> Upload Banner Image
                          </span>
                          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--text-tertiary)' }}>
                            2:1 (1280×640) · Max 5MB
                          </span>
                          <input
                            id="admin-banner-upload"
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            onChange={handleBannerFileChange}
                            style={{ display: 'none' }}
                          />
                        </label>
                      )}
                      {formErrors.banner && <div style={{ fontSize: 11, color: 'var(--no-color)', marginTop: 4 }}>{formErrors.banner}</div>}
                    </div>

                    {/* Deadline & Category row */}
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6, display: 'block', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                        Deadline Mode
                      </label>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
                        <button
                          type="button"
                          onClick={() => setCNoDeadline(false)}
                          style={{
                            padding: '8px 10px', minHeight: 40, borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer',
                            background: !cNoDeadline ? 'rgba(54,97,132,0.34)' : 'rgba(2,10,24,0.6)',
                            color: !cNoDeadline ? 'var(--text-primary)' : 'var(--text-tertiary)',
                            border: !cNoDeadline ? '1px solid rgba(107,158,200,0.55)' : '1px solid var(--border-subtle)',
                          }}
                        >
                          Set Deadline
                        </button>
                        <button
                          type="button"
                          onClick={() => setCNoDeadline(true)}
                          style={{
                            padding: '8px 10px', minHeight: 40, borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer',
                            background: cNoDeadline ? 'rgba(54,97,132,0.34)' : 'rgba(2,10,24,0.6)',
                            color: cNoDeadline ? 'var(--text-primary)' : 'var(--text-tertiary)',
                            border: cNoDeadline ? '1px solid rgba(107,158,200,0.55)' : '1px solid var(--border-subtle)',
                          }}
                        >
                          Real-Time (No Limit)
                        </button>
                      </div>

                      {!cNoDeadline ? (
                        <div>
                          <input
                            type="datetime-local"
                            min={minDatetime}
                            value={cDeadline}
                            onChange={e => {
                              setCDeadline(e.target.value)
                              if (formErrors.deadline) setFormErrors(prev => { const n = { ...prev }; delete n.deadline; return n })
                            }}
                            style={{
                              padding: '9px 12px', borderRadius: 8, minHeight: 42,
                              background: 'rgba(2,10,24,0.72)', border: formErrors.deadline ? '1px solid var(--no-color)' : '1px solid rgba(90,138,176,0.28)',
                              color: 'var(--text-primary)', fontSize: 12.5,
                            }}
                          />
                          {formErrors.deadline && <div style={{ fontSize: 11, color: 'var(--no-color)', marginTop: 4 }}>{formErrors.deadline}</div>}
                        </div>
                      ) : (
                        <div className="info-box" style={{ fontSize: 11.5 }}>
                          Open-ended market. Stays open until you lock it manually or an automated resolver locks on trigger.
                        </div>
                      )}
                    </div>

                    {/* Category */}
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6, display: 'block', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                        Category
                      </label>
                      <select
                        value={cCategory}
                        onChange={e => setCCategory(e.target.value as 'community_calls'|'official_calls')}
                        style={{
                          padding: '9px 12px', borderRadius: 8, minHeight: 42,
                          background: 'rgba(2,10,24,0.72)', border: '1px solid rgba(90,138,176,0.28)',
                          color: 'var(--text-primary)', fontSize: 13, cursor: 'pointer',
                        }}
                      >
                        <option value="community_calls">Onchain Calls</option>
                        <option value="official_calls">Official Calls</option>
                      </select>
                    </div>

                    {/* Automated Monitor Section (X / Social or Onchain / Ecosystem) */}
                    <div style={{
                      padding: 13, background: 'rgba(2,10,24,0.58)', borderRadius: 10,
                      border: (formErrors.xmonitor || formErrors.ecomonitor)
                        ? '1px solid var(--no-color)'
                        : '1px solid var(--border-subtle)',
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 9, gap: 8 }}>
                        <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                          Automated Lock Agent
                        </span>
                        <span className="font-mono" style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>
                          {cMonitorMode === 'none' ? 'Optional' : cMonitorMode === 'x' ? 'X / Social' : 'Onchain / Eco'}
                        </span>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
                        {[
                          { id: 'none' as const, label: 'Manual', icon: null },
                          { id: 'x' as const, label: 'X / Social', icon: <IconRadar size={13} /> },
                          { id: 'eco' as const, label: 'Onchain / Eco', icon: <IconCpu size={13} /> },
                        ].map(opt => {
                          const active = cMonitorMode === opt.id
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                setCMonitorMode(opt.id)
                                if (formErrors.xmonitor || formErrors.ecomonitor) {
                                  setFormErrors(prev => {
                                    const n = { ...prev }
                                    delete n.xmonitor
                                    delete n.ecomonitor
                                    return n
                                  })
                                }
                              }}
                              style={{
                                padding: '8px 8px',
                                minHeight: 38,
                                borderRadius: 8,
                                fontSize: 11.5,
                                fontWeight: 600,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 5,
                                background: active ? 'rgba(54,97,132,0.38)' : 'rgba(6,18,38,0.72)',
                                color: active ? 'var(--text-primary)' : 'var(--text-tertiary)',
                                border: active ? '1px solid rgba(107,158,200,0.58)' : '1px solid var(--border-subtle)',
                              }}
                            >
                              {opt.icon}
                              <span>{opt.label}</span>
                            </button>
                          )
                        })}
                      </div>

                      {cMonitorMode === 'x' && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 12 }}>
                          <input
                            value={cHandle}
                            onChange={e => {
                              setCHandle(e.target.value)
                              if (formErrors.xmonitor) setFormErrors(prev => { const n = { ...prev }; delete n.xmonitor; return n })
                            }}
                            placeholder="@Handle (e.g. arc)"
                            style={{
                              padding: '8px 12px', borderRadius: 8, minHeight: 38, background: 'rgba(6,18,38,0.82)',
                              border: '1px solid rgba(90,138,176,0.28)', color: 'var(--text-primary)', fontSize: 12.5,
                            }}
                          />
                          <select
                            value={cCondition}
                            onChange={e => {
                              setCCondition(e.target.value)
                              if (formErrors.xmonitor) setFormErrors(prev => { const n = { ...prev }; delete n.xmonitor; return n })
                            }}
                            style={{
                              padding: '8px 12px', borderRadius: 8, minHeight: 38, background: 'rgba(6,18,38,0.82)',
                              border: '1px solid rgba(90,138,176,0.28)', color: 'var(--text-primary)', fontSize: 12.5, cursor: 'pointer',
                            }}
                          >
                            {X_CONDITION_GROUPS.map(group => (
                              <optgroup key={group.label} label={group.label}>
                                {group.options.map(opt => (
                                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                          {!['pfp_change', 'new_post', 'verification_change'].includes(cCondition) && (
                            <input
                              type="number"
                              min={1}
                              value={cThreshold}
                              onChange={e => {
                                setCThreshold(e.target.value)
                                if (formErrors.xmonitor) setFormErrors(prev => { const n = { ...prev }; delete n.xmonitor; return n })
                              }}
                              placeholder={isXCountCondition(cCondition) ? 'Target count (e.g. 1)' : 'Threshold (e.g. 50000)'}
                              style={{
                                padding: '8px 12px', borderRadius: 8, minHeight: 38, background: 'rgba(6,18,38,0.82)',
                                border: '1px solid rgba(90,138,176,0.28)', color: 'var(--text-primary)', fontSize: 12.5,
                              }}
                            />
                          )}
                          {needsXTweetUrl(cCondition) && (
                            <input
                              value={cTweetUrl}
                              onChange={e => {
                                setCTweetUrl(e.target.value)
                                if (formErrors.xmonitor) setFormErrors(prev => { const n = { ...prev }; delete n.xmonitor; return n })
                              }}
                              placeholder="Post URL (https://x.com/handle/status/...)"
                              style={{
                                padding: '8px 12px', borderRadius: 8, minHeight: 38, background: 'rgba(6,18,38,0.82)',
                                border: '1px solid rgba(90,138,176,0.28)', color: 'var(--text-primary)', fontSize: 12.5,
                              }}
                            />
                          )}
                          {formErrors.xmonitor && (
                            <div style={{ fontSize: 11, color: 'var(--no-color)' }}>{formErrors.xmonitor}</div>
                          )}
                        </div>
                      )}

                      {cMonitorMode === 'eco' && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 12 }}>
                          <select
                            value={cEcoCondition}
                            onChange={e => {
                              setCEcoCondition(e.target.value)
                              if (formErrors.ecomonitor) setFormErrors(prev => { const n = { ...prev }; delete n.ecomonitor; return n })
                            }}
                            style={{
                              padding: '8px 12px', borderRadius: 8, minHeight: 38, background: 'rgba(6,18,38,0.82)',
                              border: '1px solid rgba(90,138,176,0.28)', color: 'var(--text-primary)', fontSize: 12.5, cursor: 'pointer',
                            }}
                          >
                            <option value="">— Pick an Onchain metric —</option>
                            {ECO_CONDITION_GROUPS.map(group => (
                              <optgroup key={group.label} label={group.label}>
                                {group.options.map(opt => (
                                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={cEcoThreshold}
                            onChange={e => {
                              setCEcoThreshold(e.target.value)
                              if (formErrors.ecomonitor) setFormErrors(prev => { const n = { ...prev }; delete n.ecomonitor; return n })
                            }}
                            placeholder={`Target (${getEcoThresholdPlaceholder(cEcoCondition)})`}
                            style={{
                              padding: '8px 12px', borderRadius: 8, minHeight: 38, background: 'rgba(6,18,38,0.82)',
                              border: '1px solid rgba(90,138,176,0.28)', color: 'var(--text-primary)', fontSize: 12.5,
                            }}
                          />
                          <div style={{ fontSize: 11, color: 'var(--text-tertiary)', lineHeight: 1.4 }}>
                            Source: Arc Mainnet Blockscout API · Mainnet RPC · checked every 5m
                          </div>
                          {formErrors.ecomonitor && (
                            <div style={{ fontSize: 11, color: 'var(--no-color)' }}>{formErrors.ecomonitor}</div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Live Preview Card */}
                    {showPreview && (
                      <div style={{
                        border: '1px solid rgba(107,158,200,0.35)', borderRadius: 12, overflow: 'hidden',
                        background: 'rgba(4,16,38,0.92)', boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
                      }}>
                        <div className="font-mono" style={{
                          padding: '7px 14px', background: 'rgba(54,97,132,0.22)', fontSize: 10.5,
                          color: 'var(--accent-bright)', fontWeight: 600, display: 'flex', justifyContent: 'space-between',
                          textTransform: 'uppercase', letterSpacing: '0.06em',
                        }}>
                          <span>Card Preview</span>
                          <span>Simulated Odds</span>
                        </div>
                        {bannerPreview && (
                          <div style={{ width: '100%', overflow: 'hidden' }}>
                            <img src={bannerPreview} alt="" style={{ width: '100%', height: 'auto', display: 'block' }} />
                          </div>
                        )}
                        <div style={{ padding: '14px 16px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                            <span style={{ fontSize: 10.5, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                              {cCategory === 'official_calls' ? 'Official Call' : 'Onchain Call'}
                            </span>
                            <span className="status-pill status-live"><span className="live-dot" /> LIVE</span>
                          </div>
                          <div style={{ fontFamily: 'var(--font-display)', fontSize: 14.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 6, lineHeight: 1.35, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                            {cTitle || 'Your prediction title will appear here...'}
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12, lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                            {cDesc || 'Resolution criteria and context will show here...'}
                          </div>
                          <div className="font-mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 6 }}>
                            <span style={{ color: '#8cb9dd' }}>YES 50%</span>
                            <span style={{ color: 'var(--no-color)' }}>NO 50%</span>
                          </div>
                          <div style={{ height: 5, background: 'rgba(248,113,113,0.3)', borderRadius: 3, overflow: 'hidden' }}>
                            <div style={{ width: '50%', height: '100%', background: '#4a80b0' }} />
                          </div>
                          <div style={{ fontSize: 10.5, color: 'var(--text-tertiary)', marginTop: 8, textAlign: 'right' }}>
                            {cNoDeadline ? 'Real-time' : cDeadline ? `Ends ${new Date(cDeadline).toLocaleDateString()}` : 'Deadline not set'}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Action buttons */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
                      <button
                        type="submit"
                        disabled={creating}
                        className="btn-primary"
                        style={{
                          width: '100%', minHeight: 46, fontSize: 13.5, fontWeight: 700,
                          background: 'linear-gradient(135deg, #27537a 0%, #4d80aa 100%)',
                          borderColor: 'rgba(168,200,224,0.42)',
                        }}
                      >
                        <IconBolt size={15} />
                        <span>{creating ? 'Publishing on Arc...' : 'Publish Prediction'}</span>
                      </button>

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                        <button
                          type="button"
                          onClick={() => setShowPreview(s => !s)}
                          className="btn-secondary"
                          style={{ minHeight: 40, fontSize: 12.5, padding: '8px 12px' }}
                        >
                          {showPreview ? 'Hide Preview' : 'Preview Card'}
                        </button>
                        <button
                          type="button"
                          onClick={handleSaveTemplate}
                          disabled={!cTitle.trim()}
                          className="btn-secondary"
                          style={{ minHeight: 40, fontSize: 12.5, padding: '8px 12px' }}
                        >
                          Save Template
                        </button>
                      </div>
                    </div>

                  </form>
                </div>

                {/* Saved Templates Panel (cleanly beneath Create form) */}
                <div className="glass-card" style={{ padding: '18px 20px', borderRadius: 16 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <div style={{ fontFamily: 'var(--font-display)', fontSize: 13.5, fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                      <IconBook size={15} color="var(--accent-bright)" />
                      <span>Saved Templates</span>
                    </div>
                    <span className="font-mono tabular-nums" style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
                      {templates.length} saved
                    </span>
                  </div>

                  {templates.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--text-tertiary)', padding: '10px 0', textAlign: 'center' }}>
                      No saved templates yet. Fill out a prediction above and click Save Template.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 190, overflowY: 'auto', paddingRight: 2 }}>
                      {templates.map(t => (
                        <div
                          key={t.id}
                          style={{
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                            padding: '8px 11px', background: 'rgba(2,10,24,0.55)', border: '1px solid var(--border-subtle)',
                            borderRadius: 9,
                          }}
                        >
                          <div style={{ flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={() => handleLoadTemplate(t)}>
                            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {t.title}
                            </div>
                            {t.description && (
                              <div style={{ fontSize: 11, color: 'var(--text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 2 }}>
                                {t.description}
                              </div>
                            )}
                          </div>
                          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                            <button
                              onClick={() => handleLoadTemplate(t)}
                              style={{
                                background: 'rgba(54,97,132,0.24)', border: '1px solid rgba(107,158,200,0.32)',
                                color: 'var(--accent-bright)', padding: '5px 10px', minHeight: 30, borderRadius: 6, fontSize: 11, fontWeight: 600, cursor: 'pointer',
                              }}
                            >
                              Load
                            </button>
                            <button
                              onClick={() => handleDeleteTemplate(t.id)}
                              aria-label="Delete template"
                              style={{
                                background: 'transparent', border: '1px solid rgba(248,113,113,0.3)',
                                color: 'var(--no-color)', width: 30, height: 30, borderRadius: 6, cursor: 'pointer',
                                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                              }}
                            >
                              <IconXMark size={12} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

              </div>

              {/* ── RIGHT COLUMN: Manage Predictions (Active vs Settled History) ── */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>

                {/* Sub-tab & Chain Sync Toolbar */}
                <div className="glass-card" style={{
                  borderRadius: 14, padding: '12px 16px', display: 'flex', justifyContent: 'space-between',
                  alignItems: 'center', flexWrap: 'wrap', gap: 12,
                }}>
                  <div style={{ display: 'flex', gap: 4, background: 'rgba(2,10,24,0.7)', padding: 4, borderRadius: 10, border: '1px solid var(--border-subtle)' }}>
                    <button
                      onClick={() => setPredSubTab('active')}
                      style={{
                        padding: '7px 14px', minHeight: 36, borderRadius: 7, fontSize: 12.5, fontWeight: 600, cursor: 'pointer', border: 'none',
                        background: predSubTab === 'active' ? 'rgba(54,97,132,0.4)' : 'transparent',
                        color: predSubTab === 'active' ? 'var(--text-primary)' : 'var(--text-secondary)',
                      }}
                    >
                      Active Calls ({activePredictions.length})
                    </button>
                    <button
                      onClick={() => setPredSubTab('history')}
                      style={{
                        padding: '7px 14px', minHeight: 36, borderRadius: 7, fontSize: 12.5, fontWeight: 600, cursor: 'pointer', border: 'none',
                        background: predSubTab === 'history' ? 'rgba(54,97,132,0.4)' : 'transparent',
                        color: predSubTab === 'history' ? 'var(--text-primary)' : 'var(--text-secondary)',
                      }}
                    >
                      Settled History ({historyPredictions.length})
                    </button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={importMarketId}
                      onChange={e => setImportMarketId(e.target.value)}
                      placeholder="Market # (1, 2...)"
                      aria-label="Sync or recover a Market ID from the smart contract"
                      title="Enter a numeric Market ID (e.g. 1, 2, 3) to recover or refresh it from the BettingPool contract"
                      style={{
                        width: 128, padding: '6px 10px', minHeight: 38, fontSize: 12, borderRadius: 8,
                        background: 'rgba(2,10,24,0.72)', border: '1px solid rgba(90,138,176,0.28)',
                        color: 'var(--text-primary)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => syncPredictionById(Number(importMarketId))}
                      disabled={isBusy || !importMarketId.trim()}
                      title="Sync a numeric Market ID from the BettingPool contract into the database"
                      style={{
                        padding: '6px 12px', minHeight: 38, borderRadius: 8, fontSize: 12, fontWeight: 600,
                        background: 'rgba(54,97,132,0.22)', border: '1px solid rgba(107,158,200,0.34)',
                        color: 'var(--accent-bright)', cursor: isBusy || !importMarketId.trim() ? 'not-allowed' : 'pointer',
                        display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap',
                      }}
                    >
                      <IconRefund size={13} />
                      <span>Sync Market</span>
                    </button>
                  </div>
                </div>

                {/* Predictions Content */}
                {loading ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {[1, 2, 3].map(i => (
                      <div key={i} className="skeleton" style={{ height: 128, borderRadius: 14 }} />
                    ))}
                  </div>
                ) : (predSubTab === 'active' ? activePredictions : historyPredictions).length === 0 ? (
                  <div className="glass-card" style={{
                    padding: '56px 24px', textAlign: 'center', color: 'var(--text-secondary)',
                    borderRadius: 16, display: 'flex', flexDirection: 'column', alignItems: 'center',
                  }}>
                    <div style={{
                      width: 56, height: 56, borderRadius: 14,
                      background: 'rgba(54,97,132,0.16)', border: '1px solid rgba(107,158,200,0.28)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 16,
                      color: 'var(--accent-bright)',
                    }}>
                      {predSubTab === 'active' ? <IconTarget size={26} /> : <IconTrophy size={26} />}
                    </div>
                    <div style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 6 }}>
                      {predSubTab === 'active' ? 'No Active Predictions' : 'No Settled History'}
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--text-tertiary)' }}>
                      {predSubTab === 'active' ? 'Publish a new market using the Create form.' : 'Settled and refunded markets will appear here.'}
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {(predSubTab === 'active' ? activePredictions : historyPredictions).map(p => {
                      const isLocked = onChainLocks[p.id] ?? (p.status === 'locked')
                      const yesAmt = Number(p.yes_pool ?? 0)
                      const noAmt = Number(p.no_pool ?? 0)
                      const totalAmt = yesAmt + noAmt
                      const yesPct = totalAmt > 0 ? Math.round((yesAmt / totalAmt) * 100) : 50

                      return (
                        <div
                          key={p.id}
                          className="glass-card glass-card-hover"
                          style={{ borderRadius: 14, padding: '16px 18px' }}
                        >
                          {/* Top Row: Thumbnail, ID, Title, Status */}
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 12 }}>
                            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flex: 1, minWidth: 0 }}>
                              {safeImageUrl(p.banner_url) ? (
                                <div style={{
                                  width: 66, height: 46, borderRadius: 8, overflow: 'hidden', flexShrink: 0,
                                  border: '1px solid rgba(90,138,176,0.3)', background: 'rgba(2,10,24,0.8)',
                                }}>
                                  <img
                                    src={safeImageUrl(p.banner_url)}
                                    alt=""
                                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                    onError={e => { (e.currentTarget as HTMLElement).style.display = 'none' }}
                                  />
                                </div>
                              ) : (
                                <div style={{
                                  width: 66, height: 46, borderRadius: 8, flexShrink: 0,
                                  border: '1px dashed rgba(90,138,176,0.3)', display: 'flex', alignItems: 'center',
                                  justifyContent: 'center', background: 'rgba(2,10,24,0.55)', color: 'var(--accent-bright)',
                                }}>
                                  <IconSparkle size={16} />
                                </div>
                              )}
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 7, marginBottom: 4 }}>
                                  <span className="font-mono tabular-nums" style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>#{p.id}</span>
                                  <span style={{ fontSize: 10.5, fontWeight: 600, padding: '2px 8px', borderRadius: 999, background: 'rgba(54,97,132,0.22)', color: 'var(--accent-bright)' }}>
                                    {p.category === 'official_calls' ? 'Official Call' : 'Onchain Call'}
                                  </span>
                                  {p.x_monitor && (
                                    <span className="badge badge-bot" style={{ fontSize: 10, padding: '2px 7px', gap: 4 }}>
                                      <IconRadar size={10} /> X Agent
                                    </span>
                                  )}
                                  {p.eco_monitor && (
                                    <span className="badge badge-bot" style={{ fontSize: 10, padding: '2px 7px', gap: 4 }}>
                                      <IconCpu size={10} /> Onchain Agent
                                    </span>
                                  )}
                                </div>
                                <div style={{ fontFamily: 'var(--font-display)', fontSize: 14.5, fontWeight: 700, color: 'var(--text-primary)', lineHeight: 1.35 }}>
                                  {p.title}
                                </div>
                              </div>
                            </div>
                            <StatusBadge status={p.status} isLocked={isLocked} />
                          </div>

                          {/* Visual Pool Depth & Meta Row */}
                          <div style={{
                            background: 'rgba(2,10,24,0.55)',
                            border: '1px solid var(--border-subtle)',
                            borderRadius: 10,
                            padding: '10px 12px',
                            marginBottom: 12,
                          }}>
                            <div className="font-mono tabular-nums" style={{
                              display: 'flex', gap: '6px 14px', fontSize: 11.5, color: 'var(--text-secondary)',
                              flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', marginBottom: 7,
                            }}>
                              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                                <span style={{ color: '#8cb9dd', fontWeight: 600 }}>YES {yesAmt.toFixed(2)} USDC</span>
                                <span style={{ color: 'var(--no-color)', fontWeight: 600 }}>NO {noAmt.toFixed(2)} USDC</span>
                              </div>
                              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                                {p.winner && (
                                  <span style={{ color: p.winner === 'YES' ? 'var(--yes-color)' : 'var(--no-color)', fontWeight: 700 }}>
                                    Winner: {p.winner}
                                  </span>
                                )}
                                {p.settled_at && (
                                  <span>Settled {new Date(p.settled_at).toLocaleDateString()}</span>
                                )}
                                <span style={{ color: 'var(--text-tertiary)' }}>
                                  {p.no_deadline ? 'Real-time' : `Ends ${new Date(p.deadline).toLocaleDateString()}`}
                                </span>
                              </div>
                            </div>
                            <div style={{ height: 4, borderRadius: 2, background: 'rgba(248,113,113,0.3)', overflow: 'hidden' }}>
                              <div style={{ width: `${yesPct}%`, height: '100%', background: '#4a80b0', transition: 'width 300ms ease' }} />
                            </div>
                          </div>

                          {(isLocked || predSubTab === 'history') && (() => {
                            const trigLog = resolverHistoryLogs.find(l => l.prediction_id === p.id)
                            return trigLog ? <ResolverProofStrip log={trigLog} pred={p} /> : null
                          })()}

                          {/* Action Toolbar */}
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, alignItems: 'center', marginTop: 10 }}>
                            {predSubTab === 'history' ? (
                              <>
                                <button
                                  onClick={() => {
                                    setBannerModal(p)
                                    setEditBannerUrl(p.banner_url || '')
                                    setEditBannerPreview(p.banner_url || null)
                                    setEditBannerFile(null)
                                  }}
                                  disabled={isBusy}
                                  className="admin-action-btn admin-action-unlock"
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                                >
                                  <IconEdit size={12} /> Edit Banner
                                </button>
                                <button
                                  onClick={() => doSyncFromChain(p)}
                                  disabled={isBusy}
                                  title="Reconcile pools, status & bets directly from Arc Testnet"
                                  className="admin-action-btn admin-action-extend"
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                                >
                                  <IconRefund size={12} /> Sync Chain
                                </button>
                                <button
                                  onClick={() => setDeleteModal(p)}
                                  disabled={isBusy}
                                  className="admin-action-btn admin-action-danger"
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                                >
                                  <IconXMark size={12} /> Remove
                                </button>
                              </>
                            ) : (
                              <>
                                {!p.no_deadline && (
                                  <button
                                    onClick={() => setExtendModal({ pred: p, newDeadline: '' })}
                                    disabled={isBusy}
                                    className="admin-action-btn admin-action-extend"
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                                  >
                                    Extend Deadline
                                  </button>
                                )}

                                {p.status === 'locked' ? (
                                  <button
                                    onClick={() => doUnlock(p)}
                                    disabled={isBusy}
                                    className="admin-action-btn admin-action-unlock"
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                                  >
                                    Unlock Betting
                                  </button>
                                ) : !isLocked ? (
                                  <button
                                    onClick={() => setLockModal(p)}
                                    disabled={isBusy}
                                    className="admin-action-btn admin-action-lock"
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                                  >
                                    <IconLock size={12} /> Lock Betting
                                  </button>
                                ) : null}

                                <button
                                  onClick={() => setDeclareModal(p)}
                                  disabled={isBusy || !isLocked}
                                  title={!isLocked ? 'Lock betting before declaring a winner' : undefined}
                                  className="admin-action-btn admin-action-yes"
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                                >
                                  <IconTrophy size={12} /> Declare Winner
                                </button>

                                <button
                                  onClick={() => {
                                    setBannerModal(p)
                                    setEditBannerUrl(p.banner_url || '')
                                    setEditBannerPreview(p.banner_url || null)
                                    setEditBannerFile(null)
                                  }}
                                  disabled={isBusy}
                                  className="admin-action-btn admin-action-unlock"
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                                >
                                  <IconEdit size={12} /> Banner
                                </button>

                                <button
                                  onClick={() => doSyncFromChain(p)}
                                  disabled={isBusy}
                                  title="Reconcile pools, status & bets directly from Arc Testnet"
                                  className="admin-action-btn admin-action-extend"
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                                >
                                  <IconRefund size={12} /> Sync
                                </button>

                                <button
                                  onClick={() => setRefundModal(p)}
                                  disabled={isBusy}
                                  className="admin-action-btn admin-action-danger"
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                                >
                                  Refund Market
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}

              </div>

            </div>
            </>
          )}



          {/* ══════════════════════════════════════════════════════════════════════ */}
          {/* TAB 3: RESOLVER                                                         */}
          {/* ══════════════════════════════════════════════════════════════════════ */}
          {tab === 'resolver' && (() => {
            const liveResolverSource: ResolverPrediction[] =
              predictions.length > 0
                ? predictions.filter(p => p.status === 'open' && !onChainLocks[p.id])
                : openPredsForResolver
            const watchingPreds  = liveResolverSource.filter(p => p.x_monitor !== null || (p.eco_monitor ?? null) !== null)
            const unwatchedPreds = liveResolverSource.filter(p => p.x_monitor === null && (p.eco_monitor ?? null) === null)
            const searchQuery = resolverSearch.trim().toLowerCase()
            const filteredUnwatchedPreds = unwatchedPreds.filter(pred => {
              if (resolverCategoryFilter !== 'all' && pred.category !== resolverCategoryFilter) return false
              if (searchQuery) {
                const matchesTitle = pred.title.toLowerCase().includes(searchQuery)
                const matchesId = String(pred.id).includes(searchQuery.replace(/^#/, ''))
                if (!matchesTitle && !matchesId) return false
              }
              return true
            })

            const nextRunLabel = () => {
              const m = new Date().getMinutes()
              const nextMin = 5 - (m % 5)
              return `X: ${nextMin}m · Eco: ${nextMin}m`
            }

            const autoFill = (pred: ResolverPrediction) => {
              const handleMatch = pred.title.match(/@([A-Za-z0-9_]+)/)
              const isQuantum = /\b(?:post[-\s]?quantum|quantum)\b/i.test(pred.title)
              const numberMatch = isQuantum ? null : pred.title.match(/\b(?!20[2-3]\d\b)(\d[\d,]*[kKmM]?)\b/)
              let target: number | '' = ''
              if (numberMatch) {
                const raw = numberMatch[1].replace(/,/g, '')
                if (raw.toLowerCase().endsWith('k'))      target = parseInt(raw) * 1000
                else if (raw.toLowerCase().endsWith('m')) target = parseInt(raw) * 1_000_000
                else                                      target = parseInt(raw)
              }
              return {
                handle: handleMatch ? handleMatch[1] : (isQuantum ? 'arc' : ''),
                condition_type: isQuantum ? 'post_quantum_live' : '',
                threshold: target ? String(target) : '',
                tweet_url: '',
              }
            }

            const openResolverConfig = (pred: ResolverPrediction) => {
              if (resolverExpandedId === pred.id) { setResolverExpandedId(null); return }
              setResolverExpandedId(pred.id)
              setResolverType('')
              setResolverConfigForm(autoFill(pred))
              setEcoConfigForm({ condition_type: '', threshold: '' })
            }

            const handleActivate = async (pred: ResolverPrediction) => {
              const { handle, condition_type, threshold, tweet_url } = resolverConfigForm
              const cleanHandle = handle.replace(/^@+/, '').replace(/[^a-zA-Z0-9_]/g, '').trim()
              if (!cleanHandle)    { showFailed('X handle required'); return }
              if (!condition_type) { showFailed('Condition required'); return }
              if (needsXNumericThreshold(condition_type) && !threshold) { showFailed('Target number required'); return }
              if (condition_type === 'new_integration' && !threshold) { showFailed('Target count required'); return }
              if (condition_type === 'new_topic' && !threshold)       { showFailed('Topic target count required'); return }
              if (needsXTweetUrl(condition_type) && !tweet_url)  { showFailed('Tweet URL required'); return }
              if (!walletClient || !address) { showFailed('Connect your main wallet first'); return }

              const monitor = buildXMonitorPayload({
                handle: cleanHandle,
                conditionType: condition_type,
                threshold,
                tweetUrl: tweet_url,
                hasDeadline: !!pred.deadline,
              })

              setResolverActivating(pred.id)
              showPending('Activating X monitor...')
              try {
                const adminAuth = await getAdminAuth(walletClient, address)
                await invokeEcoSync({
                  action: 'set_x_monitor',
                  adminAuth,
                  predictionId: pred.id,
                  xMonitor: monitor,
                })
                invalidateClientCaches()
                setResolverExpandedId(null)
                setResolverType('')
                await Promise.all([loadResolverData(), fetchAll(true)])
                showConfirmed(undefined, `X monitor activated for #${pred.id}`)
              } catch (e) {
                showFailed((e as Error).message?.slice(0, 90) ?? 'Failed to activate resolver')
              } finally {
                setResolverActivating(null)
              }
            }

            const handleDeactivate = async (pred: ResolverPrediction) => {
              if (!walletClient || !address) { showFailed('Connect your main wallet first'); return }
              showPending('Deactivating X monitor...')
              try {
                const adminAuth = await getAdminAuth(walletClient, address)
                await invokeEcoSync({
                  action: 'set_x_monitor',
                  adminAuth,
                  predictionId: pred.id,
                  xMonitor: null,
                })
                invalidateClientCaches()
                await Promise.all([loadResolverData(), fetchAll(true)])
                showConfirmed(undefined, `X monitor deactivated for #${pred.id}`)
              } catch (e) {
                showFailed((e as Error).message?.slice(0, 90) ?? 'Failed to deactivate resolver')
              }
            }

            const handleEcoActivate = async (pred: ResolverPrediction) => {
              const { condition_type, threshold } = ecoConfigForm
              if (!condition_type) { showFailed('Condition required'); return }
              const parsedEco = Number(threshold.trim())
              if (!threshold.trim() || !Number.isFinite(parsedEco) || parsedEco <= 0) {
                showFailed('Enter a positive target number')
                return
              }
              if (!walletClient || !address) { showFailed('Connect your main wallet first'); return }

              const ecoMonitor = buildEcoMonitorPayload({ conditionType: condition_type, threshold })

              setResolverActivating(pred.id)
              showPending('Activating Ecosystem monitor...')
              try {
                const adminAuth = await getAdminAuth(walletClient, address)
                await invokeEcoSync({
                  action: 'set_eco_monitor',
                  adminAuth,
                  predictionId: pred.id,
                  ecoMonitor,
                })
                invalidateClientCaches()
                setResolverExpandedId(null)
                setResolverType('')
                await Promise.all([loadResolverData(), fetchAll(true)])
                showConfirmed(undefined, `Ecosystem monitor activated for #${pred.id}`)
              } catch (e) {
                showFailed((e as Error).message?.slice(0, 90) ?? 'Failed to activate ecosystem resolver')
              } finally {
                setResolverActivating(null)
              }
            }

            const handleEcoDeactivate = async (pred: ResolverPrediction) => {
              if (!walletClient || !address) { showFailed('Connect your main wallet first'); return }
              showPending('Deactivating Ecosystem monitor...')
              try {
                const adminAuth = await getAdminAuth(walletClient, address)
                await invokeEcoSync({
                  action: 'set_eco_monitor',
                  adminAuth,
                  predictionId: pred.id,
                  ecoMonitor: null,
                })
                invalidateClientCaches()
                await Promise.all([loadResolverData(), fetchAll(true)])
                showConfirmed(undefined, `Ecosystem monitor deactivated for #${pred.id}`)
              } catch (e) {
                showFailed((e as Error).message?.slice(0, 90) ?? 'Failed to deactivate ecosystem resolver')
              }
            }

            const labelSt: React.CSSProperties = {
              color: 'var(--text-tertiary)', fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase' as const,
              letterSpacing: '0.08em', marginBottom: 6, display: 'block',
            }
            const inputSt: React.CSSProperties = {
              width: '100%', background: 'rgba(2,10,24,0.72)',
              border: '1px solid rgba(90,138,176,0.28)',
              borderRadius: 8, padding: '10px 12px', minHeight: 42,
              color: 'var(--text-primary)', fontSize: 13, outline: 'none', boxSizing: 'border-box',
            }

            return (
              <div>
                {/* Resolver KPI Row */}
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                  gap: 12,
                  marginBottom: 22,
                }}>
                  {[
                    { label: 'Last Scan', value: resolverLastRanAt
                        ? `${Math.round((Date.now() - resolverLastRanAt.getTime()) / 60000)}m ago`
                        : 'Not yet run', icon: <IconRadar size={13} color="var(--accent-bright)" /> },
                    { label: 'Next Schedule', value: nextRunLabel(), icon: <IconBolt size={13} color="var(--accent-bright)" /> },
                    { label: 'Watching', value: `${watchingPreds.length} markets`, icon: <IconCpu size={13} color="var(--yes-color)" /> },
                    { label: 'Total Locked', value: String(resolverHistoryLogs.length), highlight: true, icon: <IconLock size={13} color="var(--accent-bright)" /> },
                  ].map(stat => (
                    <div key={stat.label} className="glass-card" style={{ padding: '14px 16px', borderRadius: 12 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                        <span style={{ ...labelSt, marginBottom: 0 }}>{stat.label}</span>
                        {stat.icon}
                      </div>
                      <div className="font-mono tabular-nums" style={{ color: stat.highlight ? 'var(--accent-bright)' : 'var(--text-primary)', fontSize: 15, fontWeight: 700 }}>
                        {stat.value}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Sub-tabs */}
                <div style={{ marginBottom: 22 }}>
                  <div className="calls-tab-nav" style={{ width: 'fit-content' }}>
                    {(['watching', 'history'] as const).map(t => (
                      <button
                        key={t}
                        onClick={() => setResolverSubTab(t)}
                        className={resolverSubTab === t ? 'active' : ''}
                        style={{ minHeight: 40 }}
                      >
                        {t === 'watching' ? `Watching (${watchingPreds.length})` : `Locked History (${resolverHistoryLogs.length})`}
                      </button>
                    ))}
                  </div>
                </div>

                {/* ── WATCHING TAB ── */}
                {resolverSubTab === 'watching' && (
                  <div>
                    {watchingPreds.length > 0 && (
                      <div style={{ marginBottom: 30 }}>
                        <div className="admin-section-title">Currently Monitoring</div>
                        {watchingPreds.map(pred => {
                          const isEco = (pred.eco_monitor ?? null) !== null
                          const log   = resolverLogs.find(l => l.prediction_id === pred.id) || null

                          if (isEco && pred.eco_monitor) {
                            const em       = pred.eco_monitor
                            const ecoLabel = ECO_CONDITION_LABELS[em.condition_type] ?? em.condition_type.replace(/_/g, ' ')
                            const target   = em.threshold ? parseFloat(em.threshold) : null
                            const ecoLog   = resolverLogs.find(l => l.prediction_id === pred.id && (l.handle === 'arc-mainnet' || l.handle === 'arc-testnet' || l.handle === 'arc-ecosystem')) || null
                            const curMatch = (ecoLog?.current_value || '').replace(/,/g, '').match(/[\d.]+/)
                            const curNum   = curMatch ? (parseFloat(curMatch[0]) || 0) : 0
                            const pct      = calcMonitorPct(curNum, target)

                            return (
                              <div key={pred.id} className="glass-card" style={{ borderRadius: 14, padding: '16px 18px', marginBottom: 10 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
                                  <div style={{ flex: 1, minWidth: 220 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                                      <span className="badge badge-bot" style={{ fontSize: 10, padding: '2px 8px', gap: 4 }}>
                                        <IconCpu size={10} /> Arc Mainnet
                                      </span>
                                      <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 8px', borderRadius: 999, background: 'rgba(54,97,132,0.22)', color: 'var(--accent-bright)' }}>
                                        {pred.category === 'official_calls' ? 'Official Call' : 'Onchain Call'}
                                      </span>
                                      <span className="font-mono" style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>#{pred.id}</span>
                                    </div>
                                    <div style={{ fontFamily: 'var(--font-display)', color: 'var(--text-primary)', fontSize: 14.5, fontWeight: 700, marginBottom: 4 }}>
                                      {pred.title}
                                    </div>
                                    <div style={{ color: 'var(--text-secondary)', fontSize: 12.5, marginBottom: target ? 10 : 0 }}>
                                      {ecoLabel}{target ? ` · Target: ${target.toLocaleString()}` : ''}
                                    </div>
                                    {target && (
                                      <div>
                                        <div className="font-mono tabular-nums" style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                                          <span style={{ color: 'var(--text-secondary)', fontSize: 11.5 }}>
                                            {ecoLog?.current_value || 'Not checked yet'}
                                          </span>
                                          <span style={{ color: 'var(--accent-bright)', fontSize: 11.5, fontWeight: 600 }}>{pct}%</span>
                                        </div>
                                        <div style={{ background: 'rgba(54,97,132,0.18)', borderRadius: 999, height: 5, overflow: 'hidden' }}>
                                          <div style={{
                                            width: `${pct}%`, height: '100%',
                                            background: (pct ?? 0) >= 100 ? 'var(--yes-color)' : 'var(--accent-bright)',
                                            borderRadius: 999, transition: 'width 0.3s',
                                          }} />
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                  <div style={{ display: 'flex', gap: 10, flexShrink: 0, alignItems: 'center' }}>
                                    {ecoLog && (
                                      <span className="font-mono tabular-nums" style={{ color: 'var(--text-tertiary)', fontSize: 11.5 }}>
                                        {Math.round((Date.now() - new Date(ecoLog.checked_at).getTime()) / 60000)}m ago
                                      </span>
                                    )}
                                    <div
                                      title={ecoLog?.error ? `Last error: ${ecoLog.error}` : ecoLog ? 'Resolver working' : 'Not yet run'}
                                      style={{
                                        width: 8, height: 8, borderRadius: '50%',
                                        background: !ecoLog ? '#6b7280' : ecoLog.error ? '#F59E0B' : '#4ade80',
                                        boxShadow: `0 0 8px ${!ecoLog ? '#6b7280' : ecoLog.error ? '#F59E0B' : '#4ade80'}`,
                                      }}
                                    />
                                    <button
                                      onClick={() => handleEcoDeactivate(pred)}
                                      className="admin-action-btn admin-action-danger"
                                    >
                                      Deactivate
                                    </button>
                                  </div>
                                </div>
                              </div>
                            )
                          }

                          // ── X Resolver monitoring card ──
                          const m = pred.x_monitor as XMonitorConfig
                          const hasThresh  = needsXNumericThreshold(m.condition_type)
                          const current    = log?.current_value || 'Not checked yet'
                          const target     = hasThresh && m.threshold ? parseInt(m.threshold) : null
                          const curMatch   = (log?.current_value || '').trim().match(/^[\d,]+/)
                          const currentNum = curMatch ? (parseInt(curMatch[0].replace(/,/g, ''), 10) || 0) : 0
                          const pct        = hasThresh ? calcMonitorPct(currentNum, target) : null
                          const condLabel  = X_CONDITION_LABELS[m.condition_type] ?? m.condition_type.replace(/_/g, ' ')

                          return (
                            <div key={pred.id} className="glass-card" style={{ borderRadius: 14, padding: '16px 18px', marginBottom: 10 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
                                <div style={{ flex: 1, minWidth: 220 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                                    <span className="badge badge-bot" style={{ fontSize: 10, padding: '2px 8px', gap: 4 }}>
                                      <IconRadar size={10} /> @{m.handle}
                                    </span>
                                    <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 8px', borderRadius: 999, background: 'rgba(54,97,132,0.22)', color: 'var(--accent-bright)' }}>
                                      {pred.category === 'official_calls' ? 'Official Call' : 'Onchain Call'}
                                    </span>
                                    <span className="font-mono" style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>#{pred.id}</span>
                                  </div>
                                  <div style={{ fontFamily: 'var(--font-display)', color: 'var(--text-primary)', fontSize: 14.5, fontWeight: 700, marginBottom: 4 }}>
                                    {pred.title}
                                  </div>
                                  <div style={{ color: 'var(--text-secondary)', fontSize: 12.5, marginBottom: hasThresh ? 10 : 0 }}>
                                    {condLabel}
                                    {hasThresh && target ? ` · Target: ${target.toLocaleString()}` : ''}
                                  </div>
                                  {hasThresh && target && (
                                    <div>
                                      <div className="font-mono tabular-nums" style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                                        <span style={{ color: 'var(--text-secondary)', fontSize: 11.5 }}>{current}</span>
                                        <span style={{ color: 'var(--accent-bright)', fontSize: 11.5, fontWeight: 600 }}>{pct}%</span>
                                      </div>
                                      <div style={{ background: 'rgba(54,97,132,0.18)', borderRadius: 999, height: 5, overflow: 'hidden' }}>
                                        <div style={{
                                          width: `${pct}%`, height: '100%',
                                          background: (pct ?? 0) >= 100 ? 'var(--yes-color)' : 'var(--accent-bright)',
                                          borderRadius: 999, transition: 'width 0.3s',
                                        }} />
                                      </div>
                                    </div>
                                  )}
                                  {!hasThresh && (() => {
                                    const ct = m.condition_type
                                    if (ct === 'new_integration' || ct === 'new_topic') {
                                      const isInt      = ct === 'new_integration'
                                      const foundCount = (isInt ? m.found_integration_count : m.found_topic_count) ?? 0
                                      const targetCnt  = m.threshold ? parseInt(m.threshold) : 1
                                      const lastScanned = (log?.raw_data as { last_scanned?: { text?: string } } | null)?.last_scanned
                                      const itemPct    = calcMonitorPct(foundCount, targetCnt) ?? 0
                                      const posts      = (isInt ? m.found_integration_posts : m.found_topic_posts) ?? []
                                      const unitLabel  = isInt ? 'integrations / partnerships / launches' : 'Arc House topics'
                                      return (
                                        <div style={{ marginTop: 8 }}>
                                          <div className="font-mono tabular-nums" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5 }}>
                                            <span style={{ color: 'var(--accent-bright)', fontSize: 12.5, fontWeight: 600 }}>
                                              {foundCount} / {targetCnt} {unitLabel} found
                                            </span>
                                            <span style={{ color: 'var(--text-tertiary)', fontSize: 11.5, fontWeight: 600 }}>{itemPct}%</span>
                                          </div>
                                          <div style={{ background: 'rgba(54,97,132,0.18)', borderRadius: 999, height: 5, overflow: 'hidden', marginBottom: 8 }}>
                                            <div style={{
                                              width: `${itemPct}%`, height: '100%',
                                              background: foundCount >= targetCnt ? 'var(--yes-color)' : 'var(--accent-bright)',
                                              borderRadius: 999, transition: 'width 0.3s',
                                            }} />
                                          </div>
                                          {posts.length > 0 && (
                                            <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 5 }}>
                                              {posts.map((post, i) => (
                                                <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                                                  <span style={{ color: 'var(--yes-color)', fontSize: 11, fontWeight: 700, flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                                                    <IconCheck size={11} /> #{i + 1}
                                                  </span>
                                                  <div style={{ minWidth: 0 }}>
                                                    {post.url ? (
                                                      <a href={post.url} target="_blank" rel="noopener noreferrer"
                                                        style={{ color: 'var(--accent-bright)', fontSize: 11, wordBreak: 'break-all', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                                        {post.url} <IconExternalLink size={10} />
                                                      </a>
                                                    ) : null}
                                                    {post.text && <div style={{ color: 'var(--text-tertiary)', fontSize: 11, marginTop: 1 }}>{post.text.slice(0, 80)}</div>}
                                                  </div>
                                                </div>
                                              ))}
                                            </div>
                                          )}
                                          {posts.length === 0 && foundCount > 0 && (
                                            <div style={{ color: 'var(--text-tertiary)', fontSize: 12, marginTop: 2 }}>
                                              Post link will appear after next resolver scan
                                            </div>
                                          )}
                                          {posts.length === 0 && foundCount === 0 && (lastScanned?.text ? (
                                            <div style={{ color: 'var(--text-tertiary)', fontSize: 12, marginTop: 2 }}>
                                              Monitoring · Last post: &quot;{lastScanned.text.slice(0, 65)}&quot;
                                            </div>
                                          ) : (
                                            <div style={{ color: 'var(--text-tertiary)', fontSize: 12 }}>Monitoring · No posts scanned yet</div>
                                          ))}
                                        </div>
                                      )
                                    }
                                    if (ct === 'post_quantum_live') {
                                      const matched = m.last_post_quantum_tweet
                                      const lastScanned = (log?.raw_data as { last_scanned?: { text?: string } } | null)?.last_scanned
                                      return (
                                        <div style={{ color: 'var(--text-tertiary)', fontSize: 12, marginTop: 4 }}>
                                          {matched?.url ? (
                                            <a href={matched.url} target="_blank" rel="noopener noreferrer"
                                              style={{ color: 'var(--yes-color)', fontSize: 11.5, wordBreak: 'break-all', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                              Confirmed: {matched.url} <IconExternalLink size={10} />
                                            </a>
                                          ) : lastScanned?.text ? (
                                            <>Monitoring · Last post: &quot;{lastScanned.text.slice(0, 65)}&quot;</>
                                          ) : (
                                            <>Monitoring @{m.handle} for live post-quantum keys on Arc mainnet</>
                                          )}
                                        </div>
                                      )
                                    }
                                    if (ct === 'new_post') {
                                      const baseline = m.last_tweet_id
                                      return (
                                        <div style={{ color: 'var(--text-tertiary)', fontSize: 12, marginTop: 4 }}>
                                          {baseline
                                            ? <>Watching for new post · Baseline ID: <span className="font-mono">{baseline}</span></>
                                            : current}
                                        </div>
                                      )
                                    }
                                    return <div style={{ color: 'var(--text-tertiary)', fontSize: 12, marginTop: 4 }}>{current}</div>
                                  })()}
                                </div>
                                <div style={{ display: 'flex', gap: 10, flexShrink: 0, alignItems: 'center' }}>
                                  {log && (
                                    <span className="font-mono tabular-nums" style={{ color: 'var(--text-tertiary)', fontSize: 11.5 }}>
                                      {Math.round((Date.now() - new Date(log.checked_at).getTime()) / 60000)}m ago
                                    </span>
                                  )}
                                  <div
                                    title={log?.error ? `Last error: ${log.error}` : log ? 'Resolver working' : 'Not yet run'}
                                    style={{
                                      width: 8, height: 8, borderRadius: '50%',
                                      background: !log ? '#6b7280' : log.error ? '#F59E0B' : '#4ade80',
                                      boxShadow: `0 0 8px ${!log ? '#6b7280' : log.error ? '#F59E0B' : '#4ade80'}`,
                                    }}
                                  />
                                  <button
                                    onClick={() => handleDeactivate(pred)}
                                    className="admin-action-btn admin-action-danger"
                                  >
                                    Deactivate
                                  </button>
                                </div>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}

                    {/* Unmonitored open predictions */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
                        <div className="admin-section-title" style={{ marginBottom: 0 }}>
                          Open Predictions — Add Automated Resolver
                        </div>
                        {unwatchedPreds.length > 0 && (
                          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                            <div style={{ display: 'flex', gap: 4, background: 'rgba(2,10,24,0.7)', padding: 4, borderRadius: 10, border: '1px solid var(--border-subtle)' }}>
                              {([
                                { id: 'all' as const, label: `All (${unwatchedPreds.length})` },
                                { id: 'community_calls' as const, label: `Onchain Calls (${unwatchedPreds.filter(p => p.category !== 'official_calls').length})` },
                                { id: 'official_calls' as const, label: `Official Calls (${unwatchedPreds.filter(p => p.category === 'official_calls').length})` },
                              ]).map(cat => (
                                <button
                                  key={cat.id}
                                  type="button"
                                  onClick={() => setResolverCategoryFilter(cat.id)}
                                  style={{
                                    padding: '6px 11px', minHeight: 32, borderRadius: 7, fontSize: 11.5, fontWeight: 600, cursor: 'pointer', border: 'none',
                                    background: resolverCategoryFilter === cat.id ? 'rgba(54,97,132,0.45)' : 'transparent',
                                    color: resolverCategoryFilter === cat.id ? 'var(--text-primary)' : 'var(--text-secondary)',
                                  }}
                                >
                                  {cat.label}
                                </button>
                              ))}
                            </div>
                            <input
                              value={resolverSearch}
                              onChange={e => setResolverSearch(e.target.value)}
                              placeholder="Filter by title or #id..."
                              style={{
                                width: 190, padding: '6px 11px', minHeight: 36, fontSize: 12, borderRadius: 8,
                                background: 'rgba(2,10,24,0.8)', border: '1px solid rgba(90,138,176,0.28)',
                                color: 'var(--text-primary)', outline: 'none',
                              }}
                            />
                          </div>
                        )}
                      </div>
                      {unwatchedPreds.length === 0 && (
                        <div className="glass-card" style={{ color: 'var(--text-tertiary)', fontSize: 13, padding: '28px 20px', textAlign: 'center', borderRadius: 12 }}>
                          All open predictions already have active resolvers attached.
                        </div>
                      )}
                      {unwatchedPreds.length > 0 && filteredUnwatchedPreds.length === 0 && (
                        <div className="glass-card" style={{ color: 'var(--text-tertiary)', fontSize: 13, padding: '24px 20px', textAlign: 'center', borderRadius: 12 }}>
                          No open predictions match this category or filter.
                        </div>
                      )}
                      {filteredUnwatchedPreds.map(pred => (
                        <div key={pred.id} style={{ marginBottom: 8 }}>
                          <div
                            onClick={() => openResolverConfig(pred)}
                            className="glass-card"
                            style={{
                              borderColor: resolverExpandedId === pred.id ? 'rgba(107,158,200,0.55)' : undefined,
                              borderRadius: resolverExpandedId === pred.id ? '12px 12px 0 0' : 12,
                              padding: '14px 18px', cursor: 'pointer',
                              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                              minHeight: 50,
                            }}
                          >
                            <div style={{
                              color: 'var(--text-primary)', fontSize: 13.5, fontWeight: 500, overflow: 'hidden',
                              textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, marginRight: 12,
                              display: 'flex', alignItems: 'center', gap: 8, minWidth: 0,
                            }}>
                              <span className="font-mono" style={{ color: 'var(--text-tertiary)', flexShrink: 0 }}>#{pred.id}</span>
                              <span style={{
                                fontSize: 10, fontWeight: 600, padding: '2px 8px', borderRadius: 999, flexShrink: 0,
                                background: 'rgba(54,97,132,0.24)', color: 'var(--accent-bright)',
                              }}>
                                {pred.category === 'official_calls' ? 'Official Call' : 'Onchain Call'}
                              </span>
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {pred.title}
                              </span>
                            </div>
                            <span className="font-mono" style={{ color: 'var(--accent-bright)', fontSize: 18, flexShrink: 0 }}>
                              {resolverExpandedId === pred.id ? '−' : '+'}
                            </span>
                          </div>

                          {resolverExpandedId === pred.id && (
                            <div style={{
                              background: 'rgba(2,10,24,0.78)',
                              border: '1px solid rgba(107,158,200,0.45)',
                              borderTop: 'none', borderRadius: '0 0 12px 12px',
                              padding: 20,
                            }}>
                              {/* ── Resolver Type Picker ── */}
                              {resolverType === '' && (
                                <div>
                                  <label style={labelSt}>Choose Resolver Source</label>
                                  <div className="admin-resolver-form-grid" style={{ marginBottom: 14 }}>
                                    <button
                                      onClick={() => setResolverType('x')}
                                      style={{
                                        padding: '14px 16px', borderRadius: 10, textAlign: 'left',
                                        border: '1px solid rgba(107,158,200,0.38)',
                                        background: 'rgba(54,97,132,0.16)', color: 'var(--text-primary)',
                                        cursor: 'pointer', display: 'flex', alignItems: 'flex-start', gap: 10,
                                      }}
                                    >
                                      <IconRadar size={18} color="var(--accent-bright)" style={{ marginTop: 2 }} />
                                      <div>
                                        <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 2 }}>X / Social Resolver</div>
                                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Track handle metrics, posts, followers &amp; milestones</div>
                                      </div>
                                    </button>
                                    <button
                                      onClick={() => setResolverType('eco')}
                                      style={{
                                        padding: '14px 16px', borderRadius: 10, textAlign: 'left',
                                        border: '1px solid rgba(107,158,200,0.38)',
                                        background: 'rgba(54,97,132,0.16)', color: 'var(--text-primary)',
                                        cursor: 'pointer', display: 'flex', alignItems: 'flex-start', gap: 10,
                                      }}
                                    >
                                      <IconCpu size={18} color="var(--accent-bright)" style={{ marginTop: 2 }} />
                                      <div>
                                        <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 2 }}>Ecosystem Resolver</div>
                                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Track Arc Mainnet transactions, gas, addresses &amp; contracts</div>
                                      </div>
                                    </button>
                                  </div>
                                  <button onClick={() => setResolverExpandedId(null)} className="btn-secondary" style={{ width: '100%', minHeight: 40, fontSize: 12.5 }}>
                                    Cancel
                                  </button>
                                </div>
                              )}

                              {/* ── X Resolver Form ── */}
                              {resolverType === 'x' && (
                                <>
                                  <div className="admin-resolver-form-grid" style={{ marginBottom: 16 }}>
                                    <div>
                                      <label style={labelSt}>X Handle</label>
                                      <input
                                        value={resolverConfigForm.handle || ''}
                                        onChange={e => setResolverConfigForm(p => ({ ...p, handle: e.target.value }))}
                                        placeholder="handle (without @)"
                                        style={inputSt}
                                      />
                                    </div>
                                    <div>
                                      <label style={labelSt}>Condition</label>
                                      <select
                                        value={resolverConfigForm.condition_type || ''}
                                        onChange={e => {
                                          const nextCond = e.target.value
                                          setResolverConfigForm(p => ({
                                            ...p,
                                            condition_type: nextCond,
                                            handle: !p.handle.trim() && (nextCond === 'post_quantum_live' || nextCond === 'new_integration' || nextCond === 'new_topic')
                                              ? 'arc'
                                              : p.handle,
                                          }))
                                        }}
                                        style={{ ...inputSt, cursor: 'pointer' }}
                                      >
                                        <option value="">— Pick a condition —</option>
                                        {X_CONDITION_GROUPS.map(group => (
                                          <optgroup key={group.label} label={group.label}>
                                            {group.options.map(opt => (
                                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                                            ))}
                                          </optgroup>
                                        ))}
                                      </select>
                                    </div>
                                    {resolverConfigForm.condition_type && !['pfp_change', 'new_post', 'verification_change', 'post_quantum_live'].includes(resolverConfigForm.condition_type) && (
                                      <div>
                                        <label style={labelSt}>
                                          {resolverConfigForm.condition_type === 'new_integration'
                                            ? 'Milestone Target Count'
                                            : resolverConfigForm.condition_type === 'new_topic'
                                              ? 'Topic Target Count'
                                              : 'Target Number'}
                                        </label>
                                        <input
                                          type="number"
                                          min={1}
                                          value={resolverConfigForm.threshold || ''}
                                          onChange={e => setResolverConfigForm(p => ({ ...p, threshold: e.target.value }))}
                                          placeholder={isXCountCondition(resolverConfigForm.condition_type) ? 'e.g. 1' : 'e.g. 100000'}
                                          style={inputSt}
                                        />
                                      </div>
                                    )}
                                    {resolverConfigForm.condition_type && needsXTweetUrl(resolverConfigForm.condition_type) && (
                                      <div>
                                        <label style={labelSt}>Post URL</label>
                                        <input
                                          value={resolverConfigForm.tweet_url || ''}
                                          onChange={e => setResolverConfigForm(p => ({ ...p, tweet_url: e.target.value }))}
                                          placeholder="https://x.com/handle/status/..."
                                          style={inputSt}
                                        />
                                      </div>
                                    )}
                                  </div>
                                  <div className="info-box" style={{ marginBottom: 16 }}>
                                    Timeline:{' '}
                                    {pred.deadline
                                      ? `Monitors until ${new Date(pred.deadline).toLocaleDateString()}`
                                      : 'No deadline — monitors until condition is met'}
                                    {resolverConfigForm.condition_type === 'post_quantum_live' && (
                                      <div style={{ marginTop: 6, color: 'var(--accent-bright)' }}>
                                        Triggers strictly when an official post confirms Arc&apos;s sensitive keys (admin, minting, custody) are upgraded and live on Arc mainnet with post-quantum signatures — ignores pending, coming soon, roadmap, or testnet-only announcements.
                                      </div>
                                    )}
                                  </div>
                                  <div style={{ display: 'flex', gap: 10 }}>
                                    <button
                                      onClick={() => handleActivate(pred)}
                                      disabled={resolverActivating === pred.id}
                                      className="btn-primary"
                                      style={{ flex: 1, minHeight: 42 }}
                                    >
                                      {resolverActivating === pred.id ? 'Activating...' : 'Activate X Resolver'}
                                    </button>
                                    <button
                                      onClick={() => { setResolverType(''); setResolverExpandedId(null) }}
                                      className="btn-secondary"
                                      style={{ minHeight: 42, padding: '8px 18px' }}
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </>
                              )}

                              {/* ── Ecosystem Resolver Form ── */}
                              {resolverType === 'eco' && (
                                <>
                                  <div className="admin-resolver-form-grid" style={{ marginBottom: 16 }}>
                                    <div>
                                      <label style={labelSt}>Arc Mainnet Metric</label>
                                      <select
                                        value={ecoConfigForm.condition_type || ''}
                                        onChange={e => setEcoConfigForm(p => ({ ...p, condition_type: e.target.value }))}
                                        style={{ ...inputSt, cursor: 'pointer' }}
                                      >
                                        <option value="">— Pick a metric —</option>
                                        {ECO_CONDITION_GROUPS.map(group => (
                                          <optgroup key={group.label} label={group.label}>
                                            {group.options.map(opt => (
                                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                                            ))}
                                          </optgroup>
                                        ))}
                                      </select>
                                    </div>
                                    <div>
                                      <label style={labelSt}>Target Number</label>
                                      <input
                                        type="number"
                                        step="any"
                                        min="0"
                                        value={ecoConfigForm.threshold || ''}
                                        onChange={e => setEcoConfigForm(p => ({ ...p, threshold: e.target.value }))}
                                        placeholder={getEcoThresholdPlaceholder(ecoConfigForm.condition_type)}
                                        style={inputSt}
                                      />
                                    </div>
                                  </div>
                                  <div className="info-box" style={{ marginBottom: 16 }}>
                                    Source: Arc Mainnet Blockscout API · Mainnet RPC · checked every 5 minutes
                                  </div>
                                  <div style={{ display: 'flex', gap: 10 }}>
                                    <button
                                      onClick={() => handleEcoActivate(pred)}
                                      disabled={resolverActivating === pred.id}
                                      className="btn-primary"
                                      style={{ flex: 1, minHeight: 42 }}
                                    >
                                      {resolverActivating === pred.id ? 'Activating...' : 'Activate Ecosystem Resolver'}
                                    </button>
                                    <button
                                      onClick={() => { setResolverType(''); setResolverExpandedId(null) }}
                                      className="btn-secondary"
                                      style={{ minHeight: 42, padding: '8px 18px' }}
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* ── HISTORY TAB ── */}
                {resolverSubTab === 'history' && (
                  <div>
                    <div className="admin-section-title">Predictions Locked by Resolver</div>
                    {resolverHistoryLogs.length === 0 && (
                      <div className="glass-card" style={{ color: 'var(--text-tertiary)', fontSize: 13, padding: '44px 20px', textAlign: 'center', borderRadius: 14, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                        <IconLock size={24} color="var(--accent-bright)" />
                        <span>Resolver has not locked any predictions yet.</span>
                      </div>
                    )}
                    {resolverHistoryLogs.map((log, i) => {
                      const matchedPred = predictions.find(p => p.id === log.prediction_id) ?? null
                      return (
                        <div key={i} className="glass-card" style={{ borderRadius: 12, padding: '14px 18px', marginBottom: 10 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                            <div style={{ flex: 1, minWidth: 200 }}>
                              <div style={{
                                fontFamily: 'var(--font-display)', color: 'var(--text-primary)', fontSize: 14, fontWeight: 600, marginBottom: 4,
                                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                              }}>
                                <span className="font-mono" style={{ color: 'var(--text-tertiary)', marginRight: 6 }}>#{log.prediction_id}</span>
                                {log.prediction_title || 'Prediction'}
                              </div>
                              <div style={{ color: 'var(--text-secondary)', fontSize: 12 }}>
                                {(log.handle === 'arc-mainnet' || log.handle === 'arc-testnet' || log.handle === 'arc-ecosystem') ? 'Arc Mainnet' : `@${log.handle}`} · {log.condition_type?.replace(/_/g, ' ')} · {log.current_value}
                              </div>
                            </div>
                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                              <div style={{ color: 'var(--pending)', fontSize: 12, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4, marginBottom: 2 }}>
                                <IconLock size={11} /> Locked
                              </div>
                              <div className="font-mono tabular-nums" style={{ color: 'var(--text-tertiary)', fontSize: 11 }}>
                                {new Date(log.checked_at).toLocaleDateString()}{' '}
                                {new Date(log.checked_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </div>
                            </div>
                          </div>
                          <ResolverProofStrip log={log} pred={matchedPred} />
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })()}

        </div>
      </main>

      <Footer />

      {/* ══════════════════════════════════════════════════════════════════════ */}
      {/* MODALS                                                                 */}
      {/* ══════════════════════════════════════════════════════════════════════ */}

      {/* 1. Declare Winner Modal */}
      {declareModal && (
        <AdminModal
          title={`Declare Winner — #${declareModal.id}`}
          icon={<IconTrophy size={18} color="var(--yes-color)" />}
          onClose={() => setDeclareModal(null)}
        >
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10, lineHeight: 1.4 }}>
            {declareModal.title}
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 16, lineHeight: 1.55 }}>
            Select the winning outcome. This settles the market on Arc Testnet and opens payouts for winners.
          </p>
          <div style={{
            display: 'flex', alignItems: 'flex-start', gap: 8, padding: '10px 12px', marginBottom: 18,
            borderRadius: 10, background: 'rgba(251,191,36,0.08)', border: '1px solid rgba(251,191,36,0.28)',
            fontSize: 12, color: 'var(--pending)', fontWeight: 600,
          }}>
            <IconAlertTriangle size={15} color="#fbbf24" style={{ marginTop: 1 }} />
            <span>This action is permanent on-chain and cannot be reversed.</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
            <button
              onClick={() => doDeclare(declareModal, 'YES')}
              disabled={isBusy}
              className="btn-yes"
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            >
              <IconCheck size={15} /> YES Wins
            </button>
            <button
              onClick={() => doDeclare(declareModal, 'NO')}
              disabled={isBusy}
              className="btn-no"
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            >
              <IconXMark size={15} /> NO Wins
            </button>
          </div>
          <button
            onClick={() => setDeclareModal(null)}
            className="btn-secondary"
            style={{ width: '100%', minHeight: 42, fontSize: 12.5 }}
          >
            Cancel
          </button>
        </AdminModal>
      )}

      {/* 2. Lock Betting Modal */}
      {lockModal && (
        <AdminModal
          title={`Lock Betting — #${lockModal.id}`}
          icon={<IconLock size={18} color="var(--pending)" />}
          onClose={() => setLockModal(null)}
        >
          <div style={{
            background: 'rgba(251,191,36,0.08)', border: '1px solid rgba(251,191,36,0.28)',
            borderRadius: 10, padding: 14, fontSize: 13, color: '#fde68a', marginBottom: 18, lineHeight: 1.55,
            display: 'flex', alignItems: 'flex-start', gap: 10,
          }}>
            <IconAlertTriangle size={16} color="#fbbf24" style={{ marginTop: 2 }} />
            <span>Are you sure you want to lock betting? No further calls will be accepted on-chain. You can unlock later if needed.</span>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              onClick={() => doLock(lockModal)}
              disabled={isBusy}
              style={{
                flex: 1, minHeight: 44, padding: '10px', borderRadius: 10, fontSize: 13.5, fontWeight: 700,
                background: 'rgba(251,191,36,0.18)', color: 'var(--pending)', border: '1px solid rgba(251,191,36,0.42)',
                cursor: isBusy ? 'not-allowed' : 'pointer',
              }}
            >
              Confirm Lock
            </button>
            <button onClick={() => setLockModal(null)} className="btn-secondary" style={{ minHeight: 44 }}>
              Cancel
            </button>
          </div>
        </AdminModal>
      )}

      {/* 3. Extend Deadline Modal */}
      {extendModal && (
        <AdminModal
          title={`Extend Deadline — #${extendModal.pred.id}`}
          icon={<IconBolt size={18} />}
          onClose={() => setExtendModal(null)}
        >
          <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 16, lineHeight: 1.5 }}>
            Choose a new future deadline. It must be later than the existing deadline.
          </p>
          <div style={{ marginBottom: 18 }}>
            <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-tertiary)', marginBottom: 6, display: 'block', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              New Deadline (Local Time)
            </label>
            <input
              type="datetime-local"
              min={toLocalDatetimeInput(Math.max(Date.now() + 60_000, (extendModal.pred.deadline ? new Date(extendModal.pred.deadline).getTime() : 0) + 60_000))}
              value={extendModal.newDeadline}
              onChange={e => setExtendModal({ ...extendModal, newDeadline: e.target.value })}
              style={{
                padding: '10px 14px', borderRadius: 8, minHeight: 44,
                background: 'rgba(2,10,24,0.72)', border: '1px solid rgba(90,138,176,0.35)',
                color: 'var(--text-primary)', fontSize: 13,
              }}
            />
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              onClick={() => doExtend(extendModal.pred, extendModal.newDeadline)}
              disabled={!extendModal.newDeadline || isBusy}
              className="btn-primary"
              style={{ flex: 1, minHeight: 44 }}
            >
              Extend Deadline
            </button>
            <button onClick={() => setExtendModal(null)} className="btn-secondary" style={{ minHeight: 44 }}>
              Cancel
            </button>
          </div>
        </AdminModal>
      )}

      {/* 4. Refund Market Modal */}
      {refundModal && (
        <AdminModal
          title={`Refund Market — #${refundModal.id}`}
          icon={<IconRefund size={18} color="var(--pending)" />}
          onClose={() => setRefundModal(null)}
        >
          <div style={{
            background: 'rgba(251,191,36,0.08)', border: '1px solid rgba(251,191,36,0.28)',
            borderRadius: 10, padding: 14, fontSize: 13, color: 'var(--text-primary)', marginBottom: 18, lineHeight: 1.55,
            display: 'flex', alignItems: 'flex-start', gap: 10,
          }}>
            <IconAlertTriangle size={16} color="#fbbf24" style={{ marginTop: 2 }} />
            <span>This marks the market as <strong>REFUNDED</strong> on-chain. Both YES and NO callers can claim 100% of their original USDC call back. This cannot be undone.</span>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              onClick={() => doRefund(refundModal)}
              disabled={isBusy}
              style={{
                flex: 1, minHeight: 44, padding: '10px', borderRadius: 10, fontSize: 13.5, fontWeight: 700,
                background: 'rgba(251,191,36,0.16)', color: '#fbbf24', border: '1px solid rgba(251,191,36,0.42)',
                cursor: isBusy ? 'not-allowed' : 'pointer',
              }}
            >
              Yes, Refund Market
            </button>
            <button onClick={() => setRefundModal(null)} className="btn-secondary" style={{ minHeight: 44 }}>
              Cancel
            </button>
          </div>
        </AdminModal>
      )}

      {/* 4b. Remove from History Modal */}
      {deleteModal && (
        <AdminModal
          title={`Remove from History — #${deleteModal.id}`}
          icon={<IconXMark size={18} color="var(--no-color)" />}
          onClose={() => setDeleteModal(null)}
        >
          <div style={{
            background: 'rgba(248,113,113,0.08)', border: '1px solid rgba(248,113,113,0.28)',
            borderRadius: 10, padding: 14, fontSize: 13, color: 'var(--text-secondary)', marginBottom: 18, lineHeight: 1.55,
          }}>
            This deletes this settled/refunded market and its bets from the website database and recalculates affected leaderboard stats. The on-chain record remains permanent — bettors can still claim unclaimed funds directly on-chain.
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              onClick={() => doDelete(deleteModal)}
              disabled={isBusy}
              className="btn-danger"
              style={{ flex: 1, minHeight: 44 }}
            >
              Yes, Remove from History
            </button>
            <button onClick={() => setDeleteModal(null)} className="btn-secondary" style={{ minHeight: 44 }}>
              Cancel
            </button>
          </div>
        </AdminModal>
      )}

      {/* 5. Update Banner Modal */}
      {bannerModal && (
        <AdminModal
          title={`Update Banner — #${bannerModal.id}`}
          icon={<IconEdit size={18} />}
          onClose={() => {
            if (editBannerPreview && editBannerPreview.startsWith('blob:')) URL.revokeObjectURL(editBannerPreview)
            setBannerModal(null)
            setEditBannerFile(null)
            setEditBannerPreview(null)
            setEditBannerUrl('')
          }}
        >
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 12 }}>
            {bannerModal.title}
          </div>

          {/* Current / New Preview */}
          <div style={{
            width: '100%', minHeight: 136, maxHeight: 220, borderRadius: 10, overflow: 'hidden',
            border: '1px solid rgba(90,138,176,0.32)', marginBottom: 14, background: 'rgba(2,10,24,0.68)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative',
          }}>
            {editBannerPreview || editBannerUrl ? (
              <img
                src={editBannerPreview || editBannerUrl}
                alt="Banner preview"
                style={{ width: '100%', height: 'auto', maxHeight: 220, objectFit: 'contain', display: 'block' }}
                onError={e => { (e.currentTarget as HTMLElement).style.display = 'none' }}
              />
            ) : (
              <div style={{ color: 'var(--text-tertiary)', fontSize: 12.5, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                <IconSparkle size={22} color="var(--accent-bright)" />
                <span>No banner set (default gradient will be used)</span>
              </div>
            )}
          </div>

          {/* Upload File Input */}
          <div style={{ marginBottom: 18 }}>
            <label
              htmlFor="admin-modal-banner-upload"
              style={{
                border: '1.5px dashed rgba(90,138,176,0.34)', borderRadius: 10, padding: '10px 14px',
                minHeight: 46, background: 'rgba(2,10,24,0.45)', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--accent-bright)', fontSize: 12.5, fontWeight: 600 }}>
                <IconSparkle size={14} /> {editBannerFile ? editBannerFile.name : 'Choose Banner Image'}
              </span>
              <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--text-tertiary)' }}>
                2:1 ratio · Max 5MB
              </span>
              <input
                id="admin-modal-banner-upload"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={e => {
                  const file = e.target.files?.[0]
                  if (!file) return
                  if (file.size > 5 * 1024 * 1024) {
                    showFailed('File exceeds 5MB limit')
                    return
                  }
                  setEditBannerFile(file)
                  setEditBannerPreview(prev => {
                    if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev)
                    return URL.createObjectURL(file)
                  })
                }}
                style={{ display: 'none' }}
              />
            </label>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              onClick={() => handleUpdateBanner(bannerModal)}
              disabled={savingBanner}
              className="btn-primary"
              style={{
                flex: 1, minHeight: 44,
                background: 'linear-gradient(135deg, #27537a 0%, #4d80aa 100%)',
                borderColor: 'rgba(168,200,224,0.42)',
              }}
            >
              {savingBanner ? 'Saving...' : 'Save Banner'}
            </button>
            {(editBannerPreview || editBannerUrl || bannerModal.banner_url) && (
              <button
                onClick={() => handleRemoveBanner(bannerModal)}
                disabled={savingBanner}
                className="btn-danger"
                style={{ minHeight: 44 }}
              >
                Clear
              </button>
            )}
            <button
              onClick={() => {
                if (editBannerPreview && editBannerPreview.startsWith('blob:')) URL.revokeObjectURL(editBannerPreview)
                setBannerModal(null)
                setEditBannerFile(null)
                setEditBannerPreview(null)
                setEditBannerUrl('')
              }}
              className="btn-secondary"
              style={{ minHeight: 44 }}
            >
              Cancel
            </button>
          </div>
        </AdminModal>
      )}

      <style>{`
        @keyframes adminModalIn {
          from { opacity: 0; transform: scale(0.95); }
          to { opacity: 1; transform: scale(1); }
        }
      `}</style>

    </div>
  )
}
