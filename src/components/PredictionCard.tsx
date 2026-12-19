import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { parseUnits, formatUnits } from 'viem'
import { useAccount } from 'wagmi'
import { useConnectModal } from '@rainbow-me/rainbowkit'
import { useSessionWallet, publicClient, writeContract, getMaxFeePerGas } from '../contexts/SessionWalletContext'
import { useProfile } from '../contexts/ProfileContext'
import { useToast } from '../contexts/ToastContext'
import { supabase, type DbPrediction } from '../lib/supabase'
import { invokeEcoSync, invalidateClientCaches } from '../lib/ecoSync'
import { getCachedUserBet, setCachedUserBet, type CachedUserBet } from '../lib/userBetCache'
import { BETTING_POOL_ADDRESS, USDC_ADDRESS, USDC_DECIMALS, MIN_BET_DISPLAY, EVENT_BET_PLACED } from '../constants'
import { BETTING_POOL_ABI, ERC20_ABI } from '../abis'
import { EXPLORER_URL } from '../config'
import { calcOdds, validateBetAmount, formatPublishDate, safeImageUrl } from '../utils/format'
import { IconArrowRight, IconCheck, IconExternalLink, IconLock, IconRefund, IconSparkle, IconTrophy, IconXMark } from './Icons'

function formatBetError(err: unknown): string {
  const raw = (err as Error)?.message || String(err)
  const lower = raw.toLowerCase()
  if (
    lower.includes('erc20') ||
    lower.includes('transfer amount exceeds') ||
    lower.includes('insufficient') ||
    lower.includes('low funds') ||
    lower.includes('exceeds balance')
  ) {
    return 'Your Eco Calls Wallet has low funds. Please deposit USDC to place calls.'
  }
  if (lower.includes('already placed a bet') || lower.includes('already placed')) {
    return 'You have already placed a call on this market.'
  }
  if (lower.includes('bets are locked') || lower.includes('lockout') || lower.includes('deadline passed') || lower.includes('prediction not open')) {
    return 'Calling is closed for this market.'
  }
  if (lower.includes('below minimum')) {
    return 'Minimum call amount is 0.1 USDC.'
  }
  if (lower.includes('user rejected') || lower.includes('rejected')) {
    return 'Transaction was cancelled.'
  }
  const match = raw.match(/reverted with the following reason:\s*(.+?)(?:\n|$)/i)
  if (match && match[1]) {
    return match[1].trim()
  }
  return raw.slice(0, 85)
}

interface Props {
  prediction: DbPrediction
  onUpdate?: () => void
}

// -- Helpers -------------------------------------------------------------------
function formatDeadlinePill(d: Date): string {
  const day = d.getDate()
  const mod100 = day % 100
  const suffix = mod100 >= 11 && mod100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][day % 10] ?? 'th')
  const month = d.toLocaleDateString('en-US', { month: 'short' })
  const yr = String(d.getFullYear()).slice(-2)
  return `Deadline By ${day}${suffix} ${month}, ${yr}`
}

// -- DescriptionText -----------------------------------------------------------
function DescriptionText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false)
  if (!text) return null
  const isLong = text.length > 150 || text.split('\n').length > 3
  if (!isLong) {
    return (
      <div style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
        {text}
      </div>
    )
  }
  const display = expanded ? text : text.slice(0, 150).trim() + '... '
  return (
    <div style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
      <span>{display}</span>
      <button
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setExpanded(v => !v) }}
        style={{ background: 'none', border: 'none', color: 'var(--accent-bright)', fontSize: 12, fontWeight: 600, cursor: 'pointer', marginLeft: 4, padding: 0 }}
      >
        {expanded ? 'Show less' : 'Read more'}
      </button>
    </div>
  )
}

