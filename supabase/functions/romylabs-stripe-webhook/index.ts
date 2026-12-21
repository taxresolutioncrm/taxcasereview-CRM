import {serve} from 'https://deno.land/std@0.177.0/http/server.ts'
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2'
// This function intentionally has NO browser CORS. Stripe webhooks have no JWT;
// authenticity comes from raw-body signature verification with replay protection.
const root=Deno.env.get('SUPABASE_URL')||''
const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||''
const encoder=new TextEncoder()
const response=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store'}})
const safeEqual=(a:string,b:string)=>{
  if(a.length!==b.length)return false
  let diff=0
  for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i)
  return diff===0
}
async function signatureOkay(raw:string,header:string,secret:string){
  const fields=header.split(',').map(x=>x.split('=',2))
  const t=fields.find(x=>x[0]==='t')?.[1]||''
  const values=fields.filter(x=>x[0]==='v1').map(x=>x[1])
  const ts=Number(t)
  if(!Number.isSafeInteger(ts)||Math.abs(Math.floor(Date.now()/1000)-ts)>300||!values.length)return false
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
  const bits=await crypto.subtle.sign('HMAC',key,encoder.encode(t+'.'+raw))
  const hex=Array.from(new Uint8Array(bits),x=>x.toString(16).padStart(2,'0')).join('')
  return values.some(x=>safeEqual(hex,x))
}

