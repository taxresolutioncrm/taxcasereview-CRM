// RomyLabs-only post-call pipeline: recording ingest, transcription, AI analysis,
// customer/lead association, bounded retries. Internal endpoint: callable only with
// the service-role secret (from call-recorded, romylabs-phone-state, or Supabase Cron).
// Other tenants keep using call-recorded -> call-ai-summary exactly as before.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { MIN_PROCESSABLE_SECONDS, audioUrlFor, cleanSegments, failureOutcome, parseAnalysis, shouldStoreRecording } from './policy.ts'

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void }

const TENANT = 'a0000000-0000-0000-0000-000000000001'
const SOURCE_TENANT = '61a89aef-0e7e-4ea2-b222-44ab2024655a' // existing provider credential source
const MAIN_NUMBER10 = '5614206999'
const BUCKET = 'voicemails'
const MAX_DIRECT_UPLOAD_BYTES = 24 * 1024 * 1024
const STT_MODEL = Deno.env.get('GROQ_STT_MODEL') || 'whisper-large-v3'
const LLM_MODEL = Deno.env.get('GROQ_ANALYSIS_MODEL') || 'llama-3.3-70b-versatile'

const URL_ = Deno.env.get('SUPABASE_URL')!
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const db = createClient(URL_, SERVICE)
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const safeEqual = (a: string, b: string) => {
  if (!a || !b || a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}
const last10 = (v: unknown) => String(v || '').replace(/\D/g, '').slice(-10)
const cleanSid = (v: string) => v.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 100)
const nowIso = () => new Date().toISOString()
const errText = (e: unknown) => String((e as any)?.message || e || 'unknown error').slice(0, 500)

async function providerCreds() {
  let { data } = await db.from('settings').select('sw_space_url,sw_project_id,sw_api_token').eq('tenant_id', TENANT).limit(1).maybeSingle()
  if (!data?.sw_project_id || !data?.sw_api_token) {
    const f = await db.from('settings').select('sw_space_url,sw_project_id,sw_api_token').eq('tenant_id', SOURCE_TENANT).limit(1).maybeSingle()
    data = f.data || data
  }
  return data || null
}
const basic = (c: any) => 'Basic ' + btoa(`${c.sw_project_id}:${c.sw_api_token}`)
const providerHostOk = (u: URL) => u.protocol === 'https:' && (u.hostname === 'signalwire.com' || u.hostname.endsWith('.signalwire.com'))

async function setProcessing(callSid: string, patch: Record<string, unknown>) {
  const { error } = await db.from('romylabs_call_processing').update({ ...patch, updated_at: nowIso() }).eq('tenant_id', TENANT).eq('call_sid', callSid)
  if (error) console.error('[romylabs-call-process] state update failed', callSid, error.message)
}

async function detectDirection(callSid: string, from: string, to: string) {
  const inc = await db.from('incoming_calls').select('from_number').eq('tenant_id', TENANT).eq('callsid', callSid).limit(1).maybeSingle()
  if (inc.data) return { direction: 'inbound', external: last10(inc.data.from_number) || last10(from) }
  const out = await db.from('outbound_calls').select('destination_number').eq('tenant_id', TENANT).eq('provider_call_sid', callSid).limit(1).maybeSingle()
  if (out.data) return { direction: 'outbound', external: last10(out.data.destination_number) }
  const f = last10(from), t = last10(to)
  if (t === MAIN_NUMBER10) return { direction: 'inbound', external: f }
  if (f === MAIN_NUMBER10) return { direction: 'outbound', external: t }
  return { direction: null as string | null, external: f && f !== MAIN_NUMBER10 ? f : t }
}

// ---------------------------------------------------------------- ingest
async function downloadProviderAudio(rawUrl: string) {
  const u = new URL(rawUrl)
  if (!providerHostOk(u)) throw new Error('Recording URL is not a SignalWire https URL')
  const creds = await providerCreds()
  const headers: Record<string, string> = {}
  if (creds?.sw_project_id && creds?.sw_api_token) headers.Authorization = basic(creds)
  const res = await fetch(audioUrlFor(rawUrl), { headers, redirect: 'follow' })
  if (!res.ok) throw new Error(`Provider media returned HTTP ${res.status}`)
  const bytes = await res.arrayBuffer()
  if (bytes.byteLength < 200) throw new Error('Provider media was empty')
  return bytes
}

