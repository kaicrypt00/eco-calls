import { useState, useRef, useEffect } from 'react'
import { useSessionWallet, getMaxFeePerGas, publicClient, writeContract } from '../contexts/SessionWalletContext'
import { useProfile } from '../contexts/ProfileContext'
import { useToast } from '../contexts/ToastContext'
import { invokeEcoSync, signSessionSync, invalidateClientCaches } from '../lib/ecoSync'
import { PROFILE_REGISTRY_ADDRESS } from '../constants'
import { PROFILE_REGISTRY_ABI } from '../abis'
import { imageToDataUrl } from '../utils/format'
import { IconSparkle, IconXMark } from './Icons'

interface Props {
  isOpen: boolean
  onClose: () => void
  initialName: string
  initialBio: string
  initialX: string
  initialPfpUrl: string
}

function validate(name: string, bio: string, x: string): string | null {
  if (!name.trim()) return 'Name is required'
  if (new TextEncoder().encode(name.trim()).length > 32) return 'Name must be 32 bytes or less'
  if (new TextEncoder().encode(bio.trim()).length > 160) return 'Bio must be 160 bytes or less'
  if (x.length > 15) return 'X username must be 15 chars or less'
  if (x && !/^[a-zA-Z0-9_]+$/.test(x)) return 'X username: letters, numbers, underscores only'
  return null
}

export default function EditProfileModal({ isOpen, onClose, initialName, initialBio, initialX, initialPfpUrl }: Props) {
  const { sessionWallet } = useSessionWallet()
  const { updateProfileData } = useProfile()
  const { showPending, showConfirmed, showFailed } = useToast()

  const [name, setName] = useState(initialName)
  const [bio, setBio] = useState(initialBio)
  const [x, setX] = useState(initialX)
  const [pfpUrl, setPfpUrl] = useState(initialPfpUrl)
  const [pfpFile, setPfpFile] = useState<File | null>(null)
  const [pfpPreview, setPfpPreview] = useState(initialPfpUrl)
  const [saving, setSaving] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (isOpen) {
      setName(initialName)
      setBio(initialBio)
      setX(initialX)
      setPfpUrl(initialPfpUrl)
      setPfpPreview(initialPfpUrl)
      setPfpFile(null)
    }
  }, [isOpen, initialName, initialBio, initialX, initialPfpUrl])

  if (!isOpen) return null

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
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
    try {
      const preview = await imageToDataUrl(f)
      setPfpFile(f)
      setPfpPreview(preview)
    } catch {
      showFailed('Could not read image file. Try another JPEG or PNG.')
      e.target.value = ''
    }
  }

  const handleSave = async () => {
    const err = validate(name, bio, x)
    if (err) { showFailed(err); return }
    if (!sessionWallet) { showFailed('Activate your Eco Calls Wallet first'); return }

    setSaving(true)
    showPending('Saving profile...')

    try {
      let finalPfpUrl = pfpUrl

      // Convert image to compact data URL locally (no storage bucket needed)
      if (pfpFile) {
        finalPfpUrl = await imageToDataUrl(pfpFile)
      }

      const walletAddr = sessionWallet.address.toLowerCase()
      const cleanName = name.trim()
      const cleanBio = bio.trim()
      const cleanX = x.trim().replace(/^@+/, '').replace(/[^a-zA-Z0-9_]/g, '')

      // 1. Update on-chain FIRST so ProfileRegistry stays authoritative (pass '' for pfp to keep gas tiny)
      const maxFeePerGas = await getMaxFeePerGas()
      const hash = await writeContract(sessionWallet.client, {
        address: PROFILE_REGISTRY_ADDRESS,
        abi: PROFILE_REGISTRY_ABI as never,
        functionName: 'updateProfile',
        args: [cleanName, cleanBio, '', cleanX],
        maxFeePerGas,
      })
      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status === 'reverted') throw new Error('Profile update reverted on-chain')

      // 2. Sync to Supabase via verified eco-sync Edge Function (checks tx + session signature)
      const signature = await signSessionSync(sessionWallet.account, walletAddr, 'update_profile', hash)
      await invokeEcoSync({
        action: 'update_profile',
        txHash: hash,
        walletAddress: walletAddr,
        pfpUrl: finalPfpUrl,
        signature,
      })

      // 2. Reflect immediately in UI & clear stale client caches
      invalidateClientCaches(walletAddr)
      updateProfileData({ name: cleanName, bio: cleanBio, pfp_url: finalPfpUrl, x_username: cleanX })
      showConfirmed(hash, 'Profile updated!')

      onClose()
    } catch (e: unknown) {
      showFailed((e as Error)?.message?.slice(0, 80) ?? 'Update failed')
    }
    setSaving(false)
  }

  return (
    <div className="modal-overlay">
      <div className="modal-box">
        {/* Close */}
        <button
          onClick={() => { if (!saving) onClose() }}
          disabled={saving}
          className="modal-close"
          style={{
            position: 'absolute', top: 14, right: 14,
            cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.4 : 1,
          }}
          aria-label="Close"
        >
          <IconXMark size={18} />
        </button>

        <h2 className="modal-title" style={{ marginBottom: 20 }}>
          Edit Profile
        </h2>

        {/* Avatar */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 20 }}>
          <div
            onClick={() => fileRef.current?.click()}
            style={{
              width: 72, height: 72, borderRadius: '50%', overflow: 'hidden',
              border: '2px dashed rgba(90,138,176,0.45)', cursor: 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'rgba(1,13,31,0.8)', flexShrink: 0, color: 'var(--accent-bright)',
            }}
          >
            {pfpPreview
              ? <img src={pfpPreview} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              : <IconSparkle size={22} />
            }
          </div>
          <div>
            <button onClick={() => fileRef.current?.click()} className="btn-secondary" style={{ fontSize: 12.5, padding: '8px 14px', minHeight: 38 }}>
              Change Photo
            </button>
            <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 6 }}>JPEG, PNG, WebP · Max 1.5MB</div>
          </div>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }} onChange={handleFile} />
        </div>

        {/* Fields */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div>
            <label style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 600, display: 'block', marginBottom: 6 }}>
              Name <span style={{ color: 'var(--text-tertiary)' }}>{name.length}/32</span>
            </label>
            <input
              className="bet-input-field"
              value={name}
              maxLength={32}
              onChange={e => setName(e.target.value.slice(0, 32))}
              placeholder="Your display name"
            />
          </div>

          <div>
            <label style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 600, display: 'block', marginBottom: 6 }}>
              Bio <span style={{ color: 'var(--text-tertiary)' }}>{bio.length}/160</span>
            </label>
            <textarea
              className="bet-input-field"
              value={bio}
              onChange={e => setBio(e.target.value.slice(0, 160))}
              placeholder="Tell the arena about yourself"
              rows={3}
              style={{ resize: 'vertical', fontFamily: 'inherit' }}
            />
          </div>

          <div>
            <label style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 600, display: 'block', marginBottom: 6 }}>
              X Username <span style={{ color: 'var(--text-tertiary)' }}>(without @)</span>
            </label>
            <input
              className="bet-input-field"
              value={x}
              onChange={e => setX(e.target.value.replace(/^@+/, '').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 15))}
              placeholder="yourhandle"
            />
          </div>
        </div>

        {/* Actions */}
        <div style={{ display: 'flex', gap: 12, marginTop: 28 }}>
          <button onClick={onClose} className="btn-secondary" style={{ flex: 1 }} disabled={saving}>
            Cancel
          </button>
          <button onClick={handleSave} className="btn-primary" style={{ flex: 2 }} disabled={saving}>
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      </div>
    </div>
  )
}
