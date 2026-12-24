import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'
import { summarize, ledgerLines, filterRows, periodRange, achFee } from '../src/lib/romylabsFees.js'

// Compile the server module the same way other checks do, so older Node versions can run this.
const code = (await build({ entryPoints: ['supabase/functions/_shared/romylabs-stripe-core.ts'], bundle: true, format: 'esm', write: false })).outputFiles[0].text
const { paidInvoiceProblems, classify } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))

// Shape of a current-API-version paid subscription invoice: there is no `paid` boolean.
const sub = { id: 'sub_1', customer: 'cus_1', livemode: true,
  metadata: { romylabs_term: 'restore_relay_six_payments_v1', office_ref: 'ec11f40d-efd8-435c-892d-faaaf32f2537' },
  items: { data: [{ quantity: 1, price: { id: 'price_1Ud2Q6Fomt0HrzTfApwGodx0' } }] } }
const invoice = { object: 'invoice', id: 'in_abc', status: 'paid', currency: 'usd', total: 39900, amount_paid: 39900,
  amount_remaining: 0, livemode: true, customer: 'cus_1', status_transitions: { paid_at: 1797719743 },
  parent: { subscription_details: { subscription: 'sub_1' } },
  payments: { data: [{ status: 'paid', amount_paid: 39900 }] } }
assert.deepEqual(paidInvoiceProblems(invoice, sub), [])
for (const [change, label] of [[{ status: 'open' }, 'unpaid'], [{ currency: 'eur' }, 'currency'], [{ amount_paid: 100 }, 'short'],
  [{ amount_remaining: 1 }, 'remaining'], [{ customer: 'cus_2' }, 'customer'], [{ payments: { data: [] } }, 'reference'],
  [{ parent: { subscription_details: { subscription: 'sub_2' } } }, 'subscription'], [{ livemode: false }, 'test mode']]) {
  assert.ok(paidInvoiceProblems({ ...invoice, ...change }, sub).length, 'must reject: ' + label)
}
assert.ok(paidInvoiceProblems(invoice, { ...sub, items: { data: [{ quantity: 2, price: sub.items.data[0].price }] } }).length)

// The complete live Stripe balance history as of 2026-12-23.
const t = (id, type, amount, fee, description, created) => ({ id, type, amount, fee, net: amount - fee, currency: 'usd', status: 'available', description, created })
const rows = [
  t('a', 'charge', 39900, 1187, 'x', 1795124031), t('b', 'stripe_fee', -279, 0, 'Billing - Usage Fee (2026-11-19)', 1795141840),
  t('c', 'payout', -38434, 0, 'STRIPE PAYOUT', 1795740285), t('d', 'charge', 39900, 1187, 'x', 1797719746),
  t('e', 'stripe_fee', -279, 0, 'Billing - Usage Fee (2026-12-19)', 1797736353),
  t('f', 'stripe_fee', -200, 0, 'Automatic Taxes (2026-12-19): Automatic tax', 1797745449),
  t('g', 'payout', -38234, 0, 'STRIPE PAYOUT', 1797985225),
].map(x => ({ ...classify(x), payment_method: x.type === 'charge' ? 'card' : null }))
const usd = summarize(rows).usd
assert.deepEqual([usd.gross, usd.processing, usd.billing, usd.tax, usd.other, usd.net], [79800, 2374, 558, 200, 0, 76668])
assert.equal(usd.net, 38434 + 38234, 'net must equal the two payouts')
assert.equal(usd.effectivePct.toFixed(2), '3.92')
assert.equal(achFee(39900), 319)
assert.equal(usd.achSavings, 2 * (1187 - 319))
// Unknown fees on a payment are blank, never zero.
const [line] = ledgerLines(rows.slice(0, 1), rows.slice(0, 1))
assert.equal(line.tax, null)
assert.equal(line.billing, null)
assert.equal(filterRows(rows, { category: 'tax_fee_cents' }).length, 1)
assert.deepEqual(periodRange('lastMonth', '2027-01-05'), ['2026-12-01', '2026-12-31'])
assert.deepEqual(periodRange('week', '2026-12-23'), ['2026-12-21', '2026-12-23'])
console.log('PASS RomyLabs Stripe payment verification and fee arithmetic')
