import '../styles/sharedSalesCenter.css'
import {useEffect,useState,useCallback} from 'react'
import {supabase} from '../lib/supabase'
import {useNavigate} from 'react-router-dom'

const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
const money=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}).format(Number(n||0))
const fmt=n=>Number(n||0).toLocaleString('en-US')

async function allRows(table,columns){
 const rows=[]
 for(let start=0;;start+=500){
  const {data,error}=await supabase.from(table).select(columns).order('id').range(start,start+499)
  if(error)throw error
  rows.push(...(data||[]))
  if(!data||data.length<500)return rows
 }
}
export default function SharedSalesBoard(){
 const navigate=useNavigate()
 const [allowed,setAllowed]=useState(null),[day,setDay]=useState(today)
 const [board,setBoard]=useState(null),[leaderboard,setLeaderboard]=useState(null),[contracts,setContracts]=useState(null)
 const [review,setReview]=useState(null),[status,setStatus]=useState('loading'),[error,setError]=useState('')
 const [recorded,setRecorded]=useState(null)
 const [period,setPeriod]=useState('month'),[customStart,setCustomStart]=useState(''),[customEnd,setCustomEnd]=useState('')
 const [full,setFull]=useState(false),[updated,setUpdated]=useState(null)
 useEffect(()=>{
  let active=true
  Promise.all([
    supabase.rpc('shared_sales_has_access',{p_permission:'board_view'}),
    supabase.rpc('shared_sales_has_access',{p_permission:'deals_view'}),
   ]).then(([boardAccess,dealAccess])=>{
     if(active)setAllowed(!boardAccess.error && boardAccess.data===true &&
                            !dealAccess.error && dealAccess.data===true)
   })
   .catch(()=>{if(active)setAllowed(false)})
  return()=>{active=false}
 },[])
 const refresh=useCallback(async()=>{
  if(allowed!==true)return
  try{
   const [b,l,c,r,d,i]=await Promise.all([
     supabase.rpc('shared_sales_scoreboard',{p_day:day}),
     supabase.rpc('shared_sales_leaderboard',{p_day:day}),
     supabase.rpc('shared_sales_booked_new_contracts',{p_day:day}),
     supabase.rpc('shared_sales_reconciliation'),
     allRows('shared_sales_deals','id,contract_total,signed_on,opener,closer,reviewed,voided'),
     allRows('shared_sales_installments','id,deal_id,due_on,amount_due')
   ])
   if(b.error||l.error||c.error||r.error)throw new Error(b.error?.message||l.error?.message||c.error?.message||r.error?.message)
   if(b.data?.source!=='verified_sales_payment_ledger'||b.data?.banked_date_source!=='merchant_funded_date')throw new Error('Financial source failed verification')
   if(!Array.isArray(d)||!Array.isArray(i))throw new Error('Sales record read failed; totals unavailable')
   setRecorded({deals:d.filter(x=>!x.voided),installments:i});setBoard(b.data);setLeaderboard(l.data);setContracts(c.data);setReview(r.data)
   setStatus('ready');setError('');setUpdated(new Date())
  }catch(e){setStatus('stale');setError(e.message||'Unverified financial data')}
 },[allowed,day])
 useEffect(()=>{
  if(!allowed)return
  setStatus('loading')
  refresh()
  const timer=setInterval(refresh,15000)
  const show=()=>{if(!document.hidden)refresh()}
  document.addEventListener('visibilitychange',show)
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',show)}
 },[refresh,allowed])
 async function toggleTV(){
  try{
   if(document.fullscreenElement){await document.exitFullscreen();setFull(false)}
   else{await document.getElementById('nash-sales-tv').requestFullscreen();setFull(true)}
  }catch{setError('Your browser blocked fullscreen.')}
 }
 if(allowed===null)return <div style={{padding:24}}>Verifying private Sales Team access…</div>
 if(!allowed)return <div role="alert" style={{padding:24}}>Office Sales Board is restricted to authorized Sales Team accounts and the verified platform owner.</div>
 const ready=status==='ready'
 const monthStart=day.slice(0,7)+'-01'
 const monthEnd=new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7)),0)).toISOString().slice(0,10)
 const weekStart=new Date(day+'T00:00:00Z');weekStart.setUTCDate(weekStart.getUTCDate()-weekStart.getUTCDay())
 const weekEnd=new Date(weekStart);weekEnd.setUTCDate(weekEnd.getUTCDate()+6)
 const [from,to]=period==='today'?[day,day]:period==='week'?[weekStart.toISOString().slice(0,10),weekEnd.toISOString().slice(0,10)]:period==='custom'?[customStart,customEnd]:[monthStart,monthEnd]
 const validRange=Boolean(from&&to&&from<=to)
 const inRange=(date,start,end)=>Boolean(date&&start&&end&&date>=start&&date<=end)
 const deals=recorded?.deals||[]
 const ids=new Set(deals.map(d=>d.id))
 const installments=(recorded?.installments||[]).filter(i=>ids.has(i.deal_id))
 const sum=(rows,key)=>rows.reduce((n,r)=>n+Number(r[key]||0),0)
 const signed=(start,end)=>deals.filter(d=>inRange(d.signed_on,start,end))
 const scheduled=(start,end)=>installments.filter(i=>inRange(i.due_on,start,end))
 const unknown=deals.filter(d=>!d.signed_on)
 const periodRows=validRange?signed(from,to):[]
 function recordedRanks(key){const totals=new Map();for(const d of periodRows){const name=String(d[key]||'').trim();if(!name)continue;const k=name.toLowerCase();const r=totals.get(k)||{name,count:0,total:0};r.count++;r.total+=Number(d.contract_total||0);totals.set(k,r)}return [...totals.values()].sort((a,b)=>b.total-a.total)}
 const complete=ready&&Number(board?.reviewed_deals)>0&&Number(review?.deals_pending)===0&&Number(review?.unlinked_confirmed_payments)===0&&Number(review?.unresolved_reversals)===0
 const tiles=[
  ['Recorded contracts signed today',sum(signed(day,day),'contract_total'),'Includes pending review; signed dates only'],
  ['Recorded installments scheduled today',sum(scheduled(day,day),'amount_due'),fmt(scheduled(day,day).length)+' recorded installments; not deposits'],
  ['Banked today',board?.banked_today,fmt(board?.banked_count_today)+' confirmed merchant payments linked to approved deals'],
  ['Recorded contracts signed this month',sum(signed(monthStart,monthEnd),'contract_total'),fmt(signed(monthStart,monthEnd).length)+' dated contracts; includes pending review'],
  ['Recorded installments due this month',sum(scheduled(monthStart,monthEnd),'amount_due'),'Net recorded schedule including adjustments; not deposits'],
  ['Banked this month',board?.banked_month,'Verified linked deposits only; unmatched funds excluded']
 ]
 const tileStyle={background:'#112d46',borderRadius:14,border:'1px solid #315473',padding:full?27:20}
 const headingStyle={fontWeight:750,color:'#c4d8e9',fontSize:full?17:14}
 function rankList(title,rows){
  return <section style={{...tileStyle,padding:full?22:16}}>
   <h2 style={{fontSize:full?23:18,margin:'0 0 11px'}}>{title}</h2>
   <div style={{display:'grid',gridTemplateColumns:'1.25fr 1fr 1fr',fontSize:12,color:'#9fbcd3',paddingBottom:8,borderBottom:'1px solid #355673'}}>
    <span>Employee</span><span>Booked contracts</span><span>Banked payments</span>
   </div>
   {(rows||[]).slice(0,12).map((r,i)=><div key={r.name+i} style={{display:'grid',gridTemplateColumns:'1.25fr 1fr 1fr',gap:8,padding:'10px 0',borderBottom:'1px solid #274660',fontSize:full?17:14}}>
    <span>{i+1}. {r.name}</span><span>{money(r.booked)}</span><strong style={{color:'#7cf1b2'}}>{money(r.banked)}</strong>
   </div>)}
   {!(rows||[]).length&&<p style={{color:'#a1b9d0'}}>No verified sales by employee for this month.</p>}
  </section>
 }
 return <div className="ssc-tv" id="nash-sales-tv" style={{minHeight:'100vh',boxSizing:'border-box',padding:full?34:22,background:'#071b30',color:'#f3f7ff',fontFamily:'system-ui,sans-serif'}}>
  <header style={{display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:14,marginBottom:20}}>
   <div><div style={{letterSpacing:2,color:'#87aecf',fontSize:11,fontWeight:800}}>PRIVATE SALES PERFORMANCE</div>
    <h1 style={{fontSize:full?37:28,margin:'8px 0'}}>Live Sales & Performance Board</h1>
    <div style={{color:'#b0c7db',fontSize:13}}>Contracts signed, scheduled installments and confirmed bank deposits are separate metrics</div></div>
   <div className="ssc-tv-controls" style={{display:'flex',alignItems:'center',flexWrap:'wrap',gap:8}}>
    <input aria-label="Board date" type="date" value={day} onChange={e=>{if(e.target.value)setDay(e.target.value)}} style={{padding:8,borderRadius:6}}/>
    <button onClick={refresh} style={{padding:9,cursor:'pointer'}}>Refresh</button>
    <button onClick={toggleTV} style={{padding:9,cursor:'pointer'}}>{full?'Exit fullscreen':'TV fullscreen'}</button>
    {!full&&<button onClick={()=>navigate('/sales-deals')} style={{padding:9,cursor:'pointer'}}>Deal review</button>}
    {!full&&<button onClick={()=>navigate('/sales-commissions')} style={{padding:9,cursor:'pointer'}}>Commissions</button>}
   </div>
  </header>
  <div className="ssc-board-status" role="status" style={{color:complete?'#79ecae':'#f2bd65',fontWeight:750,marginBottom:14}}>
   {complete?'● VERIFIED & RECONCILED · auto-refresh every 15 seconds':ready?'● RECONCILIATION REQUIRED · recorded sales include drafts; banked totals include verified linked funds only':'● LOADING / UNAVAILABLE · financial data not current'}
   {updated&&' · '+updated.toLocaleTimeString('en-US',{timeZone:'America/New_York'})+' ET'}
  </div>
  {error&&<div role="alert" style={{padding:13,background:'#702e38',borderRadius:8,marginBottom:12}}>Financial refresh failed: {error}. Unverified figures are hidden.</div>}
  {ready&&Number(review?.unresolved_reversals)>0&&<div role="status" style={{background:'#3b3221',padding:11,borderRadius:8,marginBottom:14}}>
    {fmt(review.unresolved_reversals)} refund/dispute records require review. Commission payouts remain disabled.
  </div>}
  <main className="ssc-board-grid" style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:12}}>
   {tiles.map(([label,value,detail],index)=><section key={label} style={{...tileStyle,background:index===2||index===5?'#103948':'#102b43'}}>
    <div style={headingStyle}>{label}</div>
    <div style={{fontVariantNumeric:'tabular-nums',fontWeight:850,fontSize:full?41:30,margin:'13px 0'}}>{ready?money(value):'—'}</div>
    <div style={{color:'#98b5d0',fontSize:12}}>{ready?detail:'Data unavailable'}</div>
   </section>)}
  </main>
  {ready&&<section style={{...tileStyle,marginTop:16}}>
   <h2 style={{margin:'0 0 10px'}}>Recorded sales activity — not approved revenue</h2>
   <p style={{color:'#b0c7db'}}>All recorded non-cancelled deals: {fmt(deals.length)} · {money(sum(deals,'contract_total'))}. Missing signed date: {fmt(unknown.length)} · {money(sum(unknown,'contract_total'))}; excluded from dated contract totals and rankings.</p>
   <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
    <label>Activity period <select aria-label="Activity period" value={period} onChange={e=>setPeriod(e.target.value)}><option value="today">Selected day</option><option value="week">Week (Sun–Sat)</option><option value="month">Month</option><option value="custom">Custom range</option></select></label>
    {period==='custom'&&<><label>From <input type="date" value={customStart} onChange={e=>setCustomStart(e.target.value)}/></label><label>To <input type="date" value={customEnd} onChange={e=>setCustomEnd(e.target.value)}/></label></>}
   </div>
   {validRange?<><p>{from} to {to} · {fmt(periodRows.length)} dated contracts · {money(sum(periodRows,'contract_total'))} recorded contracts · {money(sum(scheduled(from,to),'amount_due'))} scheduled installments</p>
   <div className="ssc-leaderboards" style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:14}}>
    {['opener','closer'].map(key=><section key={key}><h3>{key==='opener'?'Recorded openers / sources':'Recorded closers'}</h3>{recordedRanks(key).map(r=><div key={r.name} style={{display:'flex',justifyContent:'space-between',gap:8,padding:'6px 0',borderBottom:'1px solid #274660'}}><span>{r.name} · {r.count}</span><strong>{money(r.total)}</strong></div>)}{!recordedRanks(key).length&&<p>No dated recorded contracts for this period.</p>}</section>)}
   </div></>:<p>Choose a valid start and end date.</p>}
  </section>}
  <div className="ssc-leaderboards" style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:14,marginTop:16}}>
    {rankList('Verified openers — this month',ready?leaderboard?.openers:[])}
    {rankList('Verified closers — this month',ready?leaderboard?.closers:[])}
  </div>
  <footer style={{color:'#adc2d5',fontSize:12,marginTop:18}}>
    All values are read-only. Booked contract amounts use signed dates; installment amounts use due dates; banked amounts use verified merchant funded dates. Recorded sales are operational references, not approved revenue or cash. Pending/failed/unlinked payments are excluded from banked totals. Partial-reconciliation totals must not be treated as complete office sales. This office TV view requires an authorized, signed-in CRM user.
  </footer>
 </div>
}
