// Regression tests for workflows verified in the TCR training audit (Dec 22, 2026).
// SOURCE-LEVEL: reads source only; sends no email, SMS, fax or payment and never touches Gmail.
// Run: node --test scripts/test-tcr-verified-workflows.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const rd = f => fs.readFileSync(f, 'utf8')
const cases = rd('src/pages/Cases.jsx'), clients = rd('src/pages/Clients.jsx'), time = rd('src/pages/TimeEntry.jsx')
const guard = rd('src/components/ClientVisitGuard.jsx'), deadlines = rd('src/pages/Deadlines.jsx')
const portal = rd('supabase/functions/portal-action/index.ts'), reports = rd('src/pages/Reports.jsx')

test('client/case separation: case notes use case_notes (tenant-filtered, edit tracking)', () => {
  assert.match(cases, /from\('case_notes'\)\.select\('id,case_id,note,author,created_at,last_edited_at/)
  assert.match(cases, /\.eq\('tenant_id', myTenantId\)\.eq\('case_id', caseId\)/)
})
test('case status change updates only the case and writes the automatic client note', () => {
  assert.match(cases, /from\('cases'\)\.update\(\{ status: s \}\)/)
  assert.match(cases, /Case status changed: \$\{prevStatus\} → \$\{s\}/)
  assert.ok(!/from\('clients'\)\.update/.test(cases))
})
test('client file status is its own Active/Inactive control', () => {
  assert.match(clients, /\['Active','Inactive'\]\.includes\(nextStatus\)/)
})
test('Log Time: Copy to Notes / Time Entry Only choice and atomic save RPC', () => {
  assert.match(time, /Choose Copy to Notes or Time Entry Only/)
  assert.match(time, /rpc\('shared_save_time_with_note'/); assert.match(time, /p_request_id:requestId\.current/)
})
test('Account Documentation prompt is gated by the office setting (currently off for TCR)', () => {
  assert.match(guard, /rpc\('client_visit_required'\)/)
  assert.match(guard, /I verify that I have documented all activity for this account visit\./)
})
test('tasks: Client View Add Task includes an assignee (difference from Nashville)', () => {
  assert.match(clients, /assignedTo:taskAssignedTo\|\|null/)
})
test('deadlines: separate stores, no cross-writes from Cases', () => {
  assert.match(deadlines, /from\('deadlines'\)\.insert/); assert.ok(!/from\('deadlines'\)/.test(cases))
})
test('portal upload function sends no staff notification (gap T-6)', () => {
  assert.ok(!/notif|send-email|client_notes/i.test(portal), 'a notification appeared; update the manual and register')
})
test('Quick Actions: the eleven verified actions are present', () => {
  for (const l of ['Schedule', 'Add Task', 'Send Fax', 'E-Signature', 'Pre-Fill 8821/2848', 'Pre-Fill State POA', 'Addendum', 'Rewrite', 'Client Portal', 'Tax Organizer', 'AI Call'])
    assert.ok(clients.includes(`label="${l}"`), l)
})
test('no Initial sales payment panel in TCR (difference from Nashville)', () => {
  assert.ok(!clients.includes('Initial sales payment'))
})
test('reports include Unviewed Accounts and Book Whip tabs', () => {
  assert.match(reports, /key:'unviewed'/); assert.match(reports, /key:'bookwhip'/)
})
test('documentation work must not touch Gmail: help files reference no mail code', () => {
  for (const f of ['src/pages/HelpCenter.jsx', 'src/lib/helpCenter/tcrHelpContent.js', 'src/lib/helpCenter/helpRetrieval.js'])
    assert.ok(!/gmail|oauth|refresh_token|client_secret/i.test(rd(f)), f)
})
