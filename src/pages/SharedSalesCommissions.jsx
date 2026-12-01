import '../styles/sharedSalesCenter.css'
import {useEffect,useState,useCallback} from 'react'
import {supabase} from '../lib/supabase'
import {useNavigate} from 'react-router-dom'

const monthNow=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit'}).format(new Date())+'-01'
const money=x=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(x||0))
const dateUS=x=>x?new Date(x+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}):'—'

export default function SharedSalesCommissions(){
  const navigate=useNavigate()
  const [allowed,setAllowed]=useState(null)
  const [month,setMonth]=useState(monthNow)
  const [data,setData]=useState(null)
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    supabase.rpc('shared_sales_has_access',{p_permission:'commissions_view'}).then(({data,error})=>{
      if(active)setAllowed(!error&&data===true)
    }).catch(()=>{if(active)setAllowed(false)})
    return()=>{active=false}
  },[])
  const load=useCallback(async()=>{
    if(!allowed)return
    setLoading(true);setError('')
    try{
      const {data,error}=await supabase.rpc('shared_sales_commission_preview',{p_month:month})
      if(error||!data)throw new Error(error?.message||'No data returned')
      if(data.payable!==false)throw new Error('Unsafe commission status: payout blocked')
      setData(data)
    }catch(e){setData(null);setError(e.message||'Unable to read verified commission estimates')}
    finally{setLoading(false)}
  },[allowed,month])
  useEffect(()=>{load()},[load])
  if(allowed===null)return <div style={{padding:24}}>Verifying Sales Team access…</div>
  if(!allowed)return <div role="alert" style={{padding:24}}>This Office financial workspace is restricted to authorized Office staff and the verified platform owner.</div>
  const openerRows=data?.opener_weekly||[],closerRows=data?.closer_next_day||[]
  return <div className="ssc-page ssc-commissions" style={{padding:'24px 28px',maxWidth:1150,color:'var(--tx)'}}>
    <div className="ssc-hero" style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:14,flexWrap:'wrap'}}>
      <div><h1 style={{margin:'0 0 6px'}}>Sales & Commission Center</h1>
      <p style={{color:'var(--t2)',margin:0}}>Read-only estimates tied to confirmed merchant funding</p></div>
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        <button type="button" onClick={()=>navigate('/sales-deals')}>Deal Review</button>
        <button type="button" onClick={()=>navigate('/sales-board')}>TV Board</button>
      </div>
    </div>
    <p style={{color:'var(--t2)',marginTop:0}}>Finance review workspace · estimates only · no payroll disbursements</p>
    <div className="ssc-status" role="status" style={{padding:14,border:'1px solid var(--b1)',borderRadius:10,margin:'16px 0',background:'var(--s2)'}}>
      <strong>{data?.status==='PREVIEW_APPROVED_RATES'?'Approved rate assumptions — preview only':'Draft — commission rates and policies require approval'}</strong>
      <div style={{marginTop:6,fontSize:13}}>No commissions are payable from this page. Trainer, employee departures, and reassignment rules are pending business approval.</div>
    </div>
    <div className="ssc-controls" style={{display:'flex',gap:10,alignItems:'center',flexWrap:'wrap',marginBottom:16}}>
      <label>Month <input aria-label="Commission month" type="month" value={month.slice(0,7)} onChange={e=>setMonth(e.target.value+'-01')}/></label>
      <button type="button" onClick={load} disabled={loading}>Refresh verified records</button>
      <span style={{color:'var(--t3)',fontSize:12}}>Opener weeks: Sunday–Saturday · Closer dates: day after funding</span>
    </div>
    {error&&<p role="alert" style={{color:'var(--bad)'}}>Unable to load commission preview: {error}</p>}
    {loading?<p>Loading private commission estimates…</p>:!error&&<>
      <section className="ssc-table-card" style={{marginTop:20}}>
        <h2 style={{fontSize:18}}>Opener weekly estimates</h2>
        <div style={{overflowX:'auto'}}>
          <table style={{width:'100%',borderCollapse:'collapse'}}>
            <thead><tr>{['Opener','Week starting','Verified banked','Draft commission'].map(h=><th key={h} style={{textAlign:'left',padding:10,borderBottom:'1px solid var(--b1)'}}>{h}</th>)}</tr></thead>
            <tbody>{openerRows.map((r,i)=><tr key={i}><td style={{padding:10}}>{r.person}</td><td>{dateUS(r.week_start)}</td><td>{money(r.banked)}</td><td>{money(r.commission)}</td></tr>)}</tbody>
          </table>
          {!openerRows.length&&<p className="ssc-empty" style={{color:'var(--t3)',padding:12}}>No verified opener payments in this period. Start in Sales Deal Review to match records.</p>}
        </div>
      </section>
      <section className="ssc-table-card" style={{marginTop:24}}>
        <h2 style={{fontSize:18}}>Closer next-day estimates</h2>
        <div style={{overflowX:'auto'}}>
          <table style={{width:'100%',borderCollapse:'collapse'}}>
            <thead><tr>{['Closer','Proposed payout date','Verified banked','Draft commission'].map(h=><th key={h} style={{textAlign:'left',padding:10,borderBottom:'1px solid var(--b1)'}}>{h}</th>)}</tr></thead>
            <tbody>{closerRows.map((r,i)=><tr key={i}><td style={{padding:10}}>{r.person}</td><td>{dateUS(r.payout_date)}</td><td>{money(r.banked)}</td><td>{money(r.commission)}</td></tr>)}</tbody>
          </table>
          {!closerRows.length&&<p className="ssc-empty" style={{color:'var(--t3)',padding:12}}>No verified closer payments in this period. Pending amounts will not appear as payable commissions.</p>}
        </div>
      </section>
    </>}
    <p style={{fontSize:12,color:'var(--t3)',marginTop:25}}>House, Internet, Professionals, and (none) are excluded from opener commission. Payments must be linked to a verified CRM client and approved sales installment before appearing. This is a reconciliation preview only.</p>
  </div>
}
