import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'

// Private multi-recipient SMS: one composed message, one separate provider message per recipient.
// This is not a group thread; recipients never see each other. All sending, opt-out and duplicate
// protection is enforced server-side in romylabs-sms; this component only collects and displays.
const MAX_RECIPIENTS = 50
const FINAL = new Set(['delivered', 'failed', 'undelivered', 'opted_out'])
const STATUS = {
  pending: ['Pending', '#94a3b8'], queued: ['Queued', '#94a3b8'], accepted: ['Accepted by provider', '#38bdf8'], sent: ['Sent', '#60a5fa'],
  delivered: ['Delivered', '#22c55e'], failed: ['Failed', '#ef4444'], undelivered: ['Undelivered', '#f97316'], opted_out: ['Opted out', '#a855f7'],
}
const box = { background: '#0d0c1a', color: '#e2e8f0', border: '1px solid rgba(99,102,241,.28)', borderRadius: 8, padding: '9px 11px', fontSize: 13, boxSizing: 'border-box', width: '100%' }
const btn = { border: '1px solid #46516f', background: '#15172a', color: '#e2e8f0', borderRadius: 8, padding: '8px 12px', fontSize: 12, cursor: 'pointer' }
const primary = { ...btn, background: '#4f46e5', borderColor: '#6366f1', color: '#fff', fontWeight: 800 }

export function normalizeUsPhone(value) {
  const d = String(value || '').replace(/\D/g, '')
  const n = d.length === 11 && d.startsWith('1') ? d.slice(1) : d
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(n) ? n : null
}
export function parseRecipients(text) {
  const valid = [], invalid = []
  for (const token of String(text || '').split(/[\n,;]+/).map(t => t.trim()).filter(Boolean)) {
    const n = normalizeUsPhone(token)
    if (n) valid.push(n); else invalid.push(token)
  }
  return { valid, invalid }
}
const pretty = p10 => `(${p10.slice(0, 3)}) ${p10.slice(3, 6)}-${p10.slice(6)}`
const newKey = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2) + Date.now().toString(36)).padEnd(16, '0')

function Chip({ status }) {
  const [text, color] = STATUS[status] || [status, '#94a3b8']
  return <span style={{ fontSize: 10, fontWeight: 800, padding: '3px 8px', borderRadius: 99, border: `1px solid ${color}`, color, whiteSpace: 'nowrap' }}>{text}</span>
}

