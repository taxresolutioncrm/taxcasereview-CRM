import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { FEE_CATEGORIES, achFee, easternDay, filterRows, ledgerLines, periodRange, rowDay, summarize } from '../../lib/romylabsFees'

const money = (cents, currency = 'usd') => cents == null ? '—' :
  new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100)
const surface = { border: '1px solid rgba(129,140,248,.2)', borderRadius: 12, background: 'rgba(255,255,255,.025)' }
const cell = { textAlign: 'left', padding: '10px 12px', fontSize: 12, color: '#cbd5e1', borderBottom: '1px solid rgba(129,140,248,.1)', whiteSpace: 'nowrap' }
const head = { ...cell, fontSize: 10, color: '#94a3b8', fontWeight: 800, textTransform: 'uppercase' }
const control = { background: '#100f1d', color: '#f8fafc', border: '1px solid rgba(129,140,248,.23)', padding: '9px 10px', borderRadius: 9, fontSize: 12 }
const button = { ...control, cursor: 'pointer', fontWeight: 750, color: '#c7d2fe' }
const note = { fontSize: 11, color: '#94a3b8', lineHeight: 1.6 }
const PERIODS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This week'], ['month', 'This month'], ['lastMonth', 'Last month'],
  ['quarter', 'This quarter'], ['year', 'This year'], ['all', 'All time'], ['custom', 'Custom range']]

async function readAll(table, order) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select('*').order(order, { ascending: false }).range(from, from + 999)
    if (error) throw Error(error.message)
    rows.push(...data)
    if (data.length < 1000) return rows
  }
}

