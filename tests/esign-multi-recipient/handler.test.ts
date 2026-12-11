// Handler-level integration test: the REAL office-agreement-file edge function (index.ts, unmodified) running against a
// real Postgres (migrations applied), real pdf-lib rendering, a fake Stalwart/JMAP mail server and in-memory storage.
//   ESIGN_PG_HOST=/tmp/pgtest ESIGN_PG_PORT=54329 bash tests/esign-multi-recipient/build-scratch-db.sh esigntest_handler
//   ESIGN_PG_HOST=/tmp/pgtest ESIGN_PG_PORT=54329 deno test -A --no-config --node-modules-dir=none \
//        --import-map=tests/esign-multi-recipient/handler/import_map.json tests/esign-multi-recipient/handler.test.ts
import nodeAssert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { PDFDocument, StandardFonts } from 'npm:pdf-lib@1.17.1'
import * as pdfjs from 'npm:pdfjs-dist@4.10.38/legacy/build/pdf.mjs'
import { makePool, setPool, storageMap } from './handler/supabase-stub.ts'
import { installMail, outbox, failFor } from './handler/mail-stub.ts'

const host = Deno.env.get('ESIGN_PG_HOST')
if (!host) { console.log('SKIP handler.test.ts: set ESIGN_PG_HOST (scratch Postgres built by build-scratch-db.sh)'); Deno.exit(0) }
const pool = makePool({ host, port: Number(Deno.env.get('ESIGN_PG_PORT') || 5432), user: Deno.env.get('ESIGN_PG_USER') || 'postgres', database: 'esigntest_handler' })
setPool(pool)
installMail()
Deno.env.set('SUPABASE_URL', 'http://db.test'); Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'svc'); Deno.env.set('SUPABASE_ANON_KEY', 'anon')
await import('../../supabase/functions/office-agreement-file/index.ts')
const handler = (globalThis as any).__handler as (r: Request) => Promise<Response>

const sha = (t: string) => createHash('sha256').update(t).digest('hex')
const eq = nodeAssert.deepStrictEqual, ok = (c: unknown, m?: string) => nodeAssert.ok(c, m)
function png(w = 40, h = 16): Uint8Array {   // tiny valid RGBA PNG: a dark bar (stands in for a drawn signature)
  const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (b: Uint8Array) => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0 }
  const chunk = (t: string, d: Uint8Array) => { const o = new Uint8Array(12 + d.length), v = new DataView(o.buffer); v.setUint32(0, d.length); o.set(new TextEncoder().encode(t), 4); o.set(d, 8); v.setUint32(8 + d.length, crc(o.subarray(4, 8 + d.length))); return o }
  const ihdr = new Uint8Array(13), iv = new DataView(ihdr.buffer); iv.setUint32(0, w); iv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 6
  const raw = new Uint8Array((w * 4 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * (w * 4 + 1) + 1 + x * 4; raw.set([10, 20, 120, 255], i) }
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', new Uint8Array(deflateSync(raw))), chunk('IEND', new Uint8Array())]
  return Uint8Array.from(parts.flatMap(p => [...p]))
}

async function sevenPageAgreement() {
  const d = await PDFDocument.create(); const font = await d.embedFont(StandardFonts.Helvetica)
  for (let i = 1; i <= 7; i++) d.addPage([612, 792]).drawText(`PINNACLE SERVICE AGREEMENT — PAGE ${i} OF 7`, { x: 72, y: 720, size: 12, font })
  return new Uint8Array(await d.save())
}
async function pageText(bytes: Uint8Array, pageNo: number) {
  const d = await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: true }).promise
  const tc = await (await d.getPage(pageNo)).getTextContent(); return tc.items.map((i: any) => i.str).join(' ')
}
async function pageCount(bytes: Uint8Array) { return (await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: true }).promise).numPages }

const sql = async (text: string, params: unknown[] = [], claims: Record<string, string> | null = null, role = 'service_role') => {
  const c = await pool.connect()
  try {
    await c.query('begin'); await c.query(`set local role ${role}`)
    await c.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify(claims || { role })])
    const r = await c.query(text, params); await c.query('commit'); return r.rows
  } catch (e) { try { await c.query('rollback') } catch (_) { /* */ } throw e } finally { c.release() }
}
const scalar = async (text: string, params: unknown[] = []) => Object.values((await sql(text, params))[0] || {})[0] as any

