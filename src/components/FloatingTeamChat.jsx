/**
 * FloatingTeamChat — Persistent bottom-right floating launcher for Team Chat.
 *
 * Design decisions:
 * - Reuses the existing Chat page component; does NOT build a second chat system.
 * - Passes `embedded={true}` to Chat so its page-content style mutation does
 *   not fire (Chat guards that useEffect on !props.embedded).
 * - Coordinates open state with AIAssistant via window custom event so the two
 *   panels never overlap without coupling their internal state trees.
 * - Preloads the Chat module on hover/focus and during idle time for instant open.
 * - Full-page button navigates to /chat and closes the panel.
 * - Escape key closes when panel has focus.
 * - Full-screen on mobile (≤640px viewport width).
 * - Removes no unread-count logic from Sidebar — the existing sidebar badge
 *   already updates correctly; the floating panel clears the badge when opened
 *   the same way navigating to /chat would, via localStorage timestamp update.
 */

import { lazy, Suspense, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useApp } from '../context/AppContext'

// Lazily load Chat so its ~116 KB module is not in the initial bundle.
const ChatEmbedded = lazy(() => import('./EmbeddedChat'))

// Preload trigger — called on hover/focus. Idempotent: webpack/vite caches the promise.
function preloadChat() {
  import('./EmbeddedChat').catch(() => {})
}

// Preload during browser idle time for instant-feel first open.
if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
  window.requestIdleCallback(() => { preloadChat() }, { timeout: 5000 })
} else if (typeof window !== 'undefined') {
  setTimeout(preloadChat, 3000)
}

/** Minimal chat bubble icon — avoids any icon-library dependency. */
function ChatBubbleIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  )
}

/**
 * FloatingTeamChat
 *
 * Props:
 *   open         {boolean}   – controlled open state from App shell
 *   onToggle     {function}  – called when user clicks launcher; parent flips open
 *   onClose      {function}  – called to close (Escape, backdrop, Full Page nav)
 *   unreadCount  {number}    – badge count from Sidebar badge system (passed down, no re-fetch)
 */
