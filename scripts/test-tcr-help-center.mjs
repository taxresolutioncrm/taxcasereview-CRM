// Regression tests for the tenant-isolated Training & Help Center (node --test).
// Content lives in help-content/<office>.json and is served from the database under row-level security.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const load = n => JSON.parse(fs.readFileSync(`help-content/${n}.json`, 'utf8'))
const TENANTS = { tcr: load('tcr'), taxres: load('taxres'), centurion: load('centurion') }
const IDS = { tcr: '61a89aef-0e7e-4ea2-b222-44ab2024655a', taxres: 'a0000000-0000-0000-0000-000000000001', centurion: '8fd9a2ac-95df-4bf0-99e9-cda4b20eae4a' }
const C = TENANTS.tcr

for (const [name, D] of Object.entries(TENANTS)) {
  const cats = new Set(D.HELP_CATEGORIES.map(c => c.id)), roles = new Set(D.HELP_ROLES.map(r => r.id))
  test(`[${name}] tenant id, English/Spanish parity, valid categories/roles/evidence`, () => {
    assert.equal(D.HELP_CRM, name); assert.equal(D.HELP_TENANT, IDS[name])
    assert.equal(new Set(D.HELP_TOPICS.map(x => x.id)).size, D.HELP_TOPICS.length)
    for (const x of D.HELP_TOPICS) {
      assert.ok(x.title.en && x.title.es, x.id); assert.ok(x.steps.en.length > 0 && x.steps.en.length === x.steps.es.length, x.id + ' parity')
      if (x.note) assert.ok(x.note.en && x.note.es, x.id + ' note')
      assert.ok(cats.has(x.cat), x.id + ' cat ' + x.cat); assert.ok(D.HELP_EVIDENCE[x.ev], x.id + ' ev')
      for (const r of x.roles) assert.ok(roles.has(r), x.id + ' role ' + r)
    }
    for (const f of D.HELP_FAQ) assert.ok(f.q.en && f.q.es && f.a.en && f.a.es)
    for (const v of D.HELP_VERSIONS) assert.ok(v.en && v.es)
    for (const k of Object.keys(D.HELP_UI)) assert.ok(D.HELP_UI[k].en && D.HELP_UI[k].es, 'ui ' + k)
  })
  test(`[${name}] no client data patterns (SSN/EIN/email) and no secrets`, () => {
    const text = JSON.stringify(D)
    assert.ok(!/\b\d{3}-\d{2}-\d{4}\b/.test(text)); assert.ok(!/\b\d{2}-\d{7}\b/.test(text)); assert.ok(!/[\w.]+@[\w.]+\.[a-z]{2,}/i.test(text))
    assert.ok(!/eyJ[A-Za-z0-9_-]{20,}|sk_live|service_role|api[_-]?key/i.test(text))
  })
  test(`[${name}] never mentions another office's id, name or database`, () => {
    const text = JSON.stringify(D).toLowerCase()
    for (const [other, id] of Object.entries(IDS)) if (other !== name) assert.ok(!text.includes(id.slice(0, 8)), name + ' contains ' + other + ' id')
    for (const bad of ['nashville', 'ydrvncdedgjtcprczwpu', 'mpxgxfqdbquzkrvvejkh', 'gmail', 'refresh_token']) assert.ok(!text.includes(bad), bad)
    if (name !== 'tcr') for (const bad of ['tcr', 'tax case review']) assert.ok(!text.includes(bad), name + ' mentions ' + bad)
    if (name !== 'centurion') assert.ok(!text.includes('centurion'), name + ' mentions centurion')
  })
}
test('verified-finding statements are preserved exactly (TCR)', () => {
  const all = JSON.stringify(C.HELP_TOPICS) + JSON.stringify(C.HELP_FAQ)
  assert.match(all, /not synchronized/); assert.match(all, /does not make the client inactive/)
  assert.match(all, /Assigned To/); assert.match(all, /not be notified when a client uploads/); assert.match(all, /switched off/)
})
test('TCR screenshots/manual are not in public/ (they are served per tenant)', () => {
  assert.ok(!fs.existsSync('public/help'))
  for (const n of Object.keys(TENANTS)) if (n === 'tcr') assert.ok(fs.existsSync(`help-content/manuals/tcr/${TENANTS.tcr.HELP_MANUAL_FILE}`))
})