const PEOPLE = [
  { key: 'k1', name: 'Christopher Carter', email: 'carter147@hotmail.com', role: 'signer' },
  { key: 'k2', name: 'Mr. L. Allen', email: 'lallen@allentaxaccounting.com', role: 'signer' },
  { key: 'k3', name: 'Romy Cruz', email: 'romy@romylabs.com', role: 'signer' },
]
const fieldsFor = (keys: string[]) => keys.flatMap((k, i) => [
  { id: `sig-${k}`, type: 'signature', label: 'Signature', page: 7, x: .1, y: .2 + i * .1, w: .3, h: .05, required: true, recipient_key: k },
  { id: `date-${k}`, type: 'date', label: 'Date', page: 7, x: .55, y: .2 + i * .1, w: .2, h: .05, required: true, recipient_key: k },
])
let seq = 0
async function createEnvelope(opts: { people?: any[]; mode?: string; send?: 'all' | 'first' | 'none' } = {}) {
  const people = opts.people || PEOPLE; seq++
  const path = `romylabs/pinnacle/${seq}-agreement.pdf`
  storageMap.set(`romylabs-esign/${path}`, await sevenPageAgreement())
  const claims = { email: 'romy@romylabs.com', role: 'authenticated' }
  const out = (await sql(`select public.admin_romylabs_create_office_signing_envelope('romylabs','pinnacle','Pinnacle Tax Solutions',$1,'agreement.pdf',$2,$3::jsonb,$4::jsonb,$5,14) as r`,
    [`Pinnacle Agreement ${seq}`, path, JSON.stringify(people), JSON.stringify(fieldsFor(people.filter(p => p.role === 'signer').map(p => p.key))), opts.mode || 'simultaneous'], claims, 'authenticated'))[0].r
  ok(out.ok, JSON.stringify(out))
  const targets = opts.send === 'none' ? [] : opts.send === 'first' ? out.recipients.slice(0, 1) : out.recipients
  for (const r of targets) await sql(`select public.admin_romylabs_esign_recipient_mark_sent($1,'sent','sub-seed')`, [r.id], claims, 'authenticated')
  return out as { id: string; recipients: { id: string; key: string; token: string; email: string; name: string; sign_url: string }[] }
}
let ip = 10
const call = async (body: Record<string, unknown>, ua = 'test-agent') => {
  const res = await handler(new Request('https://fn.test/', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': ua, 'x-forwarded-for': `203.0.113.${ip++}` }, body: JSON.stringify(body) }))
  return { status: res.status, body: await res.json().catch(() => ({})) as any }
}
const load = (token: string) => call({ action: 'esign_load', token })
const signBody = (token: string, name: string, extra: Record<string, unknown> = {}) => ({ action: 'esign_sign', token, signature_name: name, signature_mode: 'type', consent: true, values: {}, ...extra })
const envStatus = (id: string) => scalar('select status from romylabs_office_signing_documents where id=$1', [id])
const recStatus = (id: string) => scalar('select status from romylabs_esign_recipients where id=$1', [id])
const events = async (id: string, type: string) => (await sql('select * from romylabs_esign_events where envelope_id=$1 and event_type=$2 order by occurred_at', [id, type]))
const completedMails = () => outbox.filter(m => /^Completed - |^Signed Contract: /.test(m.subject) && m.attachments.length)

Deno.test('simultaneous: isolation, preservation, one final PDF, distribution, duplicates', async () => {
  outbox.length = 0
  const env = await createEnvelope()
  const [A, B, C] = env.recipients

  // each link opens only its own fields; other recipients' fields are read-only context without any foreign values
  for (const r of env.recipients) {
    const l = await load(r.token); eq(l.status, 200, JSON.stringify(l.body))
    eq(l.body.document.fields.map((f: any) => f.id).sort(), [`date-${r.key}`, `sig-${r.key}`])
    eq(l.body.document.other_fields.length, 4)
    ok(l.body.document.other_fields.every((f: any) => f.text === null), 'no foreign text before completion')
    eq(l.body.document.recipient.id, r.id)
    eq(await recStatus(r.id), 'viewed')
  }
  eq((await load('f'.repeat(64))).status >= 400, true, 'unknown link refused')
  eq(await envStatus(env.id), 'viewed')

  // A tries to fill B's signature and date: refused, logged, B untouched
  const trespass = await call(signBody(A.token, 'Christopher Carter', { values: { [`sig-${B.key}`]: 'Forged', [`sig-${A.key}`]: '' } }))
  eq(trespass.status, 403)
  eq((await events(env.id, 'isolation_violation_blocked')).length, 1)
  eq(await recStatus(B.id), 'viewed'); eq(await recStatus(A.id), 'viewed')

  // A signs: envelope must NOT complete
  const a = await call(signBody(A.token, 'Christopher Carter')); eq(a.status, 200, JSON.stringify(a.body))
  eq(a.body.envelope_complete, false); eq(a.body.waiting_on.sort(), ['Mr. L. Allen', 'Romy Cruz'])
  eq(await envStatus(env.id), 'viewed'); eq(await recStatus(A.id), 'completed')
  eq(completedMails().length, 0, 'no completed PDF before everyone signs')
  eq((await events(env.id, 'completed')).length, 0)
  // a signed co-signer's opened link shows done, and their stored signature is visible read-only to others
  const peek = await load(B.token); eq(peek.body.document.other_fields.find((f: any) => f.id === `sig-${A.key}`).text, 'Christopher Carter')

  // B and C submit at the same instant (+ a duplicate from B in the same burst)
  const burst = await Promise.all([
    call(signBody(B.token, 'Mr. L. Allen')), call(signBody(C.token, 'Romy Cruz', { signature_mode: 'draw', signature_data_url: 'data:image/png;base64,' + btoa(String.fromCharCode(...png())) })),
    call(signBody(B.token, 'Mr. L. Allen')),
  ])
  for (const r of burst) eq(r.status, 200, JSON.stringify(r.body))
  eq(await envStatus(env.id), 'signed')
  eq((await events(env.id, 'completed')).length, 1, 'exactly one completion')
  eq(burst.filter(r => r.body.already_signed).length >= 1, true, 'duplicate recognised')
  eq(await scalar("select count(*)::int from romylabs_office_documents where source_envelope_id=$1 and document_kind='signed_agreement'", [env.id]), 1, 'archived once under Firm Documents')

  // one final PDF containing all three signatures/dates, original pages intact
  const mails = completedMails()
  eq(mails.map(m => m.to.toLowerCase()).sort(), ['carter147@hotmail.com', 'lallen@allentaxaccounting.com', 'romy@romylabs.com'], 'each authorised party gets exactly one completed copy')
  const pdf = mails[0].attachments[0].bytes
  eq(await pageCount(pdf), 7)
  const p7 = await pageText(pdf, 7)
  for (const n of ['Christopher Carter', 'Mr. L. Allen']) ok(p7.includes(n), 'page 7 has ' + n)
  ok(!(await pageText(pdf, 1)).includes('Christopher Carter'))
  for (const m of mails.slice(1)) eq(m.attachments[0].bytes.length, pdf.length, 'same document for everyone')
  eq((await events(env.id, 'signed_copy_sent')).length, 3)
  eq(await scalar('select count(*)::int from romylabs_esign_recipients where envelope_id=$1 and submission is not null', [env.id]), 3)

  // duplicate after completion: idempotent, nothing re-sent, original signature kept
  const before = outbox.length, stored = await scalar('select submission::text from romylabs_esign_recipients where id=$1', [A.id])
  const dup = await call(signBody(A.token, 'SOMEONE ELSE')); eq(dup.status, 200); eq(dup.body.already_signed, true)
  eq(outbox.length, before); eq(await scalar('select submission::text from romylabs_esign_recipients where id=$1', [A.id]), stored)
  eq((await events(env.id, 'completed')).length, 1)
})

Deno.test('delivery failure to one party does not block the others and is recorded', async () => {
  outbox.length = 0
  const env = await createEnvelope(); const [A, B, C] = env.recipients
  failFor.add('lallen@allentaxaccounting.com')
  try {
    for (const [r, n] of [[A, 'Christopher Carter'], [B, 'Mr. L. Allen'], [C, 'Romy Cruz']] as const) eq((await call(signBody(r.token, n))).status, 200)
  } finally { failFor.delete('lallen@allentaxaccounting.com') }
  eq(await envStatus(env.id), 'signed')
  eq((await events(env.id, 'signed_copy_failed')).length, 1)
  eq(completedMails().map(m => m.to).sort(), ['carter147@hotmail.com', 'romy@romylabs.com'])
})

Deno.test('sequential: out-of-turn refused, next signer emailed a fresh personal link, in order', async () => {
  outbox.length = 0
  const env = await createEnvelope({ mode: 'sequential', send: 'first' }); const [A, B, C] = env.recipients
  const early = await call(signBody(B.token, 'Mr. L. Allen')); eq(early.status, 409)
  eq(await recStatus(B.id), 'pending')
  eq((await call(signBody(A.token, 'Christopher Carter'))).status, 200)
  const toB = outbox.find(m => m.to === B.email && /Signature Requested/.test(m.subject)); ok(toB, 'B was emailed on A\'s completion')
  const linkB = toB!.html.match(/office-sign\/([a-f0-9]{64})/)![1]; ok(linkB !== B.token, 'fresh token')
  ok(!outbox.some(m => m.to === C.email && /Signature Requested/.test(m.subject)), 'C not asked to sign yet')
  eq((await call(signBody(C.token, 'Romy Cruz'))).status, 409, 'C still out of turn')
  eq((await call(signBody(linkB, 'Mr. L. Allen'))).status, 200)
  const toC = outbox.find(m => m.to === C.email && /Signature Requested/.test(m.subject)); ok(toC)
  const linkC = toC!.html.match(/office-sign\/([a-f0-9]{64})/)![1]
  eq((await call(signBody(linkC, 'Romy Cruz'))).status, 200)
  eq(await envStatus(env.id), 'signed'); eq(completedMails().length, 3)
  eq(await scalar("select string_agg(r.name,'>' order by r.completed_at) from romylabs_esign_recipients r where envelope_id=$1", [env.id]), 'Christopher Carter>Mr. L. Allen>Romy Cruz')
})

Deno.test('decline stops the whole envelope', async () => {
  outbox.length = 0
  const env = await createEnvelope(); const [A, B] = env.recipients
  const d = await call({ action: 'esign_decline', token: B.token, reason: 'Terms not acceptable' }); eq(d.status, 200, JSON.stringify(d.body))
  eq(await envStatus(env.id), 'declined')
  eq((await call(signBody(A.token, 'Christopher Carter'))).status >= 400, true)
  eq(completedMails().length, 0)
})

Deno.test('single-signer regression: legacy path still completes with owner + signer copies', async () => {
  outbox.length = 0
  const env = await createEnvelope({ people: [{ key: 's', name: 'Solo Signer', email: 'solo@example.com', role: 'signer' }] })
  const l = await load(env.recipients[0].token); eq(l.status, 200); ok(!l.body.document.multi)
  const r = await call(signBody(env.recipients[0].token, 'Solo Signer')); eq(r.status, 200, JSON.stringify(r.body))
  eq(await envStatus(env.id), 'signed')
  eq(completedMails().map(m => m.to).sort(), ['romy@romylabs.com', 'solo@example.com'])
  const pdf = completedMails()[0].attachments[0].bytes
  ok((await pageText(pdf, 7)).includes('Solo Signer'))
  const mailsBefore = outbox.length
  const again = await call(signBody(env.recipients[0].token, 'Solo Signer'))   // legacy contract: idempotent or refused, never a second completion
  ok(again.status === 409 || again.body.already_signed === true || again.status === 200, JSON.stringify(again))
  eq(outbox.length, mailsBefore, 'no extra emails'); eq((await events(env.id, 'completed')).length, 1)
})

Deno.test('stress: 12 envelopes, all three signers submit at the same instant (+ duplicates) -> exactly one completion each', async () => {
  for (let i = 0; i < 12; i++) {
    outbox.length = 0
    const env = await createEnvelope()
    const names = ['Christopher Carter', 'Mr. L. Allen', 'Romy Cruz']
    const rs = await Promise.all([...env.recipients.map((r, k) => call(signBody(r.token, names[k]))), ...env.recipients.map((r, k) => call(signBody(r.token, names[k])))])
    for (const r of rs) eq(r.status, 200, JSON.stringify(r.body))
    eq(await envStatus(env.id), 'signed'); eq((await events(env.id, 'completed')).length, 1, 'round ' + i)
    eq(completedMails().length, 3, 'round ' + i)
    eq(await scalar('select count(*)::int from romylabs_esign_recipients where envelope_id=\$1 and status=\'completed\' and submission is not null', [env.id]), 3)
  }
})

Deno.test('cleanup', async () => { await pool.end() })
