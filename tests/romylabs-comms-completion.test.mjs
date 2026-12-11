// RomyLabs communications completion: behavior tests for the pure pipeline logic and source
// contracts for every security / tenant / duplicate-prevention requirement in the release.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { build, transformSync } from 'esbuild'

const read = p => readFileSync(p, 'utf8')
let passed = 0
const test = (name, fn) => { try { fn(); passed++ } catch (e) { console.error('FAIL:', name); throw e } }

// ---------------------------------------------------------------- pipeline policy (executed)
const policySrc = transformSync(read('supabase/functions/romylabs-call-process/policy.ts'), { loader: 'ts', format: 'esm' }).code
const policy = await import('data:text/javascript;base64,' + Buffer.from(policySrc).toString('base64'))

test('audio URL: compat recordings get .mp3, relay /download and .mp3 URLs untouched', () => {
  assert.equal(policy.audioUrlFor('https://x.signalwire.com/api/laml/2010-04-01/Accounts/a/Recordings/RE1'), 'https://x.signalwire.com/api/laml/2010-04-01/Accounts/a/Recordings/RE1.mp3')
  assert.equal(policy.audioUrlFor('https://x.signalwire.com/api/v1/recordings/u/download'), 'https://x.signalwire.com/api/v1/recordings/u/download')
  assert.equal(policy.audioUrlFor('https://x.signalwire.com/r/RE1.mp3'), 'https://x.signalwire.com/r/RE1.mp3')
})
test('a 2-second recording never supersedes a full recording, a full one replaces a 2-second one', () => {
  const short = { provider_recording_sid: 'RE_short', duration_seconds: 2, stored_privately: true }
  const full = { provider_recording_sid: 'RE_full', duration_seconds: 184, stored_privately: true }
  assert.equal(policy.shouldStoreRecording(null, { duration: 2, recSid: 'RE_short' }).store, true)
  assert.equal(policy.shouldStoreRecording(short, { duration: 184, recSid: 'RE_full' }).store, true)
  assert.equal(policy.shouldStoreRecording(full, { duration: 2, recSid: 'RE_short' }).store, false)
  assert.equal(policy.shouldStoreRecording(full, { duration: 184, recSid: 'RE_full' }).store, false, 'duplicate callback')
  assert.equal(policy.shouldStoreRecording(full, { duration: null, recSid: 'RE_x' }).store, false, 'unknown duration cannot replace')
  assert.equal(policy.shouldStoreRecording({ ...short, duration_seconds: null }, { duration: 30, recSid: 'RE_y' }).store, true)
})
test('failed private storage is retried for the same recording only', () => {
  const unhosted = { provider_recording_sid: 'RE1', duration_seconds: 60, stored_privately: false }
  assert.equal(policy.shouldStoreRecording(unhosted, { duration: 60, recSid: 'RE1' }).store, true)
  assert.equal(policy.shouldStoreRecording(unhosted, { duration: 10, recSid: 'RE2' }).store, false)
})
test('retries are bounded with backoff; non-retryable failures are final', () => {
  const now = Date.UTC(2026, 11, 10, 12, 0, 0)
  const at = (a, m, r = true) => policy.failureOutcome(a, m, r, now)
  assert.equal(at(1, 4).status, 'retry_scheduled'); assert.equal(at(1, 4).next_attempt_at, new Date(now + 2 * 60000).toISOString())
  assert.equal(at(2, 4).next_attempt_at, new Date(now + 10 * 60000).toISOString())
  assert.equal(at(3, 4).next_attempt_at, new Date(now + 30 * 60000).toISOString())
  assert.deepEqual(at(4, 4), { status: 'failed', next_attempt_at: null })
  assert.equal(at(1, 4, false).status, 'failed')
})
test('analysis: unusable model output throws instead of storing an empty success', () => {
  assert.throws(() => policy.parseAnalysis('not json'), /invalid JSON/)
  assert.throws(() => policy.parseAnalysis('{"overview":"  "}'), /no overview/)
  assert.throws(() => policy.parseAnalysis(''), /invalid JSON/)
})
test('analysis: only stated facts are kept; nothing is invented', () => {
  const r = policy.parseAnalysis('Here you go: ' + JSON.stringify({
    overview: 'Customer asked about onboarding.', sentiment: 'Delighted',
    action_items: [{ task: 'Send onboarding checklist', owner: 'RomyLabs', deadline: 'Friday' }, { task: '', owner: 'Customer' }, { task: 'Call back', owner: 'Someone' }],
    follow_up_email: { subject: 'Next steps', body: '' }, key_points: ['a', '', null],
  }))
  assert.equal(r.sentiment, 'Unclear', 'unknown sentiment is not guessed')
  assert.equal(r.action_items.length, 2, 'empty task dropped')
  assert.equal(r.action_items[0].deadline, 'Friday'); assert.equal(r.action_items[1].deadline, null, 'no deadline invented')
  assert.equal(r.action_items[1].owner, 'Unspecified')
  assert.equal(r.follow_up_email, null, 'email without a body is not fabricated')
  assert.deepEqual(r.key_points, ['a'])
  const withEmail = policy.parseAnalysis(JSON.stringify({ overview: 'x', follow_up_email: { subject: 'S', greeting: 'Hi', body: 'B', closing: 'Thanks' } }))
  assert.equal(withEmail.follow_up_email.sent, false, 'AI email is never marked sent')
})
test('transcript segments keep provider timing and never gain speaker labels', () => {
  const segs = policy.cleanSegments([{ start: 0, end: 2.5, text: ' Hola ', speaker: 'agent' }, { start: 'x', end: 1, text: 'bad' }, { start: 3, end: 4, text: '' }])
  assert.deepEqual(segs, [{ start: 0, end: 2.5, text: 'Hola' }])
})