export default function RomyLabsBulkSms({ onClose, onSent }) {
  const [recipients, setRecipients] = useState([]) // {phone10, name, record_type, record_id}
  const [paste, setPaste] = useState('')
  const [invalid, setInvalid] = useState([])
  const [body, setBody] = useState('')
  const [contacts, setContacts] = useState([])
  const [contactQ, setContactQ] = useState('')
  const [stage, setStage] = useState('compose') // compose | confirm | sending | results
  const [batch, setBatch] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const keyRef = useRef(newKey())
  const sentAt = useRef(0)

  useEffect(() => {
    let alive = true
    supabase.functions.invoke('romylabs-sms', { body: { action: 'contacts' } }).then(({ data }) => { if (alive && data?.ok) setContacts(data.contacts || []) })
    return () => { alive = false }
  }, [])
  // A different message or recipient list is a different send: new idempotency key.
  useEffect(() => { keyRef.current = newKey() }, [body, recipients])

  const have = useMemo(() => new Set(recipients.map(r => r.phone10)), [recipients])
  function addPasted() {
    const { valid, invalid: bad } = parseRecipients(paste)
    const next = [...recipients]
    for (const p of valid) if (!next.some(r => r.phone10 === p)) next.push({ phone10: p, name: '', record_type: null, record_id: null })
    if (next.length > MAX_RECIPIENTS) { setError(`A batch is limited to ${MAX_RECIPIENTS} recipients.`); return }
    setError(''); setRecipients(next); setInvalid(bad); setPaste('')
  }
  function addContact(c) {
    const p = normalizeUsPhone(c.phone)
    if (!p || have.has(p) || c.opted_out) return
    if (recipients.length >= MAX_RECIPIENTS) { setError(`A batch is limited to ${MAX_RECIPIENTS} recipients.`); return }
    setError(''); setRecipients(r => [...r, { phone10: p, name: c.name, record_type: 'prospect', record_id: c.id }])
  }
  const filteredContacts = useMemo(() => {
    const q = contactQ.trim().toLowerCase(), digits = contactQ.replace(/\D/g, '')
    if (!q) return contacts.slice(0, 30)
    return contacts.filter(c => c.name.toLowerCase().includes(q) || c.contact.toLowerCase().includes(q) || (digits.length >= 3 && String(c.phone).replace(/\D/g, '').includes(digits))).slice(0, 30)
  }, [contacts, contactQ])

  const segments = body.length <= 160 ? (body ? 1 : 0) : Math.ceil(body.length / 153)
  const canReview = recipients.length > 0 && body.trim().length > 0 && body.length <= 1600 && invalid.length === 0

  const refresh = useCallback(async (id) => {
    const { data } = await supabase.functions.invoke('romylabs-sms', { body: { action: 'batch_status', batch_id: id } })
    if (data?.ok) setBatch(data.batch)
  }, [])
  // Poll provider-reported progress for ten minutes; delivered is shown only when SignalWire reports it.
  useEffect(() => {
    if (stage !== 'results' || !batch?.id) return
    const pending = (batch.recipients || []).some(r => !FINAL.has(r.status))
    if (!pending || Date.now() - sentAt.current > 10 * 60000) return
    const t = setInterval(() => { if (document.visibilityState !== 'hidden') void refresh(batch.id) }, 8000)
    return () => clearInterval(t)
  }, [stage, batch, refresh])

  async function send() {
    if (busy) return
    setBusy(true); setError(''); setStage('sending')
    const { data, error: e } = await supabase.functions.invoke('romylabs-sms', {
      body: { action: 'send_batch', idempotency_key: keyRef.current, body: body.trim(), recipients: recipients.map(r => ({ phone: '+1' + r.phone10, name: r.name, record_type: r.record_type, record_id: r.record_id })) },
    })
    setBusy(false)
    if (e || !data?.ok) {
      let detail = data?.error
      try { if (!detail && e?.context instanceof Response) detail = (await e.context.clone().json())?.error } catch { /* keep generic */ }
      setError(detail || e?.message || 'The batch could not be sent'); setStage('confirm'); return
    }
    sentAt.current = Date.now(); setBatch(data.batch); setStage('results'); onSent?.()
  }
  async function retryFailed() {
    if (busy || !batch) return
    setBusy(true); setError('')
    const { data, error: e } = await supabase.functions.invoke('romylabs-sms', { body: { action: 'retry_batch', batch_id: batch.id } })
    setBusy(false)
    if (e || !data?.ok) { setError(data?.error || e?.message || 'Retry failed'); return }
    sentAt.current = Date.now(); setBatch(data.batch); onSent?.()
  }
  function reset() { setRecipients([]); setBody(''); setBatch(null); setStage('compose'); setError(''); setInvalid([]) }

  const failedCount = (batch?.recipients || []).filter(r => ['failed', 'undelivered'].includes(r.status)).length
  return <section aria-label="Send one message to multiple recipients" style={{ padding: 14, borderBottom: '1px solid rgba(99,102,241,.2)', background: 'rgba(79,70,229,.05)' }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
      <strong style={{ color: '#fff', fontSize: 14, marginRight: 'auto' }}>Send to multiple recipients</strong>
      <button style={btn} onClick={onClose}>Close</button>
    </div>
    <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 10 }}>Each recipient gets their own private text; they cannot see each other. Replies appear in separate conversations. Anyone who replied STOP is skipped automatically.</div>
    {error && <div role="alert" style={{ color: '#fca5a5', fontSize: 12, marginBottom: 8 }}>{error}</div>}

    {(stage === 'compose' || stage === 'confirm' || stage === 'sending') && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', gap: 12 }}>
      <div style={{ minWidth: 0 }}>
        <label style={{ fontSize: 11, color: '#94a3b8', fontWeight: 800 }}>Recipients ({recipients.length}/{MAX_RECIPIENTS})</label>
        <textarea value={paste} onChange={e => setPaste(e.target.value)} rows={3} disabled={stage !== 'compose'} aria-label="Paste phone numbers"
          placeholder="Paste or type numbers separated by commas, semicolons or new lines" style={{ ...box, marginTop: 4 }} />
        <button style={{ ...btn, marginTop: 6 }} disabled={stage !== 'compose' || !paste.trim()} onClick={addPasted}>Add numbers</button>
        {invalid.length > 0 && <div role="alert" style={{ fontSize: 12, color: '#fbbf24', marginTop: 6 }}>Not valid US numbers (remove or fix before sending): {invalid.join(', ')}
          <button style={{ ...btn, marginLeft: 6, padding: '2px 8px' }} onClick={() => setInvalid([])}>Dismiss</button></div>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          {recipients.map(r => <span key={r.phone10} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: '1px solid #46516f', borderRadius: 99, padding: '3px 4px 3px 10px', fontSize: 12, color: '#e2e8f0' }}>
            {r.name ? `${r.name} · ` : ''}{pretty(r.phone10)}
            <button aria-label={`Remove ${pretty(r.phone10)}`} disabled={stage !== 'compose'} onClick={() => setRecipients(x => x.filter(y => y.phone10 !== r.phone10))}
              style={{ border: 0, background: '#2a2f45', color: '#fff', borderRadius: 99, width: 20, height: 20, cursor: 'pointer' }}>✕</button></span>)}
        </div>
      </div>
      <div style={{ minWidth: 0 }}>
        <label style={{ fontSize: 11, color: '#94a3b8', fontWeight: 800 }}>Customers and leads</label>
        <input value={contactQ} onChange={e => setContactQ(e.target.value)} placeholder="Search name, firm or phone" aria-label="Search customers and leads" style={{ ...box, marginTop: 4 }} />
        <div style={{ maxHeight: 170, overflowY: 'auto', marginTop: 6, border: '1px solid #2b3552', borderRadius: 8 }}>
          {filteredContacts.length === 0 ? <div style={{ padding: 10, fontSize: 12, color: '#64748b' }}>No matching contacts with a phone number.</div> : filteredContacts.map(c => {
            const p = normalizeUsPhone(c.phone), added = p && have.has(p)
            return <button key={c.id} onClick={() => addContact(c)} disabled={stage !== 'compose' || added || c.opted_out}
              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', background: 'transparent', border: 0, borderBottom: '1px solid #1e2640', color: '#e2e8f0', cursor: added || c.opted_out ? 'default' : 'pointer', opacity: added || c.opted_out ? 0.55 : 1 }}>
              <strong style={{ fontSize: 12 }}>{c.name}</strong> <span style={{ fontSize: 11, color: '#94a3b8' }}>{c.contact} {c.phone}</span>
              {c.opted_out && <span style={{ fontSize: 10, color: '#c084fc', marginLeft: 6 }}>Opted out</span>}{added && <span style={{ fontSize: 10, color: '#86efac', marginLeft: 6 }}>Added</span>}
            </button>
          })}
        </div>
      </div>
      <div style={{ gridColumn: '1 / -1' }}>
        <textarea value={body} onChange={e => setBody(e.target.value)} rows={4} disabled={stage !== 'compose'} aria-label="Message" placeholder="Write one message to send to every recipient" style={box} />
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
          <span style={{ fontSize: 11, color: body.length > 1600 ? '#fca5a5' : '#94a3b8', marginRight: 'auto' }}>{body.length}/1600 characters · about {segments} text segment{segments === 1 ? '' : 's'} each (estimate)</span>
          {stage === 'compose' && <button style={primary} disabled={!canReview} onClick={() => setStage('confirm')}>Review and send</button>}
        </div>
      </div>
      {(stage === 'confirm' || stage === 'sending') && <div role="alertdialog" aria-label="Confirm multi-recipient send" style={{ gridColumn: '1 / -1', border: '1px solid #6366f1', borderRadius: 10, padding: 12, background: '#15172a' }}>
        <div style={{ fontSize: 13, color: '#fff', marginBottom: 6 }}>Send this message to <strong>{recipients.length}</strong> recipient{recipients.length === 1 ? '' : 's'}, each as a separate private text?</div>
        <div style={{ fontSize: 12, color: '#cbd5e1', whiteSpace: 'pre-wrap', border: '1px solid #2b3552', borderRadius: 8, padding: 8, marginBottom: 8, maxHeight: 120, overflowY: 'auto' }}>{body}</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button style={primary} disabled={busy} onClick={send}>{busy ? 'Sending…' : `Send to ${recipients.length}`}</button>
          <button style={btn} disabled={busy} onClick={() => setStage('compose')}>Edit</button>
        </div>
      </div>}
    </div>}

    {stage === 'results' && batch && <div>
      <div style={{ fontSize: 12, color: '#cbd5e1', marginBottom: 8 }}>Results per recipient. “Accepted by provider” means SignalWire took the message; “Delivered” appears only when the carrier confirms it.</div>
      <div style={{ border: '1px solid #2b3552', borderRadius: 8, overflow: 'hidden' }}>
        {batch.recipients.map(r => <div key={r.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '8px 10px', borderBottom: '1px solid #1e2640' }}>
          <span style={{ flex: '1 1 160px', fontSize: 13, color: '#e2e8f0', overflowWrap: 'anywhere' }}>{r.display_name ? `${r.display_name} · ` : ''}{pretty(String(r.phone).replace(/\D/g, '').slice(-10))}</span>
          <Chip status={r.status} />
          {r.error && <span style={{ flex: '1 1 100%', fontSize: 11, color: '#fca5a5' }}>{r.error}</span>}
        </div>)}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
        {failedCount > 0 && <button style={primary} disabled={busy} onClick={retryFailed}>{busy ? 'Retrying…' : `Retry ${failedCount} failed`}</button>}
        <button style={btn} onClick={() => refresh(batch.id)}>Refresh status</button>
        <button style={btn} onClick={reset}>New batch</button>
      </div>
      {failedCount > 0 && <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 6 }}>Retry only resends to recipients that failed. Anyone already accepted or delivered is never texted again.</div>}
    </div>}
  </section>
}
