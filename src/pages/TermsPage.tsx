import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import { IconArrowLeft, IconShield } from '../components/Icons'

export default function TermsPage() {
  useEffect(() => {
    window.scrollTo(0, 0)
    document.title = 'Terms of Service | Eco Calls'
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
            Legal &amp; Compliance
          </span>
          <h1 style={{
            fontFamily: 'var(--font-display)',
            fontSize: 'clamp(28px, 5vw, 40px)',
            fontWeight: 700,
            letterSpacing: '-0.02em',
            marginBottom: 8,
            lineHeight: 1.15,
          }}>
            Terms of Service
          </h1>
          <div style={{ fontSize: 13, color: 'var(--text-tertiary)' }}>
            Effective Date: November 2026 · Protocol Version: 1.0 (Arc Testnet)
          </div>
        </header>

        {/* Left-Accent Architecture Notice */}
        <div style={{
          background: 'rgba(54,97,132,0.1)',
          borderLeft: '3px solid var(--accent-bright)',
          borderTop: '1px solid var(--border-subtle)',
          borderRight: '1px solid var(--border-subtle)',
          borderBottom: '1px solid var(--border-subtle)',
          borderRadius: '0 12px 12px 0',
          padding: '16px 20px',
          marginBottom: 28,
          lineHeight: 1.6,
          fontSize: 13.5,
          color: 'var(--text-secondary)',
        }}>
          <strong style={{ color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 7, marginBottom: 6 }}>
            <IconShield size={15} color="var(--accent-bright)" />
            Non-Custodial Interface Summary
          </strong>
          Eco Calls is a self-custodial web interface that lets you interact directly with smart contracts deployed on Arc Testnet. Eco Calls never holds your funds, acts as a broker, or takes the opposite side of any market — every prediction executes peer-to-contract on-chain.
        </div>

        <article className="legal-article">
          <section style={{ paddingBottom: 22, borderBottom: '1px solid var(--border-subtle)' }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 17.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>
              1. Acceptance of Terms
            </h2>
            <p>
              By connecting your Web3 wallet, generating a session key, or utilizing any feature of the Eco Calls interface, you enter into a legally binding agreement with Eco Calls. If you do not accept all provisions set forth herein, you must immediately cease accessing the interface and terminate all associated sessions.
            </p>
          </section>

          <section style={{ paddingBottom: 22, borderBottom: '1px solid var(--border-subtle)' }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 17.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>
              2. Protocol Architecture &amp; Non-Custodial Nature
            </h2>
            <p>
              Eco Calls provides a graphical user interface (the &quot;Frontend&quot;) enabling users to interact directly with deployed EVM smart contracts on the Arc Network. All capital allocations, odds calculations, and prize disbursements occur autonomously through verified onchain contracts using native USDC:
            </p>
            <ul style={{ paddingLeft: 20, marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <li><strong>Zero Custody:</strong> Eco Calls operators never possess, hold, or have access to your private keys, funds, or collateral.</li>
              <li><strong>Direct Blockchain Settlement:</strong> All transactions are executed directly by you via your connected wallet and deterministic session key.</li>
              <li><strong>Immutable Execution:</strong> Once submitted to the Arc blockchain, prediction entries cannot be reversed, canceled, or altered by interface operators.</li>
            </ul>
          </section>

          <section style={{ paddingBottom: 22, borderBottom: '1px solid var(--border-subtle)' }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 17.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>
              3. User Eligibility &amp; Restricted Jurisdictions
            </h2>
            <p>To access or interact with Eco Calls, you represent and warrant that:</p>
            <ul style={{ paddingLeft: 20, marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <li>You are at least 18 years of age (or the legal age of majority in your jurisdiction).</li>
              <li>You are not a resident, citizen, or located in any jurisdiction where participation in decentralized prediction markets is prohibited by applicable law.</li>
              <li>You are not subject to economic sanctions administered by OFAC (US Department of the Treasury), the United Nations, the European Union, or any relevant governmental authority.</li>
              <li>You possess adequate technical proficiency to understand the mechanics and risks of smart contracts, cryptographic keys, and decentralized finance.</li>
            </ul>
          </section>

          <section style={{ paddingBottom: 22, borderBottom: '1px solid var(--border-subtle)' }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 17.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>
              4. Session Key Security &amp; Account Responsibility
            </h2>
            <p>
              Eco Calls utilizes client-side deterministic session wallets to enable popup-less, low-friction interactions (network gas is paid in USDC from your session wallet). Private keys for these session wallets are generated locally in your browser memory from your cryptographic signature. You are solely responsible for maintaining the confidentiality of your credentials, devices, and browser storage. Eco Calls is not responsible for any unauthorized transactions resulting from compromised user devices or browser extensions.
            </p>
          </section>

          <section style={{ paddingBottom: 22, borderBottom: '1px solid var(--border-subtle)' }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 17.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>
              5. Pari-Mutuel Market Mechanics &amp; Resolution
            </h2>
            <p>
              All prediction pools on Eco Calls operate on a shared pari-mutuel pool model. Payout multipliers adjust dynamically based on the total USDC placed on opposing outcomes (YES vs. NO):
            </p>
            <ul style={{ paddingLeft: 20, marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <li><strong>Dynamic Odds:</strong> Displayed odds and probabilities are estimated in real-time and fluctuate as additional calls enter the pool prior to market lock.</li>
              <li><strong>Irreversible Resolution:</strong> Markets lock via automated monitoring triggers or deadlines and settle on-chain by protocol admins. Once settled after locking, payouts distribute strictly according to contract logic.</li>
              <li><strong>Forfeiture of Capital:</strong> Placing a call on an outcome that settles incorrect results in the complete loss of the USDC committed to that specific market.</li>
            </ul>
          </section>

          <section style={{ paddingBottom: 22, borderBottom: '1px solid var(--border-subtle)' }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 17.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>
              6. Prohibited Activities
            </h2>
            <p>Users shall not engage in:</p>
            <ul style={{ paddingLeft: 20, marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <li>Sybil attacks, coordinated market manipulation, or exploit attempts targeting the smart contracts.</li>
              <li>Attempting to bypass jurisdictional access controls, geo-blocking, or sanctions enforcement mechanisms.</li>
              <li>Injecting malicious software, automated scraping, or denial-of-service traffic into the Eco Calls infrastructure.</li>
            </ul>
          </section>

          <section style={{ paddingBottom: 22, borderBottom: '1px solid var(--border-subtle)' }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 17.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>
              7. Disclaimer of Warranties &amp; No Financial Advice
            </h2>
            <p>
              THE ECO CALLS INTERFACE AND SMART CONTRACTS ARE PROVIDED ON AN &quot;AS IS&quot; AND &quot;AS AVAILABLE&quot; BASIS, WITHOUT WARRANTIES OF ANY KIND, EXPRESS OR IMPLIED. CONTENT AND DATA PRESENTED WITHIN THE INTERFACE DO NOT CONSTITUTE FINANCIAL, INVESTMENT, TAX, OR LEGAL ADVICE. PARTICIPANTS MUST CONDUCT INDEPENDENT DUE DILIGENCE BEFORE TAKING ONCHAIN POSITIONS.
            </p>
          </section>

          <section style={{ paddingBottom: 22, borderBottom: '1px solid var(--border-subtle)' }}>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 17.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>
              8. Limitation of Liability
            </h2>
            <p>
              TO THE MAXIMUM EXTENT PERMITTED UNDER APPLICABLE LAW, IN NO EVENT SHALL ECO CALLS, ITS CONTRIBUTORS, OPERATORS, OR AFFILIATES BE LIABLE FOR ANY INDIRECT, INCIDENTAL, CONSEQUENTIAL, OR PUNITIVE DAMAGES, INCLUDING LOSS OF PROFITS, DATA, OR CRYPTOGRAPHIC ASSETS ARISING FROM SMART CONTRACT DEFECTS, BLOCKCHAIN HARD FORKS, NETWORK CONGESTION, OR RESOLUTION DISPUTES.
            </p>
          </section>

          <section>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 17.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>
              9. Modifications to Terms
            </h2>
            <p>
              We reserve the right to modify these Terms at any time to reflect protocol updates, regulatory developments, or operational enhancements. Continued use of the interface after changes are posted constitutes acceptance of the updated Terms.
            </p>
          </section>
        </article>
      </main>

      <Footer />
    </div>
  )
}
