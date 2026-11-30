import '../styles/sharedSalesCenter.css'
import {useCallback,useEffect,useMemo,useState} from 'react'
import {useNavigate} from 'react-router-dom'
import {supabase} from '../lib/supabase'

// Only Office's explicitly allowlisted users may access the server-backed sales tables.
// Every mutation is checked again by PostgreSQL RLS / write guards, not by UI hiding.
const money = value => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(value||0))
const clean = v => String(v?.result??v?.text??v??'').trim()
const number = v => {
  const n=Number(typeof v==='object'&&v!==null&&'result' in v?v.result:v)
  return Number.isFinite(n)?n:0
}
const dateString = v => {
  if(v instanceof Date&&!Number.isNaN(v.valueOf()))return v.toISOString().slice(0,10)
  if(typeof v==='number'&&Number.isFinite(v))return new Date(Math.round((v-25569)*86400000)).toISOString().slice(0,10)
  const text=clean(v)
  if(/^\d{4}-\d{2}-\d{2}$/.test(text))return text
  if(!text)return ''
  const d=new Date(text)
  return Number.isNaN(d.valueOf())?'':d.toISOString().slice(0,10)
}
const cell=(row,n)=>row.getCell(n)?.value

async function parseOfficeWorkbook(file){
  if(!/\.xlsx$/i.test(file?.name||''))throw new Error('Select office Excel .xlsx workbook')
  const {default:ExcelJS}=await import('exceljs')
  const book=new ExcelJS.Workbook()
  await book.xlsx.load(await file.arrayBuffer())
  const sheet=book.getWorksheet('Clients')
  if(!sheet||clean(cell(sheet.getRow(4),1))!=='Client ID')throw new Error('Expected the Clients worksheet from the office workbook')
  const deals=[],seen=new Set(),issues=[]
  for(let rowNumber=5;rowNumber<=sheet.rowCount;rowNumber++){
    const row=sheet.getRow(rowNumber)
    const legacy_id=clean(cell(row,1)),client_name=clean(cell(row,2))
    if(!legacy_id&&!client_name)continue
    if(!/^C-\d{4,8}$/.test(legacy_id)||!client_name){issues.push('Row '+rowNumber+': missing client/deal ID');continue}
    if(seen.has(legacy_id)){issues.push('Duplicate deal '+legacy_id);continue}
    seen.add(legacy_id)
    const installments=[]
    for(let i=0;i<12;i++){
      const rawAmount=cell(row,12+i*2)
      if(rawAmount===null||rawAmount===undefined||clean(rawAmount)==='')continue
      const amount=number(rawAmount),due_on=dateString(cell(row,11+i*2))
      if(!due_on||!Number.isFinite(amount)||amount===0){issues.push(legacy_id+': installment '+(i+1)+' lacks a valid date or amount');continue}
      installments.push({due_on,amount})
    }
    deals.push({
      legacy_id,client_name,opener:clean(cell(row,3)),closer:clean(cell(row,4)),
      contract_total:number(cell(row,8)),tbd_amount:number(cell(row,9)),
      notes:clean(cell(row,35)).slice(0,3000),installments
    })
  }
  if(issues.length)throw new Error(issues.slice(0,5).join('; ')+(issues.length>5?' and '+(issues.length-5)+' more errors':''))
  if(!deals.length||deals.length>200)throw new Error('Unexpected count of workbook deals')
  const total=deals.reduce((a,d)=>a+d.contract_total,0)
  const scheduled=deals.reduce((a,d)=>a+d.installments.reduce((v,p)=>v+p.amount,0),0)
  const tbd=deals.reduce((a,d)=>a+d.tbd_amount,0)
  const mismatches=deals.filter(d=>Math.abs(d.contract_total-d.tbd_amount-d.installments.reduce((v,p)=>v+p.amount,0))>0.005)
  return {deals,summary:{deals:deals.length,contract:total,scheduled,tbd,difference:total-scheduled-tbd,
    mismatches:mismatches.map(d=>({id:d.legacy_id,difference:d.contract_total-d.tbd_amount-d.installments.reduce((v,p)=>v+p.amount,0)})),
    negative_adjustments:deals.flatMap(d=>d.installments).filter(i=>i.amount<0).length,
    zero_or_negative_contracts:deals.filter(d=>d.contract_total<=0).map(d=>d.legacy_id)}}
}

