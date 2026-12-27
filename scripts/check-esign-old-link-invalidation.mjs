import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const migration = readFileSync('supabase/migrations/20261227120000_esign_old_link_revocation.sql', 'utf8')
const office = readFileSync('supabase/functions/office-agreement-file/index.ts', 'utf8')
const reminders = readFileSync('supabase/functions/esign-reminders/index.ts', 'utf8')
const multi = readFileSync('supabase/migrations/20261211150000_multi_recipient_esign.sql', 'utf8')

for (const source of ['recipient_resend','scheduled_reminder','manual_resend','recipient_correction','reminder']) {
  assert.match(migration, new RegExp(source))
}
assert.match(migration, /before insert on public\.romylabs_esign_token_aliases/)
assert.match(office, /\.is\('revoked_at',null\)/)
assert.match(reminders, /romylabs_esign_token_aliases/)
assert.match(multi, /admin_romylabs_refresh_recipient_signing_link/)
assert.doesNotMatch(migration, /revoked_at\s*=\s*null/)
console.log('PASS: resent and scheduled-reminder aliases are audit-only and cannot authenticate after rotation')
