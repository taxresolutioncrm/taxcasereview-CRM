import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {CALENDAR_ZONES,localDateKey,localAppointmentInstant,zoneTime,searchClientDocuments} from '../src/lib/sharedWishlistRound5.mjs'
process.env.TZ='America/New_York'
assert.equal(localDateKey(new Date('2026-12-08T01:00:00Z')),'2026-12-07')
assert.equal(localAppointmentInstant('2026-07-01','12:00').toISOString(),'2026-07-01T16:00:00.000Z')
assert.equal(localAppointmentInstant('2026-12-07','12:00').toISOString(),'2026-12-07T17:00:00.000Z')
assert.equal(localAppointmentInstant('2026-03-08','02:30'),null)
assert.equal(CALENDAR_ZONES.length,6)
assert.match(zoneTime(localAppointmentInstant('2026-12-07','00:30'),'Pacific/Honolulu'),/Dec 6/)
const docs=[{id:'1',tenant_id:'t',client_id:'c',file_name:'IRS Notice.pdf',client_document_folder_id:'b'},{id:'2',tenant_id:'other',client_id:'c',file_name:'IRS Notice.pdf',client_document_folder_id:'b'}]
const folders=[{id:'a',name:'Tax Records'},{id:'b',name:'2024',parent_folder_id:'a'}]
assert.deepEqual(searchClientDocuments(docs,folders,'notice records 2024','t','c').map(x=>x.id),['1'])
assert.equal(searchClientDocuments(docs,folders,'missing','t','c').length,0)
const calendar=readFileSync('src/pages/Calendar.jsx','utf8'),clients=readFileSync('src/pages/Clients.jsx','utf8')
assert.ok(calendar.includes("request.select('*').single()")&&calendar.includes('saveLock.current=true')&&calendar.includes('date:localDateKey(d)'))
assert.ok(clients.includes('searchClientDocuments(docs,customFolders')&&clients.includes("client_id:String(detail.id)")&&clients.includes("onClick={()=>openTaskComposer(title)}"))
assert.ok(!['alert(','confirm(','prompt('].some(x=>clients.includes(x)))
console.log('PASS Round 5 local dates, DST, zone rollover, exact-scope document search and source contracts')

assert.ok(calendar.includes("role === 'Super Admin' ? String(user?.email || '').trim() : ''"))
assert.ok(!calendar.includes("!myTenantId||!employeeName||!can('edit','calendar')"))
assert.ok(calendar.includes("!myTenantId||!calendarActor||!can('edit','calendar')"))
