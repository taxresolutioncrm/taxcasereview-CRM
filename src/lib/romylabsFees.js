// Pure calculations for the RomyLabs Stripe fee screen. All amounts are cents.
export const ACH_RATE = 0.008
export const ACH_CAP_CENTS = 500
export const achFee = gross => Math.min(Math.round(gross * ACH_RATE), ACH_CAP_CENTS)
export const easternDay = value => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(value))
// Separately billed Stripe fees are dated by the day they cover, not the day Stripe posted them.
export const rowDay = row => row.fee_date || easternDay(row.created_at)
export const totalFees = r => r.processing_fee_cents + r.billing_fee_cents + r.tax_fee_cents + r.other_fee_cents

export function periodRange(id, today = easternDay(Date.now()), custom = {}) {
  const [y, m, d] = today.split('-').map(Number)
  const iso = (yy, mm, dd) => new Date(Date.UTC(yy, mm - 1, dd)).toISOString().slice(0, 10)
  const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7
  const q = Math.floor((m - 1) / 3) * 3 + 1
  return {
    today: [today, today], yesterday: [iso(y, m, d - 1), iso(y, m, d - 1)], week: [iso(y, m, d - weekday), today],
    month: [iso(y, m, 1), today], lastMonth: [iso(y, m - 1, 1), iso(y, m, 0)], quarter: [iso(y, q, 1), today],
    year: [iso(y, 1, 1), today], all: ['', ''], custom: [custom.from || '', custom.to || ''],
  }[id] || ['', '']
}

export const FEE_CATEGORIES = [['processing_fee_cents', 'Processing'], ['billing_fee_cents', 'Stripe Billing'], ['tax_fee_cents', 'Stripe Tax'], ['other_fee_cents', 'Other']]

export function filterRows(rows, f = {}) {
  const [from, to] = f.range || ['', '']
  return rows.filter(r => r.kind !== 'payout' &&
    (!from || rowDay(r) >= from) && (!to || rowDay(r) <= to) &&
    (!f.crm || r.product_key === f.crm) && (!f.account || r.account_id === f.account) &&
    (!f.category || r[f.category] !== 0) && (!f.method || r.payment_method === f.method))
}

// One summary per currency: different currencies are never added together.
export function summarize(rows) {
  const out = {}
  for (const r of rows) {
    if (r.kind === 'payout') continue
    const s = out[r.currency] ||= { gross: 0, processing: 0, billing: 0, tax: 0, other: 0, fees: 0, refunds: 0, adjustments: 0, net: 0, pending: 0, achSavings: 0 }
    s.gross += r.gross_cents; s.processing += r.processing_fee_cents; s.billing += r.billing_fee_cents
    s.tax += r.tax_fee_cents; s.other += r.other_fee_cents; s.fees += totalFees(r)
    s.refunds += r.refund_cents; s.adjustments += r.adjustment_cents; s.net += r.net_cents
    if (r.status === 'pending') s.pending += r.net_cents
    if (r.kind === 'charge' && r.payment_method === 'card' && r.currency === 'usd')
      s.achSavings += Math.max(0, r.processing_fee_cents - achFee(r.gross_cents))
  }
  for (const s of Object.values(out)) s.effectivePct = s.gross ? 100 * s.fees / s.gross : null
  return out
}

// Table rows: each payment with the Billing/Tax fees matched to it, plus any unmatched fee lines.
export function ledgerLines(filtered, all) {
  const matched = new Map()
  for (const r of all) if (r.attributed_charge_txn) (matched.get(r.attributed_charge_txn) || matched.set(r.attributed_charge_txn, []).get(r.attributed_charge_txn)).push(r)
  const shown = new Set(filtered.map(r => r.id))
  return filtered.filter(r => !(r.attributed_charge_txn && shown.has(r.attributed_charge_txn))).map(r => {
    const extra = r.kind === 'charge' ? matched.get(r.id) || [] : []
    const has = key => extra.some(x => x[key])
    const add = key => extra.reduce((n, x) => n + x[key], r[key])
    const charge = r.kind === 'charge'
    // null means "not posted or not attributable" and must never be shown as $0.
    const line = { ...r, billing: has('billing_fee_cents') ? add('billing_fee_cents') : (charge ? null : r.billing_fee_cents),
      tax: has('tax_fee_cents') ? add('tax_fee_cents') : (charge ? null : r.tax_fee_cents),
      processing: r.processing_fee_cents, other: r.other_fee_cents }
    line.total = line.processing + (line.billing || 0) + (line.tax || 0) + line.other
    line.net = r.net_cents + extra.reduce((n, x) => n + x.net_cents, 0)
    line.pct = r.gross_cents ? 100 * line.total / r.gross_cents : null
    return line
  }).sort((a, b) => b.created_at.localeCompare(a.created_at))
}
