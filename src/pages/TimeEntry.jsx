// TimeEntry — full Canopy-parity billing time entry page.
// Client dropdown closes on selection and blur while retaining the selected database ID.
// Accessed from: Clients detail tab "Time" + global sidebar under Billing.
// Entries attach to a CLIENT (required), optional task link.
// Per-activity rates; rate is snapshotted at entry time.
// WIP = unbilled entries. Billed = marked billed (linked to invoice).

import { useState, useEffect, useCallback, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useApp } from '../context/AppContext'
import { FIRM } from '../lib/firmBranding'
import { parseMoney, formatMoney } from '../lib/money'
import BillingProductivity from './BillingProductivity'
import { DESCRIPTION_TEMPLATE, hasDescriptionContent, descriptionForSave } from '../lib/timeEntryDescription'

const EXTRA_ACTIVITIES=['Work File','Fax to IRS','Fax to State','Fax to RO','Created Labels','Resolution Search','BookWIP','Emailing Client','Resolution Documents','Financial Analysis','Added to Calendar']
const activityKey=v=>String(v||'').trim().toLowerCase()
const BLANK = {
  client_id: '', client_name: '', task_id: '', task_title: '',
  activity_type: '', date: new Date().toISOString().slice(0, 10),
  hours: '', rate: '', description: '', billed: false,
}

function fmt(n) { return formatMoney(Number(n || 0)) }
function fmtH(h) { return `${Number(h || 0).toFixed(2)}h` }