async function ingest(p: {
  call_sid: string; recording_url: string; duration_seconds: number | null; recording_sid?: string | null
  from_number?: string; to_number?: string; source?: string
}) {
  const callSid = cleanSid(p.call_sid)
  if (!callSid) return { ok: false, status: 400, error: 'call_sid required' }
  let url: URL
  try { url = new URL(p.recording_url) } catch { return { ok: false, status: 400, error: 'invalid recording_url' } }
  if (!providerHostOk(url)) return { ok: false, status: 400, error: 'recording_url must be a SignalWire https URL' }

  const duration = Number.isFinite(p.duration_seconds as number) ? Math.round(p.duration_seconds as number) : null
  const recSid = p.recording_sid ? String(p.recording_sid).slice(0, 80) : null
  const { direction, external } = await detectDirection(callSid, p.from_number || '', p.to_number || '')

  const existing = await db.from('call_recordings')
    .select('id,provider_recording_sid,duration_seconds,stored_privately,recording_url')
    .eq('tenant_id', TENANT).eq('call_sid', callSid).limit(1).maybeSingle()
  if (existing.error) throw existing.error
  const cur = existing.data as any

  // Never let a short or partial recording supersede a longer, complete one.
  const decision = shouldStoreRecording(cur, { duration, recSid })
  if (!decision.store) return { ok: true, ignored: true, reason: decision.reason }

  const path = `${TENANT}/call-recordings/${callSid}.mp3`
  let stored = false, storeError: string | null = null
  try {
    const bytes = await downloadProviderAudio(p.recording_url)
    const up = await db.storage.from(BUCKET).upload(path, bytes, { contentType: 'audio/mpeg', upsert: true })
    if (up.error) throw up.error
    stored = true
  } catch (e) {
    storeError = errText(e)
    console.error('[romylabs-call-process] private storage failed', callSid, storeError)
  }

  const row = {
    call_sid: callSid, tenant_id: TENANT, from_number: p.from_number || null, to_number: p.to_number || null,
    recording_url: stored ? `storage://${BUCKET}/${path}` : p.recording_url,
    storage_path: stored ? path : null, stored_privately: stored, last_error: storeError,
    duration_seconds: duration, provider_recording_sid: recSid, direction, updated_at: nowIso(),
  }
  if (cur) {
    const upd = await db.from('call_recordings').update(row).eq('id', cur.id)
    if (upd.error) throw upd.error
  } else {
    const ins = await db.from('call_recordings').insert({ ...row, created_at: nowIso() })
    if (ins.error) {
      if (ins.error.code === '23505') return { ok: true, ignored: true, reason: 'concurrent duplicate' }
      throw ins.error
    }
  }

  // Durable processing state. A longer replacement recording restarts processing.
  const state: Record<string, unknown> = {
    tenant_id: TENANT, call_sid: callSid, status: stored ? 'recording_available' : 'retry_scheduled',
    attempts: 0, next_attempt_at: stored ? nowIso() : new Date(Date.now() + 2 * 60000).toISOString(),
    locked_until: null, last_error: storeError, recording_duration_seconds: duration,
    transcript: null, segments: null, summary: null, key_points: null, action_items: null,
    follow_up_email: null, sentiment: null, language: null, completed_at: null,
    direction, external_number: external || null, updated_at: nowIso(),
  }
  const up = await db.from('romylabs_call_processing').upsert(state, { onConflict: 'tenant_id,call_sid' })
  if (up.error) throw up.error
  if (stored) {
    const task = processCall(callSid)
    try { EdgeRuntime.waitUntil(task) } catch { void task }
  }
  return { ok: true, stored, replaced: !!cur }
}

// Re-host a recording that is still only an external provider URL.
async function rehost(callSid: string) {
  const { data: rec } = await db.from('call_recordings').select('id,recording_url,duration_seconds,stored_privately').eq('tenant_id', TENANT).eq('call_sid', callSid).limit(1).maybeSingle()
  if (!rec || rec.stored_privately !== false || String(rec.recording_url).startsWith('storage://')) return false
  const path = `${TENANT}/call-recordings/${callSid}.mp3`
  try {
    const bytes = await downloadProviderAudio(String(rec.recording_url))
    const up = await db.storage.from(BUCKET).upload(path, bytes, { contentType: 'audio/mpeg', upsert: true })
    if (up.error) throw up.error
    await db.from('call_recordings').update({ recording_url: `storage://${BUCKET}/${path}`, storage_path: path, stored_privately: true, last_error: null, updated_at: nowIso() }).eq('id', rec.id)
    return true
  } catch (e) {
    await db.from('call_recordings').update({ last_error: errText(e), updated_at: nowIso() }).eq('id', rec.id)
    throw e
  }
}

