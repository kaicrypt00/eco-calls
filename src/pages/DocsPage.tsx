import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import EcoLogo from '../components/EcoLogo'
import { EXPLORER_URL } from '../config'
import {
  ACHIEVEMENT_REGISTRY_ADDRESS,
  BETTING_POOL_ADDRESS,
  PROFILE_REGISTRY_ADDRESS,
  USDC_ADDRESS,
} from '../constants'
import {
  IconArrowRight,
  IconBolt,
  IconBook,
  IconChartBar,
  IconCheck,
  IconCode,
  IconCopy,
  IconCpu,
  IconDollar,
  IconExternalLink,
  IconHelpCircle,
  IconShield,
} from '../components/Icons'

interface ContractInfo {
  name: string
  address: string
  description: string
  badge: string
  isContract: boolean
}

const CONTRACTS: ContractInfo[] = [
  {
    name: 'BettingPool',
    address: BETTING_POOL_ADDRESS || 'Pending testnet deployment',
    description: 'Core prediction contract managing YES/NO USDC pools, odds, settlements, and automated refund safeguards.',
    badge: 'CORE CONTRACT',
    isContract: true,
  },
  {
    name: 'ProfileRegistry',
    address: PROFILE_REGISTRY_ADDRESS,
    description: 'Onchain identity registry binding user aliases, bio, and profile records to public EVM addresses.',
    badge: 'CORE CONTRACT',
    isContract: true,
  },
  {
    name: 'AchievementRegistry',
    address: ACHIEVEMENT_REGISTRY_ADDRESS || 'Pending testnet deployment',
    description: 'Non-transferable onchain badge registry tracking caller milestones and achievement tiers.',
    badge: 'CORE CONTRACT',
    isContract: true,
  },
  {
    name: 'Protocol Treasury',
    address: '0x62B5321327AD09b64Afd0815af0D0e09AB3c82B3',
    description: 'Dedicated protocol treasury receiving the 3% fee on winning profits to fund ongoing development and operations.',
    badge: 'TREASURY WALLET',
    isContract: false,
  },
  {
    name: 'Resolver Bot (Lock-Only)',
    address: '0x46f8Fe82c99dc96494a88F9c9D4a2647FFBCa874',
    description: 'Automated trigger wallet restricted strictly to locking markets when monitored X or on-chain milestones fire.',
    badge: 'LOCK-ONLY WALLET',
    isContract: false,
  },
  {
    name: 'USDC (Native Gas & Token)',
    address: USDC_ADDRESS,
    description: 'Native Arc currency used for both transaction gas fees and prediction calls.',
    badge: 'NATIVE ASSET',
    isContract: true,
  },
]

type DocSection = 'overview' | 'lifecycle' | 'session-wallets' | 'contracts' | 'resolution' | 'faq'

const SECTIONS: { id: DocSection; title: string; icon: React.ComponentType<{ size?: number }> }[] = [
  { id: 'overview', title: 'Overview', icon: IconBook },
  { id: 'lifecycle', title: 'How Pools Work', icon: IconChartBar },
  { id: 'session-wallets', title: 'Session Wallets', icon: IconBolt },
  { id: 'contracts', title: 'Contracts', icon: IconCode },
  { id: 'resolution', title: 'Resolution Engine', icon: IconCpu },
  { id: 'faq', title: 'FAQ', icon: IconHelpCircle },
]

const LIFECYCLE_STAGES = [
  { step: '01', name: 'OPEN', detail: 'Market is live. Pick YES or NO and lock in your USDC call in one click via your session wallet.' },
  { step: '02', name: 'LOCKED', detail: 'Entry closes at the deadline or when the milestone occurs. Final pool odds are set.' },
  { step: '03', name: 'SETTLED', detail: 'The outcome is finalized on-chain so winning callers become eligible to claim.' },
  { step: '04', name: 'CLAIMED', detail: 'Winners withdraw payouts directly to their session wallet anytime — or full USDC back on refunds.' },
]

