import assert from 'node:assert/strict'
import {calculateClientPaymentSnapshot as calc} from '../src/lib/clientPaymentSnapshot.mjs'
const row=(amount,payment_status,date,scheduled_date,status='')=>({tenant_id:'t',client_id:'c',amount,payment_status,date,scheduled_date,status})
const data=[row('100','Paid','2026-12-01'),row('90','Paid','2026-11-30'),row('999','Paid','2026-12-01',null,'Declined'),row('50','Scheduled',null,'2026-12-07'),row('25','Scheduled',null,'2026-12-07'),row('30','Scheduled',null,'2026-12-10'),row('20','Scheduled',null,'2026-12-06'),row('10','Scheduled',null,null),{...row('900','Paid','2026-12-01'),tenant_id:'other'},{...row('800','Paid','2026-12-01'),client_id:'other'}]
assert.deepEqual(calc(data,'2026-12-07','t','c'),{collected:100,upcoming:105,overdue:20,outstanding:135,nextDate:'2026-12-07',nextAmount:75})
console.log('PASS client payment snapshot amounts, status exclusions and exact scope')
