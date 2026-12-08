/**
 * ClientVisitAudit
 *
 * Admin-only view of account documentation visits.
 * Calls client_visit_report() (SECURITY DEFINER RPC) which enforces the
 * office-admin access gate server-side.
 *
 * Displays: employee name, client name, visit opened/closed timestamps,
 * completion method (acknowledged / billing / note / incomplete),
 * and associated IDs (visit UUID, billing entry ID, note ID).
 *
 * Supports:
 *   - Date range filter (defaults to last 30 days)
 *   - Employee filter (populated from unique employees in results)
 *   - Completion method filter
 *   - CSV export of visible rows
 */
import { useState, useEffect, useCallback, useMemo } from 'react'
import { supabase } from '../lib/supabase'
import { useApp } from '../context/AppContext'

const METHOD_LABELS = {
  acknowledged: 'Manual Confirm',
  billing:      'T&B Entry',
  note:         'Account Note',
  incomplete:   'Incomplete',
}

const METHOD_COLOR = {
  acknowledged: '#16a34a',
  billing:      '#2563eb',
  note:         '#7c3aed',
  incomplete:   '#dc2626',
}

function fmt(ts) {
  if (!ts) return '—'
  const d = new Date(ts)
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })
}

function dur(open, close) {
  if (!open || !close) return '—'
  const ms = new Date(close) - new Date(open)
  if (ms < 0) return '—'
  const m = Math.floor(ms / 60000)
  if (m < 1) return '< 1 min'
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60), rem = m % 60
  return `${h}h ${rem}m`
}

function isoDate(d) { return d.toISOString().slice(0, 10) }

