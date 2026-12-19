import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import { ARC_RPC_URL, EXPLORER_URL } from '../config'
import { IconArrowLeft, IconShield } from '../components/Icons'

export default function PrivacyPage() {
  useEffect(() => {
    window.scrollTo(0, 0)
    document.title = 'Privacy Policy | Eco Calls'
  }, [])

  return (
    <div style={{
      minHeight: '100dvh',
      display: 'flex',
      flexDirection: 'column',
      background: 'radial-gradient(ellipse at 50% 8%, rgba(54,97,132,0.14) 0%, transparent 58%), #010d1f',
      color: 'var(--text-primary)',
    }}>
      <Navbar />

      <main className="legal-shell">
        <div style={{ marginBottom: 20 }}>
          <Link to="/calls" className="back-btn">
            <IconArrowLeft size={14} /> Back to Markets
          </Link>
        </div>

        <header style={{ marginBottom: 26 }}>
          <span className="font-mono" style={{
            fontSize: 11.5,
            color: 'var(--accent-bright)',
            textTransform: 'uppercase',
            letterSpacing: '0.16em',
            display: 'block',
            marginBottom: 8,
          }}>
            Privacy &amp; Data
          </span>
          <h1 style={{
            fontFamily: 'var(--font-display)',
            fontSize: 'clamp(28px, 5vw, 40px)',
            fontWeight: 700,
            letterSpacing: '-0.02em',
            marginBottom: 8,
            lineHeight: 1.15,
          }}>
            Privacy Policy
          </h1>
          <div style={{ fontSize: 13, color: 'var(--text-tertiary)' }}>
            Effective Date: November 2026 · Non-Custodial Interface
          </div>
        </header>

        {/* Privacy Summary */}
        <div style={{
          background: 'rgba(74,222,128,0.06)',
          borderLeft: '3px solid var(--yes-color)',
          borderTop: '1px solid rgba(74,222,128,0.2)',
          borderRight: '1px solid rgba(74,222,128,0.2)',
          borderBottom: '1px solid rgba(74,222,128,0.2)',
          borderRadius: '0 12px 12px 0',
          padding: '16px 20px',
          marginBottom: 28,
          lineHeight: 1.6,
          fontSize: 13.5,
          color: 'var(--text-secondary)',
        }}>
          <strong style={{ color: 'var(--yes-color)', display: 'flex', alignItems: 'center', gap: 7, marginBottom: 6 }}>
            <IconShield size={15} color="var(--yes-color)" />
            No Accounts. No KYC. Wallet-Only Access.
          </strong>
          Eco Calls does not require signups, emails, passwords, or identity documents. You connect directly with your Web3 wallet, and we never sell or share user data.
        </div>

        <article className="legal-article">
          <section style={{ paddingBottom: 22, borderBottom: '1px solid var(--border-subtle)' }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 17.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>
              1. Information We Never Collect
            </h2>
            <p>Eco Calls is a wallet-first app and does not ask for or store:</p>
            <ul style={{ paddingLeft: 20, marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <li>Real names, email addresses, phone numbers, home addresses, or ID documents.</li>
              <li>Bank details, payment cards, or off-chain financial records.</li>
              <li>Passwords or centralized login credentials.</li>
            </ul>
          </section>

          <section style={{ paddingBottom: 22, borderBottom: '1px solid var(--border-subtle)' }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 17.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>
              2. Public Blockchain Records
            </h2>
            <p>
              Whenever you place a call, claim winnings, or withdraw USDC, your public wallet address and transaction details are recorded permanently on Arc Testnet:
            </p>
            <ul style={{ paddingLeft: 20, marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <li><strong>Open Explorers:</strong> Anyone can inspect public on-chain transactions on block explorers like <a href={EXPLORER_URL} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-bright)' }}>testnet.arcscan.app</a>.</li>
              <li><strong>Immutable History:</strong> Once confirmed on the blockchain, on-chain records cannot be edited or erased by Eco Calls.</li>
            </ul>
          </section>

          <section style={{ paddingBottom: 22, borderBottom: '1px solid var(--border-subtle)' }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 17.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>
              3. Local Browser Session Keys
            </h2>
            <p>
              To allow instant 1-click calls without repeated wallet popups, Eco Calls generates a deterministic session wallet locally in your browser when you sign the activation message:
            </p>
            <ul style={{ paddingLeft: 20, marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <li>Your session private key is created in memory and saved <strong>only inside your own browser</strong>.</li>
              <li>Session keys are never sent to our servers, and you can disconnect or clear them anytime.</li>
            </ul>
          </section>

          <section style={{ paddingBottom: 22, borderBottom: '1px solid var(--border-subtle)' }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 17.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>
              4. Optional Public Profile Info
            </h2>
            <p>
              If you set up a trader profile, the display name, X handle, bio, and avatar you choose are stored publicly for leaderboards and profile pages. Never include private personal information in those fields.
            </p>
          </section>

          <section style={{ paddingBottom: 22, borderBottom: '1px solid var(--border-subtle)' }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 17.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>
              5. RPC &amp; Hosting Infrastructure
            </h2>
            <p>
              Your browser communicates directly with Arc Testnet RPC nodes (such as <code>{ARC_RPC_URL}</code>) and our indexing API to submit transactions and fetch live markets. Standard network logs (such as IP rate-limit checks) may be processed briefly to keep the site fast and protected from spam.
            </p>
          </section>

          <section>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 17.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>
              6. Policy Updates
            </h2>
            <p>
              As Eco Calls evolves, updates to this Privacy Policy will appear directly on this page.
            </p>
          </section>
        </article>
      </main>

      <Footer />
    </div>
  )
}