const SESSION_STEPS = [
  { num: '01', title: 'Zero Gas Activation', body: 'Sign a deterministic offchain activation message with your primary wallet. No gas is spent.' },
  { num: '02', title: 'Client-Side Key Derivation', body: 'A cryptographic session keypair is generated deterministically in browser memory from that signature.' },
  { num: '03', title: 'Isolated Capital Scope', body: 'The session wallet only holds the USDC balance deposited into it — zero permission over your main wallet.' },
  { num: '04', title: '2× Faster 1-Click Entry', body: 'Skip wallet popup approvals and lock in calls immediately with millisecond finality on Arc.' },
  { num: '05', title: 'Non-Custodial Withdrawal', body: 'Send remaining USDC back to your primary wallet or any address at any time from the top-right wallet menu.' },
]

const FAQS = [
  {
    q: 'What token is required to participate?',
    a: 'Eco Calls runs on native USDC on Arc Testnet. USDC serves as both your call currency and sub-cent transaction gas fee.',
  },
  {
    q: 'What is the minimum call amount?',
    a: 'The minimum call is 0.1 USDC, keeping every market accessible for all participants.',
  },
  {
    q: 'How do I withdraw funds from the session wallet?',
    a: 'Open the Eco Calls Wallet pill in the top-right navbar, click Send, enter your destination address and USDC amount, and confirm on Arc Testnet.',
  },
  {
    q: 'What are the protocol fees?',
    a: 'A 3% protocol fee applies strictly to winning profit (never to your original call amount) when you claim winnings, routed on-chain to the Protocol Treasury. Cancelled or single-sided markets carry a 0% fee.',
  },
  {
    q: 'Can I recover my Session Wallet on another browser or device?',
    a: 'Yes. Your session key is deterministically derived client-side from your wallet signature. Signing the same activation message restores the exact same Session Wallet address.',
  },
  {
    q: 'Can market odds change after I place my call?',
    a: 'In a shared pool, final payout multipliers depend on the closing YES vs. NO totals when the market locks. Your share of your chosen pool remains yours while final odds settle at lock.',
  },
]