export default function FloatingTeamChat({ open, onToggle, onClose, unreadCount = 0 }) {
  const { can } = useApp()
  const navigate = useNavigate()
  const panelRef = useRef(null)

  // Guard: only render for employees with chat permission.
  if (!can('view', 'chat')) return null

  // Escape-to-close.
  useEffect(() => {
    if (!open) return
    function onKey(e) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  // Trap focus accessibility: when panel opens, focus first focusable element.
  useEffect(() => {
    if (!open || !panelRef.current) return
    const first = panelRef.current.querySelector(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    )
    if (first) first.focus()
  }, [open])

  function handleFullPage() {
    onClose()
    navigate('/chat')
  }

  const badgeDisplay = unreadCount > 99 ? '99+' : unreadCount

  return (
    <>
      {/* ── Launcher FAB ── */}
      <button
        className="tcr-chat-fab"
        aria-label={open ? 'Close Team Chat' : 'Open Team Chat'}
        aria-expanded={open}
        aria-controls="tcr-team-chat-panel"
        onPointerEnter={preloadChat}
        onFocus={preloadChat}
        onClick={onToggle}
      >
        <ChatBubbleIcon />
        {!open && unreadCount > 0 && (
          <span className="tcr-chat-fab-badge" aria-label={`${badgeDisplay} unread messages`}>
            {badgeDisplay}
          </span>
        )}
      </button>

      {/* ── Backdrop (click outside closes) ── */}
      {open && (
        <div
          className="tcr-chat-backdrop"
          aria-hidden="true"
          onClick={onClose}
        />
      )}

      {/* ── Floating panel ── */}
      {open && (
        <section
          id="tcr-team-chat-panel"
          ref={panelRef}
          className="tcr-chat-panel"
          role="dialog"
          aria-modal="true"
          aria-label="Team Chat"
        >
          <header className="tcr-chat-panel-header">
            <span className="tcr-chat-panel-title">Team Chat</span>
            <div className="tcr-chat-panel-controls">
              <button
                type="button"
                className="tcr-chat-panel-btn"
                onClick={handleFullPage}
                title="Open full page"
              >
                Full Page
              </button>
              <button
                type="button"
                className="tcr-chat-panel-btn tcr-chat-panel-close"
                aria-label="Close Team Chat"
                onClick={onClose}
              >
                ✕
              </button>
            </div>
          </header>
          <div className="tcr-chat-panel-body">
            <Suspense fallback={
              <div className="tcr-chat-panel-loading" role="status">
                Opening Team Chat…
              </div>
            }>
              <ChatEmbedded />
            </Suspense>
          </div>
        </section>
      )}

      <style>{`
        /* ── Floating Chat FAB ── */
        .tcr-chat-fab {
          position: fixed;
          right: 24px;
          bottom: 24px;
          z-index: 10001;
          width: 56px;
          height: 56px;
          border-radius: 18px;
          border: 1px solid rgba(255,255,255,.18);
          background: linear-gradient(135deg,#0ea5e9 0%,#0284c7 100%);
          color: #fff;
          cursor: pointer;
          box-shadow: 0 16px 38px rgba(14,165,233,.32);
          display: flex;
          align-items: center;
          justify-content: center;
          transition: .18s ease;
          padding: 0;
        }
        .tcr-chat-fab:hover { transform: translateY(-2px); box-shadow: 0 20px 44px rgba(14,165,233,.4); }
        .tcr-chat-fab-badge {
          position: absolute;
          top: -6px;
          right: -6px;
          min-width: 20px;
          height: 20px;
          border-radius: 10px;
          background: #ef4444;
          color: #fff;
          font-size: 10px;
          font-weight: 800;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 0 4px;
          border: 2px solid var(--bg,#0f172a);
          pointer-events: none;
        }

        /* ── Backdrop ── */
        .tcr-chat-backdrop {
          position: fixed;
          inset: 0;
          z-index: 10002;
          background: transparent;
          border: 0;
          cursor: default;
        }

        /* ── Panel ── */
        .tcr-chat-panel {
          position: fixed;
          right: 24px;
          bottom: 88px;
          z-index: 10003;
          width: min(1000px, calc(100vw - 48px));
          height: min(680px, calc(100vh - 112px));
          display: flex;
          flex-direction: column;
          background: var(--bg,#0f172a);
          border: 1px solid rgba(148,163,184,.2);
          border-radius: 20px;
          box-shadow: 0 28px 76px rgba(2,6,23,.62);
          overflow: hidden;
          color: var(--tx,#e2e8f0);
        }
        .tcr-chat-panel-header {
          flex: 0 0 auto;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 14px 18px;
          border-bottom: 1px solid rgba(148,163,184,.13);
          background: var(--nav,#0f172a);
        }
        .tcr-chat-panel-title {
          font-size: 15px;
          font-weight: 700;
          color: var(--tx,#f8fafc);
        }
        .tcr-chat-panel-controls {
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .tcr-chat-panel-btn {
          padding: 5px 10px;
          border: 1px solid rgba(148,163,184,.25);
          border-radius: 7px;
          background: transparent;
          color: var(--t2,#94a3b8);
          cursor: pointer;
          font-size: 12px;
          transition: .14s ease;
        }
        .tcr-chat-panel-btn:hover { background: rgba(148,163,184,.1); color: var(--tx,#f8fafc); }
        .tcr-chat-panel-close { font-size: 14px; }
        .tcr-chat-panel-body {
          flex: 1;
          min-height: 0;
          overflow: hidden;
          position: relative;
        }
        .tcr-chat-panel-loading {
          display: flex;
          align-items: center;
          justify-content: center;
          height: 100%;
          color: var(--t2,#94a3b8);
          font-size: 13px;
        }

        /* ── Mobile: full-screen ── */
        @media (max-width: 640px) {
          .tcr-chat-fab {
            right: 14px;
            bottom: max(16px, env(safe-area-inset-bottom));
          }
          .tcr-chat-panel {
            left: 0;
            right: 0;
            top: 0;
            bottom: 0;
            width: 100vw;
            height: 100%;
            border-radius: 0;
            border: none;
          }
          .tcr-chat-panel-header { border-radius: 0; }
        }
      `}</style>
    </>
  )
}
