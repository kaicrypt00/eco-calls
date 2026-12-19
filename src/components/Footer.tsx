import { Link } from 'react-router-dom'
import EcoLogo from './EcoLogo'
import { IconExternalLink } from './Icons'
import { EXPLORER_URL } from '../config'
import { BETTING_POOL_ADDRESS } from '../constants'

export default function Footer() {
  return (
    <footer
      style={{
        borderTop: '1px solid var(--border-subtle)',
        background: 'rgba(1, 10, 26, 0.94)',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
        position: 'relative',
        zIndex: 10,
        width: '100%',
        flexShrink: 0,
        marginTop: 'auto',
      }}
    >
      {/* Primary Single-Row Protocol Bar */}
      <div
        className="footer-main-row"
        style={{
          maxWidth: 1200,
          margin: '0 auto',
          padding: '22px 24px 18px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 16,
        }}
      >
        {/* Brand */}
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <EcoLogo variant="full" size={24} />
        </div>

        {/* Concise Essential Links */}
        <nav
          aria-label="Footer navigation"
          style={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '6px 18px',
          }}
        >
          <Link to="/docs" className="footer-nav-link" style={{ fontSize: 12.5, color: 'var(--text-secondary)', fontWeight: 500, padding: '6px 0' }}>
            Docs
          </Link>
          <a
            href={BETTING_POOL_ADDRESS ? `${EXPLORER_URL}/address/${BETTING_POOL_ADDRESS}` : EXPLORER_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="footer-nav-link"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12.5, color: 'var(--text-secondary)', fontWeight: 500, padding: '6px 0' }}
          >
            Contract <IconExternalLink size={11} />
          </a>
          <a
            href={EXPLORER_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="footer-nav-link"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12.5, color: 'var(--text-secondary)', fontWeight: 500, padding: '6px 0' }}
          >
            Explorer <IconExternalLink size={11} />
          </a>
          <a
            href="https://community.arc.io/home"
            target="_blank"
            rel="noopener noreferrer"
            className="footer-nav-link"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12.5, color: 'var(--text-secondary)', fontWeight: 500, padding: '6px 0' }}
          >
            Community <IconExternalLink size={11} />
          </a>
          <span aria-hidden="true" style={{ width: 1, height: 12, background: 'var(--border-default)' }} />
          <Link to="/terms" className="footer-nav-link" style={{ fontSize: 12.5, color: 'var(--text-tertiary)', padding: '6px 0' }}>
            Terms
          </Link>
          <Link to="/privacy" className="footer-nav-link" style={{ fontSize: 12.5, color: 'var(--text-tertiary)', padding: '6px 0' }}>
            Privacy
          </Link>
          <Link to="/risk" className="footer-nav-link" style={{ fontSize: 12.5, color: 'var(--text-tertiary)', padding: '6px 0' }}>
            Risk
          </Link>
        </nav>
      </div>

      {/* Bottom Legal Hairline */}
      <div
        className="footer-bottom-row"
        style={{
          borderTop: '1px solid rgba(54, 97, 132, 0.16)',
          padding: '12px 24px 16px',
          maxWidth: 1200,
          margin: '0 auto',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '8px 16px',
          fontSize: 11.5,
          color: 'var(--text-tertiary)',
        }}
      >
        <span>© {new Date().getFullYear()} Eco Calls Protocol · Built on Arc</span>
        <span style={{ lineHeight: 1.45 }}>
          Prediction markets carry risk of capital loss. Software interface only — not financial advice.
        </span>
      </div>
    </footer>
  )
}
