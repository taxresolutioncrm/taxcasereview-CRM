import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'

// Completed-call experience for the RomyLabs Admin Portal. Every read and write goes through
// romylabs-phone-state, which authorizes platform admins and scopes all data to RomyLabs.
const ACTIVE = new Set(['recording_pending', 'recording_available', 'transcribing', 'analyzing', 'retry_scheduled'])
const STATUS = {
  recording_pending: ['Recording pending', '#f59e0b'],
  recording_available: ['Recording available', '#38bdf8'],
  transcribing: ['Transcription processing', '#a78bfa'],
  analyzing: ['AI analysis processing', '#a78bfa'],
  completed: ['Completed', '#22c55e'],
  failed: ['Failed', '#ef4444'],
  retry_scheduled: ['Retry scheduled', '#f59e0b'],
  not_applicable: ['No recording (call not connected)', '#64748b'],
}
const card = { background: '#0f1425', border: '1px solid #2b3552', borderRadius: 12 }
const btn = { border: '1px solid #46516f', background: '#15172a', color: '#e2e8f0', borderRadius: 8, padding: '7px 11px', fontSize: 12, cursor: 'pointer' }
const label = { fontSize: 10, letterSpacing: 0.6, textTransform: 'uppercase', color: '#94a3b8', fontWeight: 800, margin: '0 0 6px' }

