// Multi-recipient e-sign: database state-machine tests against a REAL Postgres.
//
// Applies the repository's real e-sign migrations (plus Supabase-shaped stubs from harness.sql)
// to a scratch database, then drives the RPCs exactly as the edge functions do.
//
//   ESIGN_PG_HOST=/tmp/pgtest ESIGN_PG_PORT=54329 ESIGN_PG_USER=postgres node tests/esign-multi-recipient/db.test.mjs
//
// Skips (exit 0 with a loud SKIP line) only when no Postgres is configured.
import assert from 'node:assert/strict'
import { spawnSync, spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const host = process.env.ESIGN_PG_HOST, port = process.env.ESIGN_PG_PORT || '5432', user = process.env.ESIGN_PG_USER || 'postgres'
if (!host) { console.log('SKIP db.test.mjs: set ESIGN_PG_HOST (scratch Postgres) to run the database tests'); process.exit(0) }
const DB = 'esigntest_run'
const env = { ...process.env, PGHOST: host, PGPORT: port, PGUSER: user }
const run = (args, o = {}) => spawnSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', ...args], { env: { ...env, PGDATABASE: o.db || DB }, encoding: 'utf8' })

// ---------- build scratch DB from the real migrations ----------
run(['-d', 'postgres', '-c', `drop database if exists ${DB}`], { db: 'postgres' })
assert.equal(run(['-c', `create database ${DB}`], { db: 'postgres' }).status, 0)
run(['-c', `alter database ${DB} set search_path = "$user", public, extensions`])
const mig = f => `supabase/migrations/${f}`
let r = run(['-f', 'tests/esign-multi-recipient/harness.sql']); assert.equal(r.status, 0, r.stderr)
const statusConstraint = readFileSync(mig('20260913143000_fix_contract_delivery_state_and_stalwart_route.sql'), 'utf8').split('\n').slice(0, 9).join('\n')
writeFileSync('/tmp/esign_status_constraint.sql', statusConstraint)
const chain = [
  mig('20260828001500_platform_owner_admin_access.sql'), mig('20260901_romylabs_office_document_esign_v1.sql'),
  mig('20260912153000_docusign_envelope_core.sql'), '/tmp/esign_status_constraint.sql',
  mig('20260914052500_universal_esign_token_history.sql'), mig('20260914093000_esign_docusign_lifecycle_hardening.sql'),
  mig('20260914094500_esign_resend_delivery_state.sql'), mig('20260914184500_universal_firm_documents.sql'),
  mig('20260916174500_taxres_tenant_scoped_universal_esign.sql'), mig('20260902_romylabs_esign_audit_hardening.sql'),
  mig('20261211150000_multi_recipient_esign.sql'),
]
for (const f of chain) { r = run(['-f', f]); assert.equal(r.status, 0, `${f}\n${r.stderr}`) }
// Supabase grants service_role full table access by default; mirror that in the scratch DB
run(['-c','grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role'])
// the migration must be re-runnable (idempotent)
r = run(['-f', mig('20261211150000_multi_recipient_esign.sql')]); assert.equal(r.status, 0, 'migration must be idempotent\n' + r.stderr)

// ---------- helpers ----------
const ADMIN = { email: 'romy@romylabs.com', role: 'authenticated' }
const SERVICE = { role: 'service_role' }
const q = (sql, claims = SERVICE, role = 'service_role') => {
  const script = `begin; set local role ${role}; select set_config('request.jwt.claims','${JSON.stringify(claims)}',true);\n${sql}\ncommit;`
  const p = spawnSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], { env: { ...env, PGDATABASE: DB }, input: script, encoding: 'utf8' })
  return p
}
const val = (sql, claims, role) => { const p = q(sql, claims, role); assert.equal(p.status, 0, p.stderr + '\n' + sql); return p.stdout.split('\n').filter(l => l && !/^(BEGIN|SET|COMMIT|set_config|\{)/.test(l) && l !== 'true').pop() }
const rpc = (sql, claims, role) => { const p = q(`select (${sql})::text;`, claims, role); assert.equal(p.status, 0, p.stderr); const lines = p.stdout.split('\n').filter(l => /^[\[{]/.test(l)); return JSON.parse(lines[lines.length - 1]) }
const fails = (sql, re, claims, role) => { const p = q(sql, claims, role); assert.notEqual(p.status, 0, 'expected failure: ' + sql); assert.match(p.stderr, re, p.stderr) }
const sha = t => createHash('sha256').update(t).digest('hex')
const scalar = sql => { const p = spawnSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], { env: { ...env, PGDATABASE: DB }, encoding: 'utf8' }); assert.equal(p.status, 0, p.stderr); return p.stdout.trim() }
const J = o => `'${JSON.stringify(o).replace(/'/g, "''")}'::jsonb`

run(['-c', `insert into public.romylabs_office_registry(product_key,external_office_id,firm_name) values('romylabs','pinnacle','Pinnacle Tax Solutions')`])
const PEOPLE = [
  { key: 'k1', name: 'Christopher Carter', email: 'carter147@hotmail.com', role: 'signer' },
  { key: 'k2', name: 'Mr. L. Allen', email: 'lallen@allentaxaccounting.com', role: 'signer' },
  { key: 'k3', name: 'Romy Cruz', email: 'romy@romylabs.com', role: 'signer' },
]
const fieldsFor = keys => keys.flatMap((k, i) => [
  { id: `sig-${k}`, type: 'signature', label: 'Signature', page: 7, x: .1, y: .2 + i * .1, w: .3, h: .05, required: true, recipient_key: k },
  { id: `date-${k}`, type: 'date', label: 'Date', page: 7, x: .55, y: .2 + i * .1, w: .2, h: .05, required: true, recipient_key: k },
])
let seq = 0
function createEnvelope({ people = PEOPLE, fields, mode = 'simultaneous' } = {}) {
  seq++
  const out = rpc(`public.admin_romylabs_create_office_signing_envelope('romylabs','pinnacle','Pinnacle Tax Solutions','Agreement ${seq}','a.pdf','romylabs/pinnacle/${seq}-a.pdf',${J(people)},${J(fields || fieldsFor(people.filter(p => p.role === 'signer').map(p => p.key)))},'${mode}',14)`, ADMIN, 'authenticated')
  assert.equal(out.ok, true)
  return out
}
const submit = (rid, name = 'X Signer', extra = {}) => rpc(`public.romylabs_esign_submit_recipient('${rid}','${name}','type',${J({ fields: { a: { type: 'signature', text: name } } })},null,'1.2.3.4','test-agent')`, SERVICE, 'service_role')
const recStatus = rid => scalar(`select status from romylabs_esign_recipients where id='${rid}'`)
const envStatus = id => scalar(`select status from romylabs_office_signing_documents where id='${id}'`)
const markSent = rid => rpc(`public.admin_romylabs_esign_recipient_mark_sent('${rid}','sent','sub-1')`, ADMIN, 'authenticated')
let passed = 0
const test = (name, fn) => { try { fn(); passed++; console.log('  ✓ ' + name) } catch (e) { console.error('  ✗ ' + name); throw e } }

console.log('Multi-recipient e-sign — database layer (real Postgres ' + scalar('show server_version') + ')')

test('creates a 3-signer envelope with independent secure tokens and per-recipient fields', () => {
  const env = createEnvelope()
  assert.equal(env.recipients.length, 3)
  const tokens = env.recipients.map(x => x.token)
  assert.equal(new Set(tokens).size, 3)
  tokens.forEach(t => assert.match(t, /^[0-9a-f]{64}$/))
  const hashes = scalar(`select string_agg(token_hash,',' order by recipient_order) from romylabs_esign_recipients where envelope_id='${env.id}'`).split(',')
  assert.deepEqual(hashes, tokens.map(sha), 'only SHA-256 hashes are stored')
  assert.equal(envStatus(env.id), 'pending')
  for (const rcp of env.recipients) {
    const own = JSON.parse(scalar(`select fields from romylabs_esign_recipients where id='${rcp.id}'`))
    assert.equal(own.length, 2); own.forEach(f => assert.equal(f.recipient_id, rcp.id))
  }
  const all = JSON.parse(scalar(`select fields from romylabs_office_signing_documents where id='${env.id}'`))
  assert.equal(all.length, 6)
  assert.equal(scalar(`select token_hash from romylabs_office_signing_documents where id='${env.id}'`), sha(tokens[0]), 'legacy envelope token = first signer token')
})

test('rejects malformed envelopes (unassigned field, unknown recipient, signer w/o signature, dup email, bad mode, cc field)', () => {
  const bad = (opts, re) => fails(`select public.admin_romylabs_create_office_signing_envelope('romylabs','pinnacle','P','T','a.pdf','romylabs/pinnacle/x.pdf',${J(opts.people || PEOPLE)},${J(opts.fields)},'${opts.mode || 'simultaneous'}',14);`, re, ADMIN, 'authenticated')
  bad({ fields: fieldsFor(['k1', 'k2', 'k3']).map(f => f.id === 'sig-k2' ? { ...f, recipient_key: undefined } : f) }, /every field must be assigned/)
  bad({ fields: fieldsFor(['k1', 'k2', 'k3']).map(f => f.id === 'sig-k2' ? { ...f, recipient_key: 'zzz' } : f) }, /unknown recipient/)
  bad({ fields: fieldsFor(['k1', 'k2']) }, /needs at least one signature field/)
  bad({ people: [PEOPLE[0], { ...PEOPLE[1], email: PEOPLE[0].email }, PEOPLE[2]], fields: fieldsFor(['k1', 'k2', 'k3']) }, /unique email/)
  bad({ fields: fieldsFor(['k1', 'k2', 'k3']), mode: 'parallel' }, /invalid routing mode/)
  bad({ people: [...PEOPLE.slice(0, 2), { key: 'k3', name: 'CC', email: 'cc@x.com', role: 'cc' }], fields: fieldsFor(['k1', 'k2', 'k3']) }, /only be assigned to signers/)
  bad({ people: [PEOPLE[0], { ...PEOPLE[1], email: 'not-an-email' }], fields: fieldsFor(['k1', 'k2']) }, /valid email/)
  bad({ people: [{ key: 'c', name: 'CC', email: 'cc@x.com', role: 'cc' }], fields: fieldsFor(['c']) }, /at least one signer|assigned to signers/)
})

test('single-recipient envelope accepts unassigned fields (backward-compatible shape)', () => {
  const env = createEnvelope({ people: [PEOPLE[0]], fields: [{ id: 's', type: 'signature', label: 'S', page: 1, x: .1, y: .1, w: .3, h: .05 }] })
  assert.equal(env.recipients.length, 1)
})

test('only platform admins / authorized offices can create; anon and authenticated strangers cannot', () => {
  fails(`select public.admin_romylabs_create_office_signing_envelope('romylabs','pinnacle','P','T','a.pdf','romylabs/pinnacle/x.pdf',${J(PEOPLE)},${J(fieldsFor(['k1', 'k2', 'k3']))},'simultaneous',14);`, /not authorized/, { email: 'stranger@evil.com', role: 'authenticated' }, 'authenticated')
  fails(`select public.admin_romylabs_create_office_signing_envelope('romylabs','pinnacle','P','T','a.pdf','romylabs/pinnacle/x.pdf',${J(PEOPLE)},${J(fieldsFor(['k1', 'k2', 'k3']))},'simultaneous',14);`, /permission denied/, {}, 'anon')
})

test('per-recipient delivery state: sending to one recipient does not mark the others sent', () => {
  const env = createEnvelope(); const [a, b, c] = env.recipients
  assert.equal(markSent(a.id).ok, true)
  assert.equal(recStatus(a.id), 'sent'); assert.equal(recStatus(b.id), 'pending'); assert.equal(recStatus(c.id), 'pending')
  assert.equal(envStatus(env.id), 'sent')
  assert.equal(markSent(b.id).ok, true); assert.equal(recStatus(b.id), 'sent')
  assert.equal(scalar(`select count(*) from romylabs_esign_events where envelope_id='${env.id}' and event_type='sent'`), '2')
  const f = rpc(`public.admin_romylabs_esign_recipient_mark_failed('${c.id}','smtp down')`, ADMIN, 'authenticated')
  assert.equal(f.ok, true); assert.equal(recStatus(c.id), 'pending')
  assert.equal(scalar(`select delivery_error from romylabs_esign_recipients where id='${c.id}'`), 'smtp down')
  assert.equal(markSent(c.id).ok, true)
  assert.equal(scalar(`select coalesce(delivery_error,'none') from romylabs_esign_recipients where id='${c.id}'`), 'none', 'successful retry clears the failure')
})

test('viewing is tracked per recipient, independently', () => {
  const env = createEnvelope(); const [a, b] = env.recipients; markSent(a.id); markSent(b.id)
  const v1 = rpc(`public.romylabs_esign_mark_recipient_viewed('${a.id}')`)
  assert.equal(v1.first_view, true); assert.equal(recStatus(a.id), 'viewed'); assert.equal(envStatus(env.id), 'viewed')
  const v1b = rpc(`public.romylabs_esign_mark_recipient_viewed('${a.id}')`); assert.equal(v1b.first_view, false)
  const v2 = rpc(`public.romylabs_esign_mark_recipient_viewed('${b.id}')`)
  assert.equal(v2.first_view, true, 'second recipient first view is still recorded after envelope is already viewed')
  assert.equal(recStatus(b.id), 'viewed')
})

test('premature completion is impossible: DB refuses envelope=signed while a signer is open', () => {
  const env = createEnvelope(); const [a, b, c] = env.recipients; [a, b, c].forEach(x => markSent(x.id))
  fails(`update romylabs_office_signing_documents set status='signed' where id='${env.id}';`, /cannot complete while 3 required/, SERVICE, 'service_role')
  submit(a.id, 'Carter'); submit(b.id, 'Allen')
  fails(`update romylabs_office_signing_documents set status='signed' where id='${env.id}';`, /cannot complete while 1 required/, SERVICE, 'service_role')
  assert.equal(envStatus(env.id), 'sent')
})

test('three recipients sign; only the LAST gets the finalize claim; earlier signatures persist', () => {
  const env = createEnvelope(); const [a, b, c] = env.recipients; [a, b, c].forEach(x => markSent(x.id))
  const s1 = submit(a.id, 'Christopher Carter'); assert.deepEqual([s1.ok, s1.all_complete, s1.claim, s1.remaining], [true, false, false, 2])
  assert.equal(envStatus(env.id), 'sent', 'envelope is NOT complete after one signer')
  const s2 = submit(b.id, 'L Allen'); assert.deepEqual([s2.all_complete, s2.claim, s2.remaining], [false, false, 1])
  assert.equal(recStatus(a.id), 'completed'); assert.equal(recStatus(c.id), 'sent')
  const s3 = submit(c.id, 'Romy Cruz'); assert.deepEqual([s3.all_complete, s3.claim, s3.remaining], [true, true, 0])
  assert.deepEqual(scalar(`select string_agg(signature_name,'|' order by recipient_order) from romylabs_esign_recipients where envelope_id='${env.id}'`).split('|'), ['Christopher Carter', 'L Allen', 'Romy Cruz'])
  assert.equal(scalar(`select count(*) from romylabs_esign_events where envelope_id='${env.id}' and event_type='recipient_completed'`), '3')
  // finalizer completes the envelope: guard now allows it
  assert.equal(val(`update romylabs_office_signing_documents set status='signed',completed_at=now(),signed_at=now() where id='${env.id}' and status in ('sent','viewed') returning status;`), 'signed')
})

test('duplicate submission is rejected idempotently and never overwrites the original signature', () => {
  const env = createEnvelope(); const [a, b, c] = env.recipients; [a, b, c].forEach(x => markSent(x.id))
  submit(a.id, 'Original Carter')
  const dup = rpc(`public.romylabs_esign_submit_recipient('${a.id}','FORGED NAME','draw',${J({ fields: { zz: { type: 'signature', text: 'FORGED' } } })},'evil/path.png','6.6.6.6','evil')`)
  assert.equal(dup.ok, true); assert.equal(dup.already_signed, true); assert.equal(dup.claim, false)
  assert.equal(scalar(`select signature_name||'|'||signature_mode||'|'||coalesce(signature_image_path,'none')||'|'||signed_ip from romylabs_esign_recipients where id='${a.id}'`), 'Original Carter|type|none|1.2.3.4')
  assert.equal(scalar(`select count(*) from romylabs_esign_events where recipient_id='${a.id}' and event_type='recipient_completed'`), '1')
})

test('sequential routing: out-of-turn signing refused; turn advances; next recipient identified', () => {
  const env = createEnvelope({ mode: 'sequential' }); const [a, b, c] = env.recipients
  markSent(a.id)
  const early = submit(b.id, 'Allen'); assert.equal(early.ok, false); assert.equal(early.code, 'not_your_turn')
  assert.equal(recStatus(b.id), 'pending')
  const rl = rpc(`public.admin_romylabs_refresh_recipient_signing_link('${env.id}','${b.id}',14)`, ADMIN, 'authenticated')
  assert.equal(rl.ok, false); assert.match(rl.error, /not this recipient/)
  const s1 = submit(a.id, 'Carter'); assert.equal(s1.ok, true); assert.equal(s1.next_recipient_id, b.id); assert.equal(s1.claim, false)
  markSent(b.id)
  const early2 = submit(c.id, 'Romy'); assert.equal(early2.code, 'not_your_turn')
  const s2 = submit(b.id, 'Allen'); assert.equal(s2.next_recipient_id, c.id)
  markSent(c.id)
  const s3 = submit(c.id, 'Romy'); assert.equal(s3.claim, true); assert.equal(s3.next_recipient_id, null)
})

test('decline by one recipient stops the envelope, skips the rest, keeps completed signatures, blocks later signing', () => {
  const env = createEnvelope(); const [a, b, c] = env.recipients; [a, b, c].forEach(x => markSent(x.id))
  submit(a.id, 'Carter')
  const d = rpc(`public.romylabs_esign_decline_recipient('${b.id}','Terms unacceptable')`); assert.equal(d.ok, true)
  assert.equal(envStatus(env.id), 'declined'); assert.equal(recStatus(a.id), 'completed'); assert.equal(recStatus(b.id), 'declined'); assert.equal(recStatus(c.id), 'skipped')
  assert.equal(submit(c.id, 'Romy').ok, false)
  assert.equal(rpc(`public.romylabs_esign_decline_recipient('${a.id}','late')`).ok, false, 'a recipient who already signed cannot decline')
  assert.equal(rpc(`public.romylabs_esign_decline_recipient('${c.id}','')`).ok, false)
})

test('void blocks further signing but preserves already-completed recipient records', () => {
  const env = createEnvelope(); const [a, b, c] = env.recipients; [a, b, c].forEach(x => markSent(x.id))
  submit(a.id, 'Carter')
  const v = rpc(`public.admin_romylabs_void_office_signing_document('${env.id}','changed mind')`, ADMIN, 'authenticated'); assert.equal(v.ok, true)
  assert.equal(recStatus(a.id), 'completed'); assert.equal(recStatus(b.id), 'skipped')
  assert.equal(submit(b.id, 'Allen').code, 'not_signable')
})

test('finalize claim: exactly-once, stale claims recoverable, not claimable while signers are open', () => {
  const env = createEnvelope(); const [a, b, c] = env.recipients; [a, b, c].forEach(x => markSent(x.id))
  assert.equal(rpc(`public.romylabs_esign_claim_finalize('${env.id}')`).claim, false)
  submit(a.id, 'A'); submit(b.id, 'B')
  assert.equal(rpc(`public.romylabs_esign_claim_finalize('${env.id}')`).claim, false)
  const last = submit(c.id, 'C'); assert.equal(last.claim, true)
  const again = rpc(`public.romylabs_esign_claim_finalize('${env.id}')`); assert.equal(again.claim, false); assert.equal(again.reason, 'finalize_in_progress')
  const dup = submit(c.id, 'C'); assert.equal(dup.claim, false, 'a duplicate submit during finalization must not double-claim')
  run(['-c', `update romylabs_office_signing_documents set finalize_claimed_at=now()-interval '10 minutes' where id='${env.id}'`])
  assert.equal(rpc(`public.romylabs_esign_claim_finalize('${env.id}')`).claim, true, 'a crashed finalizer is recoverable after the claim goes stale')
  // a duplicate submit by an already-complete recipient also heals an abandoned finalize
  run(['-c', `update romylabs_office_signing_documents set finalize_claimed_at=now()-interval '10 minutes' where id='${env.id}'`])
  assert.equal(submit(a.id, 'A').claim, true)
})

test('individual resend rotates only that recipient link and preserves the previous link as an alias', () => {
  const env = createEnvelope(); const [a, b, c] = env.recipients; [a, b, c].forEach(x => markSent(x.id))
  const before = scalar(`select string_agg(token_hash,',' order by recipient_order) from romylabs_esign_recipients where envelope_id='${env.id}'`).split(',')
  const out = rpc(`public.admin_romylabs_refresh_recipient_signing_link('${env.id}','${b.id}',14)`, ADMIN, 'authenticated')
  assert.equal(out.ok, true); assert.match(out.token, /^[0-9a-f]{64}$/); assert.notEqual(out.token, b.token)
  const after = scalar(`select string_agg(token_hash,',' order by recipient_order) from romylabs_esign_recipients where envelope_id='${env.id}'`).split(',')
  assert.equal(after[0], before[0]); assert.equal(after[2], before[2]); assert.equal(after[1], sha(out.token))
  assert.equal(scalar(`select recipient_id from romylabs_esign_token_aliases where token_hash='${before[1]}' and revoked_at is null`), b.id, 'old link stays bound to ITS recipient')
  assert.equal(scalar(`select token_hash from romylabs_office_signing_documents where id='${env.id}'`), before[0], 'resending #2 must not move the envelope legacy token')
  // resend of #1 moves legacy token with it so legacy lookups stay coherent
  const out1 = rpc(`public.admin_romylabs_refresh_recipient_signing_link('${env.id}','${a.id}',14)`, ADMIN, 'authenticated')
  assert.equal(scalar(`select token_hash from romylabs_office_signing_documents where id='${env.id}'`), sha(out1.token))
  // completed recipients cannot be resent
  submit(c.id, 'Romy')
  assert.equal(rpc(`public.admin_romylabs_refresh_recipient_signing_link('${env.id}','${c.id}',14)`, ADMIN, 'authenticated').ok, false)
  // reminders are counted per recipient
  assert.equal(rpc(`public.admin_romylabs_esign_recipient_mark_sent('${b.id}','reminder','sub-r')`, ADMIN, 'authenticated').event, 'reminder_sent')
  assert.equal(scalar(`select reminder_count from romylabs_esign_recipients where id='${b.id}'`), '1')
  assert.equal(scalar(`select reminder_count from romylabs_esign_recipients where id='${a.id}'`), '0')
})

test('privilege boundaries: service-only RPCs are not callable by anon/authenticated; dashboard RPC leaks no tokens', () => {
  const env = createEnvelope(); const [a] = env.recipients
  for (const role of ['anon', 'authenticated']) {
    fails(`select public.romylabs_esign_submit_recipient('${a.id}','x','type','{}'::jsonb,null,null,null);`, /permission denied/, ADMIN, role)
    fails(`select public.romylabs_esign_claim_finalize('${env.id}');`, /permission denied/, ADMIN, role)
    fails(`select public.romylabs_esign_mark_recipient_viewed('${a.id}');`, /permission denied/, ADMIN, role)
    fails(`select public.romylabs_esign_decline_recipient('${a.id}','x');`, /permission denied/, ADMIN, role)
  }
  fails(`select public.admin_romylabs_esign_recipient_mark_sent('${a.id}','sent',null);`, /not authorized/, { email: 'x@evil.com', role: 'authenticated' }, 'authenticated')
  fails(`select public.admin_romylabs_refresh_recipient_signing_link('${env.id}','${a.id}',14);`, /not authorized/, { email: 'x@evil.com', role: 'authenticated' }, 'authenticated')
  const cols = scalar(`select string_agg(column_name,',') from information_schema.columns where table_name='admin_romylabs_office_esign_recipients'`)
  const p = q(`select count(*) from public.admin_romylabs_office_esign_recipients('romylabs','pinnacle');`, ADMIN, 'authenticated'); assert.equal(p.status, 0)
  const rows = rpc(`(select jsonb_agg(to_jsonb(t)) from public.admin_romylabs_office_esign_recipients('romylabs','pinnacle') t)`, ADMIN, 'authenticated')
  assert.ok(rows.length > 0); rows.forEach(rw => { assert.equal('token_hash' in rw, false); assert.equal('submission' in rw, false) })
  const none = rpc(`coalesce((select jsonb_agg(to_jsonb(t)) from public.admin_romylabs_office_esign_recipients('romylabs','pinnacle') t),'[]'::jsonb)`, { email: 'x@evil.com', role: 'authenticated' }, 'authenticated')
  assert.equal(none.length, 0, 'strangers get no recipient rows')
})

test('legacy single-signer lifecycle is unchanged (old create RPC, envelope-then-recipient completion order)', () => {
  const out = rpc(`public.admin_romylabs_create_office_signing_document('romylabs','pinnacle','Pinnacle','Legacy NDA','l.pdf','romylabs/pinnacle/l.pdf','Solo Signer','solo@x.com',${J([{ id: 'f1', type: 'signature', page: 1, x: .1, y: .1, w: .2, h: .05 }])},14)`, ADMIN, 'authenticated')
  assert.equal(out.ok, true)
  // same sequence the existing edge-function branch performs
  const id = out.id
  run(['-c', `insert into romylabs_esign_recipients(envelope_id,recipient_order,role,name,email,status) values('${id}',1,'signer','Solo Signer','solo@x.com','sent')`])
  assert.equal(val(`update romylabs_office_signing_documents set status='signed',signed_at=now() where id='${id}' and status in ('sent','viewed') returning status;`), 'signed')
  run(['-c', `update romylabs_esign_recipients set status='completed' where envelope_id='${id}'`])
  assert.equal(scalar(`select routing_mode from romylabs_office_signing_documents where id='${id}'`), 'simultaneous')
})

test('audit stream is immutable and complete for an envelope lifecycle', () => {
  const env = createEnvelope(); const [a, b, c] = env.recipients; [a, b, c].forEach(x => markSent(x.id))
  rpc(`public.romylabs_esign_mark_recipient_viewed('${a.id}')`); submit(a.id, 'A'); submit(b.id, 'B'); submit(c.id, 'C')
  const types = scalar(`select string_agg(event_type,',' order by id) from romylabs_esign_events where envelope_id='${env.id}'`).split(',')
  for (const t of ['created', 'sent', 'recipient_completed']) assert.ok(types.includes(t), t)
  assert.equal(types.filter(t => t === 'recipient_completed').length, 3)
  fails(`update romylabs_esign_events set event_type='x' where envelope_id='${env.id}';`, /immutable/, SERVICE, 'service_role')
  fails(`delete from romylabs_esign_events where envelope_id='${env.id}';`, /immutable/, SERVICE, 'service_role')
})

// ---------- real concurrency: parallel DB sessions racing for the same envelope ----------
async function race(n) {
  const env = createEnvelope(); const rs = env.recipients; rs.forEach(x => markSent(x.id))
  const calls = rs.map((x, i) => new Promise(res => {
    // each session holds its transaction open briefly AFTER the RPC so the others queue on the row lock
    const script = `begin; set local role service_role; select set_config('request.jwt.claims','{"role":"service_role"}',true);
      select (public.romylabs_esign_submit_recipient('${x.id}','Signer ${i}','type',${J({ fields: { [`sig-k${i + 1}`]: { type: 'signature', text: 'S' + i } } })},null,'10.0.0.${i}','ua')) ::text; select pg_sleep(0.15); commit;`
    const p = spawn('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], { env: { ...env_, PGDATABASE: DB } })
    let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d)
    p.on('close', code => res({ code, json: JSON.parse(out.split('\n').find(l => l.startsWith('{') && l.includes('"ok"')) || 'null') }))
    p.stdin.end(script)
  }))
  const results = await Promise.all(calls)
  return { env, results }
}
const env_ = env
const iterations = 25
let claimsTotal = 0
for (let i = 0; i < iterations; i++) {
  const { env: e, results } = await race(3)
  results.forEach(x => { assert.equal(x.code, 0); assert.equal(x.json.ok, true) })
  const claims = results.filter(x => x.json.claim === true).length
  assert.equal(claims, 1, `iteration ${i}: exactly one finalizer must win (got ${claims})`)
  claimsTotal += claims
  assert.equal(scalar(`select count(*) from romylabs_esign_recipients where envelope_id='${e.id}' and status='completed'`), '3', 'no signature lost')
  assert.equal(scalar(`select count(distinct signature_name) from romylabs_esign_recipients where envelope_id='${e.id}'`), '3')
  assert.equal(scalar(`select status from romylabs_office_signing_documents where id='${e.id}'`), 'sent', 'envelope not completed by submissions alone')
}
passed++; console.log(`  ✓ SIMULTANEOUS submissions across ${iterations} envelopes x 3 real parallel sessions: exactly one finalize claim each, 0 lost signatures`)

// duplicate submission storm: same recipient submitted 5x concurrently
{
  const env = createEnvelope(); const rs = env.recipients; rs.forEach(x => markSent(x.id))
  const storm = await Promise.all(Array.from({ length: 5 }, (_, i) => new Promise(res => {
    const script = `begin; set local role service_role; select set_config('request.jwt.claims','{"role":"service_role"}',true);
      select (public.romylabs_esign_submit_recipient('${rs[0].id}','Attempt ${i}','type',${J({ fields: { x: { type: 'signature', text: 'A' + i } } })},null,'10.0.0.${i}','ua'))::text; commit;`
    const p = spawn('psql', ['-X', '-q', '-At'], { env: { ...env_, PGDATABASE: DB } }); let out = ''; p.stdout.on('data', d => out += d)
    p.on('close', () => res(JSON.parse(out.split('\n').find(l => l.startsWith('{') && l.includes('"ok"')))));p.stdin.end(script)
  })))
  assert.equal(storm.filter(x => x.already_signed === false).length, 1, 'exactly one of 5 concurrent duplicates wins')
  assert.equal(storm.filter(x => x.already_signed === true).length, 4)
  assert.equal(scalar(`select count(*) from romylabs_esign_events where recipient_id='${rs[0].id}' and event_type='recipient_completed'`), '1')
  passed++; console.log('  ✓ duplicate-submission storm (5 concurrent submits for one recipient): one wins, four are idempotent no-ops')
}

console.log(`\nPASS multi-recipient e-sign database tests: ${passed} test groups`)
