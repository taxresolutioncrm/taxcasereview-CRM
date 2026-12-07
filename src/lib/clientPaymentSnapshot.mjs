const norm=v=>String(v??'').trim().toLowerCase()
const negative=new Set(['failed','declined','canceled','cancelled','refunded','void','voided','reversed','chargeback','returned','disputed','rejected'])
const paid=new Set(['paid','cleared','funded','settled','succeeded','successful','completed'])
const amount=p=>{const n=Number(String(p.amount??'').replace(/[$,]/g,''));return Number.isFinite(n)?Math.round(n*100):0}
const date=v=>/^\d{4}-\d{2}-\d{2}/.test(String(v??''))?String(v).slice(0,10):''
export function calculateClientPaymentSnapshot(rows,today,tenantId,clientId){
 const out={collected:0,upcoming:0,overdue:0,outstanding:0,nextDate:null,nextAmount:0}
 for(const p of rows){
  if(String(p.tenant_id)!==String(tenantId)||String(p.client_id)!==String(clientId))continue
  const states=[norm(p.payment_status),norm(p.status)]
  if(states.some(s=>negative.has(s)))continue
  const status=states[0]||states[1],n=amount(p),when=date(p.scheduled_date)
  if(paid.has(status)&&date(p.date).slice(0,7)===today.slice(0,7)&&date(p.date)<=today)out.collected+=n
  if(status!=='scheduled')continue
  out.outstanding+=n
  if(!when)continue
  if(when<today){out.overdue+=n;continue}
  out.upcoming+=n
  if(!out.nextDate||when<out.nextDate){out.nextDate=when;out.nextAmount=n}else if(when===out.nextDate)out.nextAmount+=n
 }
 for(const key of ['collected','upcoming','overdue','outstanding','nextAmount'])out[key]/=100
 return out
}
