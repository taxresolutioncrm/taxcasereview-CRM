import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const t=readFileSync('src/pages/TimeEntry.jsx','utf8'),c=readFileSync('src/pages/Clients.jsx','utf8'),s=readFileSync('supabase/migrations/20261215090000_shared_atomic_time_notes.sql','utf8');
for(const x of ['Copy to Notes','Time Entry Only','saveLock.current','requestId.current','shared_save_time_with_note','taxres:client-note-saved'])assert.ok(t.includes(x),x);
assert.ok(c.includes("addEventListener('taxres:client-note-saved'"));
for(const x of ['SECURITY INVOKER','current_employee_permission','pg_advisory_xact_lock','recorded_by_employee_id','performed_by_employee_id','visible_to_client','FROM PUBLIC,anon'])assert.ok(s.includes(x),x);
assert.ok(!s.includes('hours,rate,amount'));
console.log('PASS Round 8 source contract (not database or browser E2E)');

assert.ok(c.includes("query().eq('client_id',String(clientId))"));
assert.ok(c.includes("query().is('client_id',null).eq('clientname',clientName)"));
assert.ok(c.includes('queryClientNotes(name,detail.id)'));
assert.ok(c.includes('queryClientNotes(clientName,clientId)'));
assert.ok(!c.includes("name.replace(/[\"\\\\]/g,'\\\\    function reload()"));