// ── Phase 5: AI documentation retrieval ─────────────────────────────────────
import { retrieveHelp, buildTrainingContext, roleToHelpRole } from '../src/lib/helpCenter/helpRetrieval.js'
const SENSITIVE_CONTEXT = /\b(payroll|routing\s*number|bank\s*account|account\s*number|direct\s*deposit|hourly\s*rate|annual\s*salary|salary|employee\s+ssn|social\s+security\s+number|w-?4|i-?9)\b/i
const ask = (q, o = {}) => retrieveHelp(q, C, { role: 'management', ...o }).map(x => x.id)
test('AI retrieval: the required example questions find the right section', () => {
  assert.ok(ask('How do I create a client?').includes('new-client'))
  assert.ok(ask('How do I create a case?').includes('new-case'))
  assert.ok(ask('How do I log time and copy it to Case Notes?')[0] === 'log-time')
  assert.ok(ask('How do I upload a document?').includes('documents'))
  assert.ok(ask('How do I assign a task?').includes('tasks'))
  assert.ok(ask('How do I close a case without closing the client?')[0] === 'closeout')
  assert.equal(ask('How do I export BookWIP?').includes('bookwip'), false)
  assert.ok(ask('How do I verify a payment?').includes('payments'))
})
test('AI retrieval: Spanish questions work', () => {
  assert.ok(ask('¿Cómo cierro un caso sin cerrar al cliente?', { lang: 'es' }).includes('closeout'))
  assert.ok(ask('¿Cómo registro tiempo y copio a notas?', { lang: 'es' }).includes('log-time'))
})
test('AI retrieval: unrelated or uncovered questions return nothing (no invented answers)', () => {
  assert.equal(buildTrainingContext('What is the capital of France?', C), '')
  assert.equal(buildTrainingContext('How do I reset my phone voicemail PIN?', C), '')
  assert.equal(buildTrainingContext('', C), '')
})
test('AI context block: labels evidence, names section, forbids actions, within size', () => {
  const b = buildTrainingContext('How do I assign a task?', C, { role: 'para' })
  assert.match(b, /APPROVED TRAINING DOCUMENTATION — TCR/); assert.match(b, /section tasks/)
  assert.match(b, /evidence: Confirmed in the CRM code/); assert.match(b, /do not offer to change any account/)
  assert.ok(b.length <= 2300)
  const nv = buildTrainingContext('How do I contact the client by SMS?', C, { role: 'management' })
  assert.match(nv, /Not verified/)
})
test('AI context: role filter hides management-only topics from a Para', () => {
  assert.ok(!ask('How do I use the Quick Actions?', { role: 'para' }).includes('quick-actions'))
  assert.ok(ask('How do I use the Quick Actions?', { role: 'associate' }).includes('quick-actions'))
  assert.equal(roleToHelpRole('Para'), 'para'); assert.equal(roleToHelpRole('Manager'), 'management'); assert.equal(roleToHelpRole('No Access'), 'all')
})
test('AI context never trips the ai-chat sensitive-context filter and never contains another office', () => {
  for (const x of C.HELP_TOPICS) for (const lang of ['en', 'es']) {
    const b = buildTrainingContext(C.HELP_TOPICS.find(y => y.id === x.id).title.en, C, { lang, role: 'admin' })
    assert.ok(!SENSITIVE_CONTEXT.test(b), x.id + ' ' + lang)
    assert.ok(!/centurion|nashville/i.test(b))
  }
})

test('AI retrieval works per tenant and only from that tenant\'s content', () => {
  const tx = retrieveHelp('How do I turn off a department for an office?', TENANTS.taxres, { role: 'admin' }).map(x => x.id)
  assert.ok(tx.includes('departments'))
  assert.ok(retrieveHelp('Who can open the Command Center?', TENANTS.taxres, { role: 'admin' }).map(x => x.id).includes('command-center'))
  assert.ok(retrieveHelp('Why can\'t I see bookkeeping?', TENANTS.centurion, { role: 'all' }).map(x => x.id).includes('workspace'))
  assert.ok(retrieveHelp('How do I sign in to the Centurion CRM?', TENANTS.centurion, { role: 'all' }).map(x => x.id).includes('sign-in'))
  // a TCR-only subject is not answered from another office's content
  assert.ok(!/book whip|section reports/i.test(buildTrainingContext('How do I open the Book Whip report?', TENANTS.centurion, { role: 'management' })))
  assert.ok(!/section departments|Command Center/.test(buildTrainingContext('How do I turn off a department for an office?', TENANTS.centurion, { role: 'admin' })))
  assert.ok(!/section departments|Command Center/.test(buildTrainingContext('How do I turn off a department for an office?', TENANTS.tcr, { role: 'admin' })))
  assert.equal(roleToHelpRole('Sales Rep'), 'sales')
  assert.ok(retrieveHelp('Where are the sales pages?', TENANTS.centurion, { role: 'sales' }).map(x => x.id).includes('sales-pages'))
  assert.ok(!retrieveHelp('Where are the sales pages?', TENANTS.centurion, { role: 'all' }).map(x => x.id).includes('sales-pages'))
})
test('isolation by design: help text is fetched from the database, never imported into the app bundle', () => {
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(d + '/' + e.name) : [d + '/' + e.name])
  for (const f of walk('src').filter(f => /\.(jsx?|css|json)$/.test(f))) {
    const t = fs.readFileSync(f, 'utf8')
    assert.ok(!/help-content\//.test(t), f + ' imports help-content')
  }
  const hub = fs.readFileSync('src/pages/TrainingHub.jsx', 'utf8'), ai = fs.readFileSync('src/components/AIAssistant.jsx', 'utf8')
  const lib = fs.readFileSync('src/lib/helpCenter/tenantHelp.js', 'utf8')
  assert.match(hub, /loadTenantHelp/); assert.match(ai, /loadTenantHelp/); assert.ok(!/tcrHelp|tcrHelpContent/.test(hub + ai))
  assert.match(lib, /from\('training_help_content'\)/); assert.match(lib, /data\.length !== 1/)
  assert.match(lib, /from\('training_manual_content'\)/)
  assert.match(lib, /createSignedUrl/)
  assert.match(lib, /URL\.createObjectURL/)
  assert.match(ai, /adminMode \? null : await loadTenantHelp/)
})
test('staged SQL: RLS on, own-tenant select only, no anon access, private bucket, no jobs', () => {
  const sql = fs.readFileSync('supabase/sandbox_training_help/001_training_help_content.sql', 'utf8')
  assert.match(sql, /enable row level security/); assert.match(sql, /tenant_id = \(select public\.current_tenant_id\(\)\)/)
  assert.match(sql, /revoke all on public\.training_help_content from anon/); assert.match(sql, /values \('training-manuals','training-manuals', false\)/)
  assert.ok(!/for (insert|update|delete|all)/i.test(sql)); assert.ok(!/cron\.|pg_cron|create trigger/i.test(sql))
})