// ---------------------------------------------------------------- processing
async function claim(callSid: string) {
  const { data: row } = await db.from('romylabs_call_processing').select('*').eq('tenant_id', TENANT).eq('call_sid', callSid).limit(1).maybeSingle()
  if (!row) return null
  if (['completed', 'failed'].includes(row.status)) return null
  if (row.locked_until && new Date(row.locked_until).getTime() > Date.now()) return null
  if (row.attempts >= row.max_attempts) {
    await setProcessing(callSid, { status: 'failed', last_error: row.last_error || 'Retry limit reached', locked_until: null })
    return null
  }
  // Compare-and-set so concurrent workers cannot both claim the same attempt.
  const lock = new Date(Date.now() + 10 * 60000).toISOString()
  const upd = await db.from('romylabs_call_processing')
    .update({ attempts: row.attempts + 1, locked_until: lock, updated_at: nowIso() })
    .eq('tenant_id', TENANT).eq('call_sid', callSid).eq('attempts', row.attempts).eq('status', row.status).select('*').maybeSingle()
  return upd.data || null
}

async function failOrRetry(row: any, message: string, retryable = true) {
  const o = failureOutcome(Number(row.attempts), Number(row.max_attempts), retryable, Date.now())
  await setProcessing(row.call_sid, { status: o.status, last_error: message, locked_until: null, next_attempt_at: o.next_attempt_at })
  return { status: o.status, error: message }
}

async function loadAudio(callSid: string) {
  const { data: rec } = await db.from('call_recordings').select('recording_url,storage_path,stored_privately,duration_seconds').eq('tenant_id', TENANT).eq('call_sid', callSid).limit(1).maybeSingle()
  if (!rec) throw new Error('Recording row not found')
  let path = rec.storage_path as string | null
  if (!path && String(rec.recording_url).startsWith(`storage://${BUCKET}/`)) path = String(rec.recording_url).slice(`storage://${BUCKET}/`.length)
  if (!path) {
    if (!(await rehost(callSid))) throw new Error('Recording is not in private storage')
    path = `${TENANT}/call-recordings/${callSid}.mp3`
  }
  const signed = await db.storage.from(BUCKET).createSignedUrl(path, 3600)
  if (signed.error || !signed.data?.signedUrl) throw new Error('Could not sign private recording URL')
  const res = await fetch(signed.data.signedUrl)
  if (!res.ok) throw new Error(`Private storage returned HTTP ${res.status}`)
  const bytes = await res.arrayBuffer()
  if (bytes.byteLength < 200) throw new Error('Stored recording is empty')
  return { bytes, signedUrl: signed.data.signedUrl, duration: rec.duration_seconds as number | null }
}