// -- RealTimeLabel ------------------------------------------------------------
function RealTimeLabel() {
  const [hovered, setHovered] = useState(false)

  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        position: 'relative',
        cursor: 'help',
      }}
      onClick={() => setHovered(h => !h)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* ? badge on the left side of Real-time */}
      <span
        style={{
          width: 15,
          height: 15,
          borderRadius: '50%',
          background: hovered ? 'rgba(228, 232, 236, 0.14)' : 'rgba(228, 232, 236, 0.06)',
          border: `1px solid ${hovered ? 'rgba(228, 232, 236, 0.45)' : 'rgba(228, 232, 236, 0.22)'}`,
          color: hovered ? '#FFFFFF' : 'var(--text-secondary)',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          userSelect: 'none',
          cursor: 'help',
          transition: 'all 150ms ease',
        }}
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 16 16"
          fill="currentColor"
          style={{ display: 'block' }}
        >
          <path
            fillRule="evenodd"
            d="M4.475 5.458c-.284 0-.514-.237-.47-.517C4.28 3.24 5.576 2 7.825 2c2.25 0 3.767 1.36 3.767 3.215 0 1.344-.665 2.288-1.79 2.973-1.1.659-1.414 1.118-1.414 2.01v.03a.5.5 0 0 1-.5.5h-.77a.5.5 0 0 1-.5-.495l-.003-.205c0-1.282.59-2.072 1.76-2.776 1.055-.63 1.488-1.272 1.488-2.037 0-1.258-.946-2.03-2.336-2.03-1.402 0-2.222.846-2.42 2.03a.502.502 0 0 1-.497.438H4.475zM7.5 12.5a1 1 0 1 1 0 2 1 1 0 0 1 0-2z"
          />
        </svg>
      </span>

      {/* Real-time text on the right — flush with right margin under DEADLINE */}
      <span className="font-mono" style={{ fontSize: 14, color: 'var(--text-primary)', fontWeight: 600 }}>
        Real-time
      </span>

      {/* Frosted glass popover */}
      {hovered && (
        <div className="realtime-popover">
          {/* Caret */}
          <div
            style={{
              position: 'absolute',
              bottom: -5,
              right: 86,
              width: 9,
              height: 9,
              background: 'rgba(6, 20, 44, 0.94)',
              borderRight: '1px solid rgba(168, 204, 232, 0.22)',
              borderBottom: '1px solid rgba(168, 204, 232, 0.22)',
              transform: 'rotate(45deg)',
            }}
          />
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              marginBottom: 8,
              paddingBottom: 8,
              borderBottom: '1px solid rgba(228, 232, 236, 0.12)',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  background: '#2ee89a',
                  boxShadow: '0 0 8px rgba(46, 232, 154, 0.7)',
                  display: 'inline-block',
                  flexShrink: 0,
                }}
              />
              <span style={{ fontFamily: 'var(--font-card-title)', fontSize: 12.5, fontWeight: 700, color: '#FFFFFF', letterSpacing: '-0.01em' }}>
                Real-time monitoring
              </span>
            </span>
            <span
              className="font-mono"
              style={{
                fontSize: 9.5,
                fontWeight: 700,
                letterSpacing: '0.08em',
                padding: '2px 6px',
                borderRadius: 999,
                background: 'rgba(46, 232, 154, 0.12)',
                border: '1px solid rgba(46, 232, 154, 0.32)',
                color: '#2ee89a',
              }}
            >
              LIVE
            </span>
          </div>
          <p style={{ margin: 0, fontFamily: 'var(--font-card-desc)', fontSize: 12, color: 'rgba(212, 224, 236, 0.88)', lineHeight: 1.55 }}>
            Continuously monitored and resolves the instant the triggering condition occurs.
          </p>
        </div>
      )}
    </div>
  )
}