const ownerReceiptAddress='info@romylabs.com'
const escHtml=(v:unknown)=>String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')
const money=(cents:number,currency='usd')=>new Intl.NumberFormat('en-US',{style:'currency',currency:String(currency||'usd').toUpperCase()}).format((Number(cents)||0)/100)
async function sendOwnerPaymentReceipt(db:any,event:any){
  const obj=event?.data?.object||{}
  let amount=0,currency='usd',customer='Unknown customer',customerEmail='',invoiceId='',invoiceNumber='',paymentId='',product='',paidAt='',hostedUrl=''
  if(event.type==='invoice.paid'){
    amount=Number(obj.amount_paid||0); currency=String(obj.currency||'usd')
    customer=String(obj.customer_name||obj.customer||'Unknown customer')
    customerEmail=String(obj.customer_email||'')
    invoiceId=String(obj.id||''); invoiceNumber=String(obj.number||'')
    paymentId=String(obj.payment_intent||'')
    product=String(obj.lines?.data?.[0]?.description||obj.description||'RomyLabs payment')
    paidAt=new Date(Number(obj.status_transitions?.paid_at||obj.created||Math.floor(Date.now()/1000))*1000).toISOString()
    hostedUrl=String(obj.hosted_invoice_url||'')
  }else if(event.type==='payment_intent.succeeded' && !obj.invoice){
    amount=Number(obj.amount_received||obj.amount||0); currency=String(obj.currency||'usd')
    customer=String(obj.metadata?.customer_name||obj.shipping?.name||obj.customer||'RomyLabs customer')
    customerEmail=String(obj.receipt_email||obj.metadata?.customer_email||'')
    paymentId=String(obj.id||'')
    product=String(obj.description||obj.metadata?.product||obj.metadata?.product_name||'RomyLabs payment')
    paidAt=new Date(Number(obj.created||Math.floor(Date.now()/1000))*1000).toISOString()
  }else return
  if(!amount||String(currency).toLowerCase()!=='usd') return
  const subject=`RomyLabs payment received — ${money(amount,currency)} — ${customer}`
  const rows=[
    ['Customer',customer],['Customer email',customerEmail||'—'],['Amount',money(amount,currency)],
    ['Product / description',product||'—'],['Paid at',paidAt],['Invoice',invoiceNumber||invoiceId||'—'],
    ['Payment ID',paymentId||'—'],['Stripe event',String(event.id||'—')]
  ]
  const html=`<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#172033"><h2 style="margin-bottom:6px">RomyLabs Payment Receipt</h2><p style="margin-top:0;color:#64748b">Owner copy for your payment tally.</p><div style="font-size:28px;font-weight:800;margin:20px 0">${escHtml(money(amount,currency))}</div><table style="width:100%;border-collapse:collapse">${rows.map(([k,v])=>`<tr><td style="padding:8px;border-bottom:1px solid #e5e7eb;color:#64748b;width:38%">${escHtml(k)}</td><td style="padding:8px;border-bottom:1px solid #e5e7eb;font-weight:600">${escHtml(v)}</td></tr>`).join('')}</table>${hostedUrl?`<p style="margin-top:20px"><a href="${escHtml(hostedUrl)}">View Stripe invoice</a></p>`:''}<p style="font-size:12px;color:#94a3b8;margin-top:22px">This is an internal RomyLabs owner receipt generated from a signed Stripe success event.</p></div>`
  const {data,error}=await db.functions.invoke('send-email',{body:{
    to:ownerReceiptAddress,subject,html,from_name:'RomyLabs Billing',from_email:ownerReceiptAddress
  }})
  if(error||data?.error) throw Error('Owner payment receipt email failed: '+String(error?.message||data?.error||'unknown error'))
}
serve(async req=>{
  if(req.method!=='POST')return response({error:'Method not allowed'},405)
  if(!root||!service)return response({error:'Webhook unavailable'},503)
  const raw=await req.text()
  if(raw.length>512000)return response({error:'Event too large'},413)
  const auth=req.headers.get('stripe-signature')||''
  const db=createClient(root,service,{auth:{persistSession:false}})
  const getSecret=async(name:string)=>{
    const {data,error}=await db.rpc('romylabs_stripe_merchant_secret',{p_name:name,p_new_value:null})
    return error?'':String(data||'')
  }
  let verifiedMode:'test'|'live'|null=null
  for(const mode of ['test','live'] as const){
    const signing=await getSecret('romylabs_stripe_'+mode+'_webhook')
    if(signing&&await signatureOkay(raw,auth,signing)){verifiedMode=mode;break}
  }
  if(!verifiedMode)return response({error:'Invalid Stripe signature'},401)
  let event:any
  try{event=JSON.parse(raw)}catch{return response({error:'Invalid payload'},400)}
  if(!/^evt_[a-zA-Z0-9]+$/.test(String(event.id||''))||
    typeof event.type!=='string'||Boolean(event.livemode)!==(verifiedMode==='live'))
    return response({error:'Event identity or mode mismatch'},400)
  const now=new Date().toISOString()
  const {data:settings,error:settingsError}=await db.from('romylabs_stripe_settings').select('*').eq('id',true).single()
  if(settingsError||settings?.stripe_account_id!=='acct_1UaFszFomt0HrzTf')
    return response({error:'Merchant not configured'},503)
  const {data:stored,error:storeError}=await db.from('romylabs_stripe_webhook_events')
    .upsert({event_id:event.id,event_type:event.type,livemode:Boolean(event.livemode),received_at:now},
      {onConflict:'event_id',ignoreDuplicates:true}).select('event_id,processed_at').maybeSingle()
  if(storeError)return response({error:'Could not record signed event'},503)
  if(!stored){
    const {data:prior}=await db.from('romylabs_stripe_webhook_events').select('processed_at').eq('event_id',event.id).single()
    if(prior?.processed_at)return response({received:true,duplicate:true})
  }
  try{
    const {data:key,error:keyError}=await db.rpc('romylabs_stripe_merchant_secret',{
      p_name:'romylabs_stripe_'+verifiedMode+'_key',p_new_value:null
    })
    if(keyError||!key)throw Error('Matching merchant key is not configured')
    // A signed event confirms Stripe can reach the endpoint. A harmless
    // verification event may activate invoice checkout, but never a charge.
    if(event.type==='ping'||(event.type==='account.updated' && event.data?.object?.object==='account' && event.data?.object?.id==='acct_1UaFszFomt0HrzTf')||
      (event.type==='customer.created' && event.data?.object?.object==='customer' &&
       (event.data?.object?.metadata?.romylabs_webhook_verification==='2026-11-18-signed-delivery' ||
        event.data?.object?.description==='RomyLabs webhook verification 2026-11-19'))){
      const {error}=await db.from('romylabs_stripe_settings').update({
        webhook_verified_at:now,webhook_configured:true,mode:verifiedMode,updated_at:now
      }).eq('id',true)
      if(error)throw Error('Could not confirm webhook connection')
    }
    // Schedule only our explicitly tagged Restore Relay six-payment checkout.
    // A one-time Checkout, a different CRM office, or an unrelated Stripe
    // subscription must never be rescheduled by this merchant webhook.
    if(['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)&&
       event.data?.object?.metadata?.romylabs_term==='restore_relay_six_payments_v1'&&
       event.data?.object?.payment_status==='paid'){
      const checkout=event.data.object
      const subscriptionId=String(checkout.subscription||'')
      if(verifiedMode!=='live'||checkout.mode!=='subscription'||
         checkout.livemode!==true||!/^sub_[A-Za-z0-9]+$/.test(subscriptionId)||
         checkout.currency!=='usd'||Number(checkout.amount_subtotal)!==39900)
        throw Error('Restore Relay checkout did not match verified $399/month subscription')
      const stripeRequest=async(path:string,params?:URLSearchParams,idem?:string)=>{
        const headers:Record<string,string>={
          Authorization:'Bearer '+String(key),
          'Stripe-Version':'2026-09-30.endive'
        }
        if(params)headers['Content-Type']='application/x-www-form-urlencoded'
        if(idem)headers['Idempotency-Key']=idem
        const result=await fetch('https://api.stripe.com/v1/'+path,{
          method:params?'POST':'GET',headers,body:params
        })
        const obj=await result.json().catch(()=>({}))
        if(!result.ok)throw Error('Stripe subscription scheduling failed ('+result.status+
          '): '+String(obj?.error?.code||obj?.error?.type||'provider_error'))
        return obj
      }
      const sub=await stripeRequest('subscriptions/'+subscriptionId)
      const targetPrice='price_1Ud2Q6Fomt0HrzTfApwGodx0'
      if(sub?.livemode!==true||sub?.items?.data?.length!==1||
         sub.items.data[0]?.price?.id!==targetPrice||
         sub.items.data[0]?.quantity!==1||
         sub.items.data[0]?.price?.recurring?.interval!=='month'||
         sub.items.data[0]?.price?.recurring?.interval_count!==1||
         sub?.trial_end&&Number(sub.trial_end)>Math.floor(Date.now()/1000))
        throw Error('Restore Relay Stripe subscription has unexpected price or trial')
      let schedule:any
      if(sub.schedule){
        const id=typeof sub.schedule==='string'?sub.schedule:sub.schedule.id
        schedule=await stripeRequest('subscription_schedules/'+id)
      }else{
        schedule=await stripeRequest('subscription_schedules',
          new URLSearchParams({from_subscription:subscriptionId}),
          'romylabs-six-term-schedule-'+subscriptionId)
      }
      if(schedule?.subscription!==subscriptionId||!schedule?.id)
        throw Error('Subscription schedule identity mismatch')
      const phase=schedule.phases?.[0]
      if(!phase?.start_date||!Number.isSafeInteger(Number(phase.start_date)))
        throw Error('Stripe did not supply a subscription schedule start date')
      if(schedule.end_behavior!=='cancel'||
         !phase.end_date||Number(phase.end_date)-Number(phase.start_date)<130*86400||
         Number(phase.end_date)-Number(phase.start_date)>210*86400){
        const params=new URLSearchParams({
          end_behavior:'cancel',proration_behavior:'none',
          'phases[0][items][0][price]':targetPrice,
          'phases[0][items][0][quantity]':'1',
          'phases[0][start_date]':String(phase.start_date),
          'phases[0][duration][interval]':'month',
          'phases[0][duration][interval_count]':'6'
        })
        schedule=await stripeRequest('subscription_schedules/'+schedule.id,params,
          'romylabs-six-term-finalize-'+subscriptionId)
      }
      const finalPhase=schedule?.phases?.[0]
      if(schedule?.end_behavior!=='cancel'||schedule?.subscription!==subscriptionId||
         finalPhase?.items?.length!==1||
         finalPhase.items[0]?.price!==targetPrice||
         !finalPhase?.end_date||
         Number(finalPhase.end_date)-Number(finalPhase.start_date)<130*86400||
         Number(finalPhase.end_date)-Number(finalPhase.start_date)>210*86400)
        throw Error('Six-month cancellation schedule could not be verified')
      // Stripe owns recurring invoices; mirror the paid first installment once.
      // The RomyLabs billing cycle must never generate a second invoice or charge.
      const firstInvoiceId=typeof sub.latest_invoice==='string'?sub.latest_invoice:String(sub.latest_invoice?.id||'')
      if(!/^in_[A-Za-z0-9]+$/.test(firstInvoiceId))throw Error('Stripe first invoice identity missing')
      const firstInvoice=await stripeRequest('invoices/'+firstInvoiceId)
      if(firstInvoice?.status!=='paid'||firstInvoice?.paid!==true||
         firstInvoice.currency!=='usd'||Number(firstInvoice.amount_paid)<1||
         firstInvoice.parent?.subscription_details?.subscription!==subscriptionId)
        throw Error('Stripe first invoice not confirmed paid for the expected subscription')
      const officeRef=String(sub.metadata?.office_ref||'')
      if(!/^[A-Za-z0-9_-]{2,80}$/.test(officeRef)||sub.metadata?.romylabs_term!=='restore_relay_six_payments_v1')
        throw Error('Stripe office subscription metadata missing')
      const {data:ledger,error:ledgerError}=await db.rpc('romylabs_record_stripe_subscription_invoice',{
        p_office_ref:officeRef,p_invoice_id:firstInvoiceId,
        p_amount_cents:Number(firstInvoice.amount_paid),
        p_paid_at:new Date(Number(firstInvoice.status_transitions?.paid_at||firstInvoice.created)*1000).toISOString(),
        p_customer_email:String(checkout.customer_details?.email||'')
      })
      if(ledgerError||ledger?.ok!==true)throw Error('RomyLabs Stripe subscription ledger did not confirm first installment')
    }
    // Subsequent automatic Stripe subscription renewals must update the same
    // SaaS ledger. Validate subscription identity, registered office, and price
    // before recording anything; unrelated payments are explicitly ignored.
    if(event.type==='invoice.paid'){
      const invoice=event.data?.object||{}
      if(invoice.object!=='invoice')throw Error('Unexpected Stripe invoice object')
      const subscriptionId=String(invoice.parent?.subscription_details?.subscription||invoice.subscription||'')
      if(/^sub_[A-Za-z0-9]+$/.test(subscriptionId)){
        const res=await fetch('https://api.stripe.com/v1/subscriptions/'+subscriptionId,{
          headers:{Authorization:'Bearer '+String(key),'Stripe-Version':'2026-09-30.endive'}
        })
        const sub=await res.json().catch(()=>({}))
        if(!res.ok)throw Error('Could not verify Stripe subscription for invoice reconciliation')
        if(sub.metadata?.romylabs_term==='restore_relay_six_payments_v1'){
          const officeRef=String(sub.metadata?.office_ref||'')
          const item=sub.items?.data?.[0]
          if(verifiedMode!=='live'||sub.livemode!==true||
             sub.items?.data?.length!==1||item?.price?.id!=='price_1Ud2Q6Fomt0HrzTfApwGodx0'||
             Number(item?.quantity)!==1||!/^[-A-Za-z0-9_]{2,80}$/.test(officeRef)||
             invoice.status!=='paid'||invoice.paid!==true||invoice.currency!=='usd'||
             Number(invoice.amount_paid)<1||!/^in_[A-Za-z0-9]+$/.test(String(invoice.id||'')))
             throw Error('Tagged Stripe subscription invoice failed verification')
          const {data:ledger,error:ledgerError}=await db.rpc('romylabs_record_stripe_subscription_invoice',{
            p_office_ref:officeRef,p_invoice_id:String(invoice.id),
            p_amount_cents:Number(invoice.amount_paid),
            p_paid_at:new Date(Number(invoice.status_transitions?.paid_at||invoice.created)*1000).toISOString(),
            p_customer_email:String(invoice.customer_email||'')
          })
          if(ledgerError||ledger?.ok!==true)throw Error('Could not reconcile Stripe paid invoice in RomyLabs billing')
        }
      }
    }
    if(['checkout.session.completed','checkout.session.async_payment_succeeded',
        'checkout.session.async_payment_failed'].includes(event.type)){
      const checkout=event.data?.object||{}
      if(checkout.object!=='checkout.session')throw Error('Unexpected Checkout object')
      const {data:entry,error:entryError}=await db.from('romylabs_stripe_checkout_sessions')
        .select('session_id,invoice_id,amount_cents,livemode,status').eq('session_id',checkout.id).maybeSingle()
      if(entryError)throw Error('Could not verify Checkout against billing records')
      if(!entry && /^[-0-9a-f]{36}$/i.test(String(checkout.metadata?.romylabs_invoice_id||'')))
        throw Error('Invoice Checkout has not been registered yet; retry delivery')
      if(entry){
        if(Boolean(entry.livemode)!==Boolean(event.livemode)||
          Number(checkout.amount_total)!==Number(entry.amount_cents)||
          String(checkout.currency).toLowerCase()!=='usd')
          throw Error('Checkout amount, currency, or environment mismatch')
        if(event.type!=='checkout.session.async_payment_failed'&&checkout.payment_status!=='paid'){
          // Async payment still pending; do not mark invoice paid.
        }else{
          const resultStatus=event.type==='checkout.session.async_payment_failed'?'failed':'succeeded'
          const paymentId=String(checkout.payment_intent||checkout.id)
          const billingSecret=Deno.env.get('ROMYLABS_BILLING_WEBHOOK_SECRET')||''
          if(!billingSecret)throw Error('Internal billing webhook authorization unavailable')
          const paid=await fetch(root+'/functions/v1/romylabs-billing-payment',{
            method:'POST',headers:{'Content-Type':'application/json','x-billing-secret':billingSecret},
            body:JSON.stringify({provider:'stripe',provider_payment_id:paymentId,invoice_id:entry.invoice_id,
              amount_cents:entry.amount_cents,status:resultStatus})
          })
          const result=await paid.json().catch(()=>({}))
          if(!paid.ok||result.ok!==true)throw Error('RomyLabs ledger did not confirm Stripe payment')
          const {error:updateError}=await db.from('romylabs_stripe_checkout_sessions')
            .update({status:resultStatus,paid_at:resultStatus==='succeeded'?now:null})
            .eq('session_id',entry.session_id)
          if(updateError)throw Error('Could not update Checkout receipt')
        }
      }
    }
    // Refund, dispute and early fraud warning events must reach the operator.
    // Record actionable collection alerts only for charges that belong to the
    // RomyLabs SaaS ledger; never touch unrelated customer-facing CRM charges.
    if(['charge.refunded','charge.dispute.created','radar.early_fraud_warning.created'].includes(event.type)){
      const obj=event.data?.object||{}
      const paymentIntent=String(obj.payment_intent||'')
      if(paymentIntent.startsWith('pi_')){
        const {data:payment}=await db.from('romylabs_subscription_payments')
          .select('account_id,invoice_id').eq('provider','stripe')
          .eq('provider_payment_id',paymentIntent).maybeSingle()
        if(payment){
          const {data:prior}=await db.from('romylabs_collection_events')
            .select('id').eq('account_id',payment.account_id)
            .contains('detail',{stripe_event_id:event.id}).limit(1)
          if(!prior?.length){
            const {error:alertError}=await db.from('romylabs_collection_events').insert({
              account_id:payment.account_id,invoice_id:payment.invoice_id,
              event_type:'manual_hold',channel:'stripe',
              detail:{stripe_event_id:event.id,stripe_event_type:event.type,review_required:true,
                note:'Review in Stripe Dashboard before manually reconciling funds; no automatic suspension'}
            })
            if(alertError)throw Error('Could not register Stripe finance review alert')
          }
        }
      }
    }
    if(event.type==='invoice.paid'||event.type==='payment_intent.succeeded') await sendOwnerPaymentReceipt(db,event)
    const {error:completeError}=await db.from('romylabs_stripe_webhook_events')
      .update({processed_at:now,last_error:null}).eq('event_id',event.id)
    if(completeError)throw Error('Could not finalize signed event')
    return response({received:true})
  }catch(error){
    await db.from('romylabs_stripe_webhook_events').update({
      last_error:String((error as Error).message||'Processing failed').slice(0,350),
      processed_at:null
    }).eq('event_id',event.id)
    return response({error:'Stripe event could not be processed; retry required'},503)
  }
})