async function transcribe(audio: { bytes: ArrayBuffer; signedUrl: string }) {
  const key = Deno.env.get('GROQ_API_KEY')
  if (!key) throw new Error('GROQ_API_KEY is not configured')
  const form = new FormData()
  form.append('model', STT_MODEL)
  form.append('response_format', 'verbose_json')
  form.append('timestamp_granularities[]', 'segment')
  form.append('temperature', '0')
  // No "language" field: automatic detection keeps English and Spanish calls in their spoken language.
  if (audio.bytes.byteLength > MAX_DIRECT_UPLOAD_BYTES) form.append('url', audio.signedUrl)
  else form.append('file', new Blob([audio.bytes], { type: 'audio/mpeg' }), 'recording.mp3')
  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form })
  if (!res.ok) throw new Error(`Transcription provider returned HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const out = await res.json()
  const text = String(out?.text || '').trim()
  const segments = cleanSegments(out?.segments)
  return { text, segments, language: out?.language ? String(out.language) : null }
}

const ANALYSIS_INSTRUCTIONS = `You analyze a transcript of a business phone call for RomyLabs, a software company. Reply with ONE JSON object only.
Strict rules: use only facts stated in the transcript. Never invent names, prices, commitments, deadlines, documents or next steps. If something was not discussed use null or an empty array. Write every field in the language the call was spoken in.
JSON keys: overview (string), reason_for_call (string|null), customer_concerns (string[]), services_discussed (string[]), customer_requirements (string[]), decisions (string[]), pricing_discussed (string[]), commitments (string[] each naming who committed), outstanding_information (string[]), next_steps (string[]), sentiment (Positive|Neutral|Concerned|Frustrated|Unclear), key_points (string[]), action_items (array of {task:string, owner:"RomyLabs"|"Customer"|"Unspecified", deadline:string|null (only if a date/time was stated, in the speaker's words), kind:"follow_up"|"deliverable"|"document_request"|"callback"|"question"}), follow_up_email ({subject:string, greeting:string, body:string, closing:string}|null).
The follow_up_email is a professional draft from RomyLabs to the customer: recap, agreed next steps, any requested information, commitments with deadlines only if actually stated. Do not claim anything was sent.`

async function analyze(transcript: string) {
  const key = Deno.env.get('GROQ_API_KEY')
  if (!key) throw new Error('GROQ_API_KEY is not configured')
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: LLM_MODEL, temperature: 0.1, max_tokens: 2500, response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: ANALYSIS_INSTRUCTIONS }, { role: 'user', content: `Transcript:\n${transcript.slice(0, 60000)}` }],
    }),
  })
  if (!res.ok) throw new Error(`Analysis provider returned HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const data = await res.json()
  return parseAnalysis(String(data?.choices?.[0]?.message?.content || ''))
}

// RomyLabs customers/leads live in `prospects`. Ambiguous matches are never auto-selected.
async function associate(row: any) {
  if (row.match_source === 'manual') return {}
  const ext = row.external_number
  if (!ext || ext.length !== 10) return { match_type: null, match_id: null, match_name: null, match_candidates: null }
  const { data, error } = await db.from('prospects').select('id,firm_name,contact_name,contact_phone').not('contact_phone', 'is', null)
  if (error) { console.error('[romylabs-call-process] association lookup failed', error.message); return {} }
  const hits = (data || []).filter((r: any) => last10(r.contact_phone) === ext)
  if (hits.length === 1) {
    const h = hits[0] as any
    return { match_type: 'prospect', match_id: String(h.id), match_name: h.firm_name || h.contact_name || null, match_candidates: null, match_source: 'phone' }
  }
  if (hits.length > 1) {
    return { match_type: null, match_id: null, match_name: null, match_source: 'ambiguous',
      match_candidates: hits.slice(0, 10).map((h: any) => ({ id: String(h.id), name: h.firm_name || h.contact_name || 'Unnamed' })) }
  }
  return { match_type: null, match_id: null, match_name: null, match_candidates: null, match_source: 'none' }
}

async function mirrorLegacySummary(row: any, rec: any) {
  // Keeps the existing Recordings tab and delete_recording flow working with RomyLabs results.
  const base = {
    tenant_id: TENANT, call_sid: row.call_sid, from_number: rec?.from_number || null, to_number: rec?.to_number || null,
    duration_seconds: rec?.duration_seconds ?? null, recording_url: rec?.recording_url || null, transcript: row.transcript,
    summary: row.summary?.overview || '', key_points: row.key_points || [], action_items: (row.action_items || []).map((a: any) => a.task),
    sentiment: row.sentiment || 'Unknown', next_steps: (row.summary?.next_steps || []).join('; '),
  }
  const ex = await db.from('call_ai_summaries').select('id').eq('tenant_id', TENANT).eq('call_sid', row.call_sid).limit(1).maybeSingle()
  const res = ex.data
    ? await db.from('call_ai_summaries').update(base).eq('id', ex.data.id)
    : await db.from('call_ai_summaries').insert({ ...base, created_at: nowIso() })
  if (res.error) console.error('[romylabs-call-process] legacy summary mirror failed', res.error.message)
}

async function processCall(callSid: string) {
  const row = await claim(callSid)
  if (!row) return { skipped: true }
  try {
    const { data: rec } = await db.from('call_recordings').select('from_number,to_number,recording_url,duration_seconds').eq('tenant_id', TENANT).eq('call_sid', callSid).limit(1).maybeSingle()
    if (rec && rec.duration_seconds !== null && Number(rec.duration_seconds) < MIN_PROCESSABLE_SECONDS) {
      return await failOrRetry(row, `Recording is only ${rec.duration_seconds}s long, too short to transcribe`, false)
    }
    let transcript = row.transcript as string | null, segments = row.segments, language = row.language as string | null
    if (!transcript) {
      await setProcessing(callSid, { status: 'transcribing', stage: 'transcription' })
      const audio = await loadAudio(callSid)
      const t = await transcribe(audio)
      if (!t.text) return await failOrRetry(row, 'No speech was detected in the recording', false)
      transcript = t.text; segments = t.segments; language = t.language
      await setProcessing(callSid, { transcript, segments, language, speakers_supported: false })
    }
    await setProcessing(callSid, { status: 'analyzing', stage: 'analysis' })
    const words = transcript.split(/\s+/).filter(Boolean).length
    let result: any
    if (words < 15) {
      result = { summary: { overview: 'Too little conversation was captured to summarize.', reason_for_call: null, customer_concerns: [], services_discussed: [], customer_requirements: [], decisions: [], pricing_discussed: [], commitments: [], outstanding_information: [], next_steps: [] }, key_points: [], action_items: [], sentiment: 'Unclear', follow_up_email: null }
    } else result = await analyze(transcript)
    const match = await associate(row)
    const done = { ...row, transcript, ...result }
    await setProcessing(callSid, { status: 'completed', stage: null, summary: result.summary, key_points: result.key_points, action_items: result.action_items, follow_up_email: result.follow_up_email, sentiment: result.sentiment, last_error: null, locked_until: null, next_attempt_at: null, completed_at: nowIso(), ...match })
    await mirrorLegacySummary(done, rec)
    return { status: 'completed' }
  } catch (e) {
    console.error('[romylabs-call-process] processing failed', callSid, errText(e))
    return await failOrRetry(row, errText(e))
  }
}

// ---------------------------------------------------------------- sweep + reconcile
async function reconcileProviderRecordings() {
  const creds = await providerCreds()
  if (!creds?.sw_space_url || !creds?.sw_project_id || !creds?.sw_api_token) return { skipped: 'credentials unavailable' }
  const host = String(creds.sw_space_url).replace(/^https?:\/\//, '').replace(/\/$/, '')
  if (!/^[a-z0-9.-]+\.signalwire\.com$/i.test(host)) return { skipped: 'invalid provider host' }
  const since = new Date(Date.now() - 3 * 86400000).toISOString()
  const { data: calls } = await db.from('incoming_calls').select('callsid,from_number,status,created_at').eq('tenant_id', TENANT).gte('created_at', since).in('status', ['answered', 'completed'])
  const sids = new Set((calls || []).map((c: any) => String(c.callsid)))
  if (!sids.size) return { checked: 0 }
  const have = await db.from('call_recordings').select('call_sid,duration_seconds').eq('tenant_id', TENANT).in('call_sid', [...sids])
  // Calls with no recording, or only a very short one, are rechecked against provider history; the ingest
  // policy replaces a short recording only when the provider holds a longer one.
  const haveSet = new Set((have.data || []).filter((r: any) => r.duration_seconds === null || Number(r.duration_seconds) >= 30).map((r: any) => String(r.call_sid)))
  const missing = [...sids].filter(s => !haveSet.has(s))
  let recovered = 0, unmatched = 0
  // Answered calls whose recording never arrived are reported as failed instead of staying "pending" forever.
  const hasRow = new Set((have.data || []).map((r: any) => String(r.call_sid)))
  const overdue = (calls || []).filter((c: any) => missing.includes(String(c.callsid)) && !hasRow.has(String(c.callsid)) && Date.now() - new Date(c.created_at).getTime() > 25 * 60000)
  for (const c of overdue.slice(0, 20)) {
    const ex = await db.from('romylabs_call_processing').select('status').eq('tenant_id', TENANT).eq('call_sid', String((c as any).callsid)).maybeSingle()
    if (!ex.data) await db.from('romylabs_call_processing').insert({ tenant_id: TENANT, call_sid: String((c as any).callsid), status: 'failed', last_error: 'No recording was received from the provider for this call', direction: 'inbound', external_number: last10((c as any).from_number) })
  }
  for (const sid of missing.slice(0, 10)) {
    const res = await fetch(`https://${host}/api/laml/2010-04-01/Accounts/${creds.sw_project_id}/Calls/${encodeURIComponent(sid)}/Recordings.json`, { headers: { Authorization: basic(creds) } })
    if (!res.ok) { unmatched++; continue }
    const list = (await res.json())?.recordings || []
    const best = [...list].sort((a: any, b: any) => Number(b.duration || 0) - Number(a.duration || 0))[0]
    if (!best?.sid) { unmatched++; continue }
    const mediaUrl = `https://${host}${String(best.uri || '').replace(/\.json$/, '')}`
    const r = await ingest({ call_sid: sid, recording_url: mediaUrl, duration_seconds: Number(best.duration) || null, recording_sid: best.sid, source: 'reconcile' })
    if (r.ok) recovered++
  }
  return { checked: missing.length, recovered, unmatched }
}

async function sweep() {
  const out: Record<string, unknown> = {}
  try { out.reconcile = await reconcileProviderRecordings() } catch (e) { out.reconcile = { error: errText(e) } }
  const { data: stuck } = await db.from('call_recordings').select('call_sid').eq('tenant_id', TENANT).eq('stored_privately', false).limit(10)
  for (const r of stuck || []) { try { await rehost(String((r as any).call_sid)) } catch { /* retried next sweep */ } }
  const nowStr = nowIso()
  const { data: due } = await db.from('romylabs_call_processing').select('call_sid,status')
    .eq('tenant_id', TENANT).in('status', ['recording_available', 'retry_scheduled', 'transcribing', 'analyzing'])
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${nowStr}`).or(`locked_until.is.null,locked_until.lte.${nowStr}`).limit(5)
  const results = []
  for (const r of due || []) results.push({ call_sid: (r as any).call_sid, ...(await processCall(String((r as any).call_sid))) })
  out.processed = results
  return out
}

serve(async req => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const body = await req.json().catch(() => ({}))
  const action = String(body?.action || '')
  const internal = safeEqual(req.headers.get('x-internal-call-secret') || '', SERVICE)
  // Supabase Cron authenticates with the platform's existing cron token (same as hub-proxy) and may only run the sweep.
  let cronOk = false
  const cronToken = req.headers.get('x-internal-cron-token') || ''
  if (!internal && cronToken && action === 'sweep') {
    const { data } = await db.rpc('verify_internal_cron_token', { provided: cronToken })
    cronOk = data === true
  }
  if (!internal && !cronOk) return json({ error: 'Unauthorized' }, 401)
  try {
    if (action === 'ingest') {
      const r = await ingest({
        call_sid: String(body.call_sid || ''), recording_url: String(body.recording_url || ''),
        duration_seconds: Number.isFinite(Number(body.duration_seconds)) && body.duration_seconds !== null && body.duration_seconds !== '' ? Number(body.duration_seconds) : null,
        recording_sid: body.recording_sid || null, from_number: body.from_number, to_number: body.to_number, source: body.source,
      })
      return json(r, r.ok ? 200 : (r as any).status || 400)
    }
    if (action === 'process') return json(await processCall(cleanSid(String(body.call_sid || ''))))
    if (action === 'retry') {
      const callSid = cleanSid(String(body.call_sid || ''))
      const { data: row } = await db.from('romylabs_call_processing').select('status').eq('tenant_id', TENANT).eq('call_sid', callSid).maybeSingle()
      if (!row) return json({ error: 'No processing record' }, 404)
      if (row.status === 'completed' && !body.force) return json({ error: 'Already completed' }, 409)
      await setProcessing(callSid, { status: 'recording_available', attempts: 0, locked_until: null, next_attempt_at: nowIso(), last_error: null, ...(body.force ? { transcript: null, segments: null } : {}) })
      const task = processCall(callSid)
      try { EdgeRuntime.waitUntil(task) } catch { void task }
      return json({ ok: true, queued: true })
    }
    if (action === 'mark_failed') {
      const callSid = cleanSid(String(body.call_sid || ''))
      if (!callSid) return json({ error: 'call_sid required' }, 400)
      const { data: row } = await db.from('romylabs_call_processing').select('status').eq('tenant_id', TENANT).eq('call_sid', callSid).maybeSingle()
      if (row && ['completed', 'recording_available', 'transcribing', 'analyzing'].includes(row.status)) return json({ ok: true, kept: row.status })
      const { error } = await db.from('romylabs_call_processing').upsert({ tenant_id: TENANT, call_sid: callSid, status: 'failed', last_error: String(body.error || 'Recording failed').slice(0, 300), updated_at: nowIso() }, { onConflict: 'tenant_id,call_sid' })
      return error ? json({ error: error.message }, 500) : json({ ok: true })
    }
    if (action === 'sweep') return json({ ok: true, ...(await sweep()) })
    return json({ error: 'Unsupported action' }, 400)
  } catch (e) {
    console.error('[romylabs-call-process]', e)
    return json({ error: errText(e) }, 500)
  }
})
