// RomyLabs merchant account only. Shared by the signed webhook and the hourly
// reconciliation so both apply exactly the same rules and never double-record.
import { sendViaStalwartJmap } from './romylabs-mail.ts'
export const STRIPE_VERSION = '2026-09-30.endive'
export const OWNER = 'info@romylabs.com'
export const RESTORE_TERM = 'restore_relay_six_payments_v1'
export const RESTORE_PRICE = 'price_1Ud2Q6Fomt0HrzTfApwGodx0'

export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c])
export const money = (cents: number, currency = 'usd') =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format((Number(cents) || 0) / 100)
const iso = (s: unknown) => new Date(Number(s) * 1000).toISOString()
const eastern = (s: unknown) => new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', dateStyle: 'long', timeStyle: 'short' }).format(new Date(Number(s) * 1000)) + ' ET'
const idOf = (v: any): string => typeof v === 'string' ? v : String(v?.id || '')

export function stripeReader(key: string) {
  const get = async (path: string): Promise<any> => {
    const res = await fetch('https://api.stripe.com/v1/' + path, {
      headers: { Authorization: 'Bearer ' + key, 'Stripe-Version': STRIPE_VERSION },
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw Error('Stripe read failed (' + res.status + ') for ' + path.split('?')[0] +
        (res.status === 403 ? ': restricted key is missing a read permission' : ''))
    }
    return body
  }
  // Every page, never just the latest 50/100.
  const all = async (path: string): Promise<any[]> => {
    const rows: any[] = []
    let after = ''
    for (let page = 0; page < 200; page++) {
      const sep = path.includes('?') ? '&' : '?'
      const body = await get(path + sep + 'limit=100' + (after ? '&starting_after=' + after : ''))
      rows.push(...(body.data || []))
      if (!body.has_more || !body.data?.length) return rows
      after = body.data[body.data.length - 1].id
    }
    throw Error('Stripe pagination limit reached for ' + path.split('?')[0])
  }
  return { get, all }
}
export type Stripe = ReturnType<typeof stripeReader>

// Replaces the removed `invoice.paid` boolean. Returns every reason to reject.
export function paidInvoiceProblems(invoice: any, sub: any): string[] {
  const p: string[] = []
  const total = Number(invoice?.total)
  const paid = Number(invoice?.amount_paid)
  if (invoice?.object !== 'invoice' || !/^in_[A-Za-z0-9]+$/.test(String(invoice?.id || ''))) p.push('not an invoice')
  if (invoice?.status !== 'paid') p.push('status is ' + invoice?.status)
  if (invoice?.currency !== 'usd') p.push('currency is ' + invoice?.currency)
  if (!(paid >= 1) || Number(invoice?.amount_remaining) !== 0 || !(paid >= total)) p.push('amount not paid in full')
  if (!Number(invoice?.status_transitions?.paid_at)) p.push('no paid date')
  const subId = idOf(invoice?.parent?.subscription_details?.subscription)
  if (!subId || subId !== sub?.id) p.push('subscription mismatch')
  if (!idOf(invoice?.customer) || idOf(invoice?.customer) !== idOf(sub?.customer)) p.push('customer mismatch')
  const settled = (invoice?.payments?.data || []).filter((x: any) => x.status === 'paid')
  const settledCents = settled.reduce((n: number, x: any) => n + Number(x.amount_paid || 0), 0)
  if (!settled.length || settledCents < paid) p.push('no confirmed payment reference')
  if (sub?.metadata?.romylabs_term === RESTORE_TERM) {
    const item = sub?.items?.data?.[0]
    if (sub.livemode !== true || invoice.livemode !== true) p.push('not a live payment')
    if (sub.items?.data?.length !== 1 || item?.price?.id !== RESTORE_PRICE || Number(item?.quantity) !== 1) p.push('unexpected price')
    if (!/^[-A-Za-z0-9_]{2,80}$/.test(String(sub.metadata?.office_ref || ''))) p.push('missing office reference')
  }
  return p
}

export async function queueNotice(db: any, dedupe_key: string, category: string, subject: string, html: string) {
  const { error } = await db.from('romylabs_stripe_notifications')
    .upsert({ dedupe_key, category, subject: subject.slice(0, 200), html }, { onConflict: 'dedupe_key', ignoreDuplicates: true })
  if (error) throw Error('Could not queue notification: ' + error.message)
}

export function emailBody(title: string, note: string, rows: Array<[string, unknown]>) {
  return '<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#172033"><h2>' + esc(title) +
    '</h2><p style="color:#64748b">' + esc(note) + '</p><table style="width:100%;border-collapse:collapse">' +
    rows.map(([k, v]) => '<tr><td style="padding:8px;border-bottom:1px solid #e5e7eb;color:#64748b;width:38%">' + esc(k) +
      '</td><td style="padding:8px;border-bottom:1px solid #e5e7eb;font-weight:600">' + esc(v) + '</td></tr>').join('') +
    '</table></div>'
}

export const queueAlert = (db: any, key: string, title: string, rows: Array<[string, unknown]>) =>
  queueNotice(db, 'alert:' + key, 'alert', 'RomyLabs billing alert: ' + title,
    emailBody(title, 'Automatic check of the RomyLabs Stripe account. Nothing was changed in Stripe.', rows))

// Send everything waiting. A row is claimed before sending, so two runs cannot send it twice.
export async function flushNotices(db: any) {
  const stale = new Date(Date.now() - 15 * 60_000).toISOString()
  const { data, error } = await db.from('romylabs_stripe_notifications')
    .select('dedupe_key,subject,html,status,attempts,last_attempt_at').in('status', ['pending', 'sending'])
    .order('created_at', { ascending: true }).limit(25)
  if (error) throw Error('Could not read notification queue')
  let sent = 0, failed = 0
  for (const n of data || []) {
    if (n.status === 'sending' && n.last_attempt_at > stale) continue
    let claim = db.from('romylabs_stripe_notifications')
      .update({ status: 'sending', last_attempt_at: new Date().toISOString(), attempts: Number(n.attempts) + 1 })
      .eq('dedupe_key', n.dedupe_key).eq('status', n.status)
    claim = n.last_attempt_at ? claim.eq('last_attempt_at', n.last_attempt_at) : claim.is('last_attempt_at', null)
    const { data: mine } = await claim.select('dedupe_key').maybeSingle()
    if (!mine) continue
    let problem = ''
    try {
      const { data: t } = await db.rpc('romylabs_stalwart_transport_for_product', { p_product_key: 'romylabs' })
      if (!t?.ok || !t.username || !t.password) throw Error('RomyLabs mail route is not configured')
      await sendViaStalwartJmap({ host: String(t.host || 'mail.taxrescrm.net'), username: String(t.username), password: String(t.password),
        fromAddress: OWNER, fromName: 'RomyLabs Billing', to: OWNER, subject: n.subject, html: n.html })
    } catch (e) { problem = String((e as Error).message || 'Send failed').slice(0, 300) }
    if (problem) {
      failed++
      await db.from('romylabs_stripe_notifications').update({ status: 'pending', last_error: problem }).eq('dedupe_key', n.dedupe_key)
    } else {
      sent++
      await db.from('romylabs_stripe_notifications').update({ status: 'sent', sent_at: new Date().toISOString(),
        last_error: null }).eq('dedupe_key', n.dedupe_key)
    }
  }
  return { sent, failed }
}

export function queueReceipt(db: any, r: { key: string; amount: number; currency: string; customer: string;
  email: string; product: string; paidAt: number; invoice: string; payment: string }) {
  return queueNotice(db, 'receipt:' + r.key, 'receipt',
    'RomyLabs payment received — ' + money(r.amount, r.currency) + ' — ' + r.customer,
    emailBody('RomyLabs Payment Receipt', 'Owner copy for your payment tally.', [
      ['Amount', money(r.amount, r.currency)], ['Customer', r.customer], ['Customer email', r.email || '—'],
      ['Product / description', r.product || '—'], ['Paid on', eastern(r.paidAt)],
      ['Invoice', r.invoice || '—'], ['Payment ID', r.payment || '—']]))
}

// Record one Stripe invoice in the RomyLabs ledger (idempotent) and queue its single receipt.
export async function recordInvoice(db: any, stripe: Stripe, invoiceId: string, subCache = new Map<string, any>()) {
  const invoice = await stripe.get('invoices/' + invoiceId + '?expand[]=payments')
  if (invoice.status !== 'paid' || !(Number(invoice.amount_paid) > 0)) return { result: 'not_paid' as const }
  const subId = idOf(invoice.parent?.subscription_details?.subscription)
  let sub: any = null
  if (subId) {
    sub = subCache.get(subId) || await stripe.get('subscriptions/' + subId)
    subCache.set(subId, sub)
  }
  let result: 'recorded' | 'no_ledger_rule' = 'no_ledger_rule'
  if (sub?.metadata?.romylabs_term === RESTORE_TERM) {
    const problems = paidInvoiceProblems(invoice, sub)
    if (problems.length) throw Error('Invoice ' + invoiceId + ' failed verification: ' + problems.join(', '))
    // A refunded payment is already on the books; recording it again would be rejected forever.
    const { data: prior } = await db.from('romylabs_subscription_payments').select('status')
      .eq('provider', 'stripe').eq('provider_payment_id', invoice.id).maybeSingle()
    const { data, error } = prior?.status === 'refunded' ? { data: { ok: true }, error: null }
      : await db.rpc('romylabs_record_stripe_subscription_invoice', {
      p_office_ref: String(sub.metadata.office_ref), p_invoice_id: invoice.id,
      p_amount_cents: Number(invoice.amount_paid),
      p_paid_at: iso(invoice.status_transitions.paid_at),
      p_customer_email: String(invoice.customer_email || ''),
    })
    if (error || data?.ok !== true) throw Error('Ledger did not accept invoice ' + invoiceId + ': ' + (error?.message || 'unknown'))
    result = 'recorded'
  }
  const payment = (invoice.payments?.data || []).find((x: any) => x.status === 'paid')
  await queueReceipt(db, { key: invoice.id, amount: Number(invoice.amount_paid), currency: invoice.currency,
    customer: String(sub?.metadata?.office || invoice.customer_name || idOf(invoice.customer)),
    email: String(invoice.customer_email || ''), product: String(invoice.lines?.data?.[0]?.description || ''),
    paidAt: Number(invoice.status_transitions?.paid_at || invoice.created),
    invoice: String(invoice.number || invoice.id), payment: idOf(payment?.payment?.payment_intent) })
  return { result }
}

export async function invoiceForPaymentIntent(stripe: Stripe, pi: string): Promise<string> {
  const body = await stripe.get('invoice_payments?payment[type]=payment_intent&payment[payment_intent]=' + pi)
  return idOf(body.data?.[0]?.invoice)
}

// A payment that does not belong to a subscription invoice: one receipt only.
export async function receiptForPaymentIntent(db: any, stripe: Stripe, pi: any) {
  if (pi.status !== 'succeeded') return
  if (await invoiceForPaymentIntent(stripe, pi.id)) return // the invoice path sends that receipt
  await queueReceipt(db, { key: pi.id, amount: Number(pi.amount_received || pi.amount), currency: pi.currency,
    customer: String(pi.metadata?.customer_name || pi.shipping?.name || idOf(pi.customer) || 'RomyLabs customer'),
    email: String(pi.receipt_email || ''), product: String(pi.description || 'RomyLabs payment'),
    paidAt: Number(pi.created), invoice: '', payment: pi.id })
}

// One Stripe balance transaction -> one reporting row. Net is Stripe's own net,
// so totals reconcile to Stripe to the cent.
export function classify(t: any) {
  const row = { id: t.id as string, created_at: iso(t.created), type: String(t.type), status: String(t.status),
    currency: String(t.currency), kind: 'adjustment', gross_cents: 0, processing_fee_cents: 0, billing_fee_cents: 0,
    tax_fee_cents: 0, other_fee_cents: 0, refund_cents: 0, adjustment_cents: 0, net_cents: Number(t.net),
    fee_date: null as string | null, description: String(t.description || '') }
  const type = row.type
  if (type === 'charge' || type === 'payment') {
    row.kind = 'charge'; row.gross_cents = Number(t.amount); row.processing_fee_cents = Number(t.fee)
  } else if (type === 'payout' || type === 'payout_cancel' || type === 'payout_failure') {
    row.kind = 'payout'
  } else if (type === 'stripe_fee' || type === 'stripe_fx_fee' || type === 'tax_fee') {
    const cost = -Number(t.amount) + Number(t.fee || 0)
    if (/automatic tax|stripe tax/i.test(row.description) || type === 'tax_fee') { row.kind = 'tax_fee'; row.tax_fee_cents = cost }
    else if (/^billing\b/i.test(row.description)) { row.kind = 'billing_fee'; row.billing_fee_cents = cost }
    else { row.kind = 'other_fee'; row.other_fee_cents = cost }
    row.fee_date = row.description.match(/\((\d{4}-\d{2}-\d{2})\)/)?.[1] || null
  } else if (['refund', 'payment_refund', 'refund_failure', 'payment_failure_refund', 'payment_reversal'].includes(type)) {
    row.kind = 'refund'; row.refund_cents = -Number(t.amount); row.other_fee_cents = Number(t.fee || 0)
  } else {
    row.adjustment_cents = Number(t.amount); row.other_fee_cents = Number(t.fee || 0)
  }
  return row
}