const fmtClock = sec => { const s = Math.max(0, Math.round(Number(sec) || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const fmtDuration = sec => (sec === null || sec === undefined ? '—' : `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s`)
const fmtWhen = v => { const d = new Date(v || 0); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET' }

function StatusChip({ status }) {
  const [text, color] = STATUS[status] || [status, '#94a3b8']
  return <span style={{ fontSize: 10, fontWeight: 800, padding: '3px 8px', borderRadius: 99, border: `1px solid ${color}`, color, whiteSpace: 'nowrap' }}>{text}</span>
}

function Section({ title, children }) { return <div style={{ marginBottom: 16 }}><p style={label}>{title}</p>{children}</div> }
function Bullets({ items, empty = 'Not discussed.' }) {
  return items?.length ? <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: '#e2e8f0', lineHeight: 1.55 }}>{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
    : <div style={{ fontSize: 12, color: '#64748b' }}>{empty}</div>
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true } catch {
    try { const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok } catch { return false }
  }
}

function highlight(text, q) {
  if (!q) return text
  const lower = text.toLowerCase(), needle = q.toLowerCase(), out = []
  let i = 0, at
  while ((at = lower.indexOf(needle, i)) !== -1) {
    out.push(text.slice(i, at)); out.push(<mark key={at} style={{ background: '#facc15', color: '#111' }}>{text.slice(at, at + q.length)}</mark>); i = at + q.length
  }
  out.push(text.slice(i)); return out
}

function Association({ call, onChanged }) {
  const [editing, setEditing] = useState(false)
  const [q, setQ] = useState('')
  const [results, setResults] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!editing || q.trim().length < 2) { setResults([]); return }
    let cancelled = false
    const t = setTimeout(async () => {
      const { data } = await supabase.functions.invoke('romylabs-phone-state', { body: { action: 'prospect_search', q } })
      if (!cancelled) setResults(data?.results || [])
    }, 250)
    return () => { cancelled = true; clearTimeout(t) }
  }, [q, editing])
  async function choose(id) {
    setBusy(true); setError('')
    const { data, error: e } = await supabase.functions.invoke('romylabs-phone-state', { body: { action: 'associate_call', call_sid: call.call_sid, prospect_id: id } })
    setBusy(false)
    if (e || !data?.ok) { setError(data?.error || e?.message || 'Could not update the association'); return }
    setEditing(false); setQ(''); onChanged()
  }
  const a = call.association
  return <div style={{ ...card, padding: 12 }}>
    <p style={label}>Customer / lead</p>
    {a ? <div style={{ fontSize: 13, color: '#fff', fontWeight: 700 }}>{a.name || 'Unnamed'} <span style={{ color: '#94a3b8', fontWeight: 400, fontSize: 11 }}>({a.source === 'manual' ? 'set manually' : 'matched by phone number'})</span></div>
      : call.candidates?.length ? <div style={{ fontSize: 12, color: '#fbbf24' }}>Several records share this number. Choose the correct one:</div>
      : <div style={{ fontSize: 12, color: '#94a3b8' }}>No customer or lead matched this number.</div>}
    {!a && call.candidates?.map(c => <button key={c.id} style={{ ...btn, margin: '6px 6px 0 0' }} disabled={busy} onClick={() => choose(c.id)}>{c.name}</button>)}
    <div style={{ marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      <button style={btn} onClick={() => setEditing(v => !v)}>{a ? 'Change' : 'Find customer or lead'}</button>
      {a && call.association?.source === 'manual' && <button style={btn} disabled={busy} onClick={() => choose(null)}>Remove</button>}
    </div>
    {editing && <div style={{ marginTop: 8 }}>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, firm or phone" aria-label="Search customers and leads"
        style={{ width: '100%', boxSizing: 'border-box', background: '#0b1020', border: '1px solid #46516f', color: '#fff', borderRadius: 8, padding: '8px 10px', fontSize: 13 }} />
      {results.map(r => <button key={r.id} disabled={busy} onClick={() => choose(r.id)} style={{ ...btn, display: 'block', width: '100%', textAlign: 'left', marginTop: 6 }}>
        <strong>{r.name}</strong> <span style={{ color: '#94a3b8' }}>{r.contact} {r.phone}</span></button>)}
    </div>}
    {error && <div role="alert" style={{ marginTop: 6, fontSize: 12, color: '#fca5a5' }}>{error}</div>}
  </div>
}

function Transcript({ call }) {
  const [q, setQ] = useState('')
  const [notice, setNotice] = useState('')
  const segs = call.segments || []
  const shown = useMemo(() => (q ? segs.filter(s => s.text.toLowerCase().includes(q.toLowerCase())) : segs), [segs, q])
  const plain = useMemo(() => segs.length ? segs.map(s => `[${fmtClock(s.start)}] ${s.text}`).join('\n') : (call.transcript || ''), [segs, call.transcript])
  const flash = m => { setNotice(m); setTimeout(() => setNotice(''), 2500) }
  function download() {
    const head = `RomyLabs call transcript\n${call.phone || ''} · ${fmtWhen(call.created_at)}\nLanguage: ${call.language || 'unknown'}\n\n`
    const url = URL.createObjectURL(new Blob([head + plain], { type: 'text/plain' }))
    const a = document.createElement('a'); a.href = url; a.download = `romylabs-transcript-${call.call_sid.slice(0, 12)}.txt`; a.click(); URL.revokeObjectURL(url)
  }
  if (!call.transcript) return <div style={{ fontSize: 12, color: '#64748b' }}>{call.processing_status === 'failed' ? 'No transcript was produced.' : 'Transcript not available yet.'}</div>
  return <div>
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search transcript" aria-label="Search transcript"
        style={{ flex: '1 1 160px', minWidth: 0, background: '#0b1020', border: '1px solid #46516f', color: '#fff', borderRadius: 8, padding: '7px 10px', fontSize: 13 }} />
      <button style={btn} onClick={async () => flash(await copyText(plain) ? 'Copied' : 'Copy failed')}>Copy</button>
      <button style={btn} onClick={download}>Download</button>
    </div>
    {notice && <div role="status" style={{ fontSize: 11, color: '#86efac', marginBottom: 6 }}>{notice}</div>}
    <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 6 }}>
      Language: {call.language || 'unknown'} · Speaker labels are not available (the transcription service does not identify speakers); timestamps are from the audio.
    </div>
    <div style={{ maxHeight: 320, overflowY: 'auto', background: '#0b1020', border: '1px solid #2b3552', borderRadius: 8, padding: 10, fontSize: 13, lineHeight: 1.55 }}>
      {segs.length ? (shown.length ? shown.map((s, i) => <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 4 }}>
        <span style={{ color: '#7dd3fc', fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>{fmtClock(s.start)}</span><span>{highlight(s.text, q)}</span></div>) : <span style={{ color: '#64748b' }}>No matches.</span>)
        : <div style={{ whiteSpace: 'pre-wrap' }}>{highlight(call.transcript, q)}</div>}
    </div>
  </div>
}