// ---------------------------------------------------------------- multi-recipient parsing (executed)
const stub = { name: 'stub', setup(b) { b.onResolve({ filter: /^(react|.*lib\/supabase)$/ }, a => ({ path: a.path, namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export default {}; export const supabase={}; export const useState=()=>[];export const useEffect=()=>{};export const useMemo=()=>{};export const useRef=()=>({});export const useCallback=()=>{};', loader: 'js' })) } }
const out = await build({ entryPoints: ['src/components/admin/RomyLabsBulkSms.jsx'], bundle: true, format: 'esm', write: false, loader: { '.jsx': 'jsx' }, plugins: [stub], jsx: 'transform', logLevel: 'silent' })
const bulk = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'))
test('recipient parsing: commas, semicolons, new lines, formats, +1 prefix', () => {
  const { valid, invalid } = bulk.parseRecipients('(561) 555-0142, 561-555-0143;\n+1 561 555 0144\n15615550145 ; 123 ; abc,')
  assert.deepEqual(valid, ['5615550142', '5615550143', '5615550144', '5615550145'])
  assert.deepEqual(invalid, ['123', 'abc'])
})
test('recipient parsing: NANP rules (area and exchange cannot start with 0 or 1)', () => {
  assert.equal(bulk.normalizeUsPhone('561-155-0142'), null); assert.equal(bulk.normalizeUsPhone('061-555-0142'), null)
  assert.equal(bulk.normalizeUsPhone('1-561-555-0142'), '5615550142'); assert.equal(bulk.normalizeUsPhone(''), null)
})

// ---------------------------------------------------------------- source contracts
const rec = read('supabase/functions/call-recorded/index.ts')
const proc = read('supabase/functions/romylabs-call-process/index.ts')
const state = read('supabase/functions/romylabs-phone-state/index.ts')
const sms = read('supabase/functions/romylabs-sms/index.ts')
const smsStatus = read('supabase/functions/romylabs-sms-status/index.ts')
const inbound = read('supabase/functions/receive-sms/index.ts')
const mig = read('supabase/migrations/romylabs_comms_completion_20261210.sql')
const ack = read('supabase/migrations/romylabs_missed_call_acks.sql')
const portal = read('src/pages/AdminPortal.jsx')
const details = read('src/components/admin/RomyLabsCallDetails.jsx')
const bulkSrc = read('src/components/admin/RomyLabsBulkSms.jsx')
const cfg = read('supabase/config.toml')
const ROMY = "a0000000-0000-0000-0000-000000000001"

test('shared functions other tenants depend on are byte-identical to production base 9681fd7', () => {
  for (const f of ['supabase/functions/send-sms/index.ts', 'supabase/functions/call-ai-summary/index.ts', 'supabase/functions/start-outbound-call/index.ts', 'supabase/functions/receive-call/index.ts']) {
    execFileSync('git', ['diff', '--quiet', '9681fd7', '--', f]) // throws (exit 1) when changed
  }
})
test('call-recorded: signature check and tenant resolution preserved; other tenants keep the original path', () => {
  assert.ok(rec.includes('verifySW(swSecret,req.url,pm,sig)') && rec.includes("return new Response('Unauthorized',{status:403})"))
  assert.ok(rec.includes('tenant unresolved') && rec.includes("if(!tenantId){"))
  assert.ok(rec.includes('/functions/v1/call-ai-summary') && rec.includes("bucket=isRomyLabs?'voicemails':'documents'"), 'legacy non-RomyLabs pipeline intact')
  assert.ok(rec.includes("if(String(tenantId)===ROMY){") && rec.includes('romylabs-call-process'), 'RomyLabs delegates to its own pipeline')
  assert.ok(rec.includes("console.error('[call-recorded] romylabs ingest failed',rr.status);return new Response('error',{status:500})"), 'failed ingest returns 500 so the provider retries the callback')
})
test('relay (direct outbound) recording callback is authenticated by an HMAC bound to tenant, call and outbound id', () => {
  assert.ok(rec.includes('tenant!==ROMY') && rec.includes('hexHmac(secret,`${tenant}|${callsid}|${out}`)'))
  assert.ok(state.includes('`${TENANT}|${callId}|${id}`') && state.includes('status_url:statusUrl'))
  assert.ok(state.includes('retrying without callback') && state.includes('callback_registered'), 'recording still starts if the provider rejects the callback field')
})
test('call-process is internal-only, server-side keys only, language auto-detected, no fabricated speakers', () => {
  assert.ok(proc.includes("safeEqual(req.headers.get('x-internal-call-secret')"))
  assert.ok(proc.includes("action === 'sweep'") && proc.includes('verify_internal_cron_token'), 'cron token may only run the sweep')
  assert.ok(proc.includes("Deno.env.get('GROQ_API_KEY')") && !proc.includes("append('language'"))
  assert.ok(proc.includes('speakers_supported: false') && !/speaker\s*:/.test(proc.replace(/speakers_supported/g, '')))
  assert.ok(proc.includes('No speech was detected in the recording') && proc.includes('failOrRetry(row, '), 'empty transcript is a failure, not a success')
  assert.ok(proc.includes(".eq('attempts', row.attempts).eq('status', row.status)"), 'claim is compare-and-set (duplicate protection)')
  assert.ok(cfg.includes('[functions.romylabs-call-process]') && cfg.includes('[functions.romylabs-sms-status]'))
})
test('recordings are private: RomyLabs bucket path is tenant-scoped, playback URLs are signed and expiring', () => {
  assert.ok(proc.includes("const BUCKET = 'voicemails'") && proc.includes('`${TENANT}/call-recordings/${callSid}.mp3`'))
  assert.ok(state.includes("createSignedUrl(raw.slice('storage://voicemails/'.length),15*60,{download:"))
})
test('phone-state: new actions sit behind the platform-admin gate and scope every query to the RomyLabs tenant', () => {
  const gate = state.indexOf("if(isAdmin!==true)return json({error:'Forbidden'},403)")
  for (const a of ['call_list', 'call_detail', 'process_retry', 'associate_call', 'prospect_search', 'action_item_to_prospect', 'ack_missed_calls']) {
    const i = state.indexOf(`action==='${a}'`); assert.ok(i > gate && gate > 0, a + ' must be after the admin gate')
  }
  assert.ok((state.match(/romylabs_call_processing'\)[^;]*?\.eq\('tenant_id',TENANT\)/g) || []).length >= 4)
})
test('recovery after refresh is tied to the provider call, and stale rows are closed', () => {
  assert.ok(state.includes("providerLive('call',callsid)") && state.includes("providerLive('conference',conferenceName)"))
  assert.ok(state.includes("reason:'provider_call_not_active'") && state.includes("status:data.status==='answered'?'completed':'missed'"))
})
test('deleting a recording also deletes its transcript, summary and draft email', () => {
  assert.ok(state.includes("from('romylabs_call_processing').delete().eq('tenant_id',TENANT).eq('call_sid',rec.call_sid)"))
})
test('batch SMS: one private provider message per recipient, idempotent, opt-out aware, never resends accepted', () => {
  assert.ok(sms.includes("action==='send_batch'") && sms.includes('idempotency_key') && sms.includes('duplicate_request:true'))
  assert.ok(sms.includes('romylabs_sms_opt_outs') && sms.includes("status:'opted_out'"))
  assert.ok(sms.includes(".eq('status',r.status).in('status',['pending','failed','undelivered'])"), 'claim only moves pending/failed/undelivered')
  assert.ok(sms.includes("['failed','undelivered'].includes(r.status)"), 'retry targets only failed/undelivered')
  assert.equal((sms.match(/To:r\.phone/g) || []).length, 1, 'exactly one recipient per provider request')
  assert.ok(sms.includes('StatusCallback:') && sms.includes('MAX_RECIPIENTS=50') && sms.includes('MAX_BATCHES_PER_10_MIN'))
  assert.ok(sms.includes("eq('tenant_id',TENANT)") && sms.includes("_is_platform_admin"))
})
test('SMS status webhook fails closed, only moves status forward, never downgrades delivered', () => {
  assert.ok(smsStatus.includes("status: 503") && smsStatus.includes('verifySW(secret'))
  assert.ok(smsStatus.includes('RANK[mapped]') && smsStatus.includes("cur !== 'delivered'"))
})
test('inbound STOP/START handling is RomyLabs-only and cannot block message storage', () => {
  assert.ok(inbound.includes("String(tenantId)==='" + ROMY + "'&&last10.length===10"))
  assert.ok(inbound.indexOf("from('sms_messages').insert") < inbound.indexOf('romylabs_sms_opt_outs'))
})
test('migration: additive, RLS on and no client grants for every new table', () => {
  for (const t of ['romylabs_call_processing', 'romylabs_sms_batches', 'romylabs_sms_batch_recipients', 'romylabs_sms_opt_outs']) {
    assert.ok(mig.includes(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY`) && mig.includes(`REVOKE ALL ON public.${t} FROM anon, authenticated`), t)
  }
  assert.ok(ack.includes('ENABLE ROW LEVEL SECURITY') && ack.includes('PRIMARY KEY (user_id, call_id)'))
  assert.ok(!/DROP\s+(TABLE|COLUMN)|DELETE\s+FROM|TRUNCATE|UPDATE\s+public\./i.test(mig), 'migration never removes or rewrites existing data')
  assert.ok(mig.includes('UNIQUE (tenant_id, idempotency_key)') && mig.includes('UNIQUE (batch_id, phone)') && mig.includes('PRIMARY KEY (tenant_id, call_sid)'))
})
test('frontend never holds service credentials and exposes the required call/transcript controls', () => {
  for (const s of [details, bulkSrc]) assert.ok(!/service_role|SERVICE_ROLE|GROQ|api_token/i.test(s))
  for (const phrase of ['Search transcript', 'Download', 'Copy', 'playbackRate', 'Speed', 'Speaker labels are not available', 'Open in email app', 'Nothing has been sent', 'Log to lead activity', 'Retry processing', 'setInterval', "action: 'process_retry'"])
    assert.ok(details.includes(phrase), 'call details missing: ' + phrase)
  for (const p of ['Recording pending', 'Recording available', 'Transcription processing', 'AI analysis processing', 'Completed', 'Failed', 'Retry scheduled'])
    assert.ok(details.includes(`'${p}'`), 'status label missing: ' + p)
  for (const p of ['Pending', 'Queued', 'Accepted by provider', 'Sent', 'Delivered', 'Failed', 'Undelivered', 'Opted out'])
    assert.ok(bulkSrc.includes(`'${p}'`), 'delivery label missing: ' + p)
})
test('Admin Portal wiring: bulk SMS, auto-refresh, provider sync, responsive SMS grid, single send uses tracked path', () => {
  for (const p of ['<RomyLabsCallDetails />', '<RomyLabsBulkSms', "setInterval(() => { if (document.visibilityState !== 'hidden') loadSms(true) }, 15000)", "action:'reconcile'", '.rl-sms-grid{grid-template-columns:minmax(0,1fr)!important}', "action:'send_batch'"])
    assert.ok(portal.includes(p), 'portal missing: ' + p)
  assert.ok(!portal.includes("invoke('send-sms'"), 'RomyLabs single send no longer bypasses opt-out and tracking')
})
test('recording is disclosed before it starts: inbound spoken notice, outbound recording blocked unless the notice was accepted', () => {
  const ivr = read('supabase/functions/romylabs-ivr-route/index.ts')
  assert.ok(ivr.indexOf('This call may be recorded for quality and training purposes.') > 0 && ivr.indexOf('This call may be recorded') < ivr.indexOf('<Dial><Conference'))
  const n = state.indexOf("command:'calling.play',id:callId"), r = state.indexOf("recordParams(true)")
  assert.ok(n > 0 && r > n, 'notice command precedes the record command')
  assert.ok(state.includes('recording was not started'))
})
test('all changed sources compile', () => {
  for (const f of ['src/components/admin/RomyLabsCallDetails.jsx', 'src/components/admin/RomyLabsBulkSms.jsx', 'src/pages/AdminPortal.jsx']) transformSync(read(f), { loader: 'jsx' })
  for (const f of ['call-recorded', 'romylabs-call-process', 'romylabs-call-process/policy', 'romylabs-phone-state', 'romylabs-sms', 'romylabs-sms-status', 'receive-sms'])
    transformSync(read(`supabase/functions/${f.includes('/') ? f : f + '/index'}.ts`), { loader: 'ts' })
})
console.log(`PASS: ${passed} RomyLabs communications completion checks`)