export default function ClientVisitAudit() {
  const { myTenantId } = useApp()
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // Filters
  const today = new Date()
  const thirtyDaysAgo = new Date(today); thirtyDaysAgo.setDate(today.getDate() - 30)
  const [dateFrom, setDateFrom] = useState(isoDate(thirtyDaysAgo))
  const [dateTo,   setDateTo]   = useState(isoDate(today))
  const [empFilter,    setEmpFilter]    = useState('')
  const [methodFilter, setMethodFilter] = useState('')

  const load = useCallback(async () => {
    if (!myTenantId) return
    setLoading(true)
    setError('')
    try {
      const { data, error: rpcErr } = await supabase.rpc('client_visit_report')
      if (rpcErr) throw new Error(rpcErr.message)
      setRows(Array.isArray(data) ? data : [])
    } catch (e) {
      setError(e.message || 'Failed to load visit report.')
      setRows([])
    } finally {
      setLoading(false)
    }
  }, [myTenantId])

  useEffect(() => { load() }, [load])

  // Unique employees for filter dropdown
  const employees = useMemo(() => {
    const names = [...new Set(rows.map(r => r.employee_name).filter(Boolean))].sort()
    return names
  }, [rows])

  // Apply filters
  const visible = useMemo(() => {
    return rows.filter(r => {
      if (dateFrom && r.opened_at && r.opened_at.slice(0, 10) < dateFrom) return false
      if (dateTo   && r.opened_at && r.opened_at.slice(0, 10) > dateTo)   return false
      if (empFilter    && r.employee_name !== empFilter)    return false
      if (methodFilter && r.completion_method !== methodFilter) return false
      return true
    })
  }, [rows, dateFrom, dateTo, empFilter, methodFilter])

  // CSV export
  function exportCsv() {
    const cols = ['Visit ID','Employee','Client','Opened','Closed','Duration','Method','Billing ID','Note ID']
    const csvRows = [cols.join(',')]
    visible.forEach(r => {
      csvRows.push([
        r.visit_id || '',
        r.employee_name || '',
        r.client_name || '',
        r.opened_at || '',
        r.closed_at || '',
        dur(r.opened_at, r.closed_at),
        METHOD_LABELS[r.completion_method] || r.completion_method || '',
        r.billing_entry_id || '',
        r.note_id || '',
      ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))
    })
    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url
    a.download = `visit-audit-${isoDate(new Date())}.csv`
    document.body.appendChild(a); a.click()
    document.body.removeChild(a); URL.revokeObjectURL(url)
  }

  return (
    <div className="client-visit-audit" style={{ maxWidth: 1240, margin: '0 auto', padding: 'clamp(12px, 2vw, 24px)', color: 'var(--tx)' }}>
      <style>{`
        .client-visit-audit { color-scheme: dark; }
        html.light .client-visit-audit { color-scheme: light; }
        .client-visit-audit .audit-filters { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); gap: 12px; align-items: end; }
        .client-visit-audit .audit-filters label { min-width: 0; color: var(--t2); }
        .client-visit-audit .audit-filters input, .client-visit-audit .audit-filters select { width: 100%; min-width: 0; min-height: 40px; padding: 8px 10px; border: 1px solid var(--b2c); border-radius: 8px; background: var(--s2); color: var(--tx); font: inherit; font-size: 13px; }
        .client-visit-audit .audit-filters input:focus-visible, .client-visit-audit .audit-filters select:focus-visible, .client-visit-audit button:focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }
        .client-visit-audit .audit-actions { display:flex; flex-wrap:wrap; gap:8px; grid-column: 1 / -1; justify-content: flex-end; }
        .client-visit-audit .audit-actions button { min-height:40px; justify-content:center; }
        .client-visit-audit .audit-table { overflow-x:auto; scrollbar-width:thin; scrollbar-color:var(--t3) transparent; }
        .client-visit-audit .audit-table::-webkit-scrollbar { height:8px; }
        .client-visit-audit .audit-table::-webkit-scrollbar-thumb { background:var(--t3); border-radius:8px; }
        .client-visit-audit .audit-table tbody tr:hover td { cursor:default; }
        .client-visit-audit .audit-method { display:inline-flex; align-items:center; gap:6px; border:1px solid var(--b2c); border-radius:6px; padding:4px 8px; background:var(--s2); color:var(--tx); font-size:12px; font-weight:600; white-space:nowrap; }
        @media(max-width:600px){ .client-visit-audit .audit-actions button { flex:1 1 120px; } }
      `}</style>
      {/* Header */}
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ margin: 0, fontSize: 23, fontWeight: 750, color: 'var(--tx)' }}>📋 Account Documentation Audit</h1>
        <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--t2)' }}>
          Visit records for all client account sessions. Only office admins can view this report.
        </p>
      </div>

      {/* Filters */}
      <div className="audit-filters" style={{ background: 'var(--sf)', border: '1px solid var(--br)', borderRadius: 12, padding: 16, marginBottom: 16 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600 }}>
          From
          <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
             />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600 }}>
          To
          <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
             />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600 }}>
          Employee
          <select value={empFilter} onChange={e => setEmpFilter(e.target.value)}
            >
            <option value="">All employees</option>
            {employees.map(e => <option key={e} value={e}>{e}</option>)}
          </select>
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600 }}>
          Method
          <select value={methodFilter} onChange={e => setMethodFilter(e.target.value)}
            >
            <option value="">All methods</option>
            {Object.entries(METHOD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <div className="audit-actions"><button type="button" className="btn" onClick={load} style={{ padding: '8px 16px', fontSize: 13, alignSelf: 'flex-end' }}>
          Refresh
        </button>
        <button type="button" className="btn" onClick={exportCsv} disabled={visible.length === 0}
          style={{ padding: '8px 16px', fontSize: 13, alignSelf: 'flex-end' }}>
          ↓ Export CSV
        </button></div>
      </div>

      {/* Summary strip */}
      <div role="status" style={{ fontSize: 13, color: 'var(--t2)', marginBottom: 12, fontWeight: 600 }}>
        {loading ? 'Loading…' : error ? '' : `${visible.length} visit${visible.length !== 1 ? 's' : ''} shown`}
        {!loading && !error && rows.length > 0 && visible.length !== rows.length && (
          <span style={{ marginLeft: 8, color: 'var(--t2)' }}>({rows.length} total)</span>
        )}
      </div>

      {/* Error */}
      {error && (
        <div role="alert" style={{ padding: '12px 16px', borderRadius: 8, background: 'var(--bdt)', border: '1px solid var(--bad)', color: 'var(--tx)', fontSize: 14, marginBottom: 16 }}>
          {error.includes('permission') || error.includes('denied') || error.includes('not allowed')
            ? 'Access denied. This report is restricted to office admins.'
            : 'Could not load visit report: ' + error}
        </div>
      )}

      {/* Table */}
      {!loading && !error && (
        <div className="audit-table" role="region" aria-label="Account visit records" tabIndex={0} style={{ background: 'var(--sf)', borderRadius: 12, border: '1px solid var(--b2c)' }}>
          <table style={{ width: '100%', minWidth: 720, borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: 'var(--s2)', borderBottom: '2px solid var(--b2c)' }}>
                {['Employee','Client','Opened','Duration','Method','IDs'].map(h => (
                  <th key={h} style={{ padding: '10px 12px', textAlign: 'left', fontWeight: 700, whiteSpace: 'nowrap', color: 'var(--tx)' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: '32px 16px', textAlign: 'center', color: 'var(--t2)' }}>
                    <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--tx)', marginBottom: 4 }}>No visits to display</div>
                    <div>{rows.length ? 'No visits match the current filters. Try another date range, employee or method.' : 'No visit records were returned. Refresh to check again.'}</div>
                  </td>
                </tr>
              ) : visible.map(r => (
                <tr key={r.visit_id} style={{ borderBottom: '1px solid var(--br)' }}>
                  <td style={{ padding: '10px 12px', fontWeight: 600, whiteSpace: 'nowrap' }}>{r.employee_name || '—'}</td>
                  <td style={{ padding: '10px 12px' }}>{r.client_name || '—'}</td>
                  <td style={{ padding: '10px 12px', whiteSpace: 'nowrap', color: 'var(--t2)' }}>{fmt(r.opened_at)}</td>
                  <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>{dur(r.opened_at, r.closed_at)}</td>
                  <td style={{ padding: '10px 12px' }}>
                    {r.completion_method ? (
                      <span className="audit-method">
                        <span aria-hidden="true" style={{width:8,height:8,borderRadius:'50%',background:METHOD_COLOR[r.completion_method] || 'var(--t2)'}} />
                        {METHOD_LABELS[r.completion_method] || r.completion_method}
                      </span>
                    ) : '—'}
                  </td>
                  <td style={{ padding: '10px 12px' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      {r.visit_id && (
                        <span style={{ fontSize: 11, color: 'var(--t2)', fontFamily: 'monospace' }}>
                          visit: {r.visit_id.slice(0, 8)}…
                        </span>
                      )}
                      {r.billing_entry_id && (
                        <span style={{ fontSize: 11, color: 'var(--t2)', fontFamily: 'monospace' }}>
                          billing: {r.billing_entry_id.slice(0, 8)}…
                        </span>
                      )}
                      {r.note_id && (
                        <span style={{ fontSize: 11, color: 'var(--t2)', fontFamily: 'monospace' }}>
                          note: {r.note_id.slice(0, 8)}…
                        </span>
                      )}
                      {!r.visit_id && !r.billing_entry_id && !r.note_id && '—'}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
