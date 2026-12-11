// SignalWire message status webhook for RomyLabs multi-recipient SMS.
// Fails closed: without SW_SIGNING_SECRET and a valid X-SignalWire-Signature nothing is written.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const TENANT = 'a0000000-0000-0000-0000-000000000001'
const ok = () => new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', { headers: { 'Content-Type': 'text/xml' } })
// Delivery states only move forward; a late "sent" never overwrites "delivered".
const RANK: Record<string, number> = { pending: 0, queued: 1, accepted: 2, sent: 3, delivered: 4 }
const TERMINAL_BAD = ['failed', 'undelivered']

async function verifySW(secret: string, url: string, params: Record<string, string>, sig: string) {
  if (!secret || !sig) return false
  let s = url
  for (const k of Object.keys(params).sort()) s += k + (params[k] ?? '')
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const expected = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(s)))))
  if (expected.length !== sig.length) return false
  let d = 0
  for (let i = 0; i < expected.length; i++) d |= expected.charCodeAt(i) ^ sig.charCodeAt(i)
  return d === 0
}

serve(async req => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  try {
    const form = new URLSearchParams(await req.text())
    const secret = Deno.env.get('SW_SIGNING_SECRET') ?? ''
    if (!secret) { console.error('[romylabs-sms-status] SW_SIGNING_SECRET is not set; refusing unauthenticated status updates'); return new Response('Service not configured', { status: 503 }) }
    const params: Record<string, string> = {}
    for (const [k, v] of form) params[k] = v
    if (!await verifySW(secret, req.url, params, req.headers.get('x-signalwire-signature') ?? '')) return new Response('Unauthorized', { status: 403 })

    const sid = String(form.get('MessageSid') || form.get('SmsSid') || '').trim()
    const raw = String(form.get('MessageStatus') || form.get('SmsStatus') || '').trim().toLowerCase()
    if (!sid || !raw) return new Response('Bad Request', { status: 400 })
    const mapped = raw === 'sending' ? 'accepted' : raw
    if (!(mapped in RANK) && !TERMINAL_BAD.includes(mapped)) return ok()

    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: rec } = await db.from('romylabs_sms_batch_recipients').select('id,status').eq('tenant_id', TENANT).eq('provider_sid', sid).maybeSingle()
    if (rec) {
      const cur = String(rec.status)
      const advance = TERMINAL_BAD.includes(mapped) ? cur !== 'delivered' && cur !== 'opted_out' : (RANK[mapped] ?? -1) > (RANK[cur] ?? -1)
      if (advance) {
        const err = TERMINAL_BAD.includes(mapped) ? `Carrier status: ${raw}${form.get('ErrorCode') ? ` (code ${form.get('ErrorCode')})` : ''}` : null
        await db.from('romylabs_sms_batch_recipients').update({ status: mapped, error: err, updated_at: new Date().toISOString() }).eq('id', rec.id)
      }
    }
    // Mirror onto the conversation row so single messages and batch messages share one history.
    await db.from('sms_messages').update({ status: mapped }).eq('tenant_id', TENANT).eq('signalwire_sms_id', sid).neq('status', 'delivered')
    return ok()
  } catch (e) {
    console.error('[romylabs-sms-status]', e)
    return new Response('error', { status: 500 })
  }
})