export default function SharedSalesDeals(){
  const navigate=useNavigate()
  const [allowed,setAllowed]=useState(null),[deals,setDeals]=useState([]),[installments,setInstallments]=useState([]),[auditRows,setAuditRows]=useState([])
  const [selectedId,setSelectedId]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false),[preview,setPreview]=useState(null)
  const [reconciliation,setReconciliation]=useState(null),[clientQuery,setClientQuery]=useState('')
  const [clientMatches,setClientMatches]=useState([]),[signedOn,setSignedOn]=useState('')
  const [dueOn,setDueOn]=useState(''),[dueAmount,setDueAmount]=useState('')
  const [payments,setPayments]=useState([]),[paymentId,setPaymentId]=useState(''),[allocationAmount,setAllocationAmount]=useState(''),[allocationInstallment,setAllocationInstallment]=useState('')
  const [newName,setNewName]=useState(''),[newTotal,setNewTotal]=useState(''),[newOpener,setNewOpener]=useState(''),[newCloser,setNewCloser]=useState('')
  const [newClient,setNewClient]=useState(null)
  const [dealSearch,setDealSearch]=useState('')
  const [dealFilter,setDealFilter]=useState('all')
  const [showNewDeal,setShowNewDeal]=useState(false)
  const [showImport,setShowImport]=useState(false)
  const [searchedClients,setSearchedClients]=useState(false)
  const [editingDeal,setEditingDeal]=useState(null)
  const [editingInstallment,setEditingInstallment]=useState(null)
  const [people,setPeople]=useState([])
  const [editingPerson,setEditingPerson]=useState(null)
  useEffect(()=>{
    let active=true
    supabase.rpc('shared_sales_can_access').then(({data,error})=>{if(active)setAllowed(!error&&data===true)})
      .catch(()=>{if(active)setAllowed(false)})
    return()=>{active=false}
  },[])
  const load=useCallback(async()=>{
    if(!allowed)return
    try{
      const [d,i,r,a,p]=await Promise.all([
        supabase.from('shared_sales_deals').select('*').order('created_at',{ascending:false}).limit(1000),
        supabase.from('shared_sales_installments').select('*').order('installment_number').limit(2000),
        supabase.rpc('shared_sales_reconciliation'),
        supabase.from('shared_sales_audit').select('id,table_name,record_id,operation,actor_email,changed_at').order('changed_at',{ascending:false}).limit(100),
        supabase.from('shared_sales_people').select('*').order('name',{ascending:true})
      ])
      if(d.error||i.error||r.error||a.error||p.error)throw new Error(d.error?.message||i.error?.message||r.error?.message||a.error?.message||p.error?.message)
      setDeals(d.data||[]);setInstallments(i.data||[]);setReconciliation(r.data);setAuditRows(a.data||[]);setPeople(p.data||[])
    }catch(e){setError('Unable to load private sales data: '+e.message)}
  },[allowed])
  useEffect(()=>{load()},[load])
  const selected=deals.find(x=>x.id===selectedId)
  const selectedInstallments=installments.filter(x=>x.deal_id===selectedId)
  const totalScheduled=selectedInstallments.reduce((v,i)=>v+Number(i.amount_due||0),0)
  const delta=selected?Number(selected.contract_total)-Number(selected.tbd_amount||0)-totalScheduled:0
  const searchText=dealSearch.trim().toLowerCase()
  const visibleDeals=deals.filter(d=>(dealFilter==='all'||(dealFilter==='pending'&&!d.reviewed&&!d.voided)||(dealFilter==='approved'&&d.reviewed&&!d.voided)||(dealFilter==='voided'&&d.voided)||(dealFilter==='unlinked'&&!d.client_id&&!d.voided))&&(!searchText||[d.legacy_id,d.client_name,d.opener,d.closer].some(v=>String(v||'').toLowerCase().includes(searchText))))
  const refresh=async()=>{setError('');setNotice('');await load()}
  async function action(task,okText){
    setBusy(true);setError('');setNotice('')
    try{await task();setNotice(okText);await load()}
    catch(e){setError(e?.message||'Action failed')}
    finally{setBusy(false)}
  }
  function fail(result){if(result.error)throw new Error(result.error.message);return result.data}
  async function selectFile(file){
    if(!file)return
    setBusy(true);setError('');setPreview(null)
    try{setPreview(await parseOfficeWorkbook(file))}
    catch(e){setError('Workbook validation failed: '+e.message)}
    finally{setBusy(false)}
  }
  async function importWorkbook(){
    if(!preview)return
    await action(async()=>{
      const result=fail(await supabase.rpc('shared_sales_import_drafts',{p_deals:preview.deals}))
      setPreview(null)
      setNotice('Draft import completed: '+result.new_deals+' new, '+result.already_present+' already present. All require review.')
    },'Workbook drafts imported for reconciliation')
  }
  async function findClients(){
    setClientMatches([]);setSearchedClients(false)
    await action(async()=>{
      const found=fail(await supabase.rpc('shared_sales_client_search',{p_query:clientQuery}))
      setClientMatches(found||[]);setSearchedClients(true)
    },'Client search complete. Select the verified client ID below.')
  }
  async function attachClient(c){
    if(!selected)return
    await action(async()=>{
      fail(await supabase.from('shared_sales_deals').update({client_id:c.client_id,client_name:c.client_name,reviewed:false}).eq('id',selected.id))
      setClientMatches([])
    },'Verified client linked. Review the deal before approval.')
  }
  async function findPayments(){
    if(!selected?.client_id)return
    await action(async()=>{setPayments(fail(await supabase.rpc('shared_sales_available_payments',{p_client_id:selected.client_id}))||[])},
      'Verified payments loaded; select the exact transaction before allocating.')
  }
  async function createDeal(){
    if(!newClient||!newName||!Number.isFinite(Number(newTotal))||Number(newTotal)<=0)throw new Error('Choose a verified client and positive contract amount')
    await action(async()=>{
      const result=fail(await supabase.from('shared_sales_deals').insert({
        client_id:newClient.client_id,client_name:newClient.client_name,
        opener:newOpener.trim(),closer:newCloser.trim(),contract_total:Number(newTotal),reviewed:false
      }).select('id').single())
      setSelectedId(result.id);setDealFilter('all');setDealSearch('');setSignedOn('');setPayments([]);setEditingDeal(null);setEditingInstallment(null);setShowNewDeal(false);setClientMatches([]);setClientQuery('');setSearchedClients(false)
      setNewName('');setNewTotal('');setNewOpener('');setNewCloser('');setNewClient(null)
    },'Draft deal created. Add installments and signed date before approval.')
  }
  async function addInstallment(){
    if(!selected||!dueOn||!Number.isFinite(Number(dueAmount))||Number(dueAmount)===0)throw new Error('Enter a date and non-zero amount')
    await action(async()=>{
      fail(await supabase.from('shared_sales_installments').insert({
        deal_id:selected.id,installment_number:Math.max(0,...selectedInstallments.map(i=>Number(i.installment_number||0)))+1,
        due_on:dueOn,amount_due:Number(dueAmount)
      }))
      setDueOn('');setDueAmount('')
    },'Scheduled installment added. Contract remains unapproved until reconciled.')
  }
  async function updateDeal(changes,message){
    if(!selected)return
    await action(async()=>{fail(await supabase.from('shared_sales_deals').update(changes).eq('id',selected.id))},message)
  }
  function startDealEdit(deal){
    if(deal.reviewed){setError('Withdraw approval before editing financial fields');return}
    setError('')
    setEditingDeal({
      id:deal.id,client_name:deal.client_name||'',opener:deal.opener||'',
      closer:deal.closer||'',contract_total:String(deal.contract_total??0),
      tbd_amount:String(deal.tbd_amount??0),excel_tbd_paid_flag:deal.excel_tbd_paid_flag||'Unverified',notes:deal.notes||''
    })
  }
  async function saveDealEdits(){
    if(!selected||editingDeal?.id!==selected.id||selected.reviewed)return
    const contract=Number(editingDeal.contract_total),tbd=Number(editingDeal.tbd_amount)
    if(!Number.isFinite(contract)||Math.abs(contract)>100000000||
       !Number.isFinite(tbd)||tbd<0||tbd>100000000) {
      setError('Enter valid contract and TBD amounts');return
    }
    if(!editingDeal.client_name.trim()){setError('Client name is required');return}
    await action(async()=>{
      fail(await supabase.from('shared_sales_deals').update({
        client_name:selected.client_id?selected.client_name:editingDeal.client_name.trim(),
        opener:editingDeal.opener.trim(),closer:editingDeal.closer.trim(),
        contract_total:contract,tbd_amount:tbd,excel_tbd_paid_flag:editingDeal.excel_tbd_paid_flag,notes:editingDeal.notes
      }).eq('id',selected.id).eq('reviewed',false).select('id').single())
      setEditingDeal(null)
    },'Draft deal changes saved and recorded in the audit log')
  }
  function startInstallmentEdit(item){
    if(selected?.reviewed){setError('Withdraw deal approval before changing installments');return}
    setEditingInstallment({
      id:item.id,due_on:item.due_on,amount_due:String(item.amount_due),
      excel_paid_flag:item.excel_paid_flag||'Unverified',excel_chargeback:String(item.excel_chargeback??0)
    })
  }
  async function saveInstallmentEdit(){
    if(!selected||!editingInstallment||selected.reviewed)return
    const amount=Number(editingInstallment.amount_due)
    const cb=Number(editingInstallment.excel_chargeback)
    if(!editingInstallment.due_on||!Number.isFinite(amount)||amount===0||Math.abs(amount)>100000000||!Number.isFinite(cb)||cb<0){
      setError('Enter a valid date and non-zero installment amount');return
    }
    await action(async()=>{
      fail(await supabase.from('shared_sales_installments').update({
        due_on:editingInstallment.due_on,amount_due:amount,
        excel_paid_flag:editingInstallment.excel_paid_flag,excel_chargeback:cb
      }).eq('id',editingInstallment.id).eq('deal_id',selected.id).select('id').single())
      setEditingInstallment(null)
    },'Installment corrected and logged')
  }
  async function removeInstallment(item){
    if(!selected||selected.reviewed)return
    if(!window.confirm('Remove this installment from the draft? The deletion will be logged.'))return
    await action(async()=>{
      fail(await supabase.from('shared_sales_installments').delete()
        .eq('id',item.id).eq('deal_id',selected.id).select('id').single())
      setEditingInstallment(null)
    },'Draft installment removed and audited')
  }
  async function savePersonEdit(){
    if(!editingPerson)return
    if(!editingPerson.name.trim()){setError('Sales person name is required');return}
    await action(async()=>{
      fail(await supabase.from('shared_sales_people').update({
        name:editingPerson.name.trim(),sales_role:editingPerson.sales_role,
        status:editingPerson.status,last_day:editingPerson.last_day||null,
        start_date:editingPerson.start_date||null,updated_at:new Date().toISOString()
      }).eq('id',editingPerson.id).select('id').single())
      setEditingPerson(null)
    },'Sales team roster changes saved and audited')
  }
  async function allocatePayment(){
    if(!selected||!allocationInstallment||!paymentId||Number(allocationAmount)<=0)throw new Error('Select an installment, funded payment and amount')
    await action(async()=>{
      fail(await supabase.from('shared_sales_allocations').insert({
        installment_id:allocationInstallment,payment_transaction_id:paymentId,allocated_amount:Number(allocationAmount)
      }))
      await findPayments()
    },'Exact funded payment linked to installment; scoreboard will update.')
  }
  if(allowed===null)return <div style={{padding:25}}>Verifying private Sales Team access…</div>
  if(!allowed)return <div role="alert" style={{padding:25}}>Access restricted to approved Office Sales Team accounts and the verified platform owner.</div>
  const input={padding:'8px 10px',border:'1px solid var(--b1)',borderRadius:7,background:'var(--s2)',color:'var(--tx)'}
  const btn={padding:'9px 14px',borderRadius:8,cursor:busy?'wait':'pointer',border:'1px solid var(--b1)',background:'var(--s2)',color:'var(--tx)'}
  return <div className="ssc-page ssc-deals" style={{padding:24,maxWidth:1320,color:'var(--tx)'}}>
    <div className="ssc-hero" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:14,flexWrap:'wrap'}}>
      <div><h1 style={{margin:0}}>Sales Deal Reconciliation</h1>
      <p style={{color:'var(--t2)'}}>Private finance workspace. Only reconciled, approved deals can contribute to reported revenue.</p></div>
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button className="ssc-primary-action" style={btn} onClick={()=>navigate('/leads?new=1')}>+ New Lead</button><button className="ssc-primary-action" style={btn} onClick={()=>{setShowNewDeal(true);setNewClient(null);setClientQuery('');setClientMatches([]);setSearchedClients(false);requestAnimationFrame(()=>document.getElementById('ssc-new-deal')?.scrollIntoView({block:'start',behavior:'smooth'}))}}>+ New Deal</button><button style={btn} onClick={()=>setShowImport(v=>!v)}>Import</button><button style={btn} onClick={()=>navigate('/sales-board')}>TV Board</button><button style={btn} onClick={()=>navigate('/sales-commissions')}>Commissions</button><button style={btn} onClick={refresh}>Refresh</button></div>
    </div>
    {error&&<p role="alert" style={{padding:12,color:'var(--bad)',border:'1px solid var(--bad)',borderRadius:8}}>{error}</p>}
    {notice&&<p role="status" style={{padding:10,color:'var(--tx)'}}>{notice}</p>}
    <div className="ssc-kpis" style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(170px,1fr))',gap:10,margin:'18px 0'}}>
      {[
        ['Deals awaiting review',reconciliation?.deals_pending??'—'],
        ['Approved deals',reconciliation?.deals_approved??'—'],
        ['Voided/cancelled records',reconciliation?.deals_voided??'—'],
        ['Unlinked funded payments',reconciliation?.unlinked_confirmed_payments??'—'],
        ['Refund/dispute reviews',reconciliation?.unresolved_reversals??'—']
      ].map(([name,v])=><section key={name} style={{background:'var(--s2)',border:'1px solid var(--b1)',borderRadius:9,padding:15}}><div style={{fontSize:12,color:'var(--t2)'}}>{name}</div><div style={{fontSize:26,fontWeight:800}}>{v}</div></section>)}
    </div>
    <section className="ssc-block" style={{padding:16,border:'1px solid var(--b1)',borderRadius:12,marginBottom:20}}>
      <h2 style={{fontSize:17,margin:'0 0 8px'}}>Sales Records Overview</h2>
      <p style={{fontSize:13,color:'var(--t2)'}}>Existing sales records and payment schedules are ready for review. No reimport is required.</p>
      <div style={{display:'flex',gap:14,flexWrap:'wrap',padding:'10px 0',fontSize:13}}>
        <strong>{deals.length} deal records</strong><strong>{installments.length} payment schedule entries</strong><strong>{people.length} sales people</strong>
      </div>
      <p style={{fontSize:12,color:'var(--t2)',marginTop:2}}>Excel Paid? flags are retained as editable reference fields, not verified deposits. Review any difference between contract value and scheduled payments before approval.</p>
      <details open={showImport} onToggle={e=>setShowImport(e.currentTarget.open)} style={{marginTop:12}}>
        <summary style={{cursor:'pointer',fontWeight:700,fontSize:12}}>Import additional deal records (optional)</summary>
        <p style={{fontSize:12,color:'var(--t2)'}}>Only new legacy IDs from the Clients tab are added. Existing records and edits are preserved.</p>
        <input aria-label="office workbook XLSX" type="file" accept=".xlsx" disabled={busy} onChange={e=>selectFile(e.target.files?.[0])}/>
        {preview&&<div style={{marginTop:12}}>
          <strong>{preview.summary.deals} deals · {money(preview.summary.contract)} contracts · {money(preview.summary.scheduled)} scheduled · {money(preview.summary.tbd)} TBD</strong>
          <div>Difference: {money(preview.summary.difference)} · Negative adjustments: {preview.summary.negative_adjustments} · Cancelled/negative contracts: {preview.summary.zero_or_negative_contracts.join(', ')||'None'} · Discrepant deals: {preview.summary.mismatches.map(x=>x.id).join(', ')||'None'}</div>
          <button style={btn} disabled={busy} onClick={importWorkbook}>Add new drafts</button>
        </div>}
      </details>
    </section>
    <section id="ssc-new-deal" className="ssc-block" style={{padding:16,border:'1px solid var(--b1)',borderRadius:12,marginBottom:16}}>
      <h2 style={{fontSize:17,marginTop:0}}>{showNewDeal?'New deal — select a CRM client':'Find a CRM client or create a deal'}</h2>
      <p style={{color:'var(--t2)',fontSize:13}}>For a prospect, use New Lead. Convert the lead in the Leads department before creating a financial deal. Existing clients can be linked or used for a new draft below.</p>
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        <input aria-label="Search CRM clients" style={{...input,flex:'1 1 240px'}} placeholder="Client name or exact CRM ID" value={clientQuery} onChange={e=>{setClientQuery(e.target.value);setClientMatches([]);setSearchedClients(false)}} onKeyDown={e=>{if(e.key==='Enter'&&!busy&&clientQuery.trim().length>=2)findClients()}}/>
        <button style={btn} disabled={busy||clientQuery.trim().length<2} onClick={findClients}>Find CRM client</button>
      </div>
      {searchedClients&&!clientMatches.length&&<p role="status">No matching clients. Check the name or create a lead first.</p>}
      {clientMatches.length>0&&<div style={{marginTop:10}}>
        {clientMatches.map(c=><div key={c.client_id} style={{display:'flex',gap:12,alignItems:'center',padding:6,flexWrap:'wrap'}}>
          <span>{c.client_name} ({c.client_id})</span>
          {selected&&<button style={btn} disabled={busy} onClick={()=>attachClient(c)}>Link to selected deal</button>}
          <button style={btn} disabled={busy} onClick={()=>{setNewClient(c);setNewName(c.client_name);setShowNewDeal(true)}}>Use for new deal</button>
        </div>)}
      </div>}
      {newClient&&<div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:14}}>
        <span style={{alignSelf:'center'}}>New deal for {newClient.client_name}</span>
        <input style={input} placeholder="Contract amount" type="number" min="0" step=".01" value={newTotal} onChange={e=>setNewTotal(e.target.value)}/>
        <select aria-label="Opener" style={input} value={newOpener} onChange={e=>setNewOpener(e.target.value)}><option value="">Select opener</option>{people.filter(p=>p.status==='Active'&&['Opener','Both','Lead source','Placeholder'].includes(p.sales_role)).map(p=><option key={p.id} value={p.name}>{p.name}</option>)}</select>
        <select aria-label="Closer" style={input} value={newCloser} onChange={e=>setNewCloser(e.target.value)}><option value="">Select closer</option>{people.filter(p=>p.status==='Active'&&['Closer','Both'].includes(p.sales_role)).map(p=><option key={p.id} value={p.name}>{p.name}</option>)}</select>
        <button style={btn} disabled={busy||!Number.isFinite(Number(newTotal))||Number(newTotal)<=0} onClick={()=>createDeal().catch(e=>setError(e.message))}>Create draft deal</button>
      </div>}
    </section>
    <div className="ssc-workspace ssc-deals-workspace">
      <section className="ssc-deals-list-panel">
        <div className="ssc-list-header">
          <div className="ssc-list-heading"><h2>Deals</h2><span className="ssc-list-count">{deals.length} records</span></div>
          <input aria-label="Search imported sales deals" placeholder="Search deal ID, client, opener, closer…" value={dealSearch}
            onChange={e=>setDealSearch(e.target.value)} style={{width:'100%',boxSizing:'border-box'}} />
          <select aria-label="Filter deals" style={{...input,width:'100%',marginTop:8}} value={dealFilter} onChange={e=>setDealFilter(e.target.value)}>{[['all','All deals'],['pending','Awaiting review'],['approved','Approved'],['voided','Voided / cancelled'],['unlinked','Unlinked clients']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select>
          <div className="ssc-list-hint">Showing {visibleDeals.length} of {deals.length} · Select a deal to review</div>
        </div>
        <div className="ssc-list-scroll">
          {visibleDeals.map(d=><button className="ssc-deal-row" key={d.id} onClick={()=>{
            setSelectedId(d.id);setPayments([]);setSignedOn(d.signed_on||'');
            setEditingDeal(null);setEditingInstallment(null)
          }} aria-pressed={selectedId===d.id} aria-label={'Review '+d.client_name+' '+(d.legacy_id||'')}
            style={{background:selectedId===d.id?'var(--s2)':'transparent'}}>
            <span className="ssc-list-row-top"><strong>{d.client_name}</strong>{d.legacy_id&&<span className="ssc-deal-code">{d.legacy_id}</span>}</span>
            <span className="ssc-list-row-bottom"><span className="ssc-list-amount">{money(d.contract_total)}</span>
              <span className={'ssc-deal-status '+(d.voided?'is-voided':d.reviewed?'is-reviewed':d.client_id?'is-pending':'is-unlinked')}>
                {d.voided?'Voided':d.reviewed?'Approved':d.client_id?'Pending review':'Not linked'}
              </span>
            </span>
          </button>)}
          {!visibleDeals.length&&<div className="ssc-empty">{deals.length?'No deals match that search.':'No deals loaded yet.'}</div>}
        </div>
      </section>
      <section className="ssc-deal-detail-panel">
        {!selected?<div className="ssc-deal-placeholder"><div className="ssc-placeholder-icon">▤</div><h2>Select a deal</h2><p>Choose a record from the left to review contract details, scheduled payments and verification status.</p></div>:<>
          <header className="ssc-detail-header">
            <div className="ssc-detail-identity"><div className="ssc-eyebrow">Sales record {selected.legacy_id||''}</div>
              <h2>{selected.client_name}</h2>
              <div className="ssc-detail-subline">
                <span className={'ssc-deal-status '+(selected.voided?'is-voided':selected.reviewed?'is-reviewed':selected.client_id?'is-pending':'is-unlinked')}>
                  {selected.voided?'Voided':selected.reviewed?'Approved':selected.client_id?'Awaiting approval':'Client not linked'}
                </span>
                <span>CRM client: {selected.client_id||'Not linked'}</span>
              </div>
            </div>
            {!selected.reviewed&&<button className="ssc-primary-action" type="button" style={btn} onClick={()=>startDealEdit(selected)}>Edit deal</button>}
          </header>
          <div className="ssc-summary-grid">
            <div className="ssc-summary-cell"><span>Contract value</span><strong>{money(selected.contract_total)}</strong></div>
            <div className="ssc-summary-cell"><span>Scheduled payments</span><strong>{money(totalScheduled)}</strong></div>
            <div className="ssc-summary-cell"><span>To be determined</span><strong>{money(selected.tbd_amount)}</strong></div>
            <div className={'ssc-summary-cell '+(Math.abs(delta)>0.005?'has-discrepancy':'is-balanced')}>
              <span>Difference to resolve</span><strong>{money(delta)}</strong>
            </div>
          </div>
          <div className="ssc-assignment-strip">
            <div><span>Opener</span><strong>{selected.opener||'Not assigned'}</strong></div>
            <div><span>Closer</span><strong>{selected.closer||'Not assigned'}</strong></div>
          </div>
          {editingDeal?.id===selected.id&&!selected.reviewed&&<div className="ssc-block" style={{margin:'12px 0',padding:16}}>
            <h3 style={{margin:'0 0 10px',fontSize:15}}>Edit imported deal</h3>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))',gap:10}}>
              <label style={{fontSize:12}}>Client name
                <input aria-label="Edit deal client name" style={{...input,width:'100%'}} value={editingDeal.client_name}
                  disabled={Boolean(selected.client_id)}
                  onChange={e=>setEditingDeal(d=>({...d,client_name:e.target.value}))} />
              </label>
              <label style={{fontSize:12}}>Opener
                <input aria-label="Edit deal opener" style={{...input,width:'100%'}} value={editingDeal.opener}
                  onChange={e=>setEditingDeal(d=>({...d,opener:e.target.value}))}/>
              </label>
              <label style={{fontSize:12}}>Closer
                <input aria-label="Edit deal closer" style={{...input,width:'100%'}} value={editingDeal.closer}
                  onChange={e=>setEditingDeal(d=>({...d,closer:e.target.value}))}/>
              </label>
              <label style={{fontSize:12}}>Contract total
                <input aria-label="Edit contract amount" type="number" step=".01" style={{...input,width:'100%'}} value={editingDeal.contract_total}
                  onChange={e=>setEditingDeal(d=>({...d,contract_total:e.target.value}))}/>
              </label>
              <label style={{fontSize:12}}>Unscheduled / TBD
                <input aria-label="Edit TBD amount" type="number" min="0" step=".01" style={{...input,width:'100%'}} value={editingDeal.tbd_amount}
                  onChange={e=>setEditingDeal(d=>({...d,tbd_amount:e.target.value}))}/>
              </label>
              <label style={{fontSize:12}}>Excel TBD Paid? (reference only)
                <select aria-label="Edit Excel TBD paid flag" style={{...input,width:'100%'}} value={editingDeal.excel_tbd_paid_flag}
                  onChange={e=>setEditingDeal(d=>({...d,excel_tbd_paid_flag:e.target.value}))}>
                  <option value="Unverified">Unverified</option><option value="Yes">Yes</option><option value="No">No</option>
                </select>
              </label>
            </div>
            <label style={{fontSize:12,display:'block',marginTop:10}}>Source notes and review comments
              <textarea aria-label="Edit imported deal notes" rows={3} style={{...input,width:'100%',boxSizing:'border-box',resize:'vertical'}}
                value={editingDeal.notes} onChange={e=>setEditingDeal(d=>({...d,notes:e.target.value}))}/>
            </label>
            <div style={{display:'flex',gap:8,marginTop:11}}>
              <button type="button" disabled={busy} style={btn} onClick={saveDealEdits}>Save deal changes</button>
              <button type="button" style={btn} onClick={()=>setEditingDeal(null)}>Cancel</button>
            </div>
            <p style={{fontSize:11,color:'var(--t2)',margin:'9px 0 0'}}>All changes are audited. The deal remains unapproved until matched with its CRM client and scheduled payments.</p>
          </div>}
          <div className="ssc-review-panel">
            <div className="ssc-section-heading"><div><h3>Review & approval</h3><p>Match the client and confirm the contract before approving.</p></div></div>
            <div className="ssc-review-actions">
            <label>Signed date <input type="date" style={input} value={signedOn} onChange={e=>setSignedOn(e.target.value)} disabled={busy}/></label>
            <button style={btn} disabled={busy||!signedOn} onClick={()=>updateDeal({signed_on:signedOn},'Signed date saved in audit log')}>Save date</button>
            {selected.reviewed?
              <button style={btn} disabled={busy} onClick={()=>updateDeal({reviewed:false},'Approval withdrawn; corrections can now be made')}>Withdraw approval</button>:
              <button style={btn} disabled={busy||selected.voided||Number(selected.contract_total)<=0||!selected.client_id||!selected.signed_on||Math.abs(delta)>0.005} onClick={()=>updateDeal({reviewed:true},'Deal approved and eligible for booked reporting')}>Approve reconciled deal</button>}
            </div>
            {!selected.reviewed&&<p className="ssc-review-hint">Requires a linked CRM client, signed date, positive contract, and a balanced payment schedule.</p>}
            {!selected.reviewed&&<button className="ssc-danger-link" style={btn} disabled={busy} onClick={()=>updateDeal({voided:!selected.voided,reviewed:false},selected.voided?'Draft restored for review':'Historical cancellation/adjustment excluded from sales reporting')}>{selected.voided?'Restore cancelled deal':'Mark voided / cancelled'}</button>}
          </div>
          <div className="ssc-installments-panel">
            <div className="ssc-section-heading"><div><h3>Scheduled installments</h3><p>Workbook references only. Verified deposits are matched separately.</p></div><span className="ssc-section-count">{selectedInstallments.length} entries</span></div>
            <div className="ssc-installment-scroll">
            {selectedInstallments.map(i=><div key={i.id} className="ssc-installment-row">
              {editingInstallment?.id===i.id&&!selected.reviewed?
                <div style={{display:'flex',alignItems:'center',flexWrap:'wrap',gap:8}}>
                  <span style={{fontSize:11}}>#{i.installment_number}</span>
                  <input aria-label={'Edit installment date '+i.installment_number} type="date" style={input}
                    value={editingInstallment.due_on} onChange={e=>setEditingInstallment(x=>({...x,due_on:e.target.value}))}/>
                  <input aria-label={'Edit installment amount '+i.installment_number} type="number" step=".01" style={{...input,width:110}}
                    value={editingInstallment.amount_due} onChange={e=>setEditingInstallment(x=>({...x,amount_due:e.target.value}))}/>
                  <select aria-label={'Excel Paid flag '+i.installment_number} style={input} value={editingInstallment.excel_paid_flag}
                    onChange={e=>setEditingInstallment(x=>({...x,excel_paid_flag:e.target.value}))}>
                    <option value="Yes">Excel: Yes</option><option value="No">Excel: No</option><option value="Unverified">Unverified</option>
                  </select>
                  <input aria-label={'Excel chargeback '+i.installment_number} title="Source workbook chargeback amount (not verified merchant reversal)" type="number" min="0" step=".01" style={{...input,width:94}}
                    value={editingInstallment.excel_chargeback} onChange={e=>setEditingInstallment(x=>({...x,excel_chargeback:e.target.value}))}/>
                  <button type="button" disabled={busy} style={btn} onClick={saveInstallmentEdit}>Save</button>
                  <button type="button" style={btn} onClick={()=>setEditingInstallment(null)}>Cancel</button>
                  <button type="button" disabled={busy} style={btn} onClick={()=>removeInstallment(i)}>Remove</button>
                </div>:
                <div className="ssc-installment-display">
                  <div className="ssc-installment-index"><span>#{i.installment_number}</span><strong>{i.due_on}</strong></div>
                  <strong className="ssc-installment-money">{money(i.amount_due)}</strong>
                  <span className={'ssc-source-flag '+(i.excel_paid_flag==='Yes'?'flag-yes':i.excel_paid_flag==='No'?'flag-no':'flag-unverified')}>Excel: {i.excel_paid_flag||'Unverified'}</span>
                  {!selected.reviewed&&<button type="button" style={btn} onClick={()=>startInstallmentEdit(i)}>Edit</button>}
                </div>
              }
            </div>)}
          </div>
          {!selected.reviewed&&<div style={{display:'flex',gap:8,marginTop:10,flexWrap:'wrap'}}>
            <input type="date" aria-label="New installment date" style={input} value={dueOn} onChange={e=>setDueOn(e.target.value)}/>
            <input type="number" aria-label="New installment amount" style={input} step=".01" value={dueAmount} onChange={e=>setDueAmount(e.target.value)} placeholder="Amount, +/-"/>
            <button style={btn} disabled={busy} onClick={()=>addInstallment().catch(e=>setError(e.message))}>Add installment/adjustment</button>
          </div>}
            <div className="ssc-source-note">Excel “Paid?” and chargeback entries are source notes—not verified funds or commissions.</div>
          </div>
          <div className="ssc-payment-panel">
            <div className="ssc-section-heading"><div><h3>Verified payment matching</h3><p>Only confirmed merchant-funded payments can be allocated to approved installments.</p></div></div>
            <button style={btn} disabled={busy||!selected.client_id||!selected.reviewed} onClick={findPayments}>Find verified payments</button>
            {(!selected.client_id||!selected.reviewed)&&<p className="ssc-review-hint">Available after client linking and deal approval.</p>}
          {payments.length>0&&<>
            <div style={{marginTop:10}}>
              <select aria-label="Verified payment" style={input} value={paymentId} onChange={e=>{setPaymentId(e.target.value);const p=payments.find(p=>p.transaction_id===e.target.value);setAllocationAmount(String(p?.remaining||''))}}>
                <option value="">Choose verified payment</option>{payments.filter(p=>Number(p.remaining)>0).map(p=><option key={p.transaction_id} value={p.transaction_id}>{p.funded_on} · {money(p.remaining)} available · {p.transaction_id.slice(0,8)}</option>)}
              </select>
            </div>
            <div style={{display:'flex',gap:8,marginTop:9,flexWrap:'wrap'}}>
              <select aria-label="Installment to credit" style={input} value={allocationInstallment} onChange={e=>setAllocationInstallment(e.target.value)}>
                <option value="">Select installment</option>{selectedInstallments.filter(i=>Number(i.amount_due)>0).map(i=><option key={i.id} value={i.id}>{i.due_on} · {money(i.amount_due)}</option>)}
              </select>
              <input aria-label="Amount allocated" type="number" style={input} step=".01" min=".01" value={allocationAmount} onChange={e=>setAllocationAmount(e.target.value)}/>
              <button style={btn} disabled={busy||!allocationInstallment||!paymentId} onClick={()=>allocatePayment().catch(e=>setError(e.message))}>Allocate verified amount</button>
            </div>
          </>}
          </div>
        </>}
      </section>
    </div>
    <details className="ssc-block" style={{marginTop:18}}>
      <summary style={{cursor:'pointer',fontWeight:750}}>Office's People sheet — {people.length} editable sales-team records</summary>
      <p style={{fontSize:12,color:'var(--t2)'}}>
        This is the Sales workbook roster, separate from Office employee login permissions.
        Source lead types such as House, Internet and Professionals remain noncommissionable.
      </p>
      <div style={{display:'grid',gap:8,maxHeight:530,overflow:'auto'}}>
        {people.map(person=><div key={person.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:9,
            padding:'9px 12px',border:'1px solid var(--b1)',borderRadius:8}}>
          {editingPerson?.id===person.id?<div style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:8}}>
            <input aria-label="Sales person name" style={input} value={editingPerson.name}
              onChange={e=>setEditingPerson(p=>({...p,name:e.target.value}))}/>
            <select aria-label="Sales person role" style={input} value={editingPerson.sales_role}
              onChange={e=>setEditingPerson(p=>({...p,sales_role:e.target.value}))}>
              {['Opener','Closer','Both','Lead source','Placeholder'].map(role=><option key={role} value={role}>{role}</option>)}
            </select>
            <select aria-label="Sales person status" style={input} value={editingPerson.status}
              onChange={e=>setEditingPerson(p=>({...p,status:e.target.value}))}>
              <option value="Active">Active</option><option value="Inactive">Inactive</option>
            </select>
            <label style={{fontSize:11}}>Start <input type="date" style={input} value={editingPerson.start_date||''}
              onChange={e=>setEditingPerson(p=>({...p,start_date:e.target.value}))}/></label>
            <label style={{fontSize:11}}>Last day <input type="date" style={input} value={editingPerson.last_day||''}
              onChange={e=>setEditingPerson(p=>({...p,last_day:e.target.value}))}/></label>
            <button type="button" disabled={busy} style={btn} onClick={savePersonEdit}>Save</button>
            <button type="button" style={btn} onClick={()=>setEditingPerson(null)}>Cancel</button>
          </div>:<>
            <span style={{fontSize:13}}><strong>{person.name}</strong> · {person.sales_role} · {person.status}</span>
            <button type="button" style={btn} onClick={()=>setEditingPerson({...person})}>Edit</button>
          </>}
        </div>)}
      </div>
    </details>
    <details style={{border:'1px solid var(--b1)',borderRadius:12,padding:15,marginTop:18}}>
      <summary style={{cursor:'pointer',fontWeight:700}}>Sales audit history — latest {auditRows.length} changes</summary>
      <p style={{fontSize:12,color:'var(--t2)'}}>Every deal, schedule, and allocation change is logged with the editor and timestamp. Historical records cannot be modified from this screen.</p>
      <div style={{maxHeight:350,overflowY:'auto'}}>
        {auditRows.map(a=><div key={a.id} style={{display:'grid',gridTemplateColumns:'1fr 1fr 2fr',gap:10,padding:'8px 0',borderBottom:'1px solid var(--b1)',fontSize:12}}>
          <span>{new Date(a.changed_at).toLocaleString()}</span><span>{a.operation} · {a.table_name}</span>
          <span>{a.actor_email||'Server action'} · {a.record_id}</span>
        </div>)}
        {!auditRows.length&&<p>No saved sales changes yet.</p>}
      </div>
    </details>
  </div>
}
