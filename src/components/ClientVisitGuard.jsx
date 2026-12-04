/**
 * ClientVisitGuard
 *
 * Mounts inside the Clients detail view (while `detail` is set).
 * When the office has the visit-documentation feature enabled:
 *   1. Calls `client_visit_begin(clientId)` on mount to open a visit record.
 *   2. Uses React Router v7 `useBlocker` to intercept ANY navigation away
 *      from /clients/:id — sidebar clicks, Back button, browser back, etc.
 *   3. On intercept, calls `client_visit_pending()` to check if documentation
 *      is still required.
 *   4. If pending → shows a modal requiring a checkbox acknowledgment.
 *   5. "Confirm & Exit" calls `client_visit_acknowledge(visitId)` then
 *      proceeds navigation.
 *   6. "Return to Account" dismisses the modal and stays on the page.
 *
 * This component renders nothing visible under normal conditions.
 * All modal/overlay UI is rendered via a React portal so it sits above
 * the detail-view stack without touching any shared layout component.
 */
import { useEffect, useRef, useState, useCallback } from 'react'
import { useBlocker } from 'react-router-dom'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'

export default function ClientVisitGuard({ clientId, tenantId }) {
  const visitIdRef = useRef(null)
  const featureEnabledRef = useRef(null) // null = unknown, true/false = resolved
  const [blockerState, setBlockerState] = useState(null) // null | {proceed, reset}
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  // ── 1. Check feature flag and begin visit on mount ────────────────────────
  useEffect(() => {
    if (!clientId || !tenantId) return
    let cancelled = false

    async function beginVisit() {
      try {
        // Check if the feature is enabled for this office
        const { data: enabled, error: featureErr } = await supabase.rpc('client_visit_required')
        if (featureErr || !enabled) {
          featureEnabledRef.current = false
          return
        }
        featureEnabledRef.current = true

        // Open a visit record for this client
        // client_visit_begin(text) — the text param is the client identifier.
        // Param name must match what the DB function declares (verify in sandbox).
        const { data: visitId, error: beginErr } = await supabase.rpc('client_visit_begin', {
          p_client_id: String(clientId),
        })
        if (!beginErr && visitId && !cancelled) {
          visitIdRef.current = visitId
        }
      } catch (_) {
        // Non-fatal — if begin fails, guard still runs (pending check is the
        // authoritative gate anyway).
      }
    }

    beginVisit()
    return () => { cancelled = true }
  }, [clientId, tenantId])

  // ── 2. Navigation blocker (React Router v7) ───────────────────────────────
  // useBlocker receives a function; return true to block navigation.
  // We block when the feature is enabled, then confirm async in the modal.
  const blocker = useBlocker(
    useCallback(() => {
      // If feature flag not yet resolved or confirmed disabled, never block
      return featureEnabledRef.current === true
    }, [])
  )

  // When router signals a blocked transition, check if documentation is pending
  useEffect(() => {
    if (blocker.state !== 'blocked') {
      setBlockerState(null)
      return
    }

    async function checkPending() {
      try {
        const { data: pending, error } = await supabase.rpc('client_visit_pending')
        if (error) throw error
        if (Array.isArray(pending) && !pending.some(v => String(v.id) === String(visitIdRef.current))) {
          // No documentation needed — let navigation proceed immediately
          blocker.proceed()
          return
        }
        // Documentation required — capture the transition so the modal can
        // proceed or reset it
        setBlockerState({ proceed: blocker.proceed, reset: blocker.reset })
        setChecked(false)
        setErrorMsg('')
      } catch (_) {
        blocker.reset()
        setErrorMsg('Could not verify account documentation. Please retry.')
      }
    }

    checkPending()
  }, [blocker.state]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── 3. Confirm handler ────────────────────────────────────────────────────
  const handleConfirm = useCallback(async () => {
    if (!checked || !blockerState) return
    setBusy(true)
    setErrorMsg('')
    try {
      if (!visitIdRef.current) {
        setErrorMsg('Visit could not be verified. Return to the account and retry.')
        setBusy(false)
        return
      }
      if (visitIdRef.current) {
        const { error } = await supabase.rpc('client_visit_acknowledge', {
          p_visit: visitIdRef.current,
        })
        if (error) {
          setErrorMsg('Could not record acknowledgment: ' + error.message)
          setBusy(false)
          return
        }
      }
      blockerState.proceed()
    } catch (e) {
      setErrorMsg('Unexpected error: ' + e.message)
      setBusy(false)
    }
  }, [checked, blockerState])

  // ── 4. Dismiss handler ────────────────────────────────────────────────────
  const handleReturn = useCallback(() => {
    if (blockerState) blockerState.reset()
    setBlockerState(null)
    setChecked(false)
    setErrorMsg('')
  }, [blockerState])

  // ── 5. Modal — only rendered when blocker fired and pending ───────────────
  if (!blockerState) return null

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cvg-title"
      style={{
        position: 'fixed', inset: 0, zIndex: 9999,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'rgba(0,0,0,0.55)',
      }}
    >
      <div style={{
        background: 'var(--bg, #fff)',
        borderRadius: 12,
        padding: '28px 28px 24px',
        maxWidth: 440,
        width: '90vw',
        boxShadow: '0 8px 40px rgba(0,0,0,0.22)',
      }}>
        {/* Icon + title */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <span style={{ fontSize: 24 }}>📋</span>
          <h2 id="cvg-title" style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--t1,#111)' }}>
            Account Documentation Required
          </h2>
        </div>

        {/* Body */}
        <p style={{ margin: '0 0 20px', fontSize: 14, color: 'var(--t2,#444)', lineHeight: 1.5 }}>
          Before leaving this account, please confirm that all relevant activity
          has been documented. This protects your compliance record.
        </p>

        {/* Checkbox */}
        <label style={{
          display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer',
          marginBottom: 20, fontSize: 14, fontWeight: 600, color: 'var(--t1,#111)',
          lineHeight: 1.4,
        }}>
          <input
            type="checkbox"
            checked={checked}
            onChange={e => setChecked(e.target.checked)}
            style={{ marginTop: 2, width: 16, height: 16, flexShrink: 0, cursor: 'pointer' }}
          />
          I verify that I have documented all activity for this account visit.
        </label>

        {/* Error */}
        {errorMsg && (
          <p style={{ margin: '0 0 14px', fontSize: 13, color: '#dc2626', fontWeight: 600 }}>
            {errorMsg}
          </p>
        )}

        {/* Actions */}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button
            className="btn"
            style={{ padding: '9px 18px', fontSize: 13, fontWeight: 600 }}
            onClick={handleReturn}
            disabled={busy}
          >
            ← Return to Account
          </button>
          <button
            className="btn pri"
            style={{
              padding: '9px 18px', fontSize: 13, fontWeight: 700,
              opacity: checked && !busy ? 1 : 0.45,
              cursor: checked && !busy ? 'pointer' : 'not-allowed',
            }}
            onClick={handleConfirm}
            disabled={!checked || busy}
          >
            {busy ? 'Saving…' : 'Confirm & Exit'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
