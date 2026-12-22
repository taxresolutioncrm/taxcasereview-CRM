// Regression tests for the TCR Training & Help Center content (node --test).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as C from '../src/lib/helpCenter/tcrHelpContent.js'

const cats = new Set(C.HELP_CATEGORIES.map(c => c.id))
const roles = new Set(C.HELP_ROLES.map(r => r.id))
test('every topic has English and Spanish title and steps', () => {
  for (const x of C.HELP_TOPICS) {
    assert.ok(x.title.en && x.title.es, x.id + ' title')
    assert.ok(x.steps.en.length > 0 && x.steps.en.length === x.steps.es.length, x.id + ' steps parity')
    if (x.note) assert.ok(x.note.en && x.note.es, x.id + ' note')
  }
})
test('categories, roles and evidence labels are valid', () => {
  for (const x of C.HELP_TOPICS) {
    assert.ok(cats.has(x.cat), x.id + ' cat'); assert.ok(C.HELP_EVIDENCE[x.ev], x.id + ' ev')
    for (const r of x.roles) assert.ok(roles.has(r), x.id + ' role ' + r)
  }
})
test('topic ids are unique and FAQ/versions have both languages', () => {
  assert.equal(new Set(C.HELP_TOPICS.map(x => x.id)).size, C.HELP_TOPICS.length)
  for (const f of C.HELP_FAQ) assert.ok(f.q.en && f.q.es && f.a.en && f.a.es)
  for (const v of C.HELP_VERSIONS) assert.ok(v.en && v.es)
})
test('screenshots and the downloadable manual exist', () => {
  for (const x of C.HELP_TOPICS) if (x.img) assert.ok(fs.existsSync('public/help/' + x.img), x.img)
  assert.ok(fs.existsSync('public' + C.HELP_MANUAL_URL))
})
test('tenant isolation: no other office name or id appears in TCR content', () => {
  const text = fs.readFileSync('src/lib/helpCenter/tcrHelpContent.js', 'utf8').toLowerCase()
  for (const bad of ['centurion', 'nashville', '8fd9a2ac', 'a0000000-0000', 'ydrvncdedgjtcprczwpu']) assert.ok(!text.includes(bad), bad)
})
test('verified-finding statements are preserved exactly', () => {
  const all = JSON.stringify(C.HELP_TOPICS) + JSON.stringify(C.HELP_FAQ)
  assert.match(all, /not synchronized/); assert.match(all, /does not make the client inactive/)
  assert.match(all, /Assigned To/); assert.match(all, /not be notified when a client uploads/); assert.match(all, /switched off/)
})
test('no client data patterns (SSN/EIN/email) in content', () => {
  const text = fs.readFileSync('src/lib/helpCenter/tcrHelpContent.js', 'utf8')
  assert.ok(!/\b\d{3}-\d{2}-\d{4}\b/.test(text)); assert.ok(!/\b\d{2}-\d{7}\b/.test(text)); assert.ok(!/[\w.]+@[\w.]+\.[a-z]{2,}/i.test(text))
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
  assert.equal(C.HELP_TENANT, '61a89aef-0e7e-4ea2-b222-44ab2024655a')
  assert.equal(roleToHelpRole('Para'), 'para'); assert.equal(roleToHelpRole('Manager'), 'management'); assert.equal(roleToHelpRole('No Access'), 'all')
})
test('AI context never trips the ai-chat sensitive-context filter and never contains another office', () => {
  for (const x of C.HELP_TOPICS) for (const lang of ['en', 'es']) {
    const b = buildTrainingContext(C.HELP_TOPICS.find(y => y.id === x.id).title.en, C, { lang, role: 'admin' })
    assert.ok(!SENSITIVE_CONTEXT.test(b), x.id + ' ' + lang)
    assert.ok(!/centurion|nashville/i.test(b))
  }
})

test('tenant gate: Help Center and AI context are only used for the TCR tenant', () => {
  const hub = fs.readFileSync('src/pages/TrainingHub.jsx', 'utf8'), ai = fs.readFileSync('src/components/AIAssistant.jsx', 'utf8')
  const hc = fs.readFileSync('src/pages/HelpCenter.jsx', 'utf8')
  assert.match(hub, /allowed=\{myTenantId===tcrHelp\.HELP_TENANT\}/)
  assert.match(ai, /appTenant === tcrHelp\.HELP_TENANT/); assert.match(ai, /!adminMode/)
  assert.match(hc, /if \(!allowed\) return/)
})