export default function TimeEntry({ clientId, clientName, embed = false, newEntryRequest = 0 }) {
  const [searchParams] = useSearchParams()
  const { showToast, myTenantId } = useApp()

  // If embedded in Clients page, clientId/clientName come as props.
  // If standalone page, read from URL or show all entries.
  const filterClient = clientName || searchParams.get('client') || ''
  const filterClientId = clientId || searchParams.get('clientId') || ''

  const [entries,     setEntries]     = useState([])
  const [activities,  setActivities]  = useState([])
  const [customActivity,setCustomActivity]=useState(false)
  const activityOptions=[...new Map([...activities,...EXTRA_ACTIVITIES.filter(name=>!activities.some(a=>activityKey(a.name)===activityKey(name))).map(name=>({id:'extra:'+name,name,default_rate:null,manual:true}))].map(a=>[activityKey(a.name),a])).values()]
  const [clients,     setClients]     = useState([])
  const [tasks,       setTasks]       = useState([])
  const [loading,     setLoading]     = useState(true)
  const [showForm,    setShowForm]    = useState(false)
  const [showReport,  setShowReport]  = useState(false)
  const [showProductivity, setShowProductivity] = useState(false)
  const [form,        setForm]        = useState({ ...BLANK })
  const [editId,      setEditId]      = useState(null)
  const [saving,      setSaving]      = useState(false)
  const [noteChoice,setNoteChoice] = useState('')
  const requestId=useRef(null), saveLock=useRef(false)
  const [filterBilled, setFilterBilled] = useState('all') // 'all' | 'wip' | 'billed'
  const [clientSearch, setClientSearch] = useState(filterClient)
  const [showClientDrop, setShowClientDrop] = useState(false)

  function fld(k, v) { setForm(f => k==='client_id' && f.client_id!==v ? {...f, [k]:v,task_id:'',task_title:'',description:!editId&&f.client_id?DESCRIPTION_TEMPLATE:f.description} : ({ ...f, [k]: v })); if (['description','client_id','client_name','activity_type'].includes(k)) setNoteChoice('') }

  const load = useCallback(async () => {
    const [{ data: ents }, { data: acts }, { data: cls }] = await Promise.all([
      filterClientId
        ? supabase.from('billing_time_entries').select('*').eq('client_id', filterClientId).order('date', { ascending: false }).order('created_at', { ascending: false })
        : filterClient
        ? supabase.from('billing_time_entries').select('*').eq('client_name', filterClient).order('date', { ascending: false }).order('created_at', { ascending: false })
        : supabase.from('billing_time_entries').select('*').order('date', { ascending: false }).order('created_at', { ascending: false }),
      supabase.from('billing_activity_types').select('*').order('sort_order'),
      supabase.from('clients').select('id,name').order('name'),
    ])
    setEntries(ents || [])
    setActivities(acts || [])
    setClients(cls || [])
    setLoading(false)
  }, [filterClient, filterClientId])

  useEffect(() => { load() }, [load])
  useEffect(()=>{ if(!saveLock.current){setShowForm(false);setEditId(null);setNoteChoice('');setForm({...BLANK});setClientSearch(filterClient);setShowClientDrop(false)} },[filterClientId])
  const [autoSessions,setAutoSessions]=useState([])
  useEffect(()=>{
    if(!filterClientId) {setAutoSessions([]);return}
    let cancelled=false
    const refresh=async()=>{
      const {data,error}=await supabase.from('client_work_sessions')
        .select('id,employee_email,elapsed_seconds,started_at')
        .eq('tenant_id',myTenantId).eq('client_id',filterClientId).order('started_at',{ascending:false}).limit(100)
      if(!cancelled && !error)setAutoSessions(data||[])
    }
    void refresh()
    const onUpdate=e=>{if(e.detail?.clientId===filterClientId)void refresh()}
    window.addEventListener('taxres:client-work-updated',onUpdate)
    return ()=>{cancelled=true;window.removeEventListener('taxres:client-work-updated',onUpdate)}
  },[filterClientId,myTenantId])
  const autoMinutes=autoSessions.reduce((sum,session)=>sum+Number(session.elapsed_seconds||0),0)/60


  // Load tasks when client changes in the form
  useEffect(() => {
    if (!form.client_id || !myTenantId) { setTasks([]); return }
    supabase.from('tasks').select('id,title,dueDate').eq('tenant_id',myTenantId).eq('client_id',form.client_id).not('deleted', 'is', true).order('created_at', { ascending: false })
      .then(({ data }) => setTasks(data || []))
  }, [form.client_id,myTenantId])

  // When activity type changes, auto-fill rate from the activity's default rate
  // Non-billable activities get rate 0 automatically
  useEffect(() => {
    if (!form.activity_type || editId) return // don't override on edit
    const act = activities.find(a => activityKey(a.name) === activityKey(form.activity_type))
    if (act) {
      fld('rate', act.non_billable ? '0' : String(act.default_rate))
      fld('billed',!!act.non_billable)
    }
  }, [form.activity_type, activities])

  function openNew() {
    if(saveLock.current)return
    setNoteChoice(''); requestId.current=crypto.randomUUID()
    setForm({
      ...BLANK,
      description: DESCRIPTION_TEMPLATE,
      activity_type: activities.find(a=>activityKey(a.name)==='work file')?.name||'Work File',
      client_id: filterClientId || '',
      client_name: filterClient || '',
      date: new Date().toISOString().slice(0, 10),
    })
    setClientSearch(filterClient || '')
    setEditId(null)
    setCustomActivity(false)
    setShowForm(true)
  }

  // Client Overview shortcut requests a fresh entry with this client's ID.
  // Do not run on initial mount, so the existing Time tab remains unchanged.
  useEffect(() => {
    if (newEntryRequest > 0) openNew()
  }, [newEntryRequest])

  function openEdit(e) {
    if(saveLock.current)return
    setNoteChoice(''); requestId.current=null
    setForm({
      client_id: e.client_id || '',
      client_name: e.client_name || '',
      task_id: e.task_id || '',
      task_title: e.task_title || '',
      activity_type: e.activity_type || '',
      date: e.date || new Date().toISOString().slice(0, 10),
      hours: String(e.hours || ''),
      rate: String(e.rate || ''),
      description: e.description || '',
      billed: !!e.billed,
    })
    setClientSearch(e.client_name || '')
    setEditId(e.id)
    setCustomActivity(false)
    setShowForm(true)
  }

  async function save() {
    if(saveLock.current)return
    if(!editId && !noteChoice){showToast('Choose Copy to Notes or Time Entry Only');return}
    if(!editId && noteChoice==='copy' && !hasDescriptionContent(form.description)){showToast('Enter a description to copy to Case Notes');return}
    if(!editId && !form.client_id){showToast('Select a client account from the list');return}
    if (!form.client_name) { showToast('Select a client'); return }
    if (!form.activity_type.trim()) { showToast('Select an activity type'); return }
    if (!form.hours || isNaN(Number(form.hours)) || Number(form.hours) <= 0) { showToast('Enter valid hours'); return }
    if (!form.rate || isNaN(Number(form.rate)) || Number(form.rate) < 0) { showToast('Enter valid rate'); return }

    saveLock.current=true
    setSaving(true)
    const payload = {
      client_id:     form.client_id || null,
      client_name:   form.client_name.trim(),
      task_id:       form.task_id || null,
      task_title:    form.task_title || null,
      activity_type: form.activity_type.trim(),
      date:          form.date,
      hours:         Number(form.hours),
      rate:          parseMoney(String(form.rate)),
      description:   descriptionForSave(form.description, !!editId),
      billed:        form.billed,
    }

    try {
      if(editId){
        const {data,error}=await supabase.from('billing_time_entries').update({...payload,updated_at:new Date().toISOString()}).eq('tenant_id',myTenantId).eq('id',editId).select('id').single()
        if(error||!data)throw error||new Error('Entry not accessible')
      }else{
        const {data,error}=await supabase.rpc('shared_save_time_with_note',{p_entry:payload,p_request_id:requestId.current,p_copy:noteChoice==='copy'})
        if(error||!data?.id)throw error||new Error('Save not confirmed')
        if(data.copied)window.dispatchEvent(new CustomEvent('taxres:client-note-saved',{detail:{clientId:form.client_id,tenantId:myTenantId}}))
      }
    }catch(error){showToast('Could not save: '+error.message);return}
    finally{saveLock.current=false;setSaving(false)}
    showToast(editId?'Entry updated':noteChoice==='copy'?'Time entry and Case Note saved':'Time entry saved')
    setShowForm(false)
    setEditId(null)
    load()
  }

  async function markBilled(id, billed) {
    await supabase.from('billing_time_entries').update({ billed, updated_at: new Date().toISOString() }).eq('id', id)
    load()
  }

  async function del(id) {
    if (!confirm('Delete this time entry?')) return
    await supabase.from('billing_time_entries').delete().eq('id', id)
    load()
  }

  const filtered = entries.filter(e =>
    filterBilled === 'all' ? true :
    filterBilled === 'wip' ? !e.billed :
    e.billed
  )

  const wipTotal    = entries.filter(e => !e.billed).reduce((s, e) => s + Number(e.amount || 0), 0)
  const wipHours    = entries.filter(e => !e.billed).reduce((s, e) => s + Number(e.hours || 0), 0)
  const billedTotal = entries.filter(e =>  e.billed).reduce((s, e) => s + Number(e.amount || 0), 0)
  const totalHours  = entries.reduce((s, e) => s + Number(e.hours || 0), 0)

  const clientFiltered = clients.filter(c => c.name.toLowerCase().includes(clientSearch.toLowerCase())).slice(0, 8)

  if (loading) return <div style={{ padding: 24, color: 'var(--t3)', fontSize: 13 }}>Loading…</div>

  return (
    <div style={{ padding: embed ? 0 : '20px 24px' }}>

      {/* Header */}
      {!embed && (
        <div style={{ marginBottom: 20 }}>
          <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--tx)', marginBottom: 4 }}>⏱️ Time & Billing</div>
          <div style={{ fontSize: 13, color: 'var(--t3)' }}>Track billable hours by client and activity type.</div>
        </div>
      )}

      {filterClientId && <div role="status" style={{padding:'11px 14px',border:'1px solid var(--br)',background:'var(--s2)',color:'var(--tx)',borderRadius:10,marginBottom:12,fontSize:13}}>
        <strong>⏱ Recently tracked client work:</strong> {autoMinutes.toFixed(1)} minutes · {autoSessions.length} recent sessions.
        <span style={{display:'block',marginTop:4,fontSize:11,color:'var(--t2)'}}>Time is recorded while staff actively view this client. Hidden and idle tabs pause. These sessions are not payroll hours or billable charges; manually approved billing entries remain separate.</span>
      </div>}

      {/* WIP Summary cards */}
      <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        {[
          { label: 'WIP Amount',    value: fmt(wipTotal),    sub: fmtH(wipHours) + ' unbilled',  color: '#f59e0b' },
          { label: 'Billed',        value: fmt(billedTotal), sub: 'collected this matter',         color: '#22c55e' },
          { label: 'Total Hours',   value: fmtH(totalHours), sub: entries.length + ' entries',    color: '#2563eb' },
        ].map(c => (
          <div key={c.label} style={{ flex: 1, minWidth: 140, background: 'var(--s1)', border: '1px solid var(--br)', borderRadius: 10, padding: '12px 16px' }}>
            <div style={{ fontSize: 11, color: 'var(--t3)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 4 }}>{c.label}</div>
            <div style={{ fontSize: 20, fontWeight: 800, color: c.color }}>{c.value}</div>
            <div style={{ fontSize: 11, color: 'var(--t3)', marginTop: 2 }}>{c.sub}</div>
          </div>
        ))}
      </div>

      {/* Toolbar */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn pri" style={{ fontSize: 12, padding: '7px 14px' }} onClick={openNew}>+ Log Time</button>
        <div style={{ display: 'flex', gap: 4, background: 'var(--s1)', border: '1px solid var(--br)', borderRadius: 7, padding: 3 }}>
          {['all', 'wip', 'billed'].map(v => (
            <button key={v} onClick={() => setFilterBilled(v)}
              style={{ padding: '4px 12px', borderRadius: 5, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 600,
                       background: filterBilled === v ? 'var(--blue)' : 'transparent',
                       color: filterBilled === v ? '#fff' : 'var(--t2)' }}>
              {v === 'all' ? 'All' : v === 'wip' ? '⏳ WIP' : '✅ Billed'}
            </button>
          ))}
        </div>
      </div>

      {/* Toolbar */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <button onClick={() => setShowReport(r => !r)}
          style={{ padding: '7px 14px', background: showReport ? '#1e3a8a' : 'var(--s1)', border: '1px solid var(--br)', borderRadius: 8, color: showReport ? '#fff' : 'var(--t2)', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>
          📊 {showReport ? 'Hide Report' : 'Billing Report'}
        </button>
      </div>

      {!embed && <div style={{marginBottom:12,display:'flex',gap:8,flexWrap:'wrap'}}><button type="button" className="btn sec" aria-expanded={showProductivity} onClick={()=>setShowProductivity(v=>!v)}>{showProductivity?'Hide Productivity':'Show Productivity'}</button></div>}
      {!embed && showProductivity && <BillingProductivity />}
      
      {/* Billing Report Panel */}
      {showReport && (() => {
        const byActivity = {}
        entries.forEach(e => {
          if (!byActivity[e.activity_type]) byActivity[e.activity_type] = { hours: 0, amount: 0, billed: 0, wip: 0, count: 0 }
          byActivity[e.activity_type].hours  += Number(e.hours || 0)
          byActivity[e.activity_type].amount += Number(e.amount || 0)
          byActivity[e.activity_type].count  += 1
          if (e.billed) byActivity[e.activity_type].billed += Number(e.amount || 0)
          else          byActivity[e.activity_type].wip    += Number(e.amount || 0)
        })
        const rows = Object.entries(byActivity).sort((a, b) => b[1].amount - a[1].amount)
        const totH = entries.reduce((s, e) => s + Number(e.hours || 0), 0)
        const totA = entries.reduce((s, e) => s + Number(e.amount || 0), 0)
        const totW = entries.filter(e => !e.billed).reduce((s, e) => s + Number(e.amount || 0), 0)
        const totB = entries.filter(e =>  e.billed).reduce((s, e) => s + Number(e.amount || 0), 0)

        function printBillingReport() {
          const w = window.open('', '_blank')
          const now = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
          w.document.write(`<!DOCTYPE html><html><head><title>Billing Report${filterClient ? ' — ' + filterClient : ''}</title>
          <style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:Arial,sans-serif;padding:36px;color:#1e293b;font-size:12px}
          h1{font-size:18px;font-weight:800;color:#1e3a8a;margin-bottom:4px}.meta{font-size:11px;color:#64748b;margin-bottom:20px}
          table{width:100%;border-collapse:collapse;font-size:12px}th{background:#f1f5f9;padding:8px 10px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.05em;color:#64748b;border:1px solid #e2e8f0}
          td{padding:7px 10px;border:1px solid #e2e8f0}tr:nth-child(even) td{background:#f8fafc}
          .total{font-weight:800;background:#f1f5f9}.footer{margin-top:24px;font-size:10px;color:#94a3b8;border-top:1px solid #e2e8f0;padding-top:8px}</style>
          </head><body>
          ${FIRM.logoUrl ? `<img src="${FIRM.logoUrl}" alt="${FIRM.name || 'Firm'}" style="max-height:52px;max-width:190px;object-fit:contain;margin-bottom:10px" onerror="this.style.display='none'"/>` : ''}
          <h1>Billing Report${filterClient ? ' — ' + filterClient : ''}</h1>
          <div class="meta">${FIRM.name || 'Firm'} · Generated ${now} · ${entries.length} entries</div>
          <table><thead><tr><th>Activity Type</th><th>Entries</th><th>Hours</th><th>Total</th><th>WIP</th><th>Billed</th></tr></thead><tbody>
          ${rows.map(([act, d]) => `<tr><td>${act}</td><td>${d.count}</td><td>${Number(d.hours).toFixed(2)}h</td><td>$${Number(d.amount).toLocaleString('en-US',{minimumFractionDigits:2})}</td><td style="color:#92400e">$${Number(d.wip).toLocaleString('en-US',{minimumFractionDigits:2})}</td><td style="color:#15803d">$${Number(d.billed).toLocaleString('en-US',{minimumFractionDigits:2})}</td></tr>`).join('')}
          <tr class="total"><td>TOTAL</td><td>${entries.length}</td><td>${totH.toFixed(2)}h</td><td>$${totA.toLocaleString('en-US',{minimumFractionDigits:2})}</td><td style="color:#92400e">$${totW.toLocaleString('en-US',{minimumFractionDigits:2})}</td><td style="color:#15803d">$${totB.toLocaleString('en-US',{minimumFractionDigits:2})}</td></tr>
          </tbody></table>
          <div class="footer">${FIRM.name || 'Firm'} · Confidential</div>
          </body></html>`)
          w.document.close(); setTimeout(() => w.print(), 400)
        }

        return (
          <div style={{ background: 'var(--s1)', border: '1px solid var(--br)', borderRadius: 12, padding: 16, marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--tx)' }}>📊 Billing Summary — {entries.length} entries</div>
              <button onClick={printBillingReport}
                style={{ padding: '6px 14px', background: '#1e3a8a', border: 'none', borderRadius: 7, color: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                🖨️ Print
              </button>
            </div>
            <div style={{ display: 'flex', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
              {[
                { label: 'Total Hours', val: fmtH(totH), color: '#2563eb' },
                { label: 'Total Amount', val: fmt(totA), color: '#2563eb' },
                { label: 'WIP (Unbilled)', val: fmt(totW), color: '#f59e0b' },
                { label: 'Billed', val: fmt(totB), color: '#22c55e' },
              ].map(s => (
                <div key={s.label} style={{ background: 'var(--bg)', border: '1px solid var(--br)', borderRadius: 8, padding: '10px 14px', minWidth: 110 }}>
                  <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--t3)', textTransform: 'uppercase', letterSpacing: '.05em' }}>{s.label}</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: s.color }}>{s.val}</div>
                </div>
              ))}
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ background: 'var(--s2)' }}>
                  {['Activity Type','Entries','Hours','Total','WIP','Billed'].map(h => (
                    <th key={h} style={{ padding: '6px 10px', textAlign: 'left', fontSize: 10, fontWeight: 700, color: 'var(--t3)', textTransform: 'uppercase', letterSpacing: '.05em', borderBottom: '1px solid var(--br)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(([act, d]) => (
                  <tr key={act}>
                    <td style={{ padding: '7px 10px', fontWeight: 600, color: 'var(--tx)', borderBottom: '1px solid var(--br)' }}>{act}</td>
                    <td style={{ padding: '7px 10px', color: 'var(--t2)', borderBottom: '1px solid var(--br)' }}>{d.count}</td>
                    <td style={{ padding: '7px 10px', color: 'var(--t2)', borderBottom: '1px solid var(--br)' }}>{fmtH(d.hours)}</td>
                    <td style={{ padding: '7px 10px', fontWeight: 700, color: 'var(--tx)', borderBottom: '1px solid var(--br)' }}>{fmt(d.amount)}</td>
                    <td style={{ padding: '7px 10px', color: '#92400e', borderBottom: '1px solid var(--br)' }}>{fmt(d.wip)}</td>
                    <td style={{ padding: '7px 10px', color: '#15803d', borderBottom: '1px solid var(--br)' }}>{fmt(d.billed)}</td>
                  </tr>
                ))}
                <tr style={{ background: 'var(--s2)', fontWeight: 800 }}>
                  <td style={{ padding: '8px 10px', color: 'var(--tx)' }}>TOTAL</td>
                  <td style={{ padding: '8px 10px', color: 'var(--t2)' }}>{entries.length}</td>
                  <td style={{ padding: '8px 10px', color: 'var(--tx)' }}>{fmtH(totH)}</td>
                  <td style={{ padding: '8px 10px', color: 'var(--tx)' }}>{fmt(totA)}</td>
                  <td style={{ padding: '8px 10px', color: '#92400e' }}>{fmt(totW)}</td>
                  <td style={{ padding: '8px 10px', color: '#15803d' }}>{fmt(totB)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )
      })()}

      {/* Log Time Form */}
      {showForm && (
        <div style={{ background: 'var(--s1)', border: '1px solid var(--br)', borderRadius: 12, padding: 20, marginBottom: 16 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--tx)', marginBottom: 14 }}>
            {editId ? '✏️ Edit Time Entry' : '⏱️ Log Time'}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 10 }}>

            {/* Client */}
            {!filterClientId && (
              <div style={{ gridColumn: '1/-1', position: 'relative' }}>
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--t3)', display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '.05em' }}>Client *</label>
                <input value={clientSearch} onChange={e => { setClientSearch(e.target.value); setNoteChoice(''); setForm(f=>({...f,client_name:e.target.value,client_id:'',task_id:'',task_title:'',description:editId?f.description:(f.client_id?DESCRIPTION_TEMPLATE:f.description)})); setShowClientDrop(true) }}
                  onFocus={() => { if (!form.client_id) setShowClientDrop(true) }} onBlur={() => setShowClientDrop(false)}
                  placeholder="Search clients…"
                  style={{ width: '100%', padding: '8px 10px', background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 7, color: 'var(--tx)', fontSize: 13, boxSizing: 'border-box' }} />
                {showClientDrop && clientFiltered.length > 0 && (
                  <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 8, zIndex: 50, maxHeight: 200, overflowY: 'auto', marginTop: 2 }}>
                    {clientFiltered.map(c => (
                      <div key={c.id} onMouseDown={e => { e.preventDefault(); fld('client_id', c.id); fld('client_name', c.name); setClientSearch(c.name); setShowClientDrop(false) }}
                        style={{ padding: '9px 12px', cursor: 'pointer', fontSize: 13, color: 'var(--tx)' }}
                        onMouseEnter={e => e.target.style.background = 'var(--s3)'}
                        onMouseLeave={e => e.target.style.background = ''}>
                        {c.name}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Date */}
            <div>
              <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--t3)', display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '.05em' }}>Date *</label>
              <input type="date" value={form.date} onChange={e => fld('date', e.target.value)}
                style={{ width: '100%', padding: '8px 10px', background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 7, color: 'var(--tx)', fontSize: 13, boxSizing: 'border-box' }} />
            </div>

            {/* Activity Type */}
            <div>
              <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--t3)', display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '.05em' }}>Activity Type *</label>
              <select value={customActivity?'__custom__':form.activity_type} onChange={e=>{const value=e.target.value;setCustomActivity(value==='__custom__');setNoteChoice('');const act=activities.find(a=>activityKey(a.name)===activityKey(value));setForm(f=>({...f,activity_type:value==='__custom__'?'':value,rate:act?(act.non_billable?'0':String(act.default_rate)):'',billed:!!act?.non_billable}))}}
                style={{ width: '100%', padding: '8px 10px', background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 7, color: 'var(--tx)', fontSize: 13, boxSizing: 'border-box' }}>
                <option value="">Select activity…</option>
                {activityOptions.map(a => <option key={a.id} value={a.name}>{a.name}{a.manual?' — Manual rate':a.non_billable ? ' — NON-BILLABLE' : ` (${Number(a.default_rate).toFixed(0)}/hr)`}</option>)}
                {!customActivity&&form.activity_type&&!activityOptions.some(a=>a.name===form.activity_type)&&<option value={form.activity_type}>{form.activity_type}</option>}
                <option value="__custom__">Custom activity…</option>
              </select>
              {customActivity&&<input aria-label="Custom activity name" value={form.activity_type} onChange={e=>fld('activity_type',e.target.value)} maxLength={120} placeholder="Activity name" style={{width:'100%',marginTop:6,padding:8,boxSizing:'border-box'}}/>}
            </div>

            {/* Hours */}
            <div>
              <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--t3)', display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '.05em' }}>Hours *</label>
              <input type="text" inputMode="decimal" value={form.hours} onChange={e => fld('hours', e.target.value)} placeholder="0.00"
                style={{ width: '100%', padding: '8px 10px', background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 7, color: 'var(--tx)', fontSize: 13, boxSizing: 'border-box' }} />
            </div>

            {/* Rate */}
            <div>
              <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--t3)', display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '.05em' }}>Rate / hr *</label>
              <input type="text" inputMode="decimal" value={form.rate} onChange={e => fld('rate', e.target.value)} placeholder="0.00"
                style={{ width: '100%', padding: '8px 10px', background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 7, color: 'var(--tx)', fontSize: 13, boxSizing: 'border-box' }} />
            </div>

            {/* Amount preview */}
            {form.hours && form.rate && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 11, color: 'var(--t3)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.05em' }}>Amount:</span>
                <span style={{ fontSize: 16, fontWeight: 800, color: '#22c55e' }}>{fmt(Number(form.hours || 0) * parseMoney(String(form.rate || 0)))}</span>
              </div>
            )}

            {/* Task link (optional) */}
            {tasks.length > 0 && (
              <div style={{ gridColumn: '1/-1' }}>
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--t3)', display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '.05em' }}>Link to Task (optional)</label>
                <select value={form.task_id} onChange={e => {
                  const task = tasks.find(t => t.id === e.target.value)
                  fld('task_id', e.target.value)
                  fld('task_title', task?.title || '')
                }}
                  style={{ width: '100%', padding: '8px 10px', background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 7, color: 'var(--tx)', fontSize: 13, boxSizing: 'border-box' }}>
                  <option value="">No task link</option>
                  {tasks.map(t => <option key={t.id} value={t.id}>{t.title}{t.dueDate ? ` (due ${t.dueDate})` : ''}</option>)}
                </select>
              </div>
            )}

            {/* Description */}
            <div style={{ gridColumn: '1/-1' }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--t3)', display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '.05em' }}>Description</label>
              <textarea value={form.description} onChange={e => fld('description', e.target.value)} rows={editId ? 2 : 13} aria-label="Time entry description" placeholder="What did you work on?"
                style={{ width: '100%', padding: '8px 10px', background: 'var(--s2)', border: '1px solid var(--br)', borderRadius: 7, color: 'var(--tx)', fontSize: 13, boxSizing: 'border-box', resize: 'vertical' }} />
            </div>
          </div>

          {!editId && <div role="group" aria-label="Save option" style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:14}}>
            <button type="button" className={noteChoice==='copy'?'btn pri':'btn sec'} aria-pressed={noteChoice==='copy'} disabled={saving||!hasDescriptionContent(form.description)||!form.client_id} onClick={()=>setNoteChoice('copy')}>Copy to Notes</button>
            <button type="button" className={noteChoice==='only'?'btn pri':'btn sec'} aria-pressed={noteChoice==='only'} disabled={saving} onClick={()=>setNoteChoice('only')}>Time Entry Only</button>
          </div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 14,flexWrap:'wrap' }}>
            <button className="btn pri" onClick={save} disabled={saving||(!editId&&(!noteChoice||(noteChoice==='copy'&&!hasDescriptionContent(form.description))||!form.client_id))} style={{ fontSize: 13 }}>
              {saving ? 'Saving…' : editId ? 'Update Entry' : 'Save Entry'}
            </button>
            <button className="btn sec" disabled={saving} onClick={() => { setShowForm(false); setEditId(null); setNoteChoice(''); setForm({...BLANK}) }} style={{ fontSize: 13 }}>Cancel</button>
          </div>
        </div>
      )}

      {/* Entries list */}
      {filtered.length === 0 ? (
        <div style={{ padding: '32px 0', textAlign: 'center', color: 'var(--t3)', fontSize: 13 }}>
          {filterBilled === 'wip' ? 'No unbilled entries.' : filterBilled === 'billed' ? 'No billed entries.' : 'No time entries yet — click Log Time to add one.'}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {filtered.map(e => (
            <div key={e.id} style={{ background: 'var(--s1)', border: '1px solid var(--br)', borderRadius: 10, padding: '12px 14px', display: 'flex', alignItems: 'flex-start', gap: 10 }}>
              {/* Color dot for activity */}
              <div style={{ width: 8, height: 8, borderRadius: '50%', background: activities.find(a => a.name === e.activity_type)?.color || '#64748b', marginTop: 5, flexShrink: 0 }} />

              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 2 }}>
                  <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--tx)' }}>{e.activity_type}</span>
                  {!embed && <span style={{ fontSize: 12, color: 'var(--t2)' }}>· {e.client_name}</span>}
                  {e.task_title && <span style={{ fontSize: 11, color: 'var(--t3)', background: 'var(--s2)', borderRadius: 4, padding: '2px 6px' }}>📋 {e.task_title}</span>}
                  <span style={{ fontSize: 11, color: e.billed ? '#22c55e' : '#f59e0b', fontWeight: 700, marginLeft: 'auto' }}>
                    {e.billed ? '✅ Billed' : '⏳ WIP'}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--t3)', marginBottom: e.description ? 4 : 0 }}>
                  {new Date(e.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                  {' · '}<strong style={{ color: 'var(--tx)' }}>{fmtH(e.hours)}</strong>
                  {' @ '}{fmt(e.rate)}/hr
                  {' = '}<strong style={{ color: 'var(--tx)' }}>{fmt(e.amount)}</strong>
                  {' · '}{e.employee_name}
                </div>
                {e.description && <div style={{ fontSize: 12, color: 'var(--t2)' }}>{e.description}</div>}
              </div>

              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                <button onClick={() => markBilled(e.id, !e.billed)}
                  style={{ padding: '4px 8px', fontSize: 11, borderRadius: 5, border: '1px solid var(--br)',
                           background: e.billed ? 'var(--s2)' : '#f59e0b22', color: e.billed ? 'var(--t2)' : '#b45309',
                           cursor: 'pointer', fontWeight: 600 }}>
                  {e.billed ? 'Unmark' : 'Mark billed'}
                </button>
                <button onClick={() => openEdit(e)} style={{ padding: '4px 8px', fontSize: 11, borderRadius: 5, border: '1px solid var(--br)', background: 'var(--s2)', color: 'var(--t2)', cursor: 'pointer' }}>Edit</button>
                <button onClick={() => del(e.id)} style={{ padding: '4px 8px', fontSize: 11, borderRadius: 5, border: '1px solid var(--br)', background: 'var(--s2)', color: 'var(--bad)', cursor: 'pointer' }}>×</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
