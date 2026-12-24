import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import {
  classify, emailBody, flushNotices, invoiceForPaymentIntent, money, queueAlert, queueNotice, receiptForPaymentIntent,
  recordInvoice, stripeReader, RESTORE_TERM,
} from '../_shared/romylabs-stripe-core.ts'

// Hourly safety net: reads Stripe (never writes to it) and repairs the RomyLabs
// ledger, so a failed webhook cannot leave a paid invoice unrecorded.
const root = Deno.env.get('SUPABASE_URL') || ''
const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
const anon = Deno.env.get('SUPABASE_ANON_KEY') || ''
const cors = {
  'Access-Control-Allow-Origin': 'https://admin.romylabs.com',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Cache-Control': 'no-store', 'Content-Type': 'application/json',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors })
const must = (res: any, what: string) => { if (res.error) throw Error(what + ': ' + res.error.message); return res.data }
const idOf = (v: any): string => typeof v === 'string' ? v : String(v?.id || '')

async function authorized(req: Request, db: any) {
  const token = req.headers.get('x-internal-cron-token')
  if (token) return (await db.rpc('verify_internal_cron_token', { provided: token })).data === true
  const auth = req.headers.get('authorization') || ''
  if (!/^Bearer \S+$/.test(auth)) return false
  const user = createClient(root, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  return (await user.rpc('_is_platform_admin')).data === true
}

async function run(db: any, key: string) {
  const stripe = stripeReader(key)
  const problems: Array<{ ref: string; message: string }> = []
  const attempt = async (ref: string, fn: () => Promise<unknown>) => {
    try { await fn() } catch (e) { problems.push({ ref, message: String((e as Error).message).slice(0, 300) }) }
  }
  const subCache = new Map<string, any>()
  const counts = { invoices: 0, recorded: 0, transactions: 0 }

  // 1. Every paid invoice must be in the ledger and have exactly one receipt.
  await attempt('invoices', async () => {
    const invoices = await stripe.all('invoices?status=paid')
    counts.invoices = invoices.length
    const known = must(await db.from('romylabs_subscription_payments').select('provider_payment_id')
      .eq('provider', 'stripe'), 'ledger read')
    const have = new Set(known.map((r: any) => r.provider_payment_id))
    const receipts = must(await db.from('romylabs_stripe_notifications').select('dedupe_key')
      .eq('category', 'receipt'), 'receipt read')
    const receipted = new Set(receipts.map((r: any) => r.dedupe_key))
    for (const inv of invoices) {
      if (!(Number(inv.amount_paid) > 0) || (have.has(inv.id) && receipted.has('receipt:' + inv.id))) continue
      await attempt(inv.id, async () => {
        const r = await recordInvoice(db, stripe, inv.id, subCache)
        if (r.result === 'recorded' && !have.has(inv.id)) counts.recorded++
        if (r.result === 'no_ledger_rule') {
          await queueAlert(db, 'unmatched:' + inv.id, 'Paid Stripe invoice has no billing record', [
            ['Customer', inv.customer_name || idOf(inv.customer)], ['Amount', money(inv.amount_paid, inv.currency)], ['Stripe reference', inv.id]])
        }
      })
    }
  })

  // 1b. A paid one-time Checkout for a RomyLabs invoice must be on that invoice.
  await attempt('checkouts', async () => {
    const waiting = must(await db.from('romylabs_stripe_checkout_sessions')
      .select('session_id,invoice_id,amount_cents,livemode,status').eq('livemode', true).neq('status', 'succeeded'), 'checkout read')
    for (const entry of waiting) {
      await attempt(entry.session_id, async () => {
        const s = await stripe.get('checkout/sessions/' + entry.session_id + '?expand[]=payment_intent.latest_charge')
        if (s.payment_status !== 'paid') return
        if (Number(s.amount_total) !== Number(entry.amount_cents) || s.currency !== 'usd') throw Error('Checkout amount or currency mismatch')
        const secret = Deno.env.get('ROMYLABS_BILLING_WEBHOOK_SECRET')
        if (!secret) throw Error('Internal billing authorization unavailable')
        const paidAt = s.payment_intent?.latest_charge?.created || s.created
        const res = await fetch(root + '/functions/v1/romylabs-billing-payment', {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-billing-secret': secret },
          body: JSON.stringify({ provider: 'stripe', provider_payment_id: idOf(s.payment_intent) || s.id,
            invoice_id: entry.invoice_id, amount_cents: entry.amount_cents, status: 'succeeded',
            paid_at: new Date(paidAt * 1000).toISOString() }) })
        const body = await res.json().catch(() => ({}))
        if (!res.ok || body.ok !== true) throw Error('Ledger did not confirm checkout payment')
        must(await db.from('romylabs_stripe_checkout_sessions').update({ status: 'succeeded',
          paid_at: new Date(paidAt * 1000).toISOString() }).eq('session_id', entry.session_id), 'checkout update')
        counts.recorded++
      })
    }
  })

  // 2. One-time payments (no invoice) get one receipt too.
  await attempt('payments', async () => {
    const receipts = must(await db.from('romylabs_stripe_notifications').select('dedupe_key')
      .eq('category', 'receipt'), 'receipt read')
    const done = new Set(receipts.map((r: any) => r.dedupe_key))
    const linked = must(await db.from('romylabs_stripe_transactions').select('payment_intent_id')
      .not('invoice_id', 'is', null), 'transaction read')
    const invoiced = new Set(linked.map((r: any) => r.payment_intent_id))
    for (const pi of await stripe.all('payment_intents')) {
      if (pi.status !== 'succeeded' || done.has('receipt:' + pi.id) || invoiced.has(pi.id)) continue
      await attempt(pi.id, () => receiptForPaymentIntent(db, stripe, pi))
    }
  })

  // 3. Subscriptions (drives reminder suppression and the tax safeguard).
  const accounts = must(await db.from('romylabs_billing_accounts')
    .select('id,account_name,product_key,external_tenant_id,status'), 'accounts read')
  // An office billed as active must not show as cancelled in the office list.
  const cancelled = must(await db.from('romylabs_office_registry')
    .select('product_key,external_office_id,firm_name').in('status', ['cancelled', 'canceled']), 'registry read')
  for (const o of cancelled) {
    if (!accounts.some((a: any) => a.status === 'active' && a.product_key === o.product_key && a.external_tenant_id === o.external_office_id)) continue
    await queueAlert(db, 'office-status:' + o.product_key + ':' + o.external_office_id,
      'Office listed as cancelled but still billed', [['Office', o.firm_name], ['CRM', o.product_key]])
  }
  const accountFor = (officeRef: unknown) => accounts.find((a: any) => String(a.external_tenant_id) === String(officeRef))
  const customerAccount = new Map<string, any>()
  await attempt('subscriptions', async () => {
    for (const sub of await stripe.all('subscriptions?status=all')) {
      const account = accountFor(sub.metadata?.office_ref)
      if (account) customerAccount.set(idOf(sub.customer), account)
      const item = sub.items?.data?.[0]
      const amount = Number(item?.price?.unit_amount || 0) * Number(item?.quantity || 1)
      const periodEnd = item?.current_period_end
      must(await db.from('romylabs_stripe_subscriptions').upsert({
        subscription_id: sub.id, account_id: account?.id || null, status: sub.status, amount_cents: amount,
        automatic_tax: sub.automatic_tax?.enabled === true,
        current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
        cancel_at: sub.cancel_at ? new Date(sub.cancel_at * 1000).toISOString() : null,
        synced_at: new Date().toISOString(),
      }), 'subscription save')
      if (['canceled', 'incomplete_expired'].includes(sub.status)) continue
      const who = sub.metadata?.office || account?.account_name || idOf(sub.customer)
      const rows: Array<[string, unknown]> = [['Customer', who], ['CRM', account?.product_key || 'unknown'],
        ['Monthly amount', money(amount)], ['Stripe reference', sub.id]]
      if (sub.automatic_tax?.enabled) {
        const allowed = must(await db.rpc('romylabs_billing_auto_tax', {
          p_product_key: account?.product_key || 'unknown', p_office_ref: String(sub.metadata?.office_ref || '') }), 'tax policy')
        if (!allowed) await queueAlert(db, 'autotax:' + sub.id, 'Automatic Stripe Tax is on without approval', rows)
      }
      if (sub.status === 'past_due' || sub.status === 'unpaid') {
        await queueAlert(db, 'pastdue:' + sub.id + ':' + periodEnd, 'Subscription payment is ' + sub.status.replace('_', ' '), rows)
      }
      if (sub.metadata?.romylabs_term !== RESTORE_TERM || !account) {
        await queueAlert(db, 'unmatched-sub:' + sub.id, 'Subscription is not linked to a billing record rule', rows)
      }
    }
  })
  await attempt('payment links', async () => {
    for (const link of await stripe.all('payment_links?active=true')) {
      if (!link.automatic_tax?.enabled) continue
      const allowed = must(await db.rpc('romylabs_billing_auto_tax', {
        p_product_key: 'restore_relay', p_office_ref: String(link.metadata?.office_ref || '') }), 'tax policy')
      if (!allowed) await queueAlert(db, 'autotax:' + link.id, 'Active payment link has automatic Stripe Tax on',
        [['Payment link', link.url], ['Stripe reference', link.id]])
    }
  })

  // 4. Money movement and fees, straight from Stripe's balance history.
  await attempt('fees', async () => {
    const existing = must(await db.from('romylabs_stripe_transactions')
      .select('id,charge_id,payment_intent_id,invoice_id,account_id'), 'transaction read')
    const prior = new Map(existing.map((r: any) => [r.id, r]))
    const txns = await stripe.all('balance_transactions?expand[]=data.source')
    const rows: any[] = []
    for (const t of txns) {
      const row: any = classify(t)
      const src = typeof t.source === 'object' ? t.source : null
      const old: any = prior.get(t.id)
      if (src?.object === 'charge' && row.kind === 'charge') {
        const pi = idOf(src.payment_intent)
        let invoice = old?.invoice_id || ''
        if (!invoice && pi) await attempt(pi, async () => { invoice = await invoiceForPaymentIntent(stripe, pi) })
        const account = customerAccount.get(idOf(src.customer))
        Object.assign(row, { charge_id: src.id, payment_intent_id: pi || null, invoice_id: invoice || null,
          stripe_customer_id: idOf(src.customer) || null, customer_name: account?.account_name || src.billing_details?.name || null,
          payment_method: src.payment_method_details?.type || null,
          account_id: account?.id || old?.account_id || null, product_key: account?.product_key || null })
      } else {
        Object.assign(row, { charge_id: src?.object === 'refund' ? idOf(src.charge) : null, payment_intent_id: null,
          invoice_id: null, stripe_customer_id: null, customer_name: null, payment_method: null, account_id: null, product_key: null })
      }
      row.attributed_charge_txn = null
      row.synced_at = new Date().toISOString()
      rows.push(row)
    }
    const charges = rows.filter(r => r.kind === 'charge')
    for (const r of rows) {
      if (r.kind === 'refund' && r.charge_id) {
        const c = charges.find(x => x.charge_id === r.charge_id)
        if (c) Object.assign(r, { account_id: c.account_id, product_key: c.product_key, customer_name: c.customer_name,
          payment_method: c.payment_method, invoice_id: c.invoice_id })
      }
      // Billing and Tax fees arrive as separate daily lines. Assign one to a
      // payment only when there is exactly one possibility; otherwise leave it unassigned.
      if ((r.kind === 'billing_fee' || r.kind === 'tax_fee') && r.fee_date) {
        const match = charges.filter(c => c.created_at.slice(0, 10) === r.fee_date && c.invoice_id)
        if (match.length === 1) Object.assign(r, { attributed_charge_txn: match[0].id, account_id: match[0].account_id,
          product_key: match[0].product_key, customer_name: match[0].customer_name, payment_method: match[0].payment_method })
      }
    }
    for (let i = 0; i < rows.length; i += 500) {
      must(await db.from('romylabs_stripe_transactions').upsert(rows.slice(i, i + 500)), 'transaction save')
    }
    counts.transactions = rows.length

    const threshold = Number(must(await db.from('romylabs_stripe_sync_state').select('fee_percent_threshold')
      .eq('id', true).single(), 'settings').fee_percent_threshold)
    for (const r of rows) {
      const info = (amount: number, category: string): Array<[string, unknown]> => [['Customer', r.customer_name || 'Not tied to one payment'],
        ['CRM', r.product_key || '—'], ['Amount', money(amount, r.currency)], ['Fee category', category], ['Stripe reference', r.id]]
      if (r.kind === 'tax_fee' && r.tax_fee_cents > 0) await queueAlert(db, 'taxfee:' + r.id, 'Stripe Tax fee charged', info(r.tax_fee_cents, 'Stripe Tax'))
      if (r.kind === 'other_fee' && r.other_fee_cents > 0) await queueAlert(db, 'otherfee:' + r.id, 'Unexpected Stripe service fee', info(r.other_fee_cents, r.description))
      if (r.kind === 'charge' && r.gross_cents > 0) {
        const fees = rows.filter(x => x.attributed_charge_txn === r.id)
          .reduce((n, x) => n + x.billing_fee_cents + x.tax_fee_cents, r.processing_fee_cents)
        const pct = 100 * fees / r.gross_cents
        if (pct > threshold) await queueAlert(db, 'feepct:' + r.id, 'Fees were ' + pct.toFixed(2) + '% of a payment', info(fees, 'All Stripe fees'))
      }
    }

    // 5. Keep the ledger honest about refunds. amount_cents is what RomyLabs kept, so a
    // partial refund lowers totals by the refund only; a full refund leaves the totals.
    // Recomputed from Stripe's gross every run, so repeats and failed refunds are safe.
    for (const c of charges) {
      const lines = rows.filter(x => x.kind === 'refund' && x.charge_id === c.charge_id)
      const ref = c.invoice_id || c.payment_intent_id
      if (!lines.length || !ref) continue
      const refunded = Math.max(0, Math.min(c.gross_cents, lines.reduce((n, x) => n + x.refund_cents, 0)))
      const full = refunded >= c.gross_cents
      must(await db.from('romylabs_subscription_payments').update({
        status: full ? 'refunded' : 'succeeded', amount_cents: full ? c.gross_cents : c.gross_cents - refunded,
        refunded_cents: refunded }).eq('provider', 'stripe').eq('provider_payment_id', ref), 'refund update')
    }

    // 6. Monthly fee summary, sent from the 3rd (Stripe posts some fees a day or two late).
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
    const [y, m, d] = today.split('-').map(Number)
    if (d >= 3) {
      const month = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7)
      const inMonth = rows.filter(r => r.kind !== 'payout' && r.currency === 'usd' &&
        (r.fee_date || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(r.created_at))).startsWith(month))
      if (inMonth.length) {
        const sum = (k: string) => inMonth.reduce((n, r: any) => n + r[k], 0)
        const gross = sum('gross_cents')
        const fees = sum('processing_fee_cents') + sum('billing_fee_cents') + sum('tax_fee_cents') + sum('other_fee_cents')
        await queueNotice(db, 'monthly:' + month, 'monthly_summary', 'RomyLabs Stripe fee summary — ' + month,
          emailBody('Stripe fee summary ' + month, 'US dollar Stripe activity only. Zelle and other manual payments are not Stripe activity.', [
            ['Gross card and bank payments', money(gross)], ['Processing fees', money(sum('processing_fee_cents'))],
            ['Billing fees', money(sum('billing_fee_cents'))], ['Stripe Tax fees', money(sum('tax_fee_cents'))],
            ['Other fees', money(sum('other_fee_cents'))], ['Total fees', money(fees)], ['Refunds', money(sum('refund_cents'))],
            ['Net', money(sum('net_cents'))], ['Fees as a share of gross', gross ? (100 * fees / gross).toFixed(2) + '%' : 'no payments']]))
      }
    }
  })
  return { problems, counts }
}
// Read-only: which Stripe records can the saved key read? Writes nothing anywhere.
async function checkAccess(key: string) {
  const stripe = stripeReader(key)
  const access: Record<string, string> = {}
  for (const path of ['invoices?limit=1&expand[]=data.payments', 'subscriptions?limit=1&status=all', 'payment_intents?limit=1',
    'balance_transactions?limit=1&expand[]=data.source', 'payment_links?limit=1', 'checkout/sessions?limit=1&expand[]=data.payment_intent.latest_charge',
    'subscription_schedules?limit=1', 'charges?limit=1', 'refunds?limit=1']) {
    const name = path.split('?')[0]
    try {
      const body = await stripe.get(path)
      access[name] = 'ok'
      const pi = name === 'payment_intents' && body.data?.[0]?.id
      if (pi) { await stripe.get('invoice_payments?payment[type]=payment_intent&payment[payment_intent]=' + pi); access.invoice_payments = 'ok' }
    } catch (e) { access[name] = String((e as Error).message).slice(0, 160) }
  }
  return { ok: Object.values(access).every(v => v === 'ok'), access }
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const db = createClient(root, service, { auth: { persistSession: false } })
  if (!await authorized(req, db)) return json({ error: 'Unauthorized' }, 401)
  const input = await req.json().catch(() => ({}))
  const started = new Date().toISOString()
  const { data: settings } = await db.from('romylabs_stripe_settings').select('stripe_account_id,mode').eq('id', true).single()
  if (settings?.stripe_account_id !== 'acct_1UaFszFomt0HrzTf' || settings.mode !== 'live') return json({ error: 'Live RomyLabs merchant not verified' }, 409)
  const { data: key } = await db.rpc('romylabs_stripe_merchant_secret', { p_name: 'romylabs_stripe_live_key', p_new_value: null })
  if (!key) return json({ error: 'Live merchant credential unavailable' }, 503)
  if (input?.action === 'check_access') return json(await checkAccess(String(key)))

  let outcome: Awaited<ReturnType<typeof run>>
  try { outcome = await run(db, String(key)) }
  catch (e) { outcome = { problems: [{ ref: 'sync', message: String((e as Error).message).slice(0, 300) }], counts: { invoices: 0, recorded: 0, transactions: 0 } } }
  const day = started.slice(0, 10)
  for (const p of outcome.problems.slice(0, 10)) {
    await queueAlert(db, 'recon:' + p.ref + ':' + day, 'Stripe reconciliation problem', [['Item', p.ref], ['Problem', p.message]])
  }
  const ok = outcome.problems.length === 0
  await db.from('romylabs_stripe_sync_state').update({ last_attempt_at: started,
    ...(ok ? { last_success_at: new Date().toISOString() } : {}),
    last_error: ok ? null : outcome.problems.map(p => p.ref + ': ' + p.message).join('; ').slice(0, 500) }).eq('id', true)
  const email = await flushNotices(db)
  return json({ ok, ...outcome.counts, problems: outcome.problems, email }, ok ? 200 : 207)
})