function EmailDraft({ call }) {
  const e = call.follow_up_email
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!e) return
    setSubject(e.subject || ''); setBody([e.greeting, e.body, e.closing].filter(Boolean).join('\n\n'))
  }, [e, call.call_sid])
  if (!e) return <div style={{ fontSize: 12, color: '#64748b' }}>{call.processing_status === 'completed' ? 'No follow-up email was drafted for this call.' : 'Draft will appear when analysis completes.'}</div>
  const to = call.association?.email || ''
  const mailto = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
  return <div>
    <input value={subject} onChange={ev => setSubject(ev.target.value)} aria-label="Email subject"
      style={{ width: '100%', boxSizing: 'border-box', background: '#0b1020', border: '1px solid #46516f', color: '#fff', borderRadius: 8, padding: '8px 10px', fontSize: 13, marginBottom: 6 }} />
    <textarea value={body} onChange={ev => setBody(ev.target.value)} aria-label="Email body" rows={10}
      style={{ width: '100%', boxSizing: 'border-box', background: '#0b1020', border: '1px solid #46516f', color: '#fff', borderRadius: 8, padding: 10, fontSize: 13, lineHeight: 1.5, resize: 'vertical' }} />
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
      <button style={btn} onClick={async () => { setNotice(await copyText(`Subject: ${subject}\n\n${body}`) ? 'Copied' : 'Copy failed'); setTimeout(() => setNotice(''), 2500) }}>Copy</button>
      <a href={mailto} style={{ ...btn, textDecoration: 'none' }}>Open in email app</a>
    </div>
    <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 6 }}>AI draft from the call. Nothing has been sent; review and edit before sending.{to ? ` Recipient on file: ${to}.` : ' No email address on file for this contact.'}</div>
    {notice && <div role="status" style={{ fontSize: 11, color: '#86efac' }}>{notice}</div>}
  </div>
}