export default function PredictionCard({ prediction: p, onUpdate }: Props) {
  const navigate = useNavigate()
  const { address, isConnected } = useAccount()
  const { openConnectModal } = useConnectModal()
  const { setShowMintModal, profile, profileLoading, refreshProfile } = useProfile()
  const { sessionWallet, hasSessionWallet, createSessionWallet, ensureUSDCApproval, loadBalances } = useSessionWallet()
  const { showPending, showConfirmed, showFailed } = useToast()

  const [betSide, setBetSide] = useState<'YES' | 'NO' | null>(null)
  const [betAmount, setBetAmount] = useState('')
  const [placing, setPlacing] = useState(false)

  const activeWalletAddr = (sessionWallet?.address ?? address)?.toLowerCase() ?? null
  const [bettingLocked, setBettingLocked] = useState(false)
  const [onChainStatus, setOnChainStatus] = useState<number | null>(null)
  const [userBet, setUserBet] = useState<CachedUserBet | null>(() => getCachedUserBet(activeWalletAddr, p.id))
  const [livePool, setLivePool] = useState<{ yes: number; no: number } | null>(null)
  const [imgError, setImgError] = useState(false)
  const [imgLoaded, setImgLoaded] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const betInsertedRef = useRef(false)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const safeBanner = safeImageUrl(p.banner_url)

  useEffect(() => {
    setImgError(false)
    if (imgRef.current && imgRef.current.complete && imgRef.current.naturalWidth > 0) {
      setImgLoaded(true)
    } else {
      setImgLoaded(false)
    }
  }, [safeBanner])
  useEffect(() => { setLivePool(null) }, [p.id])

  const yes = livePool ? Math.max(livePool.yes, Number(p.yes_pool ?? 0)) : Number(p.yes_pool ?? 0)
  const no = livePool ? Math.max(livePool.no, Number(p.no_pool ?? 0)) : Number(p.no_pool ?? 0)
  const { yesPct, noPct, yesMulti, noMulti } = calcOdds(yes, no)
  const totalPool = (yes + no).toFixed(1)

  const effectiveYesWins = p.status === 'yes_wins' || onChainStatus === 2
  const effectiveNoWins  = p.status === 'no_wins'  || onChainStatus === 3
  const isSettled        = effectiveYesWins || effectiveNoWins
  const isRefunded       = p.status === 'refunded' || onChainStatus === 4
  const isFinished       = isSettled || isRefunded
  const isOpen           = !isFinished && p.status === 'open' && onChainStatus !== 1
  const isLocked         = !isFinished && (p.status === 'locked' || onChainStatus === 1)

  const deadlineDate = p.deadline ? new Date(p.deadline) : null
  const hasRealDeadline = Boolean(
    !p.no_deadline && deadlineDate && !Number.isNaN(deadlineDate.getTime()) && deadlineDate.getFullYear() < 2090
  )
  const byDeadlineLabel = hasRealDeadline && deadlineDate ? formatDeadlinePill(deadlineDate) : formatPublishDate(p.created_at)

  // Live clock tick so open cards lock cleanly when deadline arrives
  useEffect(() => {
    if (!isOpen || !p.deadline) return
    const t = setInterval(() => setNow(Date.now()), 10_000)
    return () => clearInterval(t)
  }, [isOpen, p.deadline])

  useEffect(() => {
    if (!p.id) return
    let cancelled = false
    const wallet = activeWalletAddr

    // Seed synchronously from cache so navigating back never flashes Bet YES/NO buttons
    betInsertedRef.current = false
    setBetSide(null)
    setBetAmount('')
    setOnChainStatus(null)
    setUserBet(getCachedUserBet(wallet, p.id))

    const loadChainData = async () => {
      try {
        const [locked, predData] = await Promise.all([
          publicClient.readContract({
            address: BETTING_POOL_ADDRESS,
            abi: BETTING_POOL_ABI,
            functionName: 'isBettingLocked',
            args: [BigInt(p.id)],
          }),
          publicClient.readContract({
            address: BETTING_POOL_ADDRESS,
            abi: BETTING_POOL_ABI,
            functionName: 'getPrediction',
            args: [BigInt(p.id)],
          }),
        ])
        if (cancelled) return
        setBettingLocked(!!locked)
        setOnChainStatus(Number((predData as { status: number }).status))
      } catch { /* ignore */ }

      if (wallet && !betInsertedRef.current) {
        try {
          const betRes = await publicClient.readContract({
            address: BETTING_POOL_ADDRESS,
            abi: BETTING_POOL_ABI,
            functionName: 'getUserBet',
            args: [BigInt(p.id), wallet as `0x${string}`],
          })
          if (cancelled || betInsertedRef.current) return
          const [onSide, onAmt] = betRes as [number, bigint, boolean]
          if (Number(onSide) > 0 && onAmt > 0n) {
            const cached = getCachedUserBet(wallet, p.id)
            const nextBet: CachedUserBet = {
              side: Number(onSide) === 1 ? 'YES' : 'NO',
              amount: parseFloat(formatUnits(onAmt, USDC_DECIMALS)),
              ...(cached?.txHash ? { txHash: cached.txHash } : {}),
            }
            setUserBet(nextBet)
            setCachedUserBet(wallet, p.id, nextBet)
          } else {
            setUserBet(null)
            setCachedUserBet(wallet, p.id, null)
          }
        } catch {
          // Fall back to DB row only when on-chain read fails
          supabase.from('bets').select('side,amount,tx_hash').eq('prediction_id', p.id)
            .eq('wallet_address', wallet).maybeSingle()
            .then(({ data }) => {
              if (cancelled || !data || betInsertedRef.current) return
              const sideUpper = String(data.side || '').toUpperCase() === 'YES' ? 'YES' : 'NO'
              const nextBet: CachedUserBet = {
                side: sideUpper,
                amount: Number(data.amount),
                ...(data.tx_hash ? { txHash: String(data.tx_hash) } : {}),
              }
              setUserBet(nextBet)
              setCachedUserBet(wallet, p.id, nextBet)
            })
        }
      }
    }
    loadChainData()

    return () => { cancelled = true }
  }, [p.id, p.status, activeWalletAddr])

  const deadlineMs = p.deadline ? new Date(p.deadline).getTime() : Infinity
  const nearDeadline = isOpen && now >= deadlineMs
  const locked = isLocked || bettingLocked || nearDeadline
  const isLive = isOpen && !locked

  const showBetButtons = isOpen && !locked && !userBet

  const calcPayout = () => {
    const amt = parseFloat(betAmount)
    if (!amt || !betSide) return null
    const mySide = betSide === 'YES' ? yes : no
    const total = yes + no
    if (mySide + amt === 0) return null
    const gross = (amt * (total + amt)) / (mySide + amt)
    const profit = Math.max(0, gross - amt)
    const net = gross - profit * 0.03 // 3% protocol fee on profit only
    return net.toFixed(2)
  }

  const handleSelectSide = async (s: 'YES' | 'NO') => {
    if (!isConnected) {
      openConnectModal?.()
      return
    }
    let activeSession = sessionWallet
    if (!hasSessionWallet || !activeSession) {
      try {
        activeSession = await createSessionWallet()
      } catch {
        return
      }
    }
    if (!activeSession) return

    let resolvedProfile = profile
    if (!resolvedProfile && (profileLoading || !sessionWallet)) {
      resolvedProfile = await refreshProfile(activeSession).catch(() => null)
    }
    if (!resolvedProfile) {
      setShowMintModal(true)
      return
    }
    setBetSide(s)
  }

  const handleCancelBet = () => {
    setBetSide(null)
    setBetAmount('')
  }

  const handleConfirmBet = async () => {
    if (!isConnected) { openConnectModal?.(); return }
    let activeWallet = sessionWallet
    if (!activeWallet) {
      try {
        activeWallet = await createSessionWallet()
      } catch {
        return
      }
    }
    if (!activeWallet || !betSide || !betAmount) return
    const err = validateBetAmount(betAmount)
    if (err) { showFailed(err); return }
    if (betInsertedRef.current) return
    setPlacing(true)
    showPending('Placing call...')
    try {
      const rawAmount = parseUnits(betAmount.trim(), USDC_DECIMALS)

      // Pre-flight balance check: verify Eco Calls Wallet has sufficient USDC for bet + Arc gas
      const currentBal = await publicClient.readContract({
        address: USDC_ADDRESS,
        abi: ERC20_ABI,
        functionName: 'balanceOf',
        args: [activeWallet.address],
      })
      const maxFeePerGas = await getMaxFeePerGas()
      // Convert 18-dec native gas wei to 6-dec ERC20 USDC units (÷ 1e12) + 25% buffer
      // 180k gas covers approve (if needed) + placeBet cleanly
      const gasCostUSDC = (180_000n * maxFeePerGas) / 10n ** 12n
      const gasReserve = gasCostUSDC + gasCostUSDC / 4n
      if (currentBal < rawAmount + gasReserve) {
        const balFmt = parseFloat(formatUnits(currentBal, USDC_DECIMALS)).toFixed(4)
        const needFmt = parseFloat(formatUnits(rawAmount + gasReserve, USDC_DECIMALS)).toFixed(4)
        showFailed(`Insufficient balance. Need ~${needFmt} USDC (bet + gas). You have ${balFmt} USDC.`)
        setPlacing(false)
        return
      }

      await ensureUSDCApproval(rawAmount, activeWallet)
      const sideNum = betSide === 'YES' ? 1 : 2
      const hash = await writeContract(activeWallet.client, {
        address: BETTING_POOL_ADDRESS,
        abi: BETTING_POOL_ABI as never,
        functionName: 'placeBet',
        args: [BigInt(p.id), sideNum, rawAmount],
        maxFeePerGas,
      })
      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status === 'reverted') throw new Error('Transaction reverted on-chain')
      // TX confirmed on-chain — update UI instantaneously without blocking on DB/RPC sync
      betInsertedRef.current = true
      const placedAmount = betAmount
      const placedSide = betSide
      const amtFloat = parseFloat(placedAmount)
      const wallet = activeWallet.address.toLowerCase()

      const optimisticPool = {
        yes: placedSide === 'YES' ? yes + amtFloat : yes,
        no: placedSide === 'NO' ? no + amtFloat : no,
      }
      const nextBet: CachedUserBet = { side: placedSide, amount: amtFloat, txHash: hash }

      setLivePool(optimisticPool)
      setUserBet(nextBet)
      setCachedUserBet(wallet, p.id, nextBet)
      setBetAmount('')
      setBetSide(null)
      setPlacing(false)
      showConfirmed(hash, `Call placed! ${placedAmount} USDC on ${placedSide}`)
      window.dispatchEvent(new Event(EVENT_BET_PLACED))

      // Reconcile on-chain pool, wallet balance, and Supabase DB in the background
      void (async () => {
        const balancePromise = loadBalances().catch(() => {})
        const predPromise = publicClient.readContract({
          address: BETTING_POOL_ADDRESS,
          abi: BETTING_POOL_ABI,
          functionName: 'getPrediction',
          args: [BigInt(p.id)],
        }).then(freshPred => {
          const fp = freshPred as { yesPool: bigint; noPool: bigint }
          setLivePool({
            yes: Math.max(optimisticPool.yes, parseFloat(formatUnits(fp.yesPool, USDC_DECIMALS))),
            no: Math.max(optimisticPool.no, parseFloat(formatUnits(fp.noPool, USDC_DECIMALS))),
          })
        }).catch(() => {})

        const syncPromise = (async () => {
          try {
            await invokeEcoSync({ action: 'bet', txHash: hash })
          } catch {
            await new Promise(r => setTimeout(r, 900))
            await invokeEcoSync({ action: 'bet', txHash: hash }).catch(() => {})
          }
        })()

        await Promise.all([balancePromise, predPromise, syncPromise])
        invalidateClientCaches(wallet)
        window.dispatchEvent(new Event(EVENT_BET_PLACED))
        await Promise.resolve(onUpdate?.()).catch(() => {})
      })()
      return
    } catch (e: unknown) {
      if (!betInsertedRef.current) {
        // TX itself failed before on-chain confirmation
        showFailed(formatBetError(e))
      }
    }
    setPlacing(false)
  }

  const payout = calcPayout()

  return (
    <div className={`prediction-card ${isLive ? 'prediction-card-live' : ''}`}>
      {/* -- Banner image -- */}
      <div
        className="prediction-card-banner"
        style={safeBanner && !imgError && !imgLoaded ? { minHeight: 176 } : undefined}
      >
        {safeBanner && !imgError ? (
          <img
            ref={imgRef}
            src={safeBanner}
            alt={p.title}
            loading="eager"
            decoding="async"
            onLoad={() => setImgLoaded(true)}
            onError={() => { setImgError(true); setImgLoaded(true) }}
          />
        ) : (
          <div
            className="prediction-card-banner-fallback"
            style={{
              background: 'linear-gradient(135deg, rgba(6,30,60,0.95) 0%, rgba(14,50,90,0.85) 60%, rgba(1,13,31,0.98) 100%)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: 'rgba(107, 158, 200, 0.45)',
            }}
          >
            <IconSparkle size={38} />
          </div>
        )}
        <div className="prediction-card-banner-scrim" />

        {/* Status badge top-left */}
        <div style={{ position: 'absolute', top: 14, left: 14, zIndex: 2 }}>
          {isSettled ? (
            <span className={`status-pill ${effectiveYesWins ? 'status-settled-yes' : 'status-settled-no'}`}>
              {effectiveYesWins ? <><IconCheck size={11} /> YES WINS</> : <><IconXMark size={11} /> NO WINS</>}
            </span>
          ) : isRefunded ? (
            <span className="status-pill status-refunded">REFUNDED</span>
          ) : locked ? (
            <span className="status-pill status-locked"><IconLock size={11} /> Locked</span>
          ) : (
            <span className="status-pill status-live">
              <span className="live-dot" />
              LIVE
            </span>
          )}
        </div>

        {/* Cutoff deadline / publish pill top-right */}
        {byDeadlineLabel && (
          <div
            className="font-mono"
            title={hasRealDeadline ? 'Resolves before this date starts' : 'Published'}
            style={{
              position: 'absolute', top: 14, right: 14, zIndex: 2,
              padding: '4px 10px', borderRadius: 999,
              background: 'rgba(3, 10, 24, 0.74)',
              border: '1px solid rgba(107, 158, 200, 0.28)',
              backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)',
              color: 'rgba(228, 232, 236, 0.9)',
              fontSize: 11, fontWeight: 600, letterSpacing: '0.03em',
              maxWidth: 'calc(100% - 120px)', overflow: 'hidden', textOverflow: 'ellipsis',
              whiteSpace: 'nowrap', pointerEvents: 'none',
            }}
          >
            {byDeadlineLabel}
          </div>
        )}
      </div>

      {/* -- Card body -- */}
      <div className="prediction-card-body">
        {/* Title & Description */}
        <div>
          <div className="prediction-card-title" style={{ marginBottom: 6 }}>{p.title}</div>
          {p.description && (
            <div className="prediction-card-desc">
              <DescriptionText text={p.description} />
            </div>
          )}
        </div>

        {/* Minimalist Pool Total + Resolution Strip */}
        <div className="prediction-meta-strip">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', letterSpacing: '0.09em', textTransform: 'uppercase' }}>
              Pool Total
            </span>
            <span className="font-mono tabular-nums" style={{ fontSize: 20, fontWeight: 700, color: 'var(--text-primary)', lineHeight: 1.15 }}>
              {totalPool} <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-secondary)' }}>USDC</span>
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, textAlign: 'right', alignItems: 'flex-end' }}>
            {isFinished ? (
              <>
                <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', letterSpacing: '0.09em', textTransform: 'uppercase' }}>Settled</span>
                <span className="font-mono tabular-nums" style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                  {p.settled_at ? new Date(p.settled_at).toLocaleDateString() : '—'}
                </span>
              </>
            ) : locked ? (
              <>
                <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', letterSpacing: '0.09em', textTransform: 'uppercase' }}>Status</span>
                <span className="font-mono" style={{ fontSize: 12.5, color: 'var(--no-color)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <IconLock size={12} /> BETS CLOSED
                </span>
              </>
            ) : (
              <>
                <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-tertiary)', letterSpacing: '0.09em', textTransform: 'uppercase' }}>Resolves</span>
                <RealTimeLabel />
              </>
            )}
          </div>
        </div>

        {/* Your Bet Indicator (if bet already placed) */}
        {userBet && (() => {
          const isYesBet = String(userBet.side).toUpperCase() === 'YES'
          return (
            <div style={{
              background: isYesBet
                ? 'linear-gradient(135deg, rgba(16, 185, 129, 0.11) 0%, rgba(4, 24, 46, 0.65) 100%)'
                : 'linear-gradient(135deg, rgba(239, 68, 68, 0.11) 0%, rgba(28, 12, 34, 0.6) 100%)',
              border: `1px solid ${isYesBet ? 'rgba(46, 232, 154, 0.34)' : 'rgba(248, 113, 113, 0.34)'}`,
              boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.08)',
              borderRadius: 10, padding: '10px 14px', fontSize: 13,
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
            }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, color: 'var(--text-secondary)' }}>
                <IconCheck size={13} color={isYesBet ? '#2ee89a' : '#f87171'} />
                <span>You called</span>
                <strong style={{ color: isYesBet ? '#2ee89a' : '#f87171' }}>
                  {String(userBet.side).toUpperCase()}
                </strong>
              </span>
              <span className="font-mono tabular-nums" style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                {Number(userBet.amount).toFixed(2)} USDC
              </span>
            </div>
          )
        })()}

        {/* ── YES / NO section ── */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
          {/* Minimalist Probability Split Bar */}
          <div className="prediction-split-bar" aria-label={`Market odds: YES ${yesPct}%, NO ${noPct}%`}>
            <div className="prediction-split-yes" style={{ width: `${yesPct}%` }} />
            <div className="prediction-split-no" style={{ width: `${noPct}%` }} />
          </div>

          {/* Odds row — clickable when live */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <button
              type="button"
              disabled={!showBetButtons}
              onClick={() => showBetButtons && handleSelectSide('YES')}
              className={`prediction-side-tile prediction-side-tile-yes ${showBetButtons ? 'interactive' : ''} ${betSide === 'YES' ? 'selected' : ''}`}
              style={{ width: '100%', cursor: showBetButtons ? 'pointer' : 'default' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#2ee89a', letterSpacing: '0.1em' }}>YES</span>
                <span className="font-mono tabular-nums" style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-tertiary)' }}>{yesMulti}</span>
              </div>
              <div className="font-mono tabular-nums" style={{ fontSize: 26, fontWeight: 700, color: 'var(--text-primary)', lineHeight: 1.1 }}>{yesPct}%</div>
              <div className="font-mono tabular-nums" style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 5 }}>{yes.toFixed(1)} USDC</div>
            </button>

            <button
              type="button"
              disabled={!showBetButtons}
              onClick={() => showBetButtons && handleSelectSide('NO')}
              className={`prediction-side-tile prediction-side-tile-no ${showBetButtons ? 'interactive' : ''} ${betSide === 'NO' ? 'selected' : ''}`}
              style={{ width: '100%', cursor: showBetButtons ? 'pointer' : 'default' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#f87171', letterSpacing: '0.1em' }}>NO</span>
                <span className="font-mono tabular-nums" style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-tertiary)' }}>{noMulti}</span>
              </div>
              <div className="font-mono tabular-nums" style={{ fontSize: 26, fontWeight: 700, color: 'var(--text-primary)', lineHeight: 1.1 }}>{noPct}%</div>
              <div className="font-mono tabular-nums" style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 5 }}>{no.toFixed(1)} USDC</div>
            </button>
          </div>

          {/* Bet buttons row — always visible when open & no side selected yet */}
          {!betSide && showBetButtons && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <button className="btn-stitch-yes" onClick={() => handleSelectSide('YES')}>
                Bet YES
              </button>
              <button className="btn-stitch-no" onClick={() => handleSelectSide('NO')}>
                Bet NO
              </button>
            </div>
          )}

          {/* Amount input — full width below both columns when a side is picked */}
          {betSide && (
            <div style={{
              background: 'linear-gradient(155deg, rgba(8, 28, 58, 0.9) 0%, rgba(3, 13, 30, 0.94) 100%)',
              backdropFilter: 'blur(16px)',
              WebkitBackdropFilter: 'blur(16px)',
              border: `1.5px solid ${betSide === 'YES' ? 'rgba(46, 232, 154, 0.56)' : 'rgba(248, 113, 113, 0.56)'}`,
              boxShadow: betSide === 'YES'
                ? '0 10px 28px rgba(16, 185, 129, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.1)'
                : '0 10px 28px rgba(239, 68, 68, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.1)',
              borderRadius: 12, padding: '16px', display: 'flex', flexDirection: 'column', gap: 10,
            }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: betSide === 'YES' ? '#2ee89a' : '#f87171', letterSpacing: '0.04em' }}>
                Calling {betSide} — enter amount
              </div>
              <input
                className={`bet-input-field ${betSide === 'YES' ? 'bet-input-field-yes' : 'bet-input-field-no'}`}
                type="number" value={betAmount}
                onChange={e => setBetAmount(e.target.value)}
                placeholder={`Amount in USDC (min ${MIN_BET_DISPLAY})`} min={MIN_BET_DISPLAY} step="0.1" autoFocus
              />
              <div style={{ display: 'flex', gap: 6 }}>
                {['0.5', '1', '5', '10'].map(v => (
                  <button
                    key={v}
                    type="button"
                    className={`bet-quick-chip ${betSide === 'YES' ? 'bet-quick-chip-yes' : 'bet-quick-chip-no'}`}
                    onClick={() => setBetAmount(a => String((parseFloat(a || '0') + parseFloat(v)).toFixed(1)))}
                  >
                    +{v}
                  </button>
                ))}
              </div>
              {payout && (
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', padding: '8px 10px', background: 'rgba(2, 12, 28, 0.66)', border: '1px solid rgba(107, 158, 200, 0.2)', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 }}>
                  <span>Est. payout</span>
                  <span className="tabular-nums" style={{ color: betSide === 'YES' ? '#2ee89a' : '#f87171', fontFamily: 'var(--font-mono)', fontWeight: 700 }}>{payout} USDC</span>
                </div>
              )}
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={handleCancelBet} className="btn-secondary" style={{ flex: 1, minHeight: 44 }} disabled={placing}>Cancel</button>
                <button
                  onClick={handleConfirmBet}
                  disabled={placing || !betAmount || parseFloat(betAmount) <= 0}
                  className="btn-primary"
                  style={{
                    flex: 2, fontWeight: 700, minHeight: 44,
                    background: betSide === 'YES'
                      ? 'linear-gradient(135deg, #10b981 0%, #2ee89a 100%)'
                      : 'linear-gradient(135deg, #dc2626 0%, #ef4444 100%)',
                    color: betSide === 'YES' ? '#021811' : '#ffffff',
                    border: 'none',
                    boxShadow: betSide === 'YES'
                      ? '0 4px 16px rgba(46, 232, 154, 0.28)'
                      : '0 4px 16px rgba(239, 68, 68, 0.28)',
                  }}
                >
                  {placing ? 'Placing…' : `Confirm ${betSide}`}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Settled / Refunded banner */}
        {isFinished && (
          <div style={{
            marginTop: 4, padding: '16px 18px', borderRadius: 14, textAlign: 'center',
            background: isRefunded ? 'rgba(148,163,184,0.08)' : effectiveYesWins ? 'rgba(16, 185, 129, 0.1)' : 'rgba(239, 68, 68, 0.1)',
            border: `1px solid ${isRefunded ? 'rgba(148,163,184,0.2)' : effectiveYesWins ? 'rgba(46, 232, 154, 0.36)' : 'rgba(248, 113, 113, 0.36)'}`,
            display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center',
          }}>
            <div style={{
              fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 700,
              color: isRefunded ? '#94a3b8' : effectiveYesWins ? '#2ee89a' : '#f87171',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 7,
            }}>
              {isRefunded ? <><IconRefund size={15} /> MARKET REFUNDED</> : effectiveYesWins ? <><IconTrophy size={15} /> YES SIDE WINS</> : <><IconXMark size={15} /> NO SIDE WINS</>}
            </div>
            <button
              type="button"
              onClick={() => navigate('/profile')}
              style={{
                background: 'transparent',
                border: 'none',
                padding: '4px 10px',
                minHeight: 34,
                color: isRefunded ? '#cbd5e1' : effectiveYesWins ? '#a7f3d0' : '#fca5a5',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
              }}
            >
              <span>Go to your Profile</span>
              <IconArrowRight size={14} />
            </button>
          </div>
        )}

        {userBet && EXPLORER_URL && (userBet.txHash || activeWalletAddr) && (
          <a
            href={userBet.txHash ? `${EXPLORER_URL}/tx/${userBet.txHash}` : `${EXPLORER_URL}/address/${activeWalletAddr}`}
            target="_blank"
            rel="noopener noreferrer"
            className="explorer-link-pill"
          >
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'linear-gradient(135deg, #38bdf8, #a8cce8)', flexShrink: 0 }} />
            <span>View on Arc Explorer</span>
            <IconExternalLink size={12} />
          </a>
        )}
      </div>
    </div>
  )
}
