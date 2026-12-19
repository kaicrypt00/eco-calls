/*
 *  ███╗   ███╗ ██████╗    ██╗  ██╗
 *  ████╗ ████║██╔════╝    ██║ ██╔╝
 *  ██╔████╔██║██║         █████╔╝
 *  ██║╚██╔╝██║██║         ██╔═██╗
 *  ██║ ╚═╝ ██║╚██████╗    ██║  ██╗
 *  ╚═╝     ╚═╝ ╚═════╝    ╚═╝  ╚═╝
 *
 *  Eco Calls — Decentralized Prediction Protocol on Arc Testnet
 */

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { WagmiProvider } from 'wagmi'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RainbowKitProvider, darkTheme } from '@rainbow-me/rainbowkit'
import '@rainbow-me/rainbowkit/styles.css'
import { BrowserRouter } from 'react-router-dom'
import { config } from './config'
import { ToastProvider } from './contexts/ToastContext'
import { SessionWalletProvider } from './contexts/SessionWalletContext'
import { DataPrefetchProvider } from './contexts/DataPrefetchContext'
import { ProfileProvider } from './contexts/ProfileContext'
import { SoundProvider } from './contexts/SoundContext'
import App from './App'
import './index.css'

// Arc RainbowKit theme — deep navy + Arc blue accent
const arcTheme = darkTheme({
  accentColor: '#5a8ab0',
  accentColorForeground: '#ffffff',
  borderRadius: 'medium',
  fontStack: 'system',
  overlayBlur: 'small',
})
arcTheme.colors.connectButtonBackground    = 'rgba(6,30,60,0.9)'
arcTheme.colors.connectButtonInnerBackground = 'rgba(6,42,81,0.8)'
arcTheme.colors.connectButtonText          = '#E4E8EC'
arcTheme.colors.connectButtonTextError     = '#f87171'
arcTheme.colors.modalBackground            = '#010d1f'
arcTheme.colors.modalBorder                = 'rgba(54,97,132,0.3)'
arcTheme.colors.profileForeground          = '#010d1f'
arcTheme.colors.selectedOptionBorder       = 'rgba(90,138,176,0.5)'
arcTheme.colors.menuItemBackground         = 'rgba(6,30,60,0.8)'

const queryClient = new QueryClient()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider theme={arcTheme}>
          <BrowserRouter>
            <ToastProvider>
              <SessionWalletProvider>
                <DataPrefetchProvider>
                  <ProfileProvider>
                    <SoundProvider>
                      <App />
                    </SoundProvider>
                  </ProfileProvider>
                </DataPrefetchProvider>
              </SessionWalletProvider>
            </ToastProvider>
          </BrowserRouter>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
)
