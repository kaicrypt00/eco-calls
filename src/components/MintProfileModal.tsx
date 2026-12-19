import { useState, useRef, useEffect, useCallback } from 'react'
import { useAccount } from 'wagmi'
import { useSessionWallet, getMaxFeePerGas, publicClient, writeContract } from '../contexts/SessionWalletContext'
import { useProfile } from '../contexts/ProfileContext'
import { useToast } from '../contexts/ToastContext'
import { PROFILE_REGISTRY_ADDRESS } from '../constants'
import { PROFILE_REGISTRY_ABI } from '../abis'
import { invokeEcoSync, signSessionSync, invalidateClientCaches } from '../lib/ecoSync'
import { imageToDataUrl } from '../utils/format'
import EcoLogo from './EcoLogo'
import { EXPLORER_URL } from '../config'
import { IconAlertTriangle, IconCheck, IconCopy, IconExternalLink, IconSparkle, IconXMark } from './Icons'

export default function MintProfileModal() {
  const { address } = useAccount()
  const { sessionWallet } = useSessionWallet()
  const { showMintModal, refreshProfile, updateProfileData, setShowMintModal } = useProfile()
  const { showPending, showConfirmed, showFailed } = useToast()

  const [name, setName] = useState('')
  const [bio, setBio] = useState('')
  const [xUsername, setXUsername] = useState('')
  const [pfpFile, setPfpFile] = useState<File | null>(null)
  const [pfpPreview, setPfpPreview] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [step, setStep] = useState<'form' | 'success'>('form')
  const [txHash, setTxHash] = useState('')
  const [confirmedMintHash, setConfirmedMintHash] = useState<`0x${string}` | null>(null)
  const [walletBalance, setWalletBalance] = useState<string | null>(null)
  const [copiedAddr, setCopiedAddr] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const mintSyncRef = useRef<Promise<void> | null>(null)

  // Reset form & success state when modal closes or session wallet changes
  useEffect(() => {
    if (!showMintModal) {
      setName('')
      setBio('')
      setXUsername('')
      setPfpFile(null)
      setPfpPreview(prev => { if (prev) URL.revokeObjectURL(prev); return null })
      setTxHash('')
      setConfirmedMintHash(null)
      setStep('form')
      setSubmitting(false)
    }
  }, [showMintModal, sessionWallet?.address])

  // Auto-close after 2.4 seconds on success and reconcile profile after background sync finishes
  useEffect(() => {
    if (step === 'success') {
      const t = setTimeout(() => {
        setShowMintModal(false)
        const pendingSync = mintSyncRef.current
        if (pendingSync) {
          void pendingSync.finally(() => {
            mintSyncRef.current = null
            refreshProfile(sessionWallet ?? undefined).catch(() => {})
          })
        } else {
          refreshProfile(sessionWallet ?? undefined).catch(() => {})
        }
      }, 2400)
      return () => clearTimeout(t)
    }
  }, [step, setShowMintModal, refreshProfile, sessionWallet])

  // Poll session wallet USDC balance every 4 s while modal is open (so funding reflects immediately)
  const refreshBalance = useCallback(async () => {
    if (!sessionWallet) return
    try {
      const bal = await publicClient.getBalance({ address: sessionWallet.address })
      // Arc native balance is USDC in 18 decimals — convert to 6-decimal display
      const usdc6 = bal / 10n ** 12n // 18dec → 6dec
      setWalletBalance((Number(usdc6) / 1_000_000).toFixed(4))
    } catch {
      setWalletBalance(null)
    }
  }, [sessionWallet])

  useEffect(() => {
    if (!sessionWallet || !showMintModal) return
    refreshBalance()
    const interval = setInterval(refreshBalance, 4_000)
    return () => clearInterval(interval)
  }, [sessionWallet, showMintModal, refreshBalance])

  if (!showMintModal) return null

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    if (!f) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
      showFailed('Only JPEG, PNG, or WebP images allowed')
      e.target.value = ''
      return
    }
    if (f.size > 1.5 * 1024 * 1024) {
      showFailed('Image must be under 1.5MB')
      e.target.value = ''
      return
    }
    setPfpFile(f)
    setPfpPreview(prev => {
      if (prev) URL.revokeObjectURL(prev)
      return URL.createObjectURL(f)
    })
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!sessionWallet || !address) return
    if (!name.trim()) { showFailed('Display name is required'); return }
    if (new TextEncoder().encode(name.trim()).length > 32) {
      showFailed('Display name must be 32 bytes or less')
      return
    }
    if (new TextEncoder().encode(bio.trim()).length > 160) {
      showFailed('Bio must be 160 bytes or less')
      return
    }
    const cleanX = xUsername.replace(/^@+/, '').replace(/[^a-zA-Z0-9_]/g, '').trim().slice(0, 15)
    if (!cleanX) { showFailed('X username is required'); return }
    setSubmitting(true)
    showPending('Checking wallet balance...')

    // Pre-flight: check session wallet has enough USDC to cover gas
    try {
      const nativeBal = await publicClient.getBalance({ address: sessionWallet.address })
      // On Arc, native balance IS USDC in 18-decimal units. Minimum ~0.0001 USDC native
      const MIN_GAS_BALANCE = 100_000_000_000_000n
      if (nativeBal < MIN_GAS_BALANCE) {
        showFailed(`Your Eco Calls wallet needs USDC for gas. Fund: ${sessionWallet.address.slice(0, 10)}...`)
        setSubmitting(false)
        return
      }
    } catch {
      // If balance check fails, proceed anyway and let the tx fail naturally
    }

    showPending('Minting profile...')

    try {
      // Check if profile already exists on-chain (e.g. TX succeeded but sync was interrupted)
      try {
        const alreadyMinted = await publicClient.readContract({
          address: PROFILE_REGISTRY_ADDRESS,
          abi: PROFILE_REGISTRY_ABI as never,
          functionName: 'hasProfile',
          args: [sessionWallet.address],
        }) as boolean
        if (alreadyMinted) {
          const walletLower = sessionWallet.address.toLowerCase()
          const cleanName = name.trim().slice(0, 32)
          const cleanBio = bio.trim().slice(0, 160)
          let retryPfpUrl = ''
          if (pfpFile) {
            retryPfpUrl = await imageToDataUrl(pfpFile).catch(() => '')
          }
          updateProfileData({
            wallet_address: walletLower,
            name: cleanName,
            bio: cleanBio,
            pfp_url: retryPfpUrl,
            x_username: cleanX,
            minted_at: new Date().toISOString(),
          })
          setStep('success')
          setSubmitting(false)

          mintSyncRef.current = (async () => {
            try {
              if (confirmedMintHash) {
                const signature = await signSessionSync(sessionWallet.account, walletLower, 'mint_profile', confirmedMintHash)
                await invokeEcoSync({
                  action: 'mint_profile',
                  txHash: confirmedMintHash,
                  walletAddress: walletLower,
                  pfpUrl: retryPfpUrl,
                  signature,
                })
              } else {
                await invokeEcoSync({
                  action: 'sync_profile_from_chain',
                  walletAddress: walletLower,
                })
              }
            } catch {
              // ignore — chain read fallback will reconcile
            }
            invalidateClientCaches(walletLower)
          })()
          return
        }
      } catch {
        // If hasProfile check fails, continue to mint attempt
      }

      // Process avatar if provided (client-side data URL)
      let pfpUrl = ''
      if (pfpFile) {
        try {
          pfpUrl = await imageToDataUrl(pfpFile)
        } catch {
          showFailed('Could not process selected image. Try JPEG, PNG, or WebP.')
          setSubmitting(false)
          return
        }
      }

      const maxFeePerGas = await getMaxFeePerGas()

      // Call mintProfile on ProfileRegistry — pass '' for pfpHash to keep tx lightweight
      const hash = await writeContract(sessionWallet.client, {
        address: PROFILE_REGISTRY_ADDRESS,
        abi: PROFILE_REGISTRY_ABI as never,
        functionName: 'mintProfile',
        args: [name.trim().slice(0, 32), bio.trim().slice(0, 160), '', cleanX],
        maxFeePerGas,
      })
      setTxHash(hash)

      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status === 'reverted') throw new Error('Profile mint transaction reverted on-chain')
      setConfirmedMintHash(hash)
      showConfirmed(hash, 'Profile minted!')

      const walletLower = sessionWallet.address.toLowerCase()
      const cleanName = name.trim().slice(0, 32)
      const cleanBio = bio.trim().slice(0, 160)

      // Update UI & local cache immediately once confirmed on-chain
      updateProfileData({
        wallet_address: walletLower,
        name: cleanName,
        bio: cleanBio,
        pfp_url: pfpUrl,
        x_username: cleanX,
        minted_at: new Date().toISOString(),
      })
      setStep('success')
      setSubmitting(false)

      // Sync to Supabase DB in the background without blocking completion UI
      mintSyncRef.current = (async () => {
        try {
          const signature = await signSessionSync(sessionWallet.account, walletLower, 'mint_profile', hash)
          try {
            await invokeEcoSync({
              action: 'mint_profile',
              txHash: hash,
              walletAddress: walletLower,
              pfpUrl,
              signature,
            })
          } catch {
            await new Promise(r => setTimeout(r, 900))
            await invokeEcoSync({
              action: 'mint_profile',
              txHash: hash,
              walletAddress: walletLower,
              pfpUrl,
              signature,
            }).catch(() => {})
          }
        } catch {
          // ignore
        }
        invalidateClientCaches(walletLower)
      })()
      return
    } catch (e) {
      showFailed((e as Error).message?.slice(0, 100) ?? 'Minting failed')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="modal-overlay" style={{ zIndex: 9998 }}>
      <div className="modal-box" style={{ maxWidth: 440 }}>
        {/* Close button */}
        <button
          onClick={() => { if (!submitting) setShowMintModal(false) }}
          disabled={submitting}
          style={{
            position: 'absolute', top: 12, right: 12,
            background: 'none', border: 'none', cursor: submitting ? 'not-allowed' : 'pointer',
            opacity: submitting ? 0.4 : 1,
            color: 'var(--text-secondary)', fontSize: 20, lineHeight: 1,
            width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center',
            borderRadius: 8, transition: 'color 150ms ease',
          }}
          onMouseEnter={e => { e.currentTarget.style.color = 'var(--text-primary)' }}
          onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-secondary)' }}
          aria-label="Close"
        >
          <IconXMark size={18} />
        </button>

        {step === 'success' ? (
          <div style={{ textAlign: 'center', padding: '20px 0', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <div style={{ width: 56, height: 56, borderRadius: '50%', background: 'rgba(74,222,128,0.14)', border: '1px solid rgba(74,222,128,0.35)', color: 'var(--yes-color)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 14 }}>
              <IconCheck size={26} />
            </div>
            <div style={{ fontSize: 20, fontWeight: 700, marginBottom: 8 }}>Profile Created!</div>
            <div style={{ color: 'var(--text-secondary)', fontSize: 14 }}>Welcome to Eco Calls, {name}. Enter the arena.</div>
            {txHash && (
              <a href={`${EXPLORER_URL}/tx/${txHash}`} target="_blank" rel="noopener noreferrer"
                style={{ fontSize: 12, color: 'var(--accent-bright)', display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 10, textDecoration: 'none' }}>
                View on Arc Explorer <IconExternalLink size={12} />
              </a>
            )}
            <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 12 }}>Auto-closing shortly…</div>
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, marginBottom: 20 }}>
              <EcoLogo size={36} />
              <h2 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>Create Your Profile</h2>
              <p style={{ fontSize: 13, color: 'var(--text-secondary)', textAlign: 'center', margin: 0 }}>
                One profile per wallet. Gas fee only. Required to use Eco Calls.
              </p>
            </div>

            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Avatar */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                <button type="button" onClick={() => fileRef.current?.click()}
                  style={{
                    width: 64, height: 64, borderRadius: '50%', background: 'var(--bg-glass)',
                    border: '2px dashed var(--border-default)', overflow: 'hidden', flexShrink: 0,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent-bright)',
                  }}>
                  {pfpPreview
                    ? <img src={pfpPreview} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    : <IconSparkle size={22} />
                  }
                </button>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 2 }}>Profile Picture</div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Optional · JPEG or PNG</div>
                </div>
                <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={handleFile} style={{ display: 'none' }} />
              </div>

              <div>
                <label style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6, display: 'block' }}>
                  Display Name * <span style={{ color: 'var(--text-tertiary)' }}>({name.length}/32)</span>
                </label>
                <input
                  value={name} onChange={e => setName(e.target.value.slice(0, 32))}
                  placeholder="Your name" maxLength={32} required
                />
              </div>

              <div>
                <label style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6, display: 'block' }}>
                  Bio <span style={{ color: 'var(--text-tertiary)' }}>({bio.length}/160)</span>
                </label>
                <textarea
                  value={bio} onChange={e => setBio(e.target.value.slice(0, 160))}
                  placeholder="Short bio (optional)" maxLength={160} rows={2}
                  style={{ resize: 'none' }}
                />
              </div>

              <div>
                <label style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6, display: 'block' }}>X Username *</label>
                <div style={{ position: 'relative' }}>
                  <span style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)', fontSize: 14 }}>@</span>
                  <input
                    value={xUsername} onChange={e => setXUsername(e.target.value.replace(/^@+/, '').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 15))}
                    placeholder="username" maxLength={15} required
                    style={{ paddingLeft: 28 }}
                  />
                </div>
              </div>

              {/* Session wallet balance / funding notice */}
              {sessionWallet && (
                <div className={`mint-fund-card${parseFloat(walletBalance ?? '0') >= 0.0001 ? ' mint-fund-card-ready' : ''}`}>
                  {parseFloat(walletBalance ?? '0') < 0.0001 ? (
                    <>
                      <div style={{ fontWeight: 600, color: '#f5c842', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                        <IconAlertTriangle size={14} color="#f5c842" /> Fund your Eco Calls wallet to pay gas
                      </div>
                      <div style={{ color: 'var(--text-secondary)', marginBottom: 6 }}>
                        Send a small amount of USDC to your Eco Calls wallet on Arc Testnet:
                      </div>
                      <div className="mint-fund-addr-row">
                        <span className="mint-fund-addr">{sessionWallet.address}</span>
                        <button
                          type="button"
                          className="mint-copy-btn"
                          onClick={() => {
                            navigator.clipboard.writeText(sessionWallet.address).catch(() => {})
                            setCopiedAddr(true)
                            setTimeout(() => setCopiedAddr(false), 1800)
                          }}
                          aria-label="Copy session wallet address"
                        >
                          {copiedAddr ? <><IconCheck size={12} /> Copied</> : <><IconCopy size={12} /> Copy</>}
                        </button>
                      </div>
                      <div style={{ color: 'var(--text-tertiary)', fontSize: 11, marginTop: 6 }}>
                        Current balance: {walletBalance ?? '0.0000'} USDC
                      </div>
                      <button
                        type="button"
                        onClick={refreshBalance}
                        className="mint-refresh-btn"
                      >
                        Refresh Balance
                      </button>
                    </>
                  ) : (
                    <div style={{ color: 'var(--text-secondary)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>Eco Calls wallet balance</span>
                      <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{walletBalance} USDC</span>
                    </div>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !name.trim() || !xUsername.trim() || parseFloat(walletBalance ?? '0') < 0.0001}
                className="btn-primary mint-profile-btn"
              >
                {submitting ? 'Minting...' : 'Mint Profile (gas only)'}
              </button>

              <div style={{ fontSize: 11, color: 'var(--text-tertiary)', textAlign: 'center' }}>
                Gas fee paid in USDC · No additional token required
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  )
}