function Detail({ sid, onClose, onDeleted, narrow }) {
  const [call, setCall] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [toast, setToast] = useState('')
  const audioRef = useRef(null)
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.functions.invoke('romylabs-phone-state', { body: { action: 'call_detail', call_sid: sid } })
    if (e || !data?.ok) { setError(data?.error || e?.message || 'Call details could not be loaded'); return }
    setError(''); setCall(data.call)
  }, [sid])
  useEffect(() => { setCall(null); setError(''); void load() }, [load])
  const active = call && ACTIVE.has(call.processing_status)
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState !== 'hidden') void load() }, active ? 6000 : 60000)
    return () => clearInterval(t)
  }, [load, active])
  const say = m => { setToast(m); setTimeout(() => setToast(''), 3500) }
  async function retry() {
    setBusy('retry')
    const { data, error: e } = await supabase.functions.invoke('romylabs-phone-state', { body: { action: 'process_retry', call_sid: sid, force: call.processing_status === 'completed' } })
    setBusy('')
    if (e || !data?.ok) say(data?.error || e?.message || 'Retry could not be queued'); else { say('Processing restarted'); void load() }
  }
  async function logItem(index) {
    setBusy('item' + index)
    const { data, error: e } = await supabase.functions.invoke('romylabs-phone-state', { body: { action: 'action_item_to_prospect', call_sid: sid, index } })
    setBusy('')
    if (e || !data?.ok) say(data?.error || e?.message || 'Could not log this action item'); else { say(data.already_logged ? 'Already logged' : 'Logged to the lead activity'); void load() }
  }
  async function remove() {
    if (!call?.recording?.id || !window.confirm('Delete this recording, transcript, summary and email draft? This cannot be undone.')) return
    setBusy('delete')
    const { data, error: e } = await supabase.functions.invoke('romylabs-phone-state', { body: { action: 'delete_recording', id: call.recording.id } })
    setBusy('')
    if (e || !data?.ok) say(data?.error || e?.message || 'Recording could not be deleted'); else onDeleted()
  }
  if (error && !call) return <div style={{ ...card, padding: 16 }}><div role="alert" style={{ color: '#fca5a5', fontSize: 13 }}>{error}</div><button style={{ ...btn, marginTop: 10 }} onClick={onClose}>Back</button></div>
  if (!call) return <div style={{ ...card, padding: 16, color: '#94a3b8', fontSize: 13 }}>Loading call…</div>
  const s = call.summary
  const canRetry = call.recording && ['failed', 'retry_scheduled', 'completed'].includes(call.processing_status)
  return <div style={{ ...card, padding: narrow ? 12 : 16, minWidth: 0 }}>
    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap', marginBottom: 12 }}>
      {narrow && <button style={btn} onClick={onClose}>← Calls</button>}
      <div style={{ flex: 1, minWidth: 180 }}>
        <div style={{ fontSize: 16, fontWeight: 900, color: '#fff', overflowWrap: 'anywhere' }}>{call.association?.name || call.phone || 'RomyLabs call'}</div>
        <div style={{ fontSize: 12, color: '#94a3b8' }}>{call.phone} · {call.direction} · {fmtWhen(call.created_at)} · {fmtDuration(call.duration_seconds)} · {call.status}</div>
      </div>
      <StatusChip status={call.processing_status} />
    </div>
    {(call.processing_status === 'retry_scheduled' || call.processing_status === 'failed') && call.processing_error &&
      <div role="status" style={{ border: '1px solid #7f3a3a', background: '#2a1215', color: '#fecaca', borderRadius: 8, padding: '8px 10px', fontSize: 12, marginBottom: 12 }}>
        {call.processing_status === 'retry_scheduled' ? `Attempt ${call.attempts} of ${call.max_attempts} did not finish; a retry is scheduled. ` : 'Processing failed. '}{call.processing_error}
      </div>}
    {toast && <div role="status" style={{ fontSize: 12, color: '#86efac', marginBottom: 8 }}>{toast}</div>}

    <Section title="Recording">
      {call.recording?.available ? <>
        <audio ref={audioRef} controls preload="metadata" src={call.recording.playback_url} style={{ width: '100%' }} />
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }}>
          <label style={{ fontSize: 12, color: '#94a3b8' }}>Speed{' '}
            <select defaultValue="1" onChange={e => { if (audioRef.current) audioRef.current.playbackRate = Number(e.target.value) }}
              style={{ background: '#15172a', color: '#e2e8f0', border: '1px solid #46516f', borderRadius: 6, padding: '4px 6px' }}>
              {['0.75', '1', '1.25', '1.5', '2'].map(v => <option key={v} value={v}>{v}×</option>)}
            </select></label>
          {call.recording.download_url && <a href={call.recording.download_url} style={{ ...btn, textDecoration: 'none' }}>Download</a>}
          {canRetry && <button style={btn} disabled={busy === 'retry'} onClick={retry}>{call.processing_status === 'completed' ? 'Re-run AI analysis' : 'Retry processing'}</button>}
          <button style={{ ...btn, borderColor: '#7f3a3a', color: '#fca5a5' }} disabled={busy === 'delete'} onClick={remove}>Delete recording</button>
        </div>
        {!call.recording.stored_privately && <div style={{ fontSize: 11, color: '#fbbf24', marginTop: 6 }}>This recording is still served from the provider; private storage will be retried automatically.</div>}
      </> : <div style={{ fontSize: 12, color: call.processing_status === 'not_applicable' ? '#64748b' : '#fbbf24' }}>
        {call.processing_status === 'not_applicable' ? 'No recording: this call never connected.' : call.recording ? 'Recording audio is unavailable right now.' : call.processing_status === 'failed' ? 'No recording is available for this call.' : 'Waiting for the recording to arrive from the phone provider.'}
      </div>}
    </Section>

    <Association call={call} onChanged={load} />
    <div style={{ height: 16 }} />

    <Section title="AI summary">
      {s ? <>
        <p style={{ margin: '0 0 10px', fontSize: 14, color: '#fff', lineHeight: 1.55 }}>{s.overview}</p>
        {call.sentiment && <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 10 }}>Customer sentiment: <strong style={{ color: '#e2e8f0' }}>{call.sentiment}</strong></div>}
        {s.reason_for_call && <div style={{ fontSize: 13, marginBottom: 10 }}><strong>Reason for the call:</strong> {s.reason_for_call}</div>}
        {[['Key points', call.key_points], ['Customer concerns', s.customer_concerns], ['Services discussed', s.services_discussed], ['Customer requirements', s.customer_requirements],
          ['Decisions', s.decisions], ['Pricing discussed', s.pricing_discussed], ['Commitments', s.commitments], ['Outstanding information', s.outstanding_information], ['Next steps', s.next_steps]]
          .map(([t, items]) => <div key={t} style={{ marginBottom: 10 }}><div style={{ fontSize: 12, fontWeight: 800, color: '#cbd5e1', marginBottom: 3 }}>{t}</div><Bullets items={items} /></div>)}
      </> : <div style={{ fontSize: 12, color: '#64748b' }}>{call.processing_status === 'failed' ? 'No summary was produced.' : 'Summary will appear when processing completes.'}</div>}
    </Section>

    <Section title="Action items">
      {call.action_items?.length ? call.action_items.map((a, i) => <div key={i} style={{ border: '1px solid #2b3552', borderRadius: 8, padding: '8px 10px', marginBottom: 6 }}>
        <div style={{ fontSize: 13, color: '#fff' }}>{a.task}</div>
        <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>Owner: {a.owner}{a.deadline ? ` · Deadline stated: ${a.deadline}` : ' · No deadline stated'}</div>
        <button style={{ ...btn, marginTop: 6 }} disabled={!call.association || !!a.logged_at || busy === 'item' + i} onClick={() => logItem(i)}>
          {a.logged_at ? 'Logged to lead' : call.association ? 'Log to lead activity' : 'Associate a lead first'}</button>
      </div>) : <div style={{ fontSize: 12, color: '#64748b' }}>{s ? 'No action items were discussed.' : 'Not available yet.'}</div>}
    </Section>

    <Section title="Transcript"><Transcript call={call} /></Section>
    <Section title="Follow-up email draft"><EmailDraft call={call} /></Section>
  </div>
}