export default function RomyLabsFeeMonitor({ accounts = [], payments = [] }) {
  const [state, setState] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [period, setPeriod] = useState('month'), [custom, setCustom] = useState({ from: '', to: '' })
  const [crm, setCrm] = useState(''), [account, setAccount] = useState(''), [category, setCategory] = useState(''), [method, setMethod] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const [rows, subs, sync] = await Promise.all([
        readAll('romylabs_stripe_transactions', 'created_at'), readAll('romylabs_stripe_subscriptions', 'synced_at'),
        supabase.from('romylabs_stripe_sync_state').select('*').eq('id', true).maybeSingle()])
      if (sync.error) throw Error(sync.error.message)
      setState({ rows, subs, sync: sync.data })
    } catch (e) { setState(null); setError(String(e.message || e)) }
  }, [])
  useEffect(() => { void load() }, [load])
  const syncNow = async () => {
    setBusy(true); setError('')
    const { data, error: e } = await supabase.functions.invoke('romylabs-stripe-sync', { body: {} })
    await load()
    if (e || data?.ok === false) setError(data?.problems?.map(p => p.message).join('; ') || e?.message || 'Sync failed')
    setBusy(false)
  }

  const range = periodRange(period, undefined, custom)
  const filtered = useMemo(() => filterRows(state?.rows || [], { range, crm, account, category, method }),
    [state, range[0], range[1], crm, account, category, method])
  const totals = useMemo(() => summarize(filtered), [filtered])
  const lines = useMemo(() => ledgerLines(filtered, state?.rows || []), [filtered, state])
  const name = id => accounts.find(a => a.id === id)?.account_name
  // Money collected outside Stripe (Zelle and other manual payments) has no Stripe fee.
  const offStripe = method && method !== 'manual' || category ? [] : payments.filter(p => {
    const a = accounts.find(x => x.id === p.account_id)
    if (p.provider === 'stripe' || p.status !== 'succeeded' || !p.paid_at) return false
    const day = easternDay(p.paid_at)
    return (!range[0] || day >= range[0]) && (!range[1] || day <= range[1]) && (!crm || a?.product_key === crm) && (!account || p.account_id === account)
  })
  const offStripeTotal = offStripe.reduce((n, p) => n + Number(p.amount_cents), 0)
  const live = (state?.subs || []).filter(s => ['active', 'past_due', 'trialing'].includes(s.status) && (!account || s.account_id === account))
  const avoidableTax = live.filter(s => s.automatic_tax).reduce((n, s) => n + Math.round(s.amount_cents * 0.005), 0)
  const achMonthly = live.reduce((n, s) => n + Math.max(0, Math.round(s.amount_cents * 0.029) + 30 - achFee(s.amount_cents)), 0)
  const missing = (state?.rows || []).filter(r => r.kind === 'charge' && r.invoice_id &&
    !payments.some(p => p.provider === 'stripe' && p.provider_payment_id === r.invoice_id))

  const table = () => lines.map(l => ({ Date: rowDay(l), Customer: l.customer_name || name(l.account_id) || 'Not tied to one payment',
    CRM: l.product_key || '—', Type: l.kind.replaceAll('_', ' '), Method: l.payment_method || '—', Currency: l.currency.toUpperCase(),
    Amount: l.gross_cents ? l.gross_cents / 100 : l.refund_cents ? -l.refund_cents / 100 : '',
    Processing: l.processing / 100, 'Stripe Billing': l.billing == null ? 'Not available' : l.billing / 100,
    'Stripe Tax': l.tax == null ? 'Not available' : l.tax / 100, Other: l.other / 100, 'Total fees': l.total / 100, Net: l.net / 100,
    'Effective %': l.pct == null ? '' : Number(l.pct.toFixed(2)), Status: l.status, 'Stripe reference': l.charge_id || l.id }))
  const exportFile = async type => {
    const XLSX = await import('xlsx')
    const sheet = XLSX.utils.json_to_sheet(table())
    const file = 'romylabs-stripe-fees-' + easternDay(Date.now()) + '.' + type
    if (type === 'xlsx') {
      const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, sheet, 'Stripe fees'); XLSX.writeFile(book, file)
    } else {
      const url = URL.createObjectURL(new Blob([XLSX.utils.sheet_to_csv(sheet)], { type: 'text/csv;charset=utf-8' }))
      const a = document.createElement('a'); a.href = url; a.download = file; a.click(); URL.revokeObjectURL(url)
    }
  }

  const currencies = Object.keys(totals).length ? Object.keys(totals) : ['usd']
  const lastSync = state?.sync?.last_success_at
  const select = (value, set, label, options) => <select aria-label={label} value={value} onChange={e => set(e.target.value)} style={control}>
    {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select>

  // Stay out of the way until the hourly Stripe check has succeeded at least once.
  if (!lastSync) return null

  return <section aria-label="Stripe fee monitoring" style={{ marginBottom: 22 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
      <div><div style={{ fontSize: 15, fontWeight: 850, color: '#f8fafc' }}>Fee monitoring</div>
        <div style={note}>{lastSync ? 'Last successful Stripe sync: ' + new Date(lastSync).toLocaleString('en-US', { timeZone: 'America/New_York' }) + ' ET' : 'No successful Stripe sync yet: figures are unavailable.'}</div></div>
      <button type="button" style={{ ...button, opacity: busy ? .6 : 1 }} disabled={busy} onClick={syncNow}>{busy ? 'Syncing…' : 'Sync with Stripe now'}</button>
    </div>
    {(error || state?.sync?.last_error) && <div role="alert" style={{ color: '#fecaca', fontSize: 12, marginBottom: 10 }}>Sync problem: {error || state.sync.last_error}</div>}
    {missing.length > 0 && <div role="alert" style={{ color: '#fecaca', fontSize: 12, marginBottom: 10 }}>{missing.length} Stripe payment(s) are not in the billing records.</div>}
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
      {select(period, setPeriod, 'Period', PERIODS)}
      {period === 'custom' && <><input type="date" aria-label="From" style={control} value={custom.from} onChange={e => setCustom(c => ({ ...c, from: e.target.value }))} />
        <input type="date" aria-label="To" style={control} value={custom.to} onChange={e => setCustom(c => ({ ...c, to: e.target.value }))} /></>}
      {select(crm, setCrm, 'CRM', [['', 'All CRMs'], ...[...new Set(accounts.map(a => a.product_key))].map(k => [k, k])])}
      {select(account, setAccount, 'Customer or office', [['', 'All offices'], ...accounts.map(a => [a.id, a.account_name])])}
      {select(category, setCategory, 'Fee category', [['', 'All fee categories'], ...FEE_CATEGORIES])}
      {select(method, setMethod, 'Payment method', [['', 'All methods'], ['card', 'Card'], ['us_bank_account', 'Bank (ACH)'], ['manual', 'Zelle / manual']])}
    </div>
    {currencies.map(currency => { const s = totals[currency]; const show = v => lastSync ? money(v || 0, currency) : '—'
      return <div key={currency} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(145px,1fr))', gap: 10, marginBottom: 12 }}>
        {[['Stripe gross', s?.gross], ['Total Stripe fees', s?.fees], ['Processing', s?.processing], ['Stripe Billing', s?.billing], ['Stripe Tax', s?.tax],
          ['Other fees', s?.other], ['Refunds', s?.refunds], ['Stripe net', s?.net]].map(([label, value]) =>
          <div key={label} style={{ ...surface, padding: '12px 14px' }}><div style={{ ...note, textTransform: 'uppercase', fontWeight: 800 }}>{label}</div>
            <div style={{ fontSize: 20, fontWeight: 850, color: '#f8fafc' }}>{show(value)}</div></div>)}
        <div style={{ ...surface, padding: '12px 14px' }}><div style={{ ...note, textTransform: 'uppercase', fontWeight: 800 }}>Effective fee rate</div>
          <div style={{ fontSize: 20, fontWeight: 850, color: '#f8fafc' }}>{lastSync && s?.effectivePct != null ? s.effectivePct.toFixed(2) + '%' : '—'}</div></div>
      </div> })}
    <div style={{ ...surface, padding: '12px 14px', marginBottom: 12, ...note }}>
      <div>Zelle and manual payments (no Stripe fee): <strong style={{ color: '#f8fafc' }}>{money(offStripeTotal)}</strong>. Total collected, Stripe plus manual: <strong style={{ color: '#f8fafc' }}>{lastSync ? money((totals.usd?.gross || 0) + offStripeTotal) : '—'}</strong></div>
      <div>Avoidable Stripe Tax fees at current settings (estimate): <strong style={{ color: '#f8fafc' }}>{lastSync ? money(avoidableTax) : '—'}</strong> per month.</div>
      <div>Bank (ACH) instead of card: card payments shown would have cost <strong style={{ color: '#f8fafc' }}>{lastSync ? money(totals.usd?.achSavings || 0) : '—'}</strong> less. Estimate for current subscriptions: {lastSync ? money(achMonthly) : '—'} per month if all pay by bank. Offices choose their own method; nothing is changed automatically.</div>
    </div>
    <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <button type="button" style={button} disabled={!lines.length} onClick={() => exportFile('csv')}>Export CSV</button>
      <button type="button" style={button} disabled={!lines.length} onClick={() => exportFile('xlsx')}>Export Excel</button>
      <span style={note}>A dash means Stripe has not posted the fee yet or it cannot be tied to one payment. US ET dates.</span>
    </div>
    <div style={{ ...surface, overflow: 'auto', maxHeight: 460 }}><table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 1100 }}>
      <thead><tr>{['Date', 'Customer', 'CRM', 'Type', 'Method', 'Amount', 'Processing', 'Billing', 'Tax', 'Other', 'Total fees', 'Net', 'Fee %', 'Stripe reference'].map(h => <th key={h} style={head}>{h}</th>)}</tr></thead>
      <tbody>{lines.length ? lines.map(l => <tr key={l.id}>{[rowDay(l), l.customer_name || name(l.account_id) || 'Not tied to one payment', l.product_key || '—',
        l.kind.replaceAll('_', ' ') + (l.status === 'pending' ? ' (pending)' : ''), l.payment_method || '—',
        l.gross_cents ? money(l.gross_cents, l.currency) : l.refund_cents ? money(-l.refund_cents, l.currency) : '—',
        money(l.processing, l.currency), money(l.billing, l.currency), money(l.tax, l.currency), money(l.other, l.currency), money(l.total, l.currency),
        money(l.net, l.currency), l.pct == null ? '—' : l.pct.toFixed(2) + '%', l.charge_id || l.id].map((v, i) => <td key={i} style={cell}>{v}</td>)}</tr>)
        : <tr><td style={{ ...cell, textAlign: 'center', padding: 20 }} colSpan={14}>{state ? 'No Stripe activity for these filters.' : 'Loading…'}</td></tr>}</tbody>
    </table></div>
  </section>
}
