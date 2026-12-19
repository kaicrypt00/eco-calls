import {
  createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode
} from 'react'
import { useAccount } from 'wagmi'
import { publicClient, type SessionWallet } from './SessionWalletContext'
import { useSessionWallet } from './SessionWalletContext'
import { PROFILE_REGISTRY_ADDRESS, EVENT_SESSION_WALLET_READY, SESSION_WALLET_PREFIX } from '../constants'
import { PROFILE_REGISTRY_ABI } from '../abis'
import { supabase, type DbProfile } from '../lib/supabase'
import { invokeEcoSync } from '../lib/ecoSync'
import { useDataPrefetch } from './DataPrefetchContext'

interface ProfileContextValue {
  profile: DbProfile | null
  profileLoading: boolean
  showMintModal: boolean
  navState: 1 | 2 | 3
  appInitialized: boolean
  refreshProfile: (walletOverride?: SessionWallet) => Promise<DbProfile | null>
  updateProfileData: (patch: Partial<DbProfile>) => void
  setShowMintModal: (v: boolean) => void
}

const ProfileContext = createContext<ProfileContextValue | null>(null)

const PROFILE_CACHE_KEY = 'eco_profile_'

export function ProfileProvider({ children }: { children: ReactNode }) {
  const { address, isConnected, status } = useAccount()
  const { sessionWallet, hasSessionWallet } = useSessionWallet()
  const dataPrefetch = useDataPrefetch()
  const dataReady = dataPrefetch?.dataReady ?? false

  const [profile, setProfile] = useState<DbProfile | null>(null)
  const [profileLoading, setProfileLoading] = useState(false)
  const [profileFetched, setProfileFetched] = useState(false)
  const [showMintModal, setShowMintModal] = useState(false)
  const [appInitialized, setAppInitialized] = useState(false)
  const [minTimePassed, setMinTimePassed] = useState(false)
  const activeSessionAddrRef = useRef<string | null>(null)
  const prevMainAddressRef = useRef<string | undefined>(address)

  // Keep active session address ref synced so stale async profile fetches cannot overwrite after wallet switch
  useEffect(() => {
    activeSessionAddrRef.current = sessionWallet?.address?.toLowerCase() ?? null
  }, [sessionWallet])

  // Immediately clear profile on main wallet switch/disconnect before next render settles
  useEffect(() => {
    if (prevMainAddressRef.current?.toLowerCase() !== address?.toLowerCase()) {
      prevMainAddressRef.current = address
      setProfile(null)
      setShowMintModal(false)
      setProfileFetched(false)
    }
  }, [address])

  // Minimum loader duration (1300ms) to ensure smooth brand presentation and data hydration
  useEffect(() => {
    const t = setTimeout(() => setMinTimePassed(true), 1300)
    return () => clearTimeout(t)
  }, [])

  // navState: 1 = not connected, 2 = connected+session but no profile, 3 = fully onboarded
  let navState: 1 | 2 | 3 = 1
  if (isConnected && hasSessionWallet && profile) navState = 3
  else if (isConnected && hasSessionWallet) navState = 2
  else navState = 1

  const refreshProfile = useCallback(async (walletOverride?: SessionWallet): Promise<DbProfile | null> => {
    const targetWallet = walletOverride ?? sessionWallet
    if (!targetWallet?.address) {
      setProfile(null)
      setProfileFetched(true)
      return null
    }
    const walletAddr = targetWallet.address.toLowerCase()
    activeSessionAddrRef.current = walletAddr
    const cacheKey = PROFILE_CACHE_KEY + walletAddr

    setProfileLoading(true)

    // 1. Instant load from localStorage cache (< 5ms)
    let resolved: DbProfile | null = null
    try {
      const cached = localStorage.getItem(cacheKey)
      if (cached) {
        resolved = JSON.parse(cached) as DbProfile
        setProfile(resolved)
        setProfileFetched(true)
      }
    } catch { /* ignore */ }

    try {
      // Check onchain first
      const hasOnchain = PROFILE_REGISTRY_ADDRESS
        ? await publicClient.readContract({
            address: PROFILE_REGISTRY_ADDRESS,
            abi: PROFILE_REGISTRY_ABI,
            functionName: 'hasProfile',
            args: [targetWallet.address],
          }).catch(() => false)
        : false

      if (activeSessionAddrRef.current !== walletAddr) return null

      if (!hasOnchain) {
        setProfile(null)
        try { localStorage.removeItem(cacheKey) } catch { /* ignore */ }
        return null
      }

      // Fetch from Supabase
      const { data } = await supabase
        .from('profiles')
        .select('*')
        .eq('wallet_address', walletAddr)
        .maybeSingle()

      if (activeSessionAddrRef.current !== walletAddr) return null

      if (data) {
        const remoteRow = data as DbProfile
        resolved = {
          ...remoteRow,
          pfp_url: remoteRow.pfp_url || resolved?.pfp_url || '',
        }
        setProfile(resolved)
        try { localStorage.setItem(cacheKey, JSON.stringify(resolved)) } catch { /* ignore */ }
        setShowMintModal(false)

        // Quietly reconcile interrupted on-chain profile updates (name / bio / x_username)
        publicClient.readContract({
          address: PROFILE_REGISTRY_ADDRESS,
          abi: PROFILE_REGISTRY_ABI,
          functionName: 'getProfile',
          args: [targetWallet.address],
        }).then((onChainRes) => {
          if (activeSessionAddrRef.current !== walletAddr) return
          const [onName, onBio, , onX] = onChainRes as [string, string, string, string, bigint]
          if (
            onName &&
            (onName !== resolved?.name ||
              onBio !== (resolved?.bio ?? '') ||
              onX !== (resolved?.x_username ?? ''))
          ) {
            invokeEcoSync<{ ok: boolean; profile?: DbProfile }>({
              action: 'sync_profile_from_chain',
              walletAddress: walletAddr,
            }).then((syncRes) => {
              if (activeSessionAddrRef.current !== walletAddr || !syncRes?.profile) return
              const mergedProfile: DbProfile = {
                ...syncRes.profile,
                pfp_url: syncRes.profile.pfp_url || resolved?.pfp_url || '',
              }
              setProfile(mergedProfile)
              try { localStorage.setItem(cacheKey, JSON.stringify(mergedProfile)) } catch { /* ignore */ }
            }).catch(() => {})
          }
        }).catch(() => {})

        return resolved
      } else {
        // Fallback: profile exists onchain but not in Supabase — sync from contract
        try {
          const profileData = await publicClient.readContract({
            address: PROFILE_REGISTRY_ADDRESS,
            abi: PROFILE_REGISTRY_ABI,
            functionName: 'getProfile',
            args: [targetWallet.address],
          }) as [string, string, string, string, bigint]

          if (activeSessionAddrRef.current !== walletAddr) return null

          const [name, bio, pfpHash, xUsername, mintedAt] = profileData
          const row: DbProfile = {
            wallet_address: walletAddr,
            name: name || '',
            bio: bio || '',
            pfp_url: pfpHash || resolved?.pfp_url || '',
            x_username: xUsername || '',
            minted_at: new Date(Number(mintedAt) * 1000).toISOString(),
          }
          await invokeEcoSync({ action: 'sync_profile_from_chain', walletAddress: walletAddr }).catch(() => {})

          if (activeSessionAddrRef.current !== walletAddr) return null
          resolved = row
          setProfile(row)
          try { localStorage.setItem(cacheKey, JSON.stringify(row)) } catch { /* ignore */ }
          setShowMintModal(false)
          return row
        } catch {
          // If contract read also fails and no cache, clear
          if (!localStorage.getItem(cacheKey)) {
            setProfile(null)
            return null
          }
          return resolved
        }
      }
    } catch {
      if (!localStorage.getItem(cacheKey)) {
        setProfile(null)
        return null
      }
      return resolved
    } finally {
      if (activeSessionAddrRef.current === walletAddr) {
        setProfileLoading(false)
        setProfileFetched(true)
      }
    }
  }, [sessionWallet])

  // Run profile check on session wallet ready
  useEffect(() => {
    const handler = () => refreshProfile()
    window.addEventListener(EVENT_SESSION_WALLET_READY, handler)
    return () => window.removeEventListener(EVENT_SESSION_WALLET_READY, handler)
  }, [refreshProfile])

  // Check if account has stored session in localStorage
  const hasStoredSession = address
    ? !!localStorage.getItem(`${SESSION_WALLET_PREFIX}${address.toLowerCase()}`)
    : false

  // Trigger profile loading when sessionWallet is ready or account changes
  useEffect(() => {
    if (sessionWallet) {
      refreshProfile()
    } else if (status === 'connected' && !hasStoredSession) {
      setProfile(null)
      setProfileFetched(true)
    } else if (status === 'disconnected') {
      setProfile(null)
      setProfileFetched(true)
    }
  }, [sessionWallet, status, hasStoredSession, refreshProfile])

  // Gate app initialization until min duration + data + wallet/profile state all resolved
  useEffect(() => {
    if (appInitialized) return
    if (!minTimePassed) return
    // Wait for Supabase data to be ready (predictions + leaderboard)
    if (!dataReady) return

    // Still reconnecting / connecting wallet
    if (status === 'reconnecting' || status === 'connecting') return

    if (status === 'disconnected') {
      setAppInitialized(true)
      return
    }

    if (status === 'connected') {
      // If user had a stored session, wait until sessionWallet is derived
      if (hasStoredSession && !sessionWallet) return

      // Wait until profile query finishes
      if (profileLoading || !profileFetched) return

      setAppInitialized(true)
    }
  }, [appInitialized, minTimePassed, dataReady, status, hasStoredSession, sessionWallet, profileLoading, profileFetched])

  // Safety net: after 8s unblock no matter what so app never gets stuck
  useEffect(() => {
    const t = setTimeout(() => setAppInitialized(true), 8000)
    return () => clearTimeout(t)
  }, [])

  // Reset on disconnect
  useEffect(() => {
    if (!address) {
      setProfile(null)
      setShowMintModal(false)
    }
  }, [address])

  const updateProfileData = useCallback((patch: Partial<DbProfile>) => {
    setProfile(prev => {
      const targetWallet = (sessionWallet?.address ?? patch.wallet_address)?.toLowerCase()
      if (!prev && !patch.wallet_address) return prev
      const base: DbProfile = prev ?? {
        wallet_address: targetWallet ?? '',
        name: '',
        bio: '',
        pfp_url: '',
        x_username: '',
        minted_at: new Date().toISOString(),
      }
      const updated = { ...base, ...patch }
      if (targetWallet) {
        try {
          localStorage.setItem(PROFILE_CACHE_KEY + targetWallet, JSON.stringify(updated))
        } catch { /* ignore */ }
      }
      return updated
    })
  }, [sessionWallet])

  return (
    <ProfileContext.Provider value={{
      profile,
      profileLoading,
      showMintModal,
      navState,
      appInitialized,
      refreshProfile,
      updateProfileData,
      setShowMintModal,
    }}>
      {children}
    </ProfileContext.Provider>
  )
}

export function useProfile() {
  const ctx = useContext(ProfileContext)
  if (!ctx) throw new Error('useProfile must be used within ProfileProvider')
  return ctx
}