export default function DocsPage() {
  const [activeSection, setActiveSection] = useState<DocSection>('overview')
  const [copiedAddress, setCopiedAddress] = useState<string | null>(null)
  const [openFaq, setOpenFaq] = useState<number>(0)

  useEffect(() => {
    window.scrollTo(0, 0)
    document.title = 'Documentation | Eco Calls Protocol'
  }, [])

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text)
    setCopiedAddress(text)
    setTimeout(() => setCopiedAddress(null), 2000)
  }

  return (
    <div style={{
      minHeight: '100dvh',
      display: 'flex',
      flexDirection: 'column',
      background: 'radial-gradient(ellipse at 50% 8%, rgba(54,97,132,0.14) 0%, transparent 58%), #010d1f',
      color: 'var(--text-primary)',
    }}>
      <Navbar />

      <main className="docs-shell">
        {/* Top Editorial Header */}
        <header style={{
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 20,
          marginBottom: 28,
          paddingBottom: 24,
          borderBottom: '1px solid var(--border-subtle)',
        }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 10 }}>
              <EcoLogo variant="symbol" size={22} />
              <span className="font-mono" style={{
                fontSize: 11.5,
                color: 'var(--accent-bright)',
                textTransform: 'uppercase',
                letterSpacing: '0.16em',
                fontWeight: 600,
              }}>
                Protocol Guide
              </span>
            </div>
            <h1 style={{
              fontFamily: 'var(--font-display)',
              fontSize: 'clamp(26px, 4vw, 36px)',
              fontWeight: 700,
              letterSpacing: '-0.02em',
              marginBottom: 8,
              lineHeight: 1.15,
            }}>
              How Eco Calls Works
            </h1>
            <p style={{ color: 'var(--text-secondary)', fontSize: 14, maxWidth: 620, margin: 0, lineHeight: 1.55 }}>
              Everything you need to know about trading ecosystem event calls in USDC, 1-click session wallets, automated resolvers, and on-chain contracts on Arc.
            </p>
          </div>

          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <Link
              to="/calls"
              className="btn-primary"
              style={{ padding: '8px 18px', minHeight: 40, fontSize: 13, textDecoration: 'none' }}
            >
              Enter App <IconArrowRight size={14} />
            </Link>
          </div>
        </header>

        {/* Two-Column / Mobile-Top-Strip Documentation Grid */}
        <div className="docs-layout-grid">
          <aside className="docs-toc" aria-label="Documentation sections">
            <div className="docs-toc-label font-mono" style={{
              fontSize: 10.5,
              color: 'var(--text-tertiary)',
              textTransform: 'uppercase',
              letterSpacing: '0.14em',
              padding: '8px 12px 6px',
            }}>
              Contents
            </div>
            {SECTIONS.map(s => {
              const active = activeSection === s.id
              const Icon = s.icon
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setActiveSection(s.id)}
                  className="docs-toc-btn"
                  aria-current={active ? 'page' : undefined}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    width: '100%',
                    minHeight: 42,
                    padding: '9px 12px',
                    borderRadius: 9,
                    fontSize: 13,
                    fontWeight: active ? 600 : 500,
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    background: active ? 'rgba(54,97,132,0.34)' : 'transparent',
                    border: active ? '1px solid rgba(107,158,200,0.45)' : '1px solid transparent',
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <Icon size={15} />
                  <span>{s.title}</span>
                </button>
              )
            })}
          </aside>

          {/* Content Panel */}
          <article className="docs-article">

            {/* SECTION 1: OVERVIEW */}
            {activeSection === 'overview' && (
              <div>
                <div className="section-label" style={{ marginBottom: 8 }}>01 · Introduction</div>
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 23, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 14 }}>
                  What Is Eco Calls?
                </h2>
                <p style={{ marginBottom: 18 }}>
                  <strong>Eco Calls</strong> is a non-custodial ecosystem prediction market built on <strong>Arc Testnet</strong>. Trade <strong>YES</strong> or <strong>NO</strong> calls in USDC on live ecosystem milestones and protocol events — with 1-click session wallets, automated market monitoring, and direct on-chain payouts.
                </p>

                {/* Key Parameters Spec Strip */}
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                  gap: 12,
                  padding: '16px 18px',
                  background: 'rgba(2, 11, 26, 0.72)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 12,
                  marginBottom: 26,
                }}>
                  {[
                    ['Network', 'Arc Testnet'],
                    ['Currency & Gas', 'Native USDC'],
                    ['Winning Fee', '3% on profit only'],
                    ['Minimum Call', '0.1 USDC'],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <div style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--text-tertiary)', marginBottom: 3 }}>{k}</div>
                      <div className="font-mono" style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-primary)' }}>{v}</div>
                    </div>
                  ))}
                </div>

                <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 16.5, fontWeight: 600, color: 'var(--accent-bright)', marginBottom: 10 }}>
                  Built for Speed &amp; Clarity
                </h3>
                <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                  Traditional on-chain prediction markets slow trades down with repetitive wallet popups and extra gas tokens. Eco Calls keeps trading simple:
                </p>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14 }}>
                  {[
                    { icon: IconBolt, title: '2× Faster 1-Click Calls', desc: 'Session wallets remove confirmation popups, locking in calls in one click with millisecond finality.' },
                    { icon: IconDollar, title: 'Pure USDC Experience', desc: 'Place calls and pay sub-cent gas fees directly in native USDC — no extra token required.' },
                    { icon: IconShield, title: '3% Fee on Profit Only', desc: 'Keep 100% of your original call amount. The 3% protocol fee applies strictly to net winnings.' },
                  ].map(({ icon: Icon, title, desc }) => (
                    <div key={title} style={{ background: 'rgba(2,11,26,0.68)', padding: 18, borderRadius: 12, border: '1px solid var(--border-subtle)' }}>
                      <div style={{ width: 32, height: 32, borderRadius: 8, background: 'rgba(54,97,132,0.2)', border: '1px solid rgba(107,158,200,0.3)', color: 'var(--accent-bright)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
                        <Icon size={16} />
                      </div>
                      <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 14.5, color: 'var(--text-primary)', marginBottom: 5 }}>{title}</div>
                      <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>{desc}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* SECTION 2: HOW POOLS WORK & LIFECYCLE */}
            {activeSection === 'lifecycle' && (
              <div>
                <div className="section-label" style={{ marginBottom: 8 }}>02 · Payouts &amp; Stages</div>
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 23, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 12 }}>
                  How Pool Payouts Work
                </h2>
                <p style={{ marginBottom: 18 }}>
                  Every market uses a shared <strong>YES vs. NO USDC pool</strong>. Every call enters one combined pot, and when the result settles, the losing side’s pool is split proportionally among winners based on how much each caller committed.
                </p>

                {/* Concrete Example Callout */}
                <div style={{
                  background: 'rgba(54,97,132,0.1)',
                  borderLeft: '3px solid var(--accent-bright)',
                  borderTop: '1px solid var(--border-subtle)',
                  borderRight: '1px solid var(--border-subtle)',
                  borderBottom: '1px solid var(--border-subtle)',
                  borderRadius: '0 12px 12px 0',
                  padding: '14px 18px',
                  marginBottom: 22,
                  fontSize: 13.5,
                  color: 'var(--text-secondary)',
                  lineHeight: 1.6,
                }}>
                  <strong style={{ color: 'var(--text-primary)', display: 'block', marginBottom: 4 }}>
                    Quick Example
                  </strong>
                  Suppose a market has <strong style={{ color: 'var(--text-primary)' }}>100 USDC</strong> on YES and <strong style={{ color: 'var(--text-primary)' }}>300 USDC</strong> on NO (<strong style={{ color: 'var(--text-primary)' }}>400 USDC total</strong>). If you placed <strong style={{ color: 'var(--text-primary)' }}>25 USDC</strong> on YES and YES wins, you hold 25% of the winning pool — so your gross payout is 25% of 400 = <strong style={{ color: 'var(--yes-color)' }}>100 USDC</strong> (75 USDC profit, minus the 3% profit fee).
                </div>

                <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600, color: 'var(--accent-bright)', marginBottom: 12 }}>
                  Key Rules at a Glance
                </h3>
                <div style={{ overflowX: 'auto', border: '1px solid var(--border-subtle)', borderRadius: 12, marginBottom: 26 }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 440 }}>
                    <thead>
                      <tr style={{ background: 'rgba(2,11,26,0.85)', borderBottom: '1px solid var(--border-default)' }}>
                        <th style={{ textAlign: 'left', padding: '11px 14px', color: 'var(--text-tertiary)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em' }}>Rule</th>
                        <th style={{ textAlign: 'left', padding: '11px 14px', color: 'var(--text-tertiary)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.08em' }}>How It Works</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        ['Total Pool', 'YES pool + NO pool combined'],
                        ['Market Odds', 'Each side’s share of the total pool (updates live as calls enter)'],
                        ['Winner Payout', 'Your call amount × (Total Pool ÷ Winning Pool)'],
                        ['Protocol Fee', '3% deducted only from your net profit — never from your original call'],
                        ['Refunds', '100% of your USDC returned with 0% fee if canceled or one-sided'],
                      ].map(([metric, formula]) => (
                        <tr key={metric} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                          <td style={{ padding: '11px 14px', color: 'var(--accent-bright)', fontWeight: 600, whiteSpace: 'nowrap' }}>{metric}</td>
                          <td style={{ padding: '11px 14px', color: 'var(--text-primary)' }}>{formula}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 600, color: 'var(--accent-bright)', marginBottom: 12 }}>
                  Four-Stage Market Lifecycle
                </h3>
                <div className="docs-lifecycle-grid">
                  {LIFECYCLE_STAGES.map(item => (
                    <div key={item.step} style={{ background: 'rgba(2,11,26,0.68)', border: '1px solid var(--border-subtle)', borderRadius: 12, padding: '16px 18px' }}>
                      <div className="font-mono" style={{ fontSize: 11.5, color: 'var(--accent-bright)', fontWeight: 700, marginBottom: 6, letterSpacing: '0.06em' }}>
                        {item.step} · {item.name}
                      </div>
                      <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>{item.detail}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* SECTION 3: SESSION WALLETS */}
            {activeSection === 'session-wallets' && (
              <div>
                <div className="section-label" style={{ marginBottom: 8 }}>03 · Wallet Architecture</div>
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 23, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 14 }}>
                  Session Wallet Security
                </h2>
                <p style={{ marginBottom: 22 }}>
                  Eco Calls removes signature popup delays using <strong>deterministic non-custodial session wallets</strong> — letting you lock in calls <strong>2× faster in one click</strong> while keeping funds strictly scoped to your arena balance.
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 22 }}>
                  {SESSION_STEPS.map(s => (
                    <div key={s.num} style={{ display: 'flex', gap: 14, alignItems: 'flex-start', padding: '14px 16px', background: 'rgba(2,11,26,0.65)', border: '1px solid var(--border-subtle)', borderRadius: 12 }}>
                      <span className="font-mono" style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent-bright)', paddingTop: 2 }}>{s.num}</span>
                      <div>
                        <div style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: 14, marginBottom: 3 }}>{s.title}</div>
                        <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>{s.body}</div>
                      </div>
                    </div>
                  ))}
                </div>

                <div style={{
                  background: 'rgba(54,97,132,0.1)',
                  borderLeft: '3px solid var(--accent-bright)',
                  borderTop: '1px solid var(--border-subtle)',
                  borderRight: '1px solid var(--border-subtle)',
                  borderBottom: '1px solid var(--border-subtle)',
                  borderRadius: '0 10px 10px 0',
                  padding: '14px 18px',
                  fontSize: 13,
                  color: 'var(--text-secondary)',
                }}>
                  <strong style={{ color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 7, marginBottom: 5 }}>
                    <IconShield size={15} color="var(--accent-bright)" /> Security Guarantee
                  </strong>
                  Session private keys never leave your browser device. All database state is read-only for clients and updated solely through the <code>eco-sync</code> verification gateway after checking Arc Testnet receipts and wallet signatures.
                </div>
              </div>
            )}

            {/* SECTION 4: SMART CONTRACTS */}
            {activeSection === 'contracts' && (
              <div>
                <div className="section-label" style={{ marginBottom: 8 }}>04 · On-Chain Registry</div>
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 23, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 12 }}>
                  Deployed Smart Contracts
                </h2>
                <p style={{ marginBottom: 20 }}>
                  Deployed on <strong>Arc Testnet</strong> and publicly inspectable on the Arc block explorer:
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {CONTRACTS.map(c => (
                    <div
                      key={c.name}
                      style={{
                        background: 'rgba(2,11,26,0.68)',
                        border: '1px solid var(--border-subtle)',
                        borderRadius: 12,
                        padding: '16px 18px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5, color: 'var(--text-primary)' }}>{c.name}</span>
                          <span className="font-mono" style={{
                            fontSize: 10.5,
                            color: c.isContract ? 'var(--yes-color)' : 'var(--accent-bright)',
                            background: c.isContract ? 'rgba(74,222,128,0.1)' : 'rgba(90,138,176,0.12)',
                            border: c.isContract ? '1px solid rgba(74,222,128,0.28)' : '1px solid rgba(90,138,176,0.3)',
                            borderRadius: 6,
                            padding: '2px 8px',
                          }}>
                            {c.badge}
                          </span>
                        </div>

                        {c.address.startsWith('0x') && (
                          <a
                            href={`${EXPLORER_URL}/address/${c.address}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ fontSize: 12, color: 'var(--accent-bright)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                          >
                            View on Explorer <IconExternalLink size={12} />
                          </a>
                        )}
                      </div>

                      <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '0 0 12px 0', lineHeight: 1.5 }}>
                        {c.description}
                      </p>

                      <div className="font-mono" style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        background: 'rgba(1,8,20,0.9)',
                        border: '1px solid rgba(54,97,132,0.25)',
                        borderRadius: 8,
                        padding: '8px 12px',
                        fontSize: 12,
                        gap: 8,
                      }}>
                        <span style={{ color: 'var(--text-primary)', wordBreak: 'break-all' }}>{c.address}</span>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(c.address)}
                          aria-label={`Copy ${c.name} address`}
                          style={{
                            background: 'rgba(54,97,132,0.16)',
                            border: '1px solid var(--border-subtle)',
                            borderRadius: 6,
                            color: copiedAddress === c.address ? 'var(--yes-color)' : 'var(--accent-bright)',
                            cursor: 'pointer',
                            fontSize: 11,
                            fontWeight: 600,
                            padding: '5px 10px',
                            minHeight: 32,
                            flexShrink: 0,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                          }}
                        >
                          {copiedAddress === c.address ? <><IconCheck size={12} /> Copied</> : <><IconCopy size={12} /> Copy</>}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* SECTION 5: RESOLUTION ENGINE */}
            {activeSection === 'resolution' && (
              <div>
                <div className="section-label" style={{ marginBottom: 8 }}>05 · Automation &amp; Safeguards</div>
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 23, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 14 }}>
                  Automated Resolution Engine
                </h2>
                <p style={{ marginBottom: 20 }}>
                  Automated monitoring agents track ecosystem and X milestones and lock markets through the dedicated Lock-Only Resolver (<code>0x46f8Fe82c99dc96494a88F9c9D4a2647FFBCa874</code>) when conditions hit. Protocol admins then review the trigger and finalize settlement on-chain.
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 22 }}>
                  {[
                    {
                      title: 'X / Social Metrics Resolver',
                      body: 'Monitors public social milestones (follower targets, official post triggers, ecosystem & post-quantum mainnet launches, profile updates) and locks eligible markets on-chain.',
                    },
                    {
                      title: 'Ecosystem State Resolver',
                      body: 'Tracks live Arc Mainnet Blockscout metrics, smart contract deployments, daily gas usage, and network activity thresholds, then locks markets on Arc Testnet.',
                    },
                    {
                      title: 'Full USDC Refunds',
                      body: 'If an event is canceled, ambiguous, or single-sided (only YES or only NO received calls), participants receive 100% of their USDC back with 0% protocol fee.',
                    },
                  ].map(card => (
                    <div key={card.title} style={{ background: 'rgba(2,11,26,0.68)', border: '1px solid var(--border-subtle)', borderRadius: 12, padding: '16px 18px' }}>
                      <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 14.5, color: 'var(--text-primary)', marginBottom: 4 }}>{card.title}</div>
                      <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>{card.body}</div>
                    </div>
                  ))}
                </div>

                <div style={{
                  background: 'rgba(54,97,132,0.1)',
                  borderLeft: '3px solid var(--accent-bright)',
                  borderTop: '1px solid var(--border-subtle)',
                  borderRight: '1px solid var(--border-subtle)',
                  borderBottom: '1px solid var(--border-subtle)',
                  borderRadius: '0 10px 10px 0',
                  padding: '14px 18px',
                  fontSize: 13,
                  color: 'var(--text-secondary)',
                }}>
                  <strong style={{ color: 'var(--text-primary)', display: 'block', marginBottom: 4 }}>Least-Privilege Enforcement</strong>
                  The automated resolver can strictly lock markets once a trigger fires — it cannot declare winners, unlock markets, or touch pool funds.
                </div>
              </div>
            )}

            {/* SECTION 6: FAQ */}
            {activeSection === 'faq' && (
              <div>
                <div className="section-label" style={{ marginBottom: 8 }}>06 · Support</div>
                <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 23, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 18 }}>
                  Frequently Asked Questions
                </h2>

                <div style={{ borderTop: '1px solid var(--border-subtle)' }}>
                  {FAQS.map((item, idx) => {
                    const isOpen = openFaq === idx
                    return (
                      <div key={item.q} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <button
                          type="button"
                          onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                          aria-expanded={isOpen}
                          style={{
                            width: '100%',
                            background: 'transparent',
                            border: 'none',
                            padding: '16px 4px',
                            minHeight: 52,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 16,
                            textAlign: 'left',
                            color: 'var(--text-primary)',
                            fontFamily: 'var(--font-display)',
                            fontSize: 15,
                            fontWeight: 600,
                          }}
                        >
                          <span>{item.q}</span>
                          <span className="font-mono" style={{ fontSize: 16, color: 'var(--accent-bright)', flexShrink: 0 }}>
                            {isOpen ? '−' : '+'}
                          </span>
                        </button>
                        {isOpen && (
                          <div style={{ padding: '0 4px 16px', fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                            {item.a}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

          </article>
        </div>
      </main>

      <Footer />
    </div>
  )
}
