import {useEffect,useRef,useState} from 'react'
import {supabase} from '../../lib/supabase'
const FIELDS=[
 ['deals_view','View Deal Review'],['deals_edit','Edit deals'],['deals_approve','Approve deals'],
 ['board_view','Live Sales Board'],['commissions_view','Commission Preview'],['people_manage','Manage Sales staff'],
 ['import_drafts','Import workbooks'],['allocate_payments','Allocate verified funds'],['adjust_financials','Financial adjustments']
]
const PRESETS={
 none:[],
 representative:['deals_view','deals_edit'],
 manager:['deals_view','deals_edit','deals_approve','board_view','commissions_view','people_manage'],
 administrator:FIELDS.map(([key])=>key)
}
const rightsFor=keys=>Object.fromEntries(FIELDS.map(([key])=>[key,keys.includes(key)]))
const presetFor=row=>Object.keys(PRESETS).find(p=>FIELDS.every(([key])=>Boolean(row[key])===PRESETS[p].includes(key)))||'custom'
export default function SalesUserPermissions({tenantId,userId}){
 const [rows,setRows]=useState([]),[authorized,setAuthorized]=useState(false),[loading,setLoading]=useState(true)
 const [busy,setBusy]=useState(''),[notice,setNotice]=useState(''),[selected,setSelected]=useState('')
 const lock=useRef(false),generation=useRef(0)
 useEffect(()=>{
  const g=++generation.current
  setRows([]);setSelected('');setNotice('');setAuthorized(false);setLoading(true)
  if(!tenantId||!userId){setLoading(false);return}
  ;(async()=>{try{
   const own=await supabase.rpc('shared_sales_my_access')
   if(own.error)throw own.error
   if(g!==generation.current)return
   if(own.data?.office_admin!==true)return
   setAuthorized(true)
   const result=await supabase.rpc('shared_sales_access_roster')
   if(result.error)throw result.error
   if(g===generation.current)setRows(result.data||[])
  }catch(e){if(g===generation.current)setNotice('Unable to load Sales permissions: '+e.message)}
  finally{if(g===generation.current)setLoading(false)}})()
  return()=>{generation.current++}
 },[tenantId,userId])
 const row=rows.find(x=>x.employee_id===selected)
 const change=patch=>setRows(all=>all.map(x=>x.employee_id===selected?{...x,...patch}:x))
 async function save(){
  if(!row||lock.current||!authorized)return
  const g=generation.current,id=row.employee_id
  lock.current=true;setBusy(id);setNotice('')
  try{
   const rights=rightsFor(FIELDS.filter(([k])=>row[k]).map(([k])=>k))
   const result=await supabase.rpc('shared_sales_set_access',{p_employee_id:id,p_rights:rights})
   if(result.error||result.data!==true)throw new Error(result.error?.message||'Save not acknowledged')
   const check=await supabase.rpc('shared_sales_access_roster')
   if(check.error)throw check.error
   if(g!==generation.current)return
   const saved=(check.data||[]).find(x=>x.employee_id===id)
   if(!saved||FIELDS.some(([k])=>Boolean(saved[k])!==rights[k]))throw new Error('Saved permissions could not be verified')
   setRows(check.data||[]);setNotice('Sales permissions saved and verified.')
   window.dispatchEvent(new Event('shared-sales-access-changed'))
  }catch(e){if(g===generation.current)setNotice('Permissions save or verification failed: '+e.message)}
  finally{lock.current=false;setBusy('')}
 }
 if(loading)return <p role="status">Checking Sales administration access…</p>
 if(!authorized)return notice?<p role="alert">{notice}</p>:null
 return <section style={{borderTop:'1px solid var(--br)',paddingTop:18,marginTop:20}}>
  <h3>Sales & Performance permissions</h3>
  <p style={{fontSize:12,color:'var(--t2)'}}>Select an active employee and a permission preset, or customize individual rights. These settings do not change the employee's CRM role.</p>
  <div className="fg2">
   <div className="field"><label htmlFor="sales-user-select">Employee</label><select id="sales-user-select" value={selected} disabled={!!busy} onChange={e=>{setSelected(e.target.value);setNotice('')}}><option value="">Select employee</option>{rows.map(x=><option key={x.employee_id} value={x.employee_id}>{x.employee_name}</option>)}</select></div>
   {row&&<div className="field"><label htmlFor="sales-access-preset">Sales access</label><select id="sales-access-preset" value={presetFor(row)} disabled={!!busy} onChange={e=>{if(PRESETS[e.target.value])change(rightsFor(PRESETS[e.target.value]))}}><option value="none">No Sales access</option><option value="representative">Sales Representative</option><option value="manager">Sales Manager</option><option value="administrator">Sales Administrator</option><option value="custom" disabled>Custom permissions</option></select></div>}
  </div>
  {row&&<><p style={{fontSize:12,color:'var(--t2)'}}>Sales access is office-wide under current database permissions. Administrator includes financial adjustments, imports and verified payment allocation. Office settings administration remains restricted to authorized office administrators.</p>
   <details style={{margin:'12px 0'}}><summary style={{cursor:'pointer'}}>Advanced permissions</summary><div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:10,marginTop:12}}>{FIELDS.map(([key,label])=><label key={key} style={{display:'flex',gap:8,alignItems:'center',fontSize:12}}><input type="checkbox" checked={Boolean(row[key])} disabled={!!busy} onChange={e=>change({[key]:e.target.checked})}/>{label}</label>)}</div></details>
   <button type="button" className="btn pri" disabled={!!busy} onClick={save}>{busy?'Saving…':'Save Sales permissions'}</button></>}
  {notice&&<p role="status" style={{fontSize:12,marginTop:12}}>{notice}</p>}
 </section>
}
