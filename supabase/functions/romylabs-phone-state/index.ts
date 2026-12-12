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
  const db=createClient(URL,SERVICE)

  const b64url=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
  const mediaSignature=async(id:string,exp:string)=>{
    const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(SERVICE),{name:'HMAC',hash:'SHA-256'},false,['sign'])
    const raw=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(`${id}.${exp}`))
    return b64url(new Uint8Array(raw))
  }
  const safeEqual=(a:string,b:string)=>{
    if(a.length!==b.length)return false
    let diff=0
    for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i)
    return diff===0
  }
  const romylabsSignalWireCredentials=async()=>{
    let {data:settings}=await db.from('settings')
      .select('sw_project_id,sw_api_token,sw_space_url')
      .eq('tenant_id',TENANT).limit(1).maybeSingle()
    if(!settings?.sw_project_id||!settings?.sw_api_token){
      const fallback=await db.from('settings')
        .select('sw_project_id,sw_api_token,sw_space_url')
        .eq('tenant_id','61a89aef-0e7e-4ea2-b222-44ab2024655a').limit(1).maybeSingle()
      settings=fallback.data||settings
    }
    return settings||null
  }

  if(req.method==='GET'){
    const url=new globalThis.URL(req.url)
    const id=String(url.searchParams.get('media')||'')
    const exp=String(url.searchParams.get('exp')||'')
    const sig=String(url.searchParams.get('sig')||'')
    if(!id||!/^\d{10,13}$/.test(exp)||!sig)return json({error:'Invalid media request'},400)
    const expMs=Number(exp)
    if(!Number.isFinite(expMs)||Date.now()>expMs)return json({error:'Media link expired'},401)
    const expected=await mediaSignature(id,exp)
    if(!safeEqual(expected,sig))return json({error:'Invalid media signature'},403)

    const {data:rec,error}=await db.from('call_recordings')
      .select('id,recording_url').eq('tenant_id',TENANT).eq('id',id).limit(1).maybeSingle()
    if(error)return json({error:error.message},500)
    if(!rec?.recording_url)return json({error:'Recording not found'},404)

    const raw=String(rec.recording_url)
    const prefix='storage://voicemails/'
    if(raw.startsWith(prefix)){
      const path=raw.slice(prefix.length)
      const {data:signed,error:signedError}=await db.storage.from('voicemails').createSignedUrl(path,60*15)
      if(signedError||!signed?.signedUrl)return json({error:'Recording unavailable'},502)
      return new Response(null,{status:302,headers:{...CORS,Location:signed.signedUrl,'Cache-Control':'private, no-store'}})
    }

    let parsed:URL
    try{parsed=new globalThis.URL(raw)}catch{return json({error:'Invalid recording source'},500)}
    if(parsed.protocol!=='https:'||!(parsed.hostname==='signalwire.com'||parsed.hostname.endsWith('.signalwire.com')))return json({error:'Invalid recording source'},500)

    const creds=await romylabsSignalWireCredentials()
    if(!creds?.sw_project_id||!creds?.sw_api_token)return json({error:'SignalWire recording credentials unavailable'},503)
    const headers:Record<string,string>={Authorization:'Basic '+btoa(`${creds.sw_project_id}:${creds.sw_api_token}`)}
    const range=req.headers.get('range')
    if(range)headers.Range=range
    const audioUrl=raw.endsWith('.mp3')?raw:`${raw}.mp3`
    const audio=await fetch(audioUrl,{headers,redirect:'follow'})
    if(!audio.ok&&audio.status!==206)return json({error:`Recording provider returned ${audio.status}`},502)

    const responseHeaders=new Headers(CORS)
    responseHeaders.set('Content-Type',audio.headers.get('content-type')||'audio/mpeg')
    if(url.searchParams.get('download'))responseHeaders.set('Content-Disposition','attachment; filename="romylabs-call-recording.mp3"')
    responseHeaders.set('Cache-Control','private, no-store')
    responseHeaders.set('Accept-Ranges',audio.headers.get('accept-ranges')||'bytes')
    for(const h of ['content-length','content-range','etag','last-modified']){
      const v=audio.headers.get(h)
      if(v)responseHeaders.set(h,v)
    }
    return new Response(audio.body,{status:audio.status,headers:responseHeaders})
  }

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
    const action=String(body?.action||'')

    // Platform-admin-only IVR/voicemail configuration, isolated to RomyLabs.
    if(action==='ivr_settings_get'){
      const {data,error}=await db.from('romylabs_ivr_settings')
        .select('menu_greeting,after_hours_greeting,voicemail_greeting,opening_hour,closing_hour,weekdays,no_answer_seconds,voicemail_max_seconds,updated_at')
        .eq('tenant_id',TENANT).single()
      return error?json({error:'IVR settings unavailable'},503):json({ok:true,settings:data})
    }
    if(action==='ivr_settings_save'){
      const v=body?.settings
      if(!v||typeof v!=='object'||Array.isArray(v))return json({error:'Invalid IVR settings'},400)
      const promptFields=['menu_greeting','after_hours_greeting','voicemail_greeting'] as const
      const prompts:Record<string,string>={}
      for(const field of promptFields){
        const value=v[field]
        if(typeof value!=='string'||value.trim().length<20||value.trim().length>1100)
          return json({error:field+' must contain 20–1100 characters'},400)
        prompts[field]=value.trim()
      }
      const open=Number(v.opening_hour),close=Number(v.closing_hour)
      const seconds=Number(v.no_answer_seconds),maxLength=Number(v.voicemail_max_seconds)
      const days=v.weekdays
      if(!Number.isSafeInteger(open)||open<0||open>23||
         !Number.isSafeInteger(close)||close<1||close>24||close<=open ||
         !Number.isSafeInteger(seconds)||seconds<15||seconds>60||
         !Number.isSafeInteger(maxLength)||maxLength<30||maxLength>300||
         !Array.isArray(days)||days.length<1||days.length>7||
         new Set(days).size!==days.length||days.some((d:any)=>!Number.isSafeInteger(d)||d<0||d>6))
        return json({error:'Invalid business hours or voicemail settings'},400)
      const updates={...prompts,opening_hour:open,closing_hour:close,weekdays:days,
        no_answer_seconds:seconds,voicemail_max_seconds:maxLength,updated_at:new Date().toISOString()}
      const {data,error}=await db.from('romylabs_ivr_settings')
        .update(updates).eq('tenant_id',TENANT)
        .select('menu_greeting,after_hours_greeting,voicemail_greeting,opening_hour,closing_hour,weekdays,no_answer_seconds,voicemail_max_seconds,updated_at')
        .single()
      if(error||!data)return json({error:'IVR settings could not be saved'},503)
      return json({ok:true,settings:data})
    }

    async function signedRecordingUrl(rec:any){
      const raw=String(rec?.recording_url||'')
      if(!raw)return ''
      const prefix='storage://voicemails/'
      if(raw.startsWith(prefix)){
        const path=raw.slice(prefix.length)
        const {data:signed,error}=await db.storage.from('voicemails').createSignedUrl(path,60*60)
        if(error)console.error('[romylabs-phone-state] signed recording',error.message)
        return signed?.signedUrl||''
      }

      let parsed:URL
      try{parsed=new globalThis.URL(raw)}catch{return ''}
      if(parsed.protocol!=='https:'||!(parsed.hostname==='signalwire.com'||parsed.hostname.endsWith('.signalwire.com')))return ''

      const exp=String(Date.now()+15*60*1000)
      const sig=await mediaSignature(String(rec.id),exp)
      return `${URL}/functions/v1/romylabs-phone-state?media=${encodeURIComponent(String(rec.id))}&exp=${exp}&sig=${encodeURIComponent(sig)}`
    }

    if(action==='ringing'){
      // Provider/cXML failures can leave a row marked ringing even though the
      // physical call is already gone. Never surface those as phantom calls.
      const staleCutoff=new Date(Date.now()-2*60*1000).toISOString()
      await db.from('incoming_calls').update({status:'missed'})
        .eq('tenant_id',TENANT).eq('status','ringing').lt('created_at',staleCutoff)
      const {data,error}=await db.from('incoming_calls')
        .select('callsid,conference_name,from_number,department,created_at,status')
        .eq('tenant_id',TENANT).eq('status','ringing')
        .order('created_at',{ascending:false}).limit(1).maybeSingle()
      return error?json({error:error.message},500):json({ok:true,row:data||null})
    }

    if(action==='recordings'){
      const [recordings,summaries]=await Promise.all([
        db.from('call_recordings')
          .select('id,call_sid,from_number,to_number,recording_url,duration_seconds,created_at')
          .eq('tenant_id',TENANT).order('created_at',{ascending:false}).limit(50),
        db.from('call_ai_summaries')
          .select('id,call_sid,transcript,summary,key_points,action_items,sentiment,next_steps,created_at')
          .eq('tenant_id',TENANT).order('created_at',{ascending:false}).limit(50),
      ])
      const error=recordings.error||summaries.error
      if(error)return json({error:error.message},500)
      const bySid=new Map((summaries.data||[]).map((x:any)=>[String(x.call_sid||''),x]))
      const rows=[]
      for(const rec of recordings.data||[]){
        const playback_url=await signedRecordingUrl(rec)
        rows.push({...rec,recording_url:playback_url,playback_ready:!!playback_url,ai:bySid.get(String(rec.call_sid||''))||null})
      }
      return json({ok:true,recordings:rows})
    }

    if(action==='delete_recording'){
      const id=String(body?.id||'')
      if(!id)return json({error:'id required'},400)
      const {data:rec,error:findError}=await db.from('call_recordings')
        .select('id,call_sid,recording_url').eq('tenant_id',TENANT).eq('id',id).limit(1).maybeSingle()
      if(findError)return json({error:findError.message},500)
      if(!rec)return json({error:'Recording not found'},404)

      const raw=String(rec.recording_url||'')
      const prefix='storage://voicemails/'
      if(raw.startsWith(prefix)){
        const path=raw.slice(prefix.length)
        const {error:storageError}=await db.storage.from('voicemails').remove([path])
        if(storageError)console.error('[romylabs-phone-state] recording storage delete',storageError.message)
      }else if(raw){
        try{
          const parsed=new globalThis.URL(raw)
          if(parsed.protocol==='https:'&&(parsed.hostname==='signalwire.com'||parsed.hostname.endsWith('.signalwire.com'))){
            const creds=await romylabsSignalWireCredentials()
            if(!creds?.sw_project_id||!creds?.sw_api_token){
              return json({error:'SignalWire recording credentials unavailable; recording was not deleted.'},503)
            }
            const providerDelete=await fetch(raw,{
              method:'DELETE',
              headers:{Authorization:'Basic '+btoa(`${creds.sw_project_id}:${creds.sw_api_token}`)}
            })
            if(!providerDelete.ok&&providerDelete.status!==404){
              console.error('[romylabs-phone-state] provider recording delete',providerDelete.status,id)
              return json({error:`Provider refused recording deletion (${providerDelete.status})`},502)
            }
          }
        }catch(e){console.error('[romylabs-phone-state] provider delete parse',e)}
      }

      const aiDelete=await db.from('call_ai_summaries').delete().eq('tenant_id',TENANT).eq('call_sid',rec.call_sid)
      if(aiDelete.error)return json({error:aiDelete.error.message},500)
      // Transcript, summary, action items and the draft email are call content: delete them with the recording.
      const procDelete=await db.from('romylabs_call_processing').delete().eq('tenant_id',TENANT).eq('call_sid',rec.call_sid)
      if(procDelete.error)return json({error:procDelete.error.message},500)
      const recordingDelete=await db.from('call_recordings').delete().eq('tenant_id',TENANT).eq('id',id)
      if(recordingDelete.error)return json({error:recordingDelete.error.message},500)
      return json({ok:true,id})
    }

    if(action==='recent_calls'){
      // A caller can hang up while the auto-attendant greeting is still
      // playing, before SignalWire invokes the Gather action. Clean those
      // abandoned menu rows so call history never shows phantom active calls.
      const staleMenuCutoff=new Date(Date.now()-2*60*1000).toISOString()
      await db.from('incoming_calls').update({status:'missed',department:'Auto Attendant'})
        .eq('tenant_id',TENANT).eq('status','menu').lt('created_at',staleMenuCutoff)

      const [incoming,outbound]=await Promise.all([
        db.from('incoming_calls')
          .select('id,callsid,from_number,department,status,created_at')
          .eq('tenant_id',TENANT).order('created_at',{ascending:false}).limit(50),
        db.from('outbound_calls')
          .select('id,destination_number,display_name,status,created_at,provider_call_sid')
          .eq('tenant_id',TENANT).order('created_at',{ascending:false}).limit(50),
      ])
      const error=incoming.error||outbound.error
      if(error)return json({error:error.message},500)
      // Per-user acknowledgment of missed inbound calls (history is untouched).
      const acked=new Set<string>()
      const missedIds=(incoming.data||[]).filter((r:any)=>r.status==='missed').map((r:any)=>String(r.id))
      if(missedIds.length){
        const ackRes=await db.from('romylabs_missed_call_acks').select('call_id').eq('user_id',user.id).in('call_id',missedIds)
        if(ackRes.error)console.error('[romylabs-phone-state] missed-call ack lookup failed',ackRes.error.message)
        else for(const a of ackRes.data||[])acked.add(String(a.call_id))
      }
      const rows=[
        ...(incoming.data||[]).map((r:any)=>({
          id:`in:${r.id}`,direction:'Inbound',phone:r.from_number||'',name:r.department||'RomyLabs',status:r.status||'unknown',created_at:r.created_at,
          acknowledged:r.status==='missed'?acked.has(String(r.id)):true
        })),
        ...(outbound.data||[]).map((r:any)=>({
          id:`out:${r.id}`,direction:'Outbound',phone:r.destination_number||'',name:r.display_name||'RomyLabs Call',status:r.status||'unknown',created_at:r.created_at
        })),
      ].sort((a:any,b:any)=>new Date(b.created_at||0).getTime()-new Date(a.created_at||0).getTime()).slice(0,75)
      return json({ok:true,calls:rows})
    }

    if(action==='ack_missed_calls'){
      const requested=Array.isArray(body?.ids)?body.ids.map((v:unknown)=>String(v||'').replace(/^in:/,'').trim()).filter(Boolean).slice(0,200):[]
      if(!requested.length)return json({ok:true,acknowledged:[]})
      // Only RomyLabs-tenant missed inbound calls can be acknowledged.
      const valid=await db.from('incoming_calls').select('id').eq('tenant_id',TENANT).eq('status','missed').in('id',requested)
      if(valid.error)return json({error:valid.error.message},500)
      const ids=(valid.data||[]).map((r:any)=>String(r.id))
      if(ids.length){
        const up=await db.from('romylabs_missed_call_acks')
          .upsert(ids.map((call_id:string)=>({user_id:user.id,call_id})),{onConflict:'user_id,call_id',ignoreDuplicates:true})
        if(up.error)return json({error:up.error.message},500)
      }
      return json({ok:true,acknowledged:ids.map((id:string)=>`in:${id}`)})
    }

    // ── Completed-call detail experience (RomyLabs only; platform-admin gated above) ──
    const CALL_SID_RE=/^[A-Za-z0-9_-]{6,120}$/
    const QUALIFYING_IN=['answered','completed']
    const QUALIFYING_OUT=['connected','completed']
    const displayStatus=(c:any,rec:any,proc:any)=>{
      if(proc)return proc.status
      if(rec)return 'recording_available'
      const ok=c.direction==='Inbound'?QUALIFYING_IN.includes(c.status):QUALIFYING_OUT.includes(c.status)
      if(!ok)return 'not_applicable'
      return Date.now()-new Date(c.created_at).getTime()<25*60*1000?'recording_pending':'failed'
    }

    if(action==='call_list'){
      const [incoming,outbound]=await Promise.all([
        db.from('incoming_calls').select('id,callsid,from_number,department,status,created_at').eq('tenant_id',TENANT).order('created_at',{ascending:false}).limit(60),
        db.from('outbound_calls').select('id,destination_number,display_name,status,created_at,provider_call_sid').eq('tenant_id',TENANT).order('created_at',{ascending:false}).limit(60),
      ])
      if(incoming.error||outbound.error)return json({error:(incoming.error||outbound.error)!.message},500)
      const calls=[
        ...(incoming.data||[]).map((r:any)=>({key:`in:${r.id}`,call_sid:r.callsid||null,direction:'Inbound',phone:r.from_number||'',name:r.department||'RomyLabs',status:r.status||'unknown',created_at:r.created_at})),
        ...(outbound.data||[]).map((r:any)=>({key:`out:${r.id}`,call_sid:r.provider_call_sid||null,direction:'Outbound',phone:r.destination_number||'',name:r.display_name||'RomyLabs Call',status:r.status||'unknown',created_at:r.created_at})),
      ].sort((a:any,b:any)=>new Date(b.created_at||0).getTime()-new Date(a.created_at||0).getTime()).slice(0,80)
      const sids=calls.map((c:any)=>c.call_sid).filter(Boolean)
      const [recs,procs]=sids.length?await Promise.all([
        db.from('call_recordings').select('call_sid,duration_seconds,stored_privately,last_error').eq('tenant_id',TENANT).in('call_sid',sids),
        db.from('romylabs_call_processing').select('call_sid,status,attempts,max_attempts,next_attempt_at,last_error,sentiment,match_name,match_type,match_source,summary').eq('tenant_id',TENANT).in('call_sid',sids),
      ]):[{data:[],error:null},{data:[],error:null}]
      if(recs.error||procs.error)return json({error:(recs.error||procs.error)!.message},500)
      const recBy=new Map((recs.data||[]).map((r:any)=>[r.call_sid,r])),procBy=new Map((procs.data||[]).map((r:any)=>[r.call_sid,r]))
      return json({ok:true,calls:calls.map((c:any)=>{
        const rec:any=c.call_sid?recBy.get(c.call_sid):null,proc:any=c.call_sid?procBy.get(c.call_sid):null
        return {...c,duration_seconds:rec?.duration_seconds??null,has_recording:!!rec,
          processing_status:displayStatus(c,rec,proc),processing_error:proc?.last_error||rec?.last_error||null,
          next_attempt_at:proc?.next_attempt_at||null,attempts:proc?.attempts??0,max_attempts:proc?.max_attempts??4,
          overview:proc?.summary?.overview||null,sentiment:proc?.sentiment||null,
          match_name:proc?.match_name||null,match_type:proc?.match_type||null,match_source:proc?.match_source||null}
      })})
    }

    if(action==='call_detail'){
      const sid=String(body?.call_sid||'')
      if(!CALL_SID_RE.test(sid))return json({error:'Invalid call'},400)
      const [rec,proc,inc,out]=await Promise.all([
        db.from('call_recordings').select('id,call_sid,from_number,to_number,recording_url,duration_seconds,stored_privately,storage_path,last_error,created_at').eq('tenant_id',TENANT).eq('call_sid',sid).limit(1).maybeSingle(),
        db.from('romylabs_call_processing').select('*').eq('tenant_id',TENANT).eq('call_sid',sid).limit(1).maybeSingle(),
        db.from('incoming_calls').select('id,callsid,from_number,department,status,created_at').eq('tenant_id',TENANT).eq('callsid',sid).limit(1).maybeSingle(),
        db.from('outbound_calls').select('id,destination_number,display_name,status,created_at').eq('tenant_id',TENANT).eq('provider_call_sid',sid).limit(1).maybeSingle(),
      ])
      const error=rec.error||proc.error||inc.error||out.error
      if(error)return json({error:error.message},500)
      if(!rec.data&&!proc.data&&!inc.data&&!out.data)return json({error:'Call not found'},404)
      let playback_url='',download_url=''
      if(rec.data){
        playback_url=await signedRecordingUrl(rec.data)
        const raw=String(rec.data.recording_url||'')
        if(raw.startsWith('storage://voicemails/')){
          const {data:dl}=await db.storage.from('voicemails').createSignedUrl(raw.slice('storage://voicemails/'.length),15*60,{download:`romylabs-call-${sid.slice(0,24)}.mp3`})
          download_url=dl?.signedUrl||''
        }else if(playback_url)download_url=playback_url+'&download=1'
      }
      const c:any=inc.data?{direction:'Inbound',phone:inc.data.from_number,name:inc.data.department,status:inc.data.status,created_at:inc.data.created_at}
        :out.data?{direction:'Outbound',phone:out.data.destination_number,name:out.data.display_name,status:out.data.status,created_at:out.data.created_at}
        :{direction:proc.data?.direction==='outbound'?'Outbound':'Inbound',phone:proc.data?.external_number||'',name:'RomyLabs',status:'unknown',created_at:rec.data?.created_at||proc.data?.created_at}
      const p:any=proc.data
      let assocEmail=''
      if(p?.match_id){const pr=await db.from('prospects').select('contact_email').eq('id',p.match_id).maybeSingle();assocEmail=pr.data?.contact_email||''}
      return json({ok:true,call:{call_sid:sid,...c,
        duration_seconds:rec.data?.duration_seconds??null,
        recording:rec.data?{id:rec.data.id,available:!!playback_url,playback_url,download_url,stored_privately:rec.data.stored_privately!==false,error:rec.data.last_error||null}:null,
        processing_status:displayStatus({...c},rec.data,p),processing_error:p?.last_error||rec.data?.last_error||null,
        attempts:p?.attempts??0,max_attempts:p?.max_attempts??4,next_attempt_at:p?.next_attempt_at||null,
        language:p?.language||null,transcript:p?.transcript||null,segments:Array.isArray(p?.segments)?p.segments:[],speakers_supported:p?.speakers_supported===true,
        summary:p?.summary||null,key_points:p?.key_points||[],action_items:p?.action_items||[],follow_up_email:p?.follow_up_email||null,sentiment:p?.sentiment||null,
        association:p?.match_id?{type:p.match_type,id:p.match_id,name:p.match_name,source:p.match_source,email:assocEmail}:null,
        candidates:Array.isArray(p?.match_candidates)?p.match_candidates:[]}})
    }

    if(action==='process_retry'){
      const sid=String(body?.call_sid||'')
      if(!CALL_SID_RE.test(sid))return json({error:'Invalid call'},400)
      const r=await fetch(`${URL}/functions/v1/romylabs-call-process`,{method:'POST',headers:{'Content-Type':'application/json','x-internal-call-secret':SERVICE},body:JSON.stringify({action:'retry',call_sid:sid,force:body?.force===true})})
      const out=await r.json().catch(()=>({}))
      return r.ok?json({ok:true}):json({error:out?.error||'Retry could not be queued'},r.status===404||r.status===409?r.status:502)
    }

    if(action==='prospect_search'){
      const q=String(body?.q||'').trim().slice(0,60)
      if(q.length<2)return json({ok:true,results:[]})
      const digits=q.replace(/\D/g,'')
      const {data,error}=await db.from('prospects').select('id,firm_name,contact_name,contact_phone').not('contact_phone','is',null).limit(500)
      if(error)return json({error:error.message},500)
      const lower=q.toLowerCase()
      const hits=(data||[]).filter((r:any)=>String(r.firm_name||'').toLowerCase().includes(lower)||String(r.contact_name||'').toLowerCase().includes(lower)||(digits.length>=4&&String(r.contact_phone||'').replace(/\D/g,'').includes(digits))).slice(0,15)
      return json({ok:true,results:hits.map((r:any)=>({id:String(r.id),name:r.firm_name||r.contact_name||'Unnamed',contact:r.contact_name||'',phone:r.contact_phone||''}))})
    }

    if(action==='associate_call'){
      const sid=String(body?.call_sid||''),pid=body?.prospect_id===null?null:String(body?.prospect_id||'')
      if(!CALL_SID_RE.test(sid))return json({error:'Invalid call'},400)
      const {data:row}=await db.from('romylabs_call_processing').select('call_sid').eq('tenant_id',TENANT).eq('call_sid',sid).maybeSingle()
      if(!row)return json({error:'This call has no processing record yet'},404)
      if(pid===null){
        const {error}=await db.from('romylabs_call_processing').update({match_type:null,match_id:null,match_name:null,match_source:'manual',match_candidates:null,updated_at:new Date().toISOString()}).eq('tenant_id',TENANT).eq('call_sid',sid)
        return error?json({error:error.message},500):json({ok:true})
      }
      const {data:p,error:pe}=await db.from('prospects').select('id,firm_name,contact_name').eq('id',pid).maybeSingle()
      if(pe)return json({error:pe.message},500)
      if(!p)return json({error:'Customer or lead not found'},404)
      const {error}=await db.from('romylabs_call_processing').update({match_type:'prospect',match_id:String(p.id),match_name:p.firm_name||p.contact_name||null,match_source:'manual',match_candidates:null,updated_at:new Date().toISOString()}).eq('tenant_id',TENANT).eq('call_sid',sid)
      return error?json({error:error.message},500):json({ok:true})
    }

    if(action==='action_item_to_prospect'){
      const sid=String(body?.call_sid||''),idx=Number(body?.index)
      if(!CALL_SID_RE.test(sid)||!Number.isInteger(idx)||idx<0)return json({error:'Invalid request'},400)
      const {data:row}=await db.from('romylabs_call_processing').select('action_items,match_id,match_name').eq('tenant_id',TENANT).eq('call_sid',sid).maybeSingle()
      const items:any[]=Array.isArray(row?.action_items)?row!.action_items:[]
      const item=items[idx]
      if(!item)return json({error:'Action item not found'},404)
      if(!row?.match_id)return json({error:'Associate this call with a customer or lead first'},409)
      if(item.logged_at)return json({ok:true,already_logged:true})
      const parts=[`Action item from call: ${item.task}`,`Owner: ${item.owner||'Unspecified'}`]
      if(item.deadline)parts.push(`Deadline stated: ${item.deadline}`)
      const ins=await db.from('prospect_activities').insert({prospect_id:row.match_id,activity_type:'note',body:parts.join(' · '),actor:user.email})
      if(ins.error)return json({error:ins.error.message},500)
      items[idx]={...item,logged_at:new Date().toISOString()}
      const upd=await db.from('romylabs_call_processing').update({action_items:items,updated_at:new Date().toISOString()}).eq('tenant_id',TENANT).eq('call_sid',sid)
      return upd.error?json({error:upd.error.message},500):json({ok:true})
    }

    if(action==='claim'){
      const callsid=String(body?.callsid||'')
      const claimedBy=String(body?.claimed_by||user.email).slice(0,120)
      if(!callsid)return json({error:'callsid required'},400)
      const {data,error}=await db.from('incoming_calls')
        .update({status:'answered',claimed_by:claimedBy,claimed_at:new Date().toISOString()})
        .eq('tenant_id',TENANT).eq('callsid',callsid).eq('status','ringing')
        .select('callsid,conference_name,from_number,department,created_at')
      return error?json({error:error.message},500):json({ok:true,claimed:data||[]})
    }

    if(action==='release_claim'){
      const callsid=String(body?.callsid||'')
      if(!callsid)return json({error:'callsid required'},400)
      const {data,error}=await db.from('incoming_calls')
        .update({status:'ringing',claimed_by:null,claimed_at:null})
        .eq('tenant_id',TENANT).eq('callsid',callsid).eq('status','answered')
        .select('callsid,conference_name,status')
      return error?json({error:error.message},500):json({ok:true,released:data||[]})
    }

    if(action==='incoming_status'){
      const callsid=String(body?.callsid||'')
      if(!callsid)return json({error:'callsid required'},400)
      const {data,error}=await db.from('incoming_calls').select('status,conference_name,callsid')
        .eq('tenant_id',TENANT).eq('callsid',callsid).limit(1).maybeSingle()
      return error?json({error:error.message},500):json({ok:true,row:data||null})
    }

    // Direct WebRTC-to-PSTN outbound calling: only creates/updates our audit row.
    // The browser RELAY SDK places the ONE real call to the destination.
    // No server-originated leg, self-dial, or conference is created here.
    if(action==='direct_outbound_start'){
      const digits=String(body?.destination_number||'').replace(/\D/g,'')
      const number=digits.length===10?'+1'+digits:(digits.length===11&&digits.startsWith('1')?'+'+digits:'')
      if(!number)return json({error:'Invalid outbound number'},400)
      const conferenceName='direct-'+Date.now()+'-'+crypto.randomUUID().slice(0,8)
      const {data,error}=await db.from('outbound_calls').insert({
        tenant_id:TENANT, conference_name:conferenceName, destination_number:number,
        display_name:String(body?.display_name||'').slice(0,160)||null,
        entity_type:'manual', status:'pending',agent_name:user.email,
      }).select('id').single()
      return error?json({error:'Unable to register outbound call'},500):json({ok:true,id:data.id})
    }

    // Provider-native recording for the direct call. This does not add a second
    // call leg or change media routing. Errors never place the callee on hold.
    // Bind the actual browser-originated provider call SID to its audited
    // RomyLabs row even if optional recording fails. Never trust a caller
    // supplied SID without verifying the provider's live destination number.
    if(action==='direct_outbound_bind'){
      const id=String(body?.id||''),sid=String(body?.call_id||'')
      if(!/^[0-9a-f-]{36}$/i.test(id)||!/^[0-9a-f-]{36}$/i.test(sid))return json({error:'Invalid call identifiers'},400)
      const {data:row}=await db.from('outbound_calls')
        .select('id,destination_number,agent_name,provider_call_sid,status')
        .eq('id',id).eq('tenant_id',TENANT).in('status',['pending','ringing','connected'])
        .limit(1).maybeSingle()
      if(!row||String(row.agent_name||'').toLowerCase()!==user.email.toLowerCase())
        return json({error:'Call is not owned by this user'},403)
      if(row.provider_call_sid&&row.provider_call_sid!==sid)return json({error:'Different provider call already linked'},409)
      const creds=await romylabsSignalWireCredentials()
      if(!creds?.sw_space_url||!creds?.sw_project_id||!creds?.sw_api_token)return json({error:'Provider credentials unavailable'},503)
      const host=String(creds.sw_space_url).replace(/^https?:\/\//,'').replace(/\/$/,'')
      if(!/^[a-z0-9.-]+\.signalwire\.com$/i.test(host))return json({error:'Invalid provider host'},500)
      const provider=await fetch('https://'+host+'/api/laml/2010-04-01/Accounts/'+creds.sw_project_id+'/Calls/'+sid+'.json',{
        headers:{Authorization:'Basic '+btoa(creds.sw_project_id+':'+creds.sw_api_token)}
      })
      if(!provider.ok)return json({error:'Provider could not verify this call'},409)
      const leg=await provider.json()
      const norm=(v:string)=>{const d=String(v||'').replace(/\D/g,'');return d.length===10?'+1'+d:d.length===11&&d.startsWith('1')?'+'+d:''}
      if(norm(leg?.to)!==norm(row.destination_number)||['completed','failed','no-answer','busy','canceled'].includes(String(leg?.status||'').toLowerCase()))
        return json({error:'Provider call does not match active destination'},409)
      const {error:upd}=await db.from('outbound_calls').update({provider_call_sid:sid})
        .eq('id',id).eq('tenant_id',TENANT).neq('status','completed')
      if(upd)return json({error:'Unable to bind verified call'},500)
      return json({ok:true})
    }

    // The browser SDK hold mutes media; it does not supply music itself.
    // Play the same original hold soundtrack through the provider against
    // this user's already-verified direct call. Do not redirect/create legs.
    if(action==='direct_outbound_hold_music'){
      const id=String(body?.id||'')
      const hold=body?.hold
      if(!/^[0-9a-f-]{36}$/i.test(id)||typeof hold!=='boolean')
        return json({error:'Invalid call or hold state'},400)
      const {data:row,error:readError}=await db.from('outbound_calls')
        .select('id,status,provider_call_sid,agent_name')
        .eq('tenant_id',TENANT).eq('id',id).eq('status','connected')
        .limit(1).maybeSingle()
      if(readError||!row)return json({error:'Active direct call not found'},404)
      if(String(row.agent_name||'').toLowerCase()!==user.email.toLowerCase())
        return json({error:'Call is not owned by this user'},403)
      if(!row.provider_call_sid||!/^[0-9a-f-]{36}$/i.test(row.provider_call_sid))
        return json({error:'Provider call is not verified yet'},409)
      const creds=await romylabsSignalWireCredentials()
      if(!creds?.sw_space_url||!creds.sw_project_id||!creds.sw_api_token)
        return json({error:'SignalWire credentials unavailable'},503)
      const host=String(creds.sw_space_url).replace(/^https?:\/\//,'').replace(/\/$/,'')
      if(!/^[a-z0-9.-]+\.signalwire\.com$/i.test(host))
        return json({error:'Invalid provider host'},500)
      const controlId='romylabs-hold-'+id.slice(0,8)
      const command=hold?'calling.play':'calling.play.stop'
      const params=hold?{
        control_id:controlId,loop:0,
        play:[{type:'audio',params:{url:URL+'/functions/v1/hold-music?audio=1'}}]
      }:{control_id:controlId}
      const provider=await fetch('https://'+host+'/api/calling/calls',{
        method:'POST',headers:{
          Authorization:'Basic '+btoa(creds.sw_project_id+':'+creds.sw_api_token),
          'Content-Type':'application/json'
        },
        body:JSON.stringify({command,id:row.provider_call_sid,params})
      })
      if(!provider.ok){
        console.error('[direct-outbound] hold music command rejected',command,provider.status)
        return json({error:hold?'Hold music playback failed':'Unable to stop hold music',status:provider.status},502)
      }
      return json({ok:true,music:hold?'playing':'stopped'})
    }

    if(action==='direct_outbound_record'){
      const id=String(body?.id||'')
      const callId=String(body?.call_id||'')
      if(!/^[0-9a-f-]{36}$/i.test(id)||!/^[0-9a-f-]{36}$/i.test(callId))return json({error:'Invalid direct call identifiers'},400)
      const {data:row,error:findErr}=await db.from('outbound_calls').select('id,status,provider_call_sid')
        .eq('tenant_id',TENANT).eq('id',id).in('status',['pending','ringing','connected']).limit(1).maybeSingle()
      if(findErr||!row)return json({error:'Direct outbound call not found'},404)
      // Binding the provider leg does not imply recording was started.
      if(row.provider_call_sid&&row.provider_call_sid!==callId)return json({error:'Different provider call already registered'},409)
      const creds=await romylabsSignalWireCredentials()
      if(!creds?.sw_space_url||!creds.sw_project_id||!creds.sw_api_token)return json({error:'Recording credentials unavailable'},503)
      const cbSecret=Deno.env.get('RECORDING_CALLBACK_SECRET')||SERVICE
      const cbKey=await crypto.subtle.importKey('raw',new TextEncoder().encode(cbSecret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
      const cbRaw=await crypto.subtle.sign('HMAC',cbKey,new TextEncoder().encode(`${TENANT}|${callId}|${id}`))
      const cbSig=Array.from(new Uint8Array(cbRaw)).map(b=>b.toString(16).padStart(2,'0')).join('')
      const statusUrl=`${URL}/functions/v1/call-recorded?tenant=${TENANT}&callsid=${encodeURIComponent(callId)}&out=${encodeURIComponent(id)}&sig=${cbSig}`
      const recordParams=(withCallback:boolean)=>({command:'calling.record',id:callId,params:{
        control_id:'romylabs-direct-'+id.slice(0,8),
        ...(withCallback?{status_url:statusUrl}:{}),
        record:{audio:{direction:'both',format:'mp3',stereo:true,max_length:0,initial_timeout:0,end_silence_timeout:0,terminators:''}}
      }})
      const providerUrl='https://'+String(creds.sw_space_url).replace(/^https?:\/\//,'').replace(/\/$/,'')+'/api/calling/calls'
      const providerHeaders={Authorization:'Basic '+btoa(creds.sw_project_id+':'+creds.sw_api_token),'Content-Type':'application/json'}
      // All-party-consent states (including Florida): the other party must be told before recording.
      // Recording never starts unless the notice command was accepted by the provider.
      const notice=await fetch(providerUrl,{method:'POST',headers:providerHeaders,body:JSON.stringify({command:'calling.play',id:callId,params:{
        control_id:'romylabs-notice-'+id.slice(0,8),
        play:[{type:'tts',params:{text:'This call may be recorded for quality and training purposes.',language:'en-US'}}]
      }})})
      if(!notice.ok){console.error('[direct-outbound] recording notice rejected',notice.status);return json({error:'Recording notice could not be played; recording was not started',status:notice.status},502)}
      let callbackRegistered=true
      let provider=await fetch(providerUrl,{method:'POST',headers:providerHeaders,body:JSON.stringify(recordParams(true))})
      if(!provider.ok&&provider.status>=400&&provider.status<500&&provider.status!==401&&provider.status!==403){
        // The provider may not accept status_url on this command. Recording must still start;
        // the sweep in romylabs-call-process then recovers the media from provider history.
        console.error('[direct-outbound] recording with status_url rejected',provider.status,'- retrying without callback')
        callbackRegistered=false
        provider=await fetch(providerUrl,{method:'POST',headers:providerHeaders,body:JSON.stringify(recordParams(false))})
      }
      if(!provider.ok){console.error('[direct-outbound] recording rejected',provider.status);return json({error:'Provider recording request failed',status:provider.status},502)}
      const {error:updErr}=await db.from('outbound_calls').update({provider_call_sid:callId})
        .eq('id',id).eq('tenant_id',TENANT).neq('status','completed')
      if(updErr)return json({error:'Recording started but audit update failed'},500)
      return json({ok:true,recording_requested:true,notice_played:true,callback_registered:callbackRegistered})
    }

    if(action==='direct_outbound_state'){
      const id=String(body?.id||'')
      const state=String(body?.status||'')
      if(!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/.test(id)||!['ringing','connected','completed','failed','canceled'].includes(state))return json({error:'Invalid outbound state'},400)
      const {data,error}=await db.from('outbound_calls').update({status:state})
        .eq('tenant_id',TENANT).eq('id',id).neq('status','completed').select('id')
      return error?json({error:'Unable to update outbound call'},500):json({ok:true,updated:(data||[]).length>0})
    }

    if(action==='outbound_status'){
      const conferenceName=String(body?.conference_name||'')
      if(!conferenceName)return json({error:'conference_name required'},400)
      const {data,error}=await db.from('outbound_calls').select('id,status,conference_name,provider_call_sid')
        .eq('tenant_id',TENANT).eq('conference_name',conferenceName).limit(1).maybeSingle()
      return error?json({error:error.message},500):json({ok:true,row:data||null})
    }

    // Recovery after a browser refresh must follow the provider's real call state, not a stale
    // database status. live=true/false when SignalWire answers; null when it cannot be asked.
    const providerLive=async(kind:'call'|'conference',key:string):Promise<boolean|null>=>{
      try{
        const creds=await romylabsSignalWireCredentials()
        if(!creds?.sw_space_url||!creds.sw_project_id||!creds.sw_api_token)return null
        const host=String(creds.sw_space_url).replace(/^https?:\/\//,'').replace(/\/$/,'')
        if(!/^[a-z0-9.-]+\.signalwire\.com$/i.test(host))return null
        const base=`https://${host}/api/laml/2010-04-01/Accounts/${creds.sw_project_id}`
        const headers={Authorization:'Basic '+btoa(`${creds.sw_project_id}:${creds.sw_api_token}`)}
        if(kind==='call'){
          const r=await fetch(`${base}/Calls/${encodeURIComponent(key)}.json`,{headers})
          if(r.status===404)return false
          if(!r.ok)return null
          const st=String((await r.json())?.status||'').toLowerCase()
          return ['queued','ringing','in-progress'].includes(st)
        }
        const r=await fetch(`${base}/Conferences.json?FriendlyName=${encodeURIComponent(key)}&Status=in-progress`,{headers})
        if(!r.ok)return null
        return ((await r.json())?.conferences||[]).length>0
      }catch(e){console.error('[romylabs-phone-state] provider liveness check failed',e);return null}
    }

    if(action==='restore_inbound'){
      const callsid=String(body?.callsid||'')
      if(!callsid)return json({error:'callsid required'},400)
      const {data,error}=await db.from('incoming_calls')
        .select('conference_name,callsid,status').eq('tenant_id',TENANT).eq('callsid',callsid)
        .in('status',['ringing','answered']).limit(1).maybeSingle()
      if(error)return json({error:error.message},500)
      if(!data)return json({ok:true,row:null})
      const live=await providerLive('call',callsid)
      if(live===false){
        // The provider says this call is over: close the stale row so it can never be restored again.
        await db.from('incoming_calls').update({status:data.status==='answered'?'completed':'missed'}).eq('tenant_id',TENANT).eq('callsid',callsid).eq('status',data.status)
        return json({ok:true,row:null,reason:'provider_call_not_active'})
      }
      return json({ok:true,row:data,provider_verified:live===true})
    }

    if(action==='restore_outbound'){
      const conferenceName=String(body?.conference_name||'')
      if(!conferenceName)return json({error:'conference_name required'},400)
      const {data,error}=await db.from('outbound_calls')
        .select('id,conference_name,status,provider_call_sid').eq('tenant_id',TENANT).eq('conference_name',conferenceName)
        .in('status',['pending','ringing','answered','connected']).limit(1).maybeSingle()
      if(error)return json({error:error.message},500)
      if(!data)return json({ok:true,row:null})
      // A call that was never connected may legitimately have no conference yet; only verify connected calls.
      if(['answered','connected'].includes(String(data.status))){
        const live=await providerLive('conference',conferenceName)
        if(live===false){
          await db.from('outbound_calls').update({status:'completed'}).eq('tenant_id',TENANT).eq('id',data.id).neq('status','completed')
          return json({ok:true,row:null,reason:'provider_conference_not_active'})
        }
        return json({ok:true,row:data,provider_verified:live===true})
      }
      return json({ok:true,row:data})
    }

    if(action==='complete_inbound'){
      const callsid=String(body?.callsid||'')
      if(!callsid)return json({error:'callsid required'},400)
      const {error}=await db.from('incoming_calls').update({status:'completed'})
        .eq('tenant_id',TENANT).eq('callsid',callsid).eq('status','answered')
      return error?json({error:error.message},500):json({ok:true})
    }

    if(action==='save_log'){
      const rawCallId=body?.raw_call_id?String(body.raw_call_id):null
      const record={
        leadId:null,
        clientName:String(body?.client_name||'RomyLabs Call').slice(0,200),
        phone:String(body?.phone||'').slice(0,40),
        outcome:String(body?.outcome||'Connected').slice(0,80),
        notes:String(body?.notes||'').slice(0,10000),
        duration:String(body?.duration||'').slice(0,20),
        direction:String(body?.direction||'Outbound').slice(0,20),
        tenant_id:TENANT,
      }
      if(rawCallId){
        const {data,error}=await db.from('calllog').update(record).eq('tenant_id',TENANT).eq('raw_call_id',rawCallId).select('id')
        if(error)return json({error:error.message},500)
        if(data?.length)return json({ok:true,id:data[0].id})
        const ins=await db.from('calllog').insert({...record,raw_call_id:rawCallId}).select('id').single()
        return ins.error?json({error:ins.error.message},500):json({ok:true,id:ins.data?.id})
      }
      const ins=await db.from('calllog').insert(record).select('id').single()
      return ins.error?json({error:ins.error.message},500):json({ok:true,id:ins.data?.id})
    }

    return json({error:'Unsupported action'},400)
  }catch(e){
    console.error('[romylabs-phone-state]',e)
    return json({error:'Unable to manage RomyLabs phone state'},500)
  }
})