export default function RomyLabsCallDetails() {
  const [calls, setCalls] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState('')
  const [filter, setFilter] = useState('all')
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 900)
  const running = useRef(false)

  useEffect(() => {
    const on = () => setNarrow(window.innerWidth < 900)
    window.addEventListener('resize', on); return () => window.removeEventListener('resize', on)
  }, [])
  const load = useCallback(async () => {
    if (running.current) return
    running.current = true
    const { data, error: e } = await supabase.functions.invoke('romylabs-phone-state', { body: { action: 'call_list' } })
    running.current = false
    if (e || !data?.ok) setError(data?.error || e?.message || 'Calls could not be loaded'); else { setError(''); setCalls(data.calls || []) }
    setLoading(false)
  }, [])
  const anyActive = calls.some(c => ACTIVE.has(c.processing_status))
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState !== 'hidden') void load() }, anyActive ? 8000 : 45000)
    return () => clearInterval(t)
  }, [load, anyActive])

  const shown = calls.filter(c => filter === 'all' ? true : filter === 'recorded' ? c.has_recording : filter === 'attention' ? ['failed', 'retry_scheduled'].includes(c.processing_status) : true)
  const list = <div style={{ ...card, overflow: 'hidden', minWidth: 0 }}>
    <div style={{ padding: '12px 14px', borderBottom: '1px solid #2b3552', display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      <strong style={{ color: '#fff', fontSize: 14, marginRight: 'auto' }}>Calls</strong>
      {[['all', 'All'], ['recorded', 'Recorded'], ['attention', 'Needs attention']].map(([k, t]) => <button key={k} onClick={() => setFilter(k)} aria-pressed={filter === k}
        style={{ ...btn, padding: '4px 9px', background: filter === k ? '#2a2f66' : '#15172a' }}>{t}</button>)}
    </div>
    {error && <div role="alert" style={{ padding: 12, fontSize: 12, color: '#fca5a5' }}>{error}</div>}
    {loading ? <div style={{ padding: 20, color: '#94a3b8', fontSize: 13 }}>Loading calls…</div>
      : !shown.length ? <div style={{ padding: 24, textAlign: 'center', color: '#64748b', fontSize: 12 }}>No calls to show.</div>
      : <div style={{ maxHeight: narrow ? 'none' : 'calc(100vh - 220px)', overflowY: 'auto' }}>
        {shown.map(c => <button key={c.key} onClick={() => c.call_sid && setSelected(c.call_sid)} disabled={!c.call_sid}
          style={{ display: 'block', width: '100%', textAlign: 'left', padding: '11px 14px', background: selected === c.call_sid ? '#1b2250' : 'transparent', border: 0, borderBottom: '1px solid #1e2640', color: '#e2e8f0', cursor: c.call_sid ? 'pointer' : 'default' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
            <strong style={{ fontSize: 13, overflowWrap: 'anywhere' }}>{c.match_name || c.phone || 'Unknown'}</strong>
            <StatusChip status={c.processing_status} />
          </div>
          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>{c.direction} · {c.phone} · {fmtWhen(c.created_at)}{c.duration_seconds != null ? ` · ${fmtDuration(c.duration_seconds)}` : ''}</div>
          {c.overview && <div style={{ fontSize: 12, color: '#cbd5e1', marginTop: 4, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{c.overview}</div>}
        </button>)}
      </div>}
  </div>
  const detail = selected ? <Detail key={selected} sid={selected} narrow={narrow} onClose={() => setSelected('')} onDeleted={() => { setSelected(''); void load() }} />
    : <div style={{ ...card, padding: 24, color: '#64748b', fontSize: 13 }}>Select a call to see its recording, transcript, summary, action items and follow-up email. Status updates automatically.</div>
  if (narrow) return selected ? detail : list
  return <div style={{ display: 'grid', gridTemplateColumns: 'minmax(300px,380px) minmax(0,1fr)', gap: 14, alignItems: 'start' }}>{list}{detail}</div>
}
