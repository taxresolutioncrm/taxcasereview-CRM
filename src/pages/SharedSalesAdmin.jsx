import {useEffect,useRef,useState} from 'react'
import {useNavigate} from 'react-router-dom'
import {supabase} from '../lib/supabase'

export default function SharedSalesAdmin(){
 const navigate=useNavigate()
 const [authorized,setAuthorized]=useState(null)
 const [rates,setRates]=useState({opener_rate:0,closer_rate:0,approved:false})
 const [busy,setBusy]=useState(''),[notice,setNotice]=useState('')
 const saving=useRef(false)
 useEffect(()=>{let active=true;(async()=>{
  try{
   const own=await supabase.rpc('shared_sales_my_access')
   if(own.error)throw own.error
   if(!active)return
   setAuthorized(own.data?.office_admin===true)
   if(own.data?.office_admin!==true)return
   const rate=await supabase.rpc('shared_sales_get_rates')
   if(rate.error)throw rate.error
   if(active){setRates(rate.data||{opener_rate:0,closer_rate:0,approved:false})}
  }catch(e){if(active){setAuthorized(false);setNotice(e.message)}}
 })();return()=>{active=false}},[])
 const save=async(id,fn)=>{
  if(saving.current)return
  saving.current=true;setBusy(id);setNotice('')
  try{
   const {data,error}=await fn()
   if(error||data!==true)throw new Error(error?.message||'Save not acknowledged by server')
   setNotice('Saved. Office-specific access and rates remain isolated.')
   window.dispatchEvent(new CustomEvent('shared-sales-access-changed'))
  }catch(e){setNotice('Not saved: '+e.message)}
  finally{saving.current=false;setBusy('')}
 }
 const panel={border:'1px solid var(--br)',borderRadius:10,background:'var(--s2)',padding:16}
 return <main style={{padding:24,color:'var(--tx)',maxWidth:1180}}>
  <div style={{display:'flex',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}>
   <div><h1>Sales Settings</h1><p style={{color:'var(--t2)'}}>Office-specific commission rates and business configuration.</p></div>
   <button className="btn sec" type="button" onClick={()=>navigate('/sales-deals')}>Back to Deal Review</button>
  </div>
  {notice&&<p role="status" style={panel}>{notice}</p>}
  {authorized===null?<p>Checking office permissions…</p>:!authorized?<p role="alert">Only an authorized office administrator can configure Sales access.</p>:<>
  <section style={{...panel,marginTop:18}}><h2>Employee Sales Access</h2><p style={{fontSize:12,color:'var(--t2)'}}>Manage employee access in Settings → Users.</p><button type="button" className="btn sec" onClick={()=>navigate('/settings?tab=users')}>Manage Sales permissions</button></section>
  <section style={{...panel,marginTop:16}}>
   <h2>Office Commission Estimates</h2><p style={{fontSize:12}}>Rates are office-specific; previews never initiate payable commissions or payroll transfers.</p>
   <div style={{display:'flex',flexWrap:'wrap',gap:14}}>
    {['opener_rate','closer_rate'].map(key=><label key={key}>{key==='opener_rate'?'Opener':'Closer'} (%)
     <input type="number" aria-label={key} min="0" max="100" step=".01" disabled={!!busy}
      style={{display:'block',maxWidth:130}}
      value={Number((rates[key]*100).toFixed(2))}
      onChange={e=>setRates(r=>({...r,[key]:Number(e.target.value)/100}))}/>
    </label>)}
    <label style={{display:'flex',alignItems:'center',gap:8}}>
     <input type="checkbox" checked={!!rates.approved} disabled={!!busy}
      onChange={e=>setRates(r=>({...r,approved:e.target.checked}))}/> Rate assumptions reviewed
    </label>
   </div>
   <button className="btn" type="button" style={{marginTop:12}} disabled={!!busy}
    onClick={()=>save('rates',()=>{
     if(!Number.isFinite(rates.opener_rate)||!Number.isFinite(rates.closer_rate)||rates.opener_rate<0||rates.closer_rate<0||rates.opener_rate>1||rates.closer_rate>1)
      return Promise.resolve({error:{message:'Rates must be between 0 and 100 percent'}})
     return supabase.rpc('shared_sales_set_rates',{p_opener_rate:rates.opener_rate,p_closer_rate:rates.closer_rate,p_approved:rates.approved})
    })}>{busy==='rates'?'Saving…':'Save commission assumptions'}</button>
  </section>
  </>}
 </main>
}