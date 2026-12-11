import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const URL=Deno.env.get('SUPABASE_URL')!
const ANON=Deno.env.get('SUPABASE_ANON_KEY')!
const SERVICE=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const TENANT='a0000000-0000-0000-0000-000000000001'
const CORS={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type'}
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...CORS,'Content-Type':'application/json'}})

serve(async req=>{
  if(req.method==='OPTIONS')return new Response('ok',{headers:CORS})
  if(req.method!=='POST')return json({error:'Method not allowed'},405)
  try{
    const auth=req.headers.get('authorization')||''
    if(!auth.toLowerCase().startsWith('bearer '))return json({error:'Unauthorized'},401)
    const token=auth.slice(7).trim()
    const userClient=createClient(URL,ANON,{global:{headers:{Authorization:`Bearer ${token}`}}})
    const {data:{user},error:userErr}=await userClient.auth.getUser(token)
    if(userErr||!user?.email)return json({error:'Unauthorized'},401)
    const {data:isAdmin}=await userClient.rpc('_is_platform_admin')
    if(isAdmin!==true)return json({error:'Forbidden'},403)

    const body=await req.json().catch(()=>({}))
    const action=String(body?.action||'list')
    const db=createClient(URL,SERVICE)

    if(action==='list'){
      const limit=Math.max(1,Math.min(Number(body?.limit)||200,500))
      const {data,error}=await db.from('sms_messages')
        .select('id,clientName,phone,body,status,direction,signalwire_sms_id,sent_by,read,media,error_msg,created_at')
        .eq('tenant_id',TENANT)
        .not('signalwire_sms_id','like','demo-seed-sms-%')
        .order('created_at',{ascending:false})
        .limit(limit)
      return error?json({error:error.message},500):json({ok:true,messages:data||[]})
    }

    if(action==='mark_read'){
      const id=String(body?.id||'')
      if(!id)return json({error:'id required'},400)
      const {error}=await db.from('sms_messages').update({read:true}).eq('tenant_id',TENANT).eq('id',id)
      return error?json({error:error.message},500):json({ok:true})
    }

    if(action==='mark_thread_read'){
      const phone=String(body?.phone||'').replace(/\D/g,'').slice(-10)
      if(phone.length!==10)return json({error:'valid phone required'},400)
      const {data,error}=await db.from('sms_messages')
        .select('id,phone').eq('tenant_id',TENANT).eq('direction','inbound').eq('read',false)
      if(error)return json({error:error.message},500)
      const ids=(data||[]).filter((x:any)=>String(x.phone||'').replace(/\D/g,'').slice(-10)===phone).map((x:any)=>x.id)
      if(ids.length){
        const upd=await db.from('sms_messages').update({read:true}).eq('tenant_id',TENANT).in('id',ids)
        if(upd.error)return json({error:upd.error.message},500)
      }
      return json({ok:true,updated:ids.length})
    }

    if(action==='delete'){
      const id=String(body?.id||'')
      if(!id)return json({error:'id required'},400)
      const {error}=await db.from('sms_messages').delete().eq('tenant_id',TENANT).eq('id',id)
      return error?json({error:error.message},500):json({ok:true})
    }

    // ── Private multi-recipient SMS (one provider message per recipient; never a group thread) ──
    const SOURCE_TENANT='61a89aef-0e7e-4ea2-b222-44ab2024655a'
    const MAX_RECIPIENTS=50,MAX_BATCHES_PER_10_MIN=6
    const e164=(v:unknown)=>{const d=String(v||'').replace(/\D/g,'');const n=d.length===11&&d.startsWith('1')?d.slice(1):d;return /^[2-9]\d{2}[2-9]\d{6}$/.test(n)?{e164:'+1'+n,phone10:n}:null}
    const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms))
    const sendOne=async(r:any,body:string,creds:any,from:string)=>{
      // Compare-and-set: only one worker may move a recipient out of a sendable state.
      const claim=await db.from('romylabs_sms_batch_recipients').update({status:'queued',attempts:(r.attempts||0)+1,error:null,updated_at:new Date().toISOString()})
        .eq('id',r.id).eq('tenant_id',TENANT).eq('status',r.status).in('status',['pending','failed','undelivered']).select('id').maybeSingle()
      if(!claim.data)return {id:r.id,skipped:true}
      const phone10=String(r.phone).replace(/\D/g,'').slice(-10)
      const oo=await db.from('romylabs_sms_opt_outs').select('phone10').eq('tenant_id',TENANT).eq('phone10',phone10).maybeSingle()
      if(oo.data){await db.from('romylabs_sms_batch_recipients').update({status:'opted_out',error:'Recipient replied STOP; messages are blocked',updated_at:new Date().toISOString()}).eq('id',r.id);return {id:r.id,status:'opted_out'}}
      try{
        const form=new URLSearchParams({From:from,To:r.phone,Body:body,StatusCallback:`${URL}/functions/v1/romylabs-sms-status`})
        const res=await fetch(`https://${String(creds.sw_space_url).replace(/^https?:\/\//,'').replace(/\/$/,'')}/api/laml/2010-04-01/Accounts/${creds.sw_project_id}/Messages.json`,{method:'POST',headers:{Authorization:'Basic '+btoa(`${creds.sw_project_id}:${creds.sw_api_token}`),'Content-Type':'application/x-www-form-urlencoded'},body:form.toString()})
        const sw=await res.json().catch(()=>({}))
        if(!res.ok){
          const msg=String(sw?.message||'SignalWire rejected the message')+(sw?.code?` (code ${sw.code})`:'')
          await db.from('romylabs_sms_batch_recipients').update({status:'failed',error:msg.slice(0,300),updated_at:new Date().toISOString()}).eq('id',r.id)
          return {id:r.id,status:'failed',error:msg}
        }
        const logged=await db.from('sms_messages').insert({clientName:r.display_name||null,phone:r.phone,body,status:sw.status||'queued',direction:'outbound',signalwire_sms_id:sw.sid||null,sent_by:user.email,tenant_id:TENANT,read:true}).select('id').maybeSingle()
        await db.from('romylabs_sms_batch_recipients').update({status:'accepted',provider_sid:sw.sid||null,sms_message_id:logged.data?.id?String(logged.data.id):null,updated_at:new Date().toISOString()}).eq('id',r.id)
        return {id:r.id,status:'accepted'}
      }catch(e){
        // Network ambiguity: the provider may or may not have accepted it. Mark failed with an explicit
        // note; the operator decides on retry (a retry sends a new message only after this explicit action).
        const msg='Provider request did not complete: '+String((e as any)?.message||e).slice(0,200)
        await db.from('romylabs_sms_batch_recipients').update({status:'failed',error:msg,updated_at:new Date().toISOString()}).eq('id',r.id)
        return {id:r.id,status:'failed',error:msg}
      }
    }
    const loadCreds=async()=>{
      const [{data:source},{data:own}]=await Promise.all([
        db.from('settings').select('sw_space_url,sw_project_id,sw_api_token').eq('tenant_id',SOURCE_TENANT).limit(1).maybeSingle(),
        db.from('settings').select('sw_inbound_did').eq('tenant_id',TENANT).limit(1).maybeSingle(),
      ])
      if(!source?.sw_space_url||!source?.sw_project_id||!source?.sw_api_token)return null
      const host=String(source.sw_space_url).replace(/^https?:\/\//,'').replace(/\/$/,'')
      if(!/^[a-z0-9.-]+\.signalwire\.com$/i.test(host))return null
      return {creds:source,from:String(own?.sw_inbound_did||'')}
    }
    const batchView=async(batchId:string)=>{
      const [b,r]=await Promise.all([
        db.from('romylabs_sms_batches').select('id,body,recipient_count,created_at').eq('tenant_id',TENANT).eq('id',batchId).maybeSingle(),
        db.from('romylabs_sms_batch_recipients').select('id,phone,display_name,status,error,attempts,provider_sid,updated_at').eq('tenant_id',TENANT).eq('batch_id',batchId).order('created_at',{ascending:true}),
      ])
      if(b.error||r.error||!b.data)return null
      return {...b.data,recipients:r.data||[]}
    }

    if(action==='send_batch'){
      const text=String(body?.body||'').trim(),key=String(body?.idempotency_key||'').trim()
      if(!text||text.length>1600)return json({error:'Message must be 1 to 1600 characters'},400)
      if(!/^[A-Za-z0-9_-]{16,80}$/.test(key))return json({error:'idempotency_key required'},400)
      const raw=Array.isArray(body?.recipients)?body.recipients:[]
      const seen=new Set<string>(),good:any[]=[],invalid:string[]=[]
      for(const r of raw){
        const n=e164(r?.phone)
        if(!n){invalid.push(String(r?.phone||'').slice(0,30));continue}
        if(seen.has(n.phone10))continue
        seen.add(n.phone10)
        good.push({phone:n.e164,display_name:r?.name?String(r.name).slice(0,120):null,record_type:r?.record_type?String(r.record_type).slice(0,40):null,record_id:r?.record_id?String(r.record_id).slice(0,80):null})
      }
      if(invalid.length)return json({error:'Some recipients are not valid US phone numbers',invalid},400)
      if(!good.length)return json({error:'Add at least one recipient'},400)
      if(good.length>MAX_RECIPIENTS)return json({error:`A batch is limited to ${MAX_RECIPIENTS} recipients`},400)
      const prior=await db.from('romylabs_sms_batches').select('id').eq('tenant_id',TENANT).eq('idempotency_key',key).maybeSingle()
      if(prior.data){const v=await batchView(prior.data.id);return json({ok:true,duplicate_request:true,batch:v})}
      const recent=await db.from('romylabs_sms_batches').select('id',{count:'exact',head:true}).eq('tenant_id',TENANT).gte('created_at',new Date(Date.now()-10*60000).toISOString())
      if((recent.count||0)>=MAX_BATCHES_PER_10_MIN)return json({error:'Too many batches in the last 10 minutes. Wait before sending again.'},429)
      const provider=await loadCreds()
      if(!provider||!provider.from)return json({error:'SignalWire is not configured for RomyLabs SMS'},422)
      const batch=await db.from('romylabs_sms_batches').insert({tenant_id:TENANT,created_by:user.id,body:text,idempotency_key:key,recipient_count:good.length}).select('id').single()
      if(batch.error){
        if(batch.error.code==='23505'){const p=await db.from('romylabs_sms_batches').select('id').eq('tenant_id',TENANT).eq('idempotency_key',key).maybeSingle();return json({ok:true,duplicate_request:true,batch:p.data?await batchView(p.data.id):null})}
        return json({error:batch.error.message},500)
      }
      const rows=await db.from('romylabs_sms_batch_recipients').insert(good.map(g=>({...g,batch_id:batch.data.id,tenant_id:TENANT}))).select('id,phone,display_name,status,attempts')
      if(rows.error)return json({error:rows.error.message},500)
      for(const r of rows.data||[]){await sendOne(r,text,provider.creds,provider.from);await sleep(200)}
      return json({ok:true,batch:await batchView(batch.data.id)})
    }

    if(action==='retry_batch'){
      const batchId=String(body?.batch_id||'')
      if(!/^[0-9a-f-]{36}$/i.test(batchId))return json({error:'batch_id required'},400)
      const view=await batchView(batchId)
      if(!view)return json({error:'Batch not found'},404)
      const only=Array.isArray(body?.recipient_ids)?new Set(body.recipient_ids.map(String)):null
      // Only failed/undelivered recipients are eligible; accepted, sent and delivered are never resent.
      const targets=view.recipients.filter((r:any)=>['failed','undelivered'].includes(r.status)&&(!only||only.has(String(r.id))))
      if(!targets.length)return json({ok:true,retried:0,batch:view})
      const provider=await loadCreds()
      if(!provider||!provider.from)return json({error:'SignalWire is not configured for RomyLabs SMS'},422)
      for(const r of targets){await sendOne(r,view.body,provider.creds,provider.from);await sleep(200)}
      return json({ok:true,retried:targets.length,batch:await batchView(batchId)})
    }

    if(action==='batch_status'){
      const batchId=String(body?.batch_id||'')
      if(!/^[0-9a-f-]{36}$/i.test(batchId))return json({error:'batch_id required'},400)
      const v=await batchView(batchId)
      return v?json({ok:true,batch:v}):json({error:'Batch not found'},404)
    }

    if(action==='batches'){
      const {data,error}=await db.from('romylabs_sms_batches').select('id,body,recipient_count,created_at').eq('tenant_id',TENANT).order('created_at',{ascending:false}).limit(20)
      return error?json({error:error.message},500):json({ok:true,batches:data||[]})
    }

    if(action==='contacts'){
      const {data,error}=await db.from('prospects').select('id,firm_name,contact_name,contact_phone').not('contact_phone','is',null).order('created_at',{ascending:false}).limit(1000)
      if(error)return json({error:error.message},500)
      const out=(data||[]).map((r:any)=>({id:String(r.id),name:r.firm_name||r.contact_name||'Unnamed',contact:r.contact_name||'',phone:r.contact_phone})).filter((r:any)=>e164(r.phone))
      const oo=await db.from('romylabs_sms_opt_outs').select('phone10').eq('tenant_id',TENANT)
      const blocked=new Set((oo.data||[]).map((x:any)=>x.phone10))
      return json({ok:true,contacts:out.map((c:any)=>({...c,opted_out:blocked.has(e164(c.phone)!.phone10)}))})
    }

    if(action==='opt_outs'){
      const {data,error}=await db.from('romylabs_sms_opt_outs').select('phone10,opted_out_at').eq('tenant_id',TENANT)
      return error?json({error:error.message},500):json({ok:true,opt_outs:data||[]})
    }

    // Reconcile provider history against CRM records. Only messages SignalWire actually holds can be
    // recovered; anything that never reached SignalWire does not exist here and is not fabricated.
    if(action==='reconcile'){
      const days=Math.max(1,Math.min(Number(body?.days)||14,60))
      const provider=await loadCreds()
      if(!provider||!provider.from)return json({error:'SignalWire is not configured for RomyLabs SMS'},422)
      const host=String(provider.creds.sw_space_url).replace(/^https?:\/\//,'').replace(/\/$/,'')
      const since=new Date(Date.now()-days*86400000)
      let next:string|null=`/api/laml/2010-04-01/Accounts/${provider.creds.sw_project_id}/Messages.json?To=${encodeURIComponent(provider.from)}&PageSize=100`
      const inbound:any[]=[]
      let pages=0,reachedOld=false
      while(next&&pages<10&&!reachedOld){
        const res=await fetch('https://'+host+next,{headers:{Authorization:'Basic '+btoa(`${provider.creds.sw_project_id}:${provider.creds.sw_api_token}`)}})
        if(!res.ok)return json({error:`Provider history request failed (${res.status})`},502)
        const page=await res.json()
        for(const m of page?.messages||[]){
          const when=new Date(m.date_sent||m.date_created||0)
          if(when<since){reachedOld=true;continue}
          if(String(m.direction||'').startsWith('inbound'))inbound.push(m)
        }
        next=page?.next_page_uri&&String(page.next_page_uri).startsWith('/')?String(page.next_page_uri):null
        pages++
      }
      const sids=inbound.map(m=>String(m.sid))
      const have=new Set<string>()
      for(let i=0;i<sids.length;i+=100){
        const {data}=await db.from('sms_messages').select('signalwire_sms_id').eq('tenant_id',TENANT).in('signalwire_sms_id',sids.slice(i,i+100))
        for(const r of data||[])have.add(String(r.signalwire_sms_id))
      }
      let recovered=0,failed=0
      for(const m of inbound.filter(m=>!have.has(String(m.sid)))){
        const ins=await db.from('sms_messages').insert({tenant_id:TENANT,clientName:String(m.from||''),phone:String(m.from||''),body:String(m.body||'').slice(0,10000),status:'Received',direction:'inbound',signalwire_sms_id:String(m.sid),read:false,created_at:new Date(m.date_sent||m.date_created||Date.now()).toISOString()})
        if(!ins.error)recovered++;else if(ins.error.code!=='23505')failed++
      }
      return json({ok:true,window_days:days,provider_inbound:inbound.length,already_in_crm:have.size,recovered,failed,truncated:pages>=10&&!reachedOld})
    }

    return json({error:'Unsupported action'},400)
  }catch(e){
    console.error('[romylabs-sms]',e)
    return json({error:'Unable to manage RomyLabs SMS'},500)
  }
})
