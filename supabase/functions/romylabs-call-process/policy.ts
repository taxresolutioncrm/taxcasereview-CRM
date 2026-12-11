// Pure decision logic for the RomyLabs call pipeline (no Deno or network access) so it can be
// regression-tested in Node. index.ts imports everything here.
export const BACKOFF_MINUTES = [2, 10, 30]
export const SENTIMENTS = ['Positive', 'Neutral', 'Concerned', 'Frustrated', 'Unclear']
export const MIN_PROCESSABLE_SECONDS = 5

// SignalWire compatibility recording URLs need ".mp3"; Relay "/download" URLs must not get it.
export function audioUrlFor(raw: string) {
  if (/\.(mp3|wav)$/i.test(raw) || /\/download$/i.test(raw)) return raw
  return raw + '.mp3'
}

export type ExistingRecording = { provider_recording_sid?: string | null; duration_seconds: number | null; stored_privately: boolean | null } | null

// A short or partial recording must never replace a longer, complete one. Re-hosting is only
// retried for the same recording (or an equal-length one) whose private copy is missing.
export function shouldStoreRecording(cur: ExistingRecording, incoming: { duration: number | null; recSid: string | null }) {
  if (!cur) return { store: true, reason: 'first recording' }
  const same = !!incoming.recSid && cur.provider_recording_sid === incoming.recSid
  const longer = incoming.duration !== null && (cur.duration_seconds === null || incoming.duration > Number(cur.duration_seconds))
  const retryHosting = cur.stored_privately === false && (same || incoming.duration === cur.duration_seconds)
  if (longer) return { store: true, reason: 'longer recording replaces shorter' }
  if (retryHosting) return { store: true, reason: 'retry private storage' }
  return { store: false, reason: same ? 'duplicate callback' : 'shorter or equal recording ignored' }
}

// Bounded retries with backoff. A non-retryable failure is final immediately.
export function failureOutcome(attempts: number, maxAttempts: number, retryable: boolean, nowMs: number) {
  if (!retryable || attempts >= maxAttempts) return { status: 'failed' as const, next_attempt_at: null as string | null }
  const wait = BACKOFF_MINUTES[Math.min(Math.max(attempts, 1) - 1, BACKOFF_MINUTES.length - 1)]
  return { status: 'retry_scheduled' as const, next_attempt_at: new Date(nowMs + wait * 60000).toISOString() }
}

const strArr = (v: unknown) => (Array.isArray(v) ? v.map(x => String(x ?? '').trim()).filter(Boolean).slice(0, 25) : [])

// Validates model output. Throws when the result is not usable so the caller retries instead of
// storing an empty "success".
export function parseAnalysis(raw: string) {
  let p: any
  try { p = JSON.parse(String(raw).match(/\{[\s\S]*\}/)?.[0] || '') } catch { throw new Error('Analysis returned invalid JSON') }
  const overview = String(p?.overview || '').trim()
  if (!overview) throw new Error('Analysis returned no overview')
  const items = (Array.isArray(p.action_items) ? p.action_items : []).map((a: any) => ({
    task: String(a?.task || '').trim(), owner: ['RomyLabs', 'Customer'].includes(a?.owner) ? a.owner : 'Unspecified',
    deadline: a?.deadline ? String(a.deadline).trim() : null,
    kind: ['follow_up', 'deliverable', 'document_request', 'callback', 'question'].includes(a?.kind) ? a.kind : 'follow_up',
  })).filter((a: any) => a.task).slice(0, 25)
  const em = p.follow_up_email
  const email = em && typeof em === 'object' && String(em.body || '').trim()
    ? { subject: String(em.subject || '').trim(), greeting: String(em.greeting || '').trim(), body: String(em.body).trim(), closing: String(em.closing || '').trim(), generated: true, sent: false }
    : null
  return {
    summary: {
      overview, reason_for_call: p.reason_for_call ? String(p.reason_for_call).trim() : null,
      customer_concerns: strArr(p.customer_concerns), services_discussed: strArr(p.services_discussed),
      customer_requirements: strArr(p.customer_requirements), decisions: strArr(p.decisions),
      pricing_discussed: strArr(p.pricing_discussed), commitments: strArr(p.commitments),
      outstanding_information: strArr(p.outstanding_information), next_steps: strArr(p.next_steps),
    },
    key_points: strArr(p.key_points), action_items: items,
    sentiment: SENTIMENTS.includes(p.sentiment) ? p.sentiment : 'Unclear', follow_up_email: email,
  }
}

// Transcript segments from the provider; drops anything without usable timing or text. No speakers are invented.
export function cleanSegments(raw: unknown) {
  return Array.isArray(raw)
    ? raw.map((s: any) => ({ start: Number(s?.start), end: Number(s?.end), text: String(s?.text || '').trim() }))
        .filter(s => s.text && Number.isFinite(s.start) && Number.isFinite(s.end))
    : []
}
