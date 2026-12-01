import {useEffect,useMemo,useState} from 'react'
import {supabase} from '../lib/supabase'
import {useApp} from '../context/AppContext'

const escapeCell = value => {
 if(value===null||value===undefined)return ''
 const v=String(value)
 return /^\s*[=+\-@]/.test(v)?"'"+v:v
}
function isBusiness(type){
 const s=String(type||'').toLowerCase()
 return /business|corporation|corp\b|llc\b|partnership|entity|s-corp|c-corp/.test(s)
}
function isIndividual(type){
 const s=String(type||'').toLowerCase()
 return /individual|personal|person|married|joint/.test(s)
}
function categories(type){
 const s=String(type||'').toLowerCase()
 const biz=isBusiness(s),person=isIndividual(s)
 if(/both|mixed/.test(s)||biz&&person)return ['Individuals','Businesses']
 if(biz)return ['Businesses']
 return ['Individuals'] // preserve unclassified client roster; mark source classification
}
async function allRows(table,columns,order){
 const rows=[]
 for(let start=0;start<250000;start+=500){
  let q=supabase.from(table).select(columns).range(start,start+499)
  if(order)q=q.order(order)
  const {data,error}=await q
  if(error)throw error
  rows.push(...data||[])
  if(!data||data.length<500)return rows
 }
 throw new Error('Roster exceeds the export safety limit; contact your office administrator')
}
export default function SharedBookWIP(){
 const {myTenantId}=useApp()
 const [clients,setClients]=useState([]),[lastDates,setLastDates]=useState(new Map())
 const [loading,setLoading]=useState(true),[error,setError]=useState('')
 const [search,setSearch]=useState(''),[filter,setFilter]=useState('All')
 const [exporting,setExporting]=useState(false),[exportError,setExportError]=useState('')
 const [revision,setRevision]=useState(0)
 useEffect(()=>{
  let active=true
  setClients([]);setLastDates(new Map());setLoading(true);setError('')
  if(!myTenantId){setLoading(false);setError('Office context unavailable');return()=>{active=false}}
  ;(async()=>{
   try{
    const roster=await allRows('clients','id,name,"clientType",business_name,tenant_id,deleted_at','name')
    if(!active)return
    const scoped=roster.filter(c=>c.tenant_id===myTenantId&&!c.deleted_at)
    setClients(scoped)
    try{
     const entries=await allRows('billing_time_entries','client_id,client_name,date,tenant_id','date')
     if(!active)return
     const byId=new Map(),byName=new Map()
     for(const row of entries){
      if(row.tenant_id!==myTenantId||!row.date)continue
      if(row.client_id && (!byId.has(row.client_id)||byId.get(row.client_id)<row.date))byId.set(row.client_id,row.date)
      const name=String(row.client_name||'').trim().toLowerCase()
      if(name && (!byName.has(name)||byName.get(name)<row.date))byName.set(name,row.date)
     }
     setLastDates(new Map(scoped.map(c=>[c.id,byId.get(c.id)||byName.get(String(c.name||'').trim().toLowerCase())||null])))
    }catch(e){setError('Billing-date lookup unavailable. Full client roster is still shown: '+e.message)}
   }catch(e){if(active)setError('Cannot load Book WIP roster: '+e.message)}
   finally{if(active)setLoading(false)}
  })()
  return()=>{active=false}
 },[myTenantId,revision])
 const roster=useMemo(()=>clients.filter(c=>{
  if(!String(c.name||'').toLowerCase().includes(search.trim().toLowerCase()))return false
  return filter==='All'||categories(c.clientType).includes(filter)
 }),[clients,search,filter])
 const counts=useMemo(()=>({
  individuals:clients.filter(c=>categories(c.clientType).includes('Individuals')).length,
  businesses:clients.filter(c=>categories(c.clientType).includes('Businesses')).length,
 }),[clients])
 async function exportWorkbook(){
  if(loading||exporting||!clients.length)return
  setExporting(true);setExportError('')
  try{
   const lib=await import('xlsx'),XLSX=lib.default||lib
   const book=XLSX.utils.book_new()
   const headers=['Client','Type','Business Name','Last Billed Task Date','Client ID']
   for(const sheet of ['Individuals','Businesses']){
    const output=[headers]
    for(const c of clients.filter(x=>categories(x.clientType).includes(sheet))){
     output.push([
      escapeCell(c.name),
      escapeCell(c.clientType||'Unclassified — review'),
      escapeCell(c.business_name),
      lastDates.get(c.id)||'',
      escapeCell(c.id)
     ])
    }
    XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(output),sheet)
   }
   const arr=XLSX.write(book,{bookType:'xlsx',type:'array'})
   const url=URL.createObjectURL(new Blob([arr],{
    type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
   }))
   const anchor=document.createElement('a')
   anchor.href=url
   anchor.download='book-wip-'+new Date().toISOString().slice(0,10)+'.xlsx'
   document.body.appendChild(anchor);anchor.click();anchor.remove()
   setTimeout(()=>URL.revokeObjectURL(url),1500)
  }catch(e){setExportError('Excel export failed: '+e.message)}
  finally{setExporting(false)}
 }
 const style={border:'1px solid var(--br)',background:'var(--s2)',borderRadius:10,padding:16}
 return <main style={{maxWidth:1300,margin:'0 auto',padding:'20px 24px',color:'var(--tx)'}}>
  <div style={{display:'flex',justifyContent:'space-between',gap:10,flexWrap:'wrap',alignItems:'center'}}>
   <div><h1 style={{margin:'0 0 6px'}}>Book WIP</h1>
    <p style={{margin:0,color:'var(--t2)',fontSize:13}}>All authorized office clients · latest qualifying Time & Billing entry · no invoice-status limitation</p></div>
   <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
    <button className="btn sec" disabled={loading} type="button" onClick={()=>setRevision(v=>v+1)}>Refresh</button>
    <button className="btn" type="button" disabled={loading||exporting||!clients.length} onClick={exportWorkbook}>
     {exporting?'Preparing…':'Export Excel (.xlsx)'}
    </button>
   </div>
  </div>
  {error&&<p role="status" style={{...style,marginTop:16}}>{error}</p>}
  {exportError&&<p role="alert" style={{color:'var(--bad)'}}>{exportError}</p>}
  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(190px,1fr))',gap:12,margin:'18px 0'}}>
   {[['Full client roster',clients.length],['Individuals',counts.individuals],['Businesses',counts.businesses]].map(([key,val])=>
    <div key={key} style={style}><div style={{fontSize:12,color:'var(--t2)'}}>{key}</div>
     <strong style={{fontSize:25}}>{loading?'—':val}</strong></div>
   )}
  </div>
  <div style={{display:'flex',gap:12,flexWrap:'wrap',marginBottom:14}}>
   <label style={{flex:'1 1 220px',fontSize:12}}>Search clients
    <input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search client" style={{width:'100%',padding:10,background:'var(--s2)',color:'var(--tx)',border:'1px solid var(--br)',borderRadius:8}}/>
   </label>
   <label style={{fontSize:12}}>Client classification
    <select value={filter} onChange={e=>setFilter(e.target.value)}
     style={{display:'block',padding:10,background:'var(--s2)',color:'var(--tx)',border:'1px solid var(--br)',borderRadius:8}}>
     <option>All</option><option>Individuals</option><option>Businesses</option>
    </select>
   </label>
  </div>
  {loading?<p role="status">Loading complete client roster…</p>:
   <div style={{...style,overflowX:'auto',padding:0}}>
    <table style={{width:'100%',borderCollapse:'collapse',minWidth:620,fontSize:12}}>
     <thead><tr>{['Client','Classification','Business','Last Billed Task Date'].map(h=>
      <th key={h} style={{textAlign:'left',padding:12,borderBottom:'1px solid var(--br)'}}>{h}</th>)}</tr></thead>
     <tbody>{roster.map(c=><tr key={c.id}>
       <td style={{padding:12,borderBottom:'1px solid var(--br)',fontWeight:700}}>{c.name}</td>
       <td style={{padding:12,borderBottom:'1px solid var(--br)'}}>{c.clientType||'Unclassified — review'}</td>
       <td style={{padding:12,borderBottom:'1px solid var(--br)'}}>{c.business_name||'—'}</td>
       <td style={{padding:12,borderBottom:'1px solid var(--br)'}}>{lastDates.get(c.id)||'—'}</td>
      </tr>)}</tbody>
    </table>
    {!roster.length&&<p style={{padding:18,color:'var(--t2)'}}>No clients match your filters.</p>}
   </div>}
  <p style={{fontSize:11,color:'var(--t3)',marginTop:12}}>An XLSX workbook contains exactly two worksheets. Mixed Individual/Business classifications appear in both. Unclassified records remain visible and are flagged for review.</p>
 </main>
}
