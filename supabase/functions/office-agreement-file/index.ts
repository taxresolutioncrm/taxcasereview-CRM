import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { PDFDocument, StandardFonts, rgb } from 'npm:pdf-lib@1.17.1'
import {
  buildCertificateMulti, buildSubmission, foreignFieldIdsInValues, foreignFields, ownFields, renderFinalPdf,
  stampCompletionMulti, validateOwnFields, type Party,
} from './esign-multi.ts'

const corsHeaders={
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods':'POST, OPTIONS',
}
const LEGACY_BUCKET='office-agreements'
const ESIGN_BUCKET='romylabs-esign'
const PLATFORM_ADMIN_EMAILS=new Set(['romy@taxcasereview.org','romy@romylabs.com','romy@taxrescrm.net','info@romylabs.com'])
const enc=new TextEncoder()
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...corsHeaders,'Content-Type':'application/json'}})
async function sha256(s:string){const b=await crypto.subtle.digest('SHA-256',enc.encode(s));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('')}
async function sha256Bytes(bytes:Uint8Array){const b=await crypto.subtle.digest('SHA-256',bytes);return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('')}
async function appendEvent(admin:any,envelopeId:string,eventType:string,opts:any={}){
  try{
    await admin.from('romylabs_esign_events').insert({
      envelope_id:envelopeId,
      recipient_id:opts.recipientId||null,
      event_type:eventType,
      actor_email:opts.actorEmail||null,
      actor_name:opts.actorName||null,
      ip_address:opts.ipAddress||null,
      user_agent:opts.userAgent||null,
      metadata:opts.metadata||{},
      occurred_at:opts.occurredAt||new Date().toISOString(),
    })
  }catch(e){console.error('[office-agreement-file] event log failed',e)}
}
function ip(req:Request){return req.headers.get('cf-connecting-ip')||req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()||null}
function safeFile(v:string){return String(v||'document.pdf').replace(/[^a-zA-Z0-9._-]/g,'_')}
function isPoaDocument(doc:any){
  const haystack=[
    doc?.title,
    doc?.source_filename,
    doc?.document_type,
    doc?.doc_type,
    doc?.type,
  ].map(v=>String(v||'').toLowerCase()).join(' ')

  // All POAs are excluded from contract-style completion stamping:
  // IRS Form 2848, state POAs, state powers of attorney, and any generic POA naming.
  return (
    /\b2848\b/.test(haystack) ||
    /\bpoa\b/.test(haystack) ||
    /power\s+of\s+attorney/.test(haystack) ||
    /state[_\s-]*poa/.test(haystack) ||
    /state[_\s-]*power\s+of\s+attorney/.test(haystack) ||
    /tax\s+power\s+of\s+attorney/.test(haystack)
  )
}

async function stampCompletionOnDocument(pdfBytes:Uint8Array,doc:any,signatureName:string,completedAt:string,sourceHash:string,signedHash:string,certificateHash:string){
  if(isPoaDocument(doc))return pdfBytes
  const pdf=await PDFDocument.load(pdfBytes)
  const pages=pdf.getPages()
  if(!pages.length)return pdfBytes
  const page=pages[pages.length-1]
  const regular=await pdf.embedFont(StandardFonts.Helvetica)
  const bold=await pdf.embedFont(StandardFonts.HelveticaBold)
  const {width}=page.getSize()

  const boxW=Math.min(230,width-48)
  const boxH=88
  const x=Math.max(24,width-boxW-24)
  const y=24

  page.drawRectangle({
    x,y,width:boxW,height:boxH,
    borderWidth:0.7,
    borderColor:rgb(.55,.60,.68),
    color:rgb(.97,.98,.99),
    opacity:.94,
  })
  page.drawText('E-SIGNATURE COMPLETION',{
    x:x+10,y:y+boxH-18,size:8.5,font:bold,color:rgb(.08,.12,.18),
  })
  page.drawText('Signed by: '+String(signatureName||doc?.signer_name||'Signer').slice(0,42),{
    x:x+10,y:y+boxH-33,size:7.5,font:regular,color:rgb(.10,.15,.22),maxWidth:boxW-20,
  })
  page.drawText('Completed: '+completedAt,{
    x:x+10,y:y+boxH-47,size:7,font:regular,color:rgb(.18,.22,.30),maxWidth:boxW-20,
  })
  page.drawText('Envelope: '+String(doc?.id||'').slice(0,36),{
    x:x+10,y:y+boxH-61,size:6.5,font:regular,color:rgb(.25,.30,.38),maxWidth:boxW-20,
  })
  page.drawText('Integrity verified • Full audit retained in RomyLabs',{
    x:x+10,y:y+10,size:6.2,font:regular,color:rgb(.30,.34,.42),maxWidth:boxW-20,
  })
  return new Uint8Array(await pdf.save())
}

async function registerUniversalFirmDocuments(admin:any,doc:any,completedBytes:Uint8Array,completedPath:string){
  const base={
    product_key:String(doc.product_key||'romylabs'),
    external_office_id:String(doc.external_office_id||''),
    firm_name:String(doc.firm_name||'Office'),
    source_envelope_id:doc.id,
    uploaded_by:'universal-esign',
    mime_type:'application/pdf',
    updated_at:new Date().toISOString(),
  }
  if(!base.external_office_id)throw new Error('Missing external office id for firm document archive')
  const row={
    ...base,
    name:'Signed - '+String(doc.source_filename||doc.title||'Agreement.pdf'),
    file_path:completedPath,
    file_size:completedBytes.length,
    document_kind:'signed_agreement',
  }
  const {error}=await admin.from('romylabs_office_documents').upsert(row,{onConflict:'source_envelope_id,document_kind'})
  if(error)throw error

  await admin.from('romylabs_office_documents')
    .delete()
    .eq('source_envelope_id',doc.id)
    .eq('document_kind','completion_certificate')

  return {ok:true,product_key:base.product_key,external_office_id:base.external_office_id,registered:1,file_path:completedPath}
}

async function archiveCompletedOfficeDocuments(admin:any,doc:any,completedBytes:Uint8Array){
  const tenantId=String(doc.external_office_id||'')
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId)){
    return {ok:false,skipped:true,reason:'office_not_central_tenant'}
  }
  const {data:tenant}=await admin.from('tenants').select('id,firm_name').eq('id',tenantId).maybeSingle()
  if(!tenant?.id)return {ok:false,skipped:true,reason:'tenant_not_found'}

  const completedName='Signed - '+safeFile(String(doc.source_filename||doc.title||'Agreement.pdf'))
  const completedPath=`${tenantId}/esign/${doc.id}/signed-${safeFile(String(doc.source_filename||'agreement.pdf'))}`
  const {error:uploadError}=await admin.storage.from(LEGACY_BUCKET).upload(completedPath,completedBytes,{contentType:'application/pdf',upsert:true})
  if(uploadError)throw uploadError

  const certOfficePath=`${tenantId}/esign/${doc.id}/certificate-of-completion.pdf`
  const {data:existing,error:findError}=await admin.from('office_agreements').select('id').eq('tenant_id',tenantId).eq('file_path',completedPath).maybeSingle()
  if(findError)throw findError

  let completedId=existing?.id||null
  if(completedId){
    const {error}=await admin.from('office_agreements').update({
      file_name:completedName,file_size:completedBytes.length,label:String(doc.title||'Signed Agreement'),uploaded_by:'universal-esign'
    }).eq('id',completedId)
    if(error)throw error
  }else{
    const {data:created,error}=await admin.from('office_agreements').insert({
      tenant_id:tenantId,file_name:completedName,file_path:completedPath,file_size:completedBytes.length,
      label:String(doc.title||'Signed Agreement'),uploaded_by:'universal-esign'
    }).select('id').single()
    if(error)throw error
    completedId=created.id
  }

  await admin.from('office_agreements').delete().eq('tenant_id',tenantId).eq('file_path',certOfficePath)
  try{await admin.storage.from(LEGACY_BUCKET).remove([certOfficePath])}catch(_){}
  return {ok:true,tenant_id:tenantId,signed_agreement_id:completedId,signed_path:completedPath}
}

async function resolveProductMailRoute(admin:any,productKey:string){
  const {data:routes,error:routeError}=await admin.from('romylabs_mailboxes')
    .select('id,product_id,outbound_from,inbox_owner,tenant_id,display_name,active')
    .eq('product_id',productKey).eq('active',true).order('created_at',{ascending:true})
  if(routeError)throw routeError
  const {data:t}=await admin.rpc('romylabs_stalwart_transport_for_product',{p_product_key:productKey})
  if(!t?.ok||!t?.username||!t?.password)throw new Error('Product Stalwart credential unavailable')
  const resolvedFrom=String(t.from_address||t.username||'').toLowerCase()
  const route=(Array.isArray(routes)?routes:[]).find((r:any)=>String(r.outbound_from||'').toLowerCase()===resolvedFrom)
  if(!route?.outbound_from)throw new Error('No active mailbox route matches product Stalwart identity')
  return {route,transport:t}
}

async function sendSignedCopy(admin:any,doc:any,pdfBytes:Uint8Array,recipientOverride:string|null=null){
  const {route,transport:t}=await resolveProductMailRoute(admin,String(doc.product_key))

  const base='https://'+String(t.host||'mail.taxrescrm.net').replace(/^https?:\/\//,'').replace(/\/$/,'')
  const auth='Basic '+btoa(String(t.username)+':'+String(t.password))
  const sessionRes=await fetch(base+'/.well-known/jmap',{headers:{Authorization:auth,Accept:'application/json'}})
  if(!sessionRes.ok) throw new Error('Stalwart session failed ('+sessionRes.status+')')
  const session=await sessionRes.json()
  const apiUrl=String(session.apiUrl||'').replace('{accountId}','')
  const uploadUrl=String(session.uploadUrl||'').replace('{accountId}',String(session?.primaryAccounts?.['urn:ietf:params:jmap:mail']||Object.keys(session?.accounts||{})[0]||''))
  const accountId=session?.primaryAccounts?.['urn:ietf:params:jmap:mail']||Object.keys(session?.accounts||{})[0]
  if(!apiUrl||!uploadUrl||!accountId) throw new Error('Stalwart session missing upload/mail endpoints')

  const metaRes=await fetch(apiUrl,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({
    using:['urn:ietf:params:jmap:core','urn:ietf:params:jmap:mail','urn:ietf:params:jmap:submission'],
    methodCalls:[['Identity/get',{accountId},'i0'],['Mailbox/get',{accountId,properties:['id','name','role']},'m0']]
  })})
  if(!metaRes.ok) throw new Error('Stalwart metadata failed ('+metaRes.status+')')
  const meta=await metaRes.json()
  const ids=(meta.methodResponses||[]).find((x:any)=>x?.[0]==='Identity/get')?.[1]?.list||[]
  const boxes=(meta.methodResponses||[]).find((x:any)=>x?.[0]==='Mailbox/get')?.[1]?.list||[]
  const routedFrom=String(route.outbound_from||'').toLowerCase()
  const identity=ids.find((x:any)=>String(x.email||'').toLowerCase()===routedFrom)
  const drafts=boxes.find((x:any)=>String(x.role||'').toLowerCase()==='drafts')
  const sent=boxes.find((x:any)=>String(x.role||'').toLowerCase()==='sent')
  if(!identity?.id||!drafts?.id||!sent?.id) throw new Error('Stalwart identity or Sent/Drafts mailbox unavailable')

  const uploadRes=await fetch(uploadUrl,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/pdf'},body:pdfBytes})
  if(!uploadRes.ok) throw new Error('Signed PDF upload to Stalwart failed ('+uploadRes.status+')')
  const uploaded=await uploadRes.json()
  if(!uploaded?.blobId) throw new Error('Stalwart did not return signed PDF blob id')

  const recipientAddress=String(recipientOverride||'romy@romylabs.com')
  const isSignerCopy=recipientAddress.toLowerCase()===String(doc.signer_email||'').toLowerCase()
  const bodyId='body'
  const subject=(isSignerCopy?'Completed - ':'Signed Contract: ')+String(doc.title||'Agreement')
  const html=isSignerCopy
    ?'<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#172033"><h2>Your signed document is complete</h2><p>Hi '+String(doc.signer_name||'there')+',</p><p>Your signed copy of <strong>'+String(doc.title||'Agreement')+'</strong> is attached for your records.</p><p>RomyLabs</p></div>'
    :'<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#172033"><h2>'+String(doc.firm_name||'Office')+' signed '+String(doc.title||'Agreement')+'</h2><p><strong>'+String(doc.signer_name||doc.signer_email||'Signer')+'</strong> completed the agreement.</p><p>The signed PDF is attached for your records.</p><p>RomyLabs</p></div>'
  const sendRes=await fetch(apiUrl,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({
    using:['urn:ietf:params:jmap:core','urn:ietf:params:jmap:mail','urn:ietf:params:jmap:submission'],
    methodCalls:[
      ['Email/set',{accountId,create:{draft:{
        from:[{email:String(identity.email||t.username),name:String(route.display_name||'RomyLabs')}],
        to:[{email:recipientAddress}],
        subject,
        mailboxIds:{[drafts.id]:true},
        keywords:{'$draft':true},
        bodyValues:{[bodyId]:{value:html,charset:'utf-8'}},
        htmlBody:[{partId:bodyId,type:'text/html'}],
        attachments:[{blobId:uploaded.blobId,type:'application/pdf',name:'Signed - '+safeFile(String(doc.source_filename||'contract.pdf')),disposition:'attachment'}]
      }}},'e0'],
      ['EmailSubmission/set',{accountId,create:{sendIt:{emailId:'#draft',identityId:identity.id}},onSuccessUpdateEmail:{'#sendIt':{['mailboxIds/'+drafts.id]:null,['mailboxIds/'+sent.id]:true,'keywords/$draft':null}}},'s0']
    ]
  })})
  if(!sendRes.ok) throw new Error('Stalwart signed-copy send failed ('+sendRes.status+')')
  const sentBody=await sendRes.json()
  const sub=(sentBody.methodResponses||[]).find((x:any)=>x?.[0]==='EmailSubmission/set')?.[1]
  if(sub?.notCreated?.sendIt) throw new Error('Stalwart rejected signed-copy send')
  const submissionId=sub?.created?.sendIt?.id
  if(!submissionId) throw new Error('Stalwart did not confirm signed-copy submission')

  const now=new Date().toISOString()
  await admin.from('emails').insert({
    tenant_id:route.tenant_id,
    recipient:recipientAddress,
    recipients:[recipientAddress],
    subject,
    body:`${doc.signer_name||doc.signer_email||'Signer'} completed ${doc.title||'Agreement'}. Signed PDF attached.`,
    body_html:html,
    triage:'Sent',status:'Sent',direction:'outbound',is_read:true,
    sender:String(identity.email||t.username),
    from_address:String(identity.email||t.username),
    reply_from:String(route.outbound_from),
    mailbox_owner:String(route.inbox_owner||'info@romylabs.com'),
    received_at:now,created_at:now,product_id:doc.product_key,
    message_id:'stalwart:'+String(submissionId),
    received_mailbox:String(route.outbound_from),
    route_id:route.id
  })

  return {submissionId:String(submissionId),recipient:recipientAddress,from:String(identity.email||t.username)}
}


async function sendOwnerLifecycleNotice(admin:any,doc:any,eventType:string,detail:string='',recipientOverride:string|null=null){
  const {route,transport:t}=await resolveProductMailRoute(admin,String(doc.product_key))
  const base='https://'+String(t.host||'mail.taxrescrm.net').replace(/^https?:\/\//,'').replace(/\/$/,'')
  const auth='Basic '+btoa(String(t.username)+':'+String(t.password))
  const sessionRes=await fetch(base+'/.well-known/jmap',{headers:{Authorization:auth,Accept:'application/json'}})
  if(!sessionRes.ok)throw new Error('Stalwart session failed ('+sessionRes.status+')')
  const session=await sessionRes.json()
  const apiUrl=String(session.apiUrl||'').replace('{accountId}','')
  const accountId=session?.primaryAccounts?.['urn:ietf:params:jmap:mail']||Object.keys(session?.accounts||{})[0]
  if(!apiUrl||!accountId)throw new Error('Stalwart mail account unavailable')
  const metaRes=await fetch(apiUrl,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({
    using:['urn:ietf:params:jmap:core','urn:ietf:params:jmap:mail','urn:ietf:params:jmap:submission'],
    methodCalls:[['Identity/get',{accountId},'i0'],['Mailbox/get',{accountId,properties:['id','name','role']},'m0']]
  })})
  if(!metaRes.ok)throw new Error('Stalwart metadata failed')
  const meta=await metaRes.json()
  const ids=(meta.methodResponses||[]).find((x:any)=>x?.[0]==='Identity/get')?.[1]?.list||[]
  const boxes=(meta.methodResponses||[]).find((x:any)=>x?.[0]==='Mailbox/get')?.[1]?.list||[]
  const routedFrom=String(route.outbound_from).toLowerCase()
  const identity=ids.find((x:any)=>String(x.email||'').toLowerCase()===routedFrom)
  const drafts=boxes.find((x:any)=>String(x.role||'').toLowerCase()==='drafts')
  const sent=boxes.find((x:any)=>String(x.role||'').toLowerCase()==='sent')
  if(!identity?.id||!drafts?.id||!sent?.id)throw new Error('Stalwart identity or mailboxes unavailable')
  // Owner notification always goes to the central RomyLabs admin inbox; the
  // product mailbox remains the authenticated sender for each CRM brand.
  const label=eventType==='viewed'?'Viewed':eventType==='reopened'?'Viewed Again':eventType==='declined'?'Declined':eventType==='voided'?'Voided':eventType==='expired'?'Expired':eventType==='recipient_signed'?'Signed by one recipient':'Updated'
  const subject=label+': '+String(doc.title||'Signature request')
  const html='<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#172033"><h2>'+label+' signature request</h2><p><strong>'+String(doc.firm_name||'Office')+'</strong> - '+String(doc.title||'Agreement')+'</p><p>Signer: '+String(doc.signer_name||doc.signer_email||'Signer')+'</p>'+(detail?'<p>'+detail+'</p>':'')+'<p>Envelope ID: '+String(doc.id)+'</p></div>'
  const bodyId='body'
  const sendRes=await fetch(apiUrl,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({
    using:['urn:ietf:params:jmap:core','urn:ietf:params:jmap:mail','urn:ietf:params:jmap:submission'],
    methodCalls:[
      ['Email/set',{accountId,create:{draft:{from:[{email:routedFrom,name:String(route.display_name||'RomyLabs')}],to:[{email:String(recipientOverride||'romy@romylabs.com')}],subject,mailboxIds:{[drafts.id]:true},keywords:{'$draft':true},bodyValues:{[bodyId]:{value:html,charset:'utf-8'}},htmlBody:[{partId:bodyId,type:'text/html'}]}}},'e0'],
      ['EmailSubmission/set',{accountId,create:{sendIt:{emailId:'#draft',identityId:identity.id}},onSuccessUpdateEmail:{'#sendIt':{['mailboxIds/'+drafts.id]:null,['mailboxIds/'+sent.id]:true,'keywords/$draft':null}}},'s0']
    ]
  })})
  if(!sendRes.ok)throw new Error('Stalwart lifecycle send failed')
  const sentBody=await sendRes.json()
  const sub=(sentBody.methodResponses||[]).find((x:any)=>x?.[0]==='EmailSubmission/set')?.[1]
  const submissionId=sub?.created?.sendIt?.id
  if(!submissionId)throw new Error('Stalwart lifecycle submission not confirmed')
  const stamp=new Date().toISOString()
  await admin.from('emails').insert({
    tenant_id:route.tenant_id,recipient:String(recipientOverride||'romy@romylabs.com'),recipients:[String(recipientOverride||'romy@romylabs.com')],subject,
    body:html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim(),body_html:html,
    triage:'Sent',status:'Sent',direction:'outbound',is_read:true,sender:routedFrom,from_address:routedFrom,reply_from:routedFrom,
    mailbox_owner:String(route.inbox_owner||'info@romylabs.com'),received_at:stamp,created_at:stamp,product_id:doc.product_key,
    message_id:'stalwart:'+String(submissionId),received_mailbox:routedFrom,route_id:route.id
  })
  return {submissionId:String(submissionId),recipient:String(recipientOverride||'romy@romylabs.com'),from:routedFrom}
}

// ───────────────────────── Multi-recipient e-sign ─────────────────────────
// Everything below only runs for envelopes with MORE THAN ONE signer recipient. Single-signer
// envelopes (including Restore Relay + Stripe) keep using the original code path untouched.
const DOCS='romylabs_office_signing_documents'
const PUBLIC_SIGN_BASE=()=>String(Deno.env.get('ESIGN_PUBLIC_BASE_URL')||'https://admin.romylabs.com').replace(/\/$/,'')
const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))
const signerNamesOf=(rs:any[])=>rs.filter(r=>r.role==='signer').map(r=>String(r.name||r.email))

async function listRecipients(admin:any,envelopeId:string){
  const {data,error}=await admin.from('romylabs_esign_recipients').select('*').eq('envelope_id',envelopeId).order('recipient_order',{ascending:true})
  if(error)throw error
  return (Array.isArray(data)?data:[]) as any[]
}

async function sendMailViaProductRoute(admin:any,doc:any,opts:{to:string;subject:string;html:string;attachments?:{bytes:Uint8Array;name:string}[]}){
  const {route,transport:t}=await resolveProductMailRoute(admin,String(doc.product_key))
  const base='https://'+String(t.host||'mail.taxrescrm.net').replace(/^https?:\/\//,'').replace(/\/$/,'')
  const auth='Basic '+btoa(String(t.username)+':'+String(t.password))
  const sessionRes=await fetch(base+'/.well-known/jmap',{headers:{Authorization:auth,Accept:'application/json'}})
  if(!sessionRes.ok)throw new Error('Stalwart session failed ('+sessionRes.status+')')
  const session=await sessionRes.json()
  const apiUrl=String(session.apiUrl||'').replace('{accountId}','')
  const accountId=session?.primaryAccounts?.['urn:ietf:params:jmap:mail']||Object.keys(session?.accounts||{})[0]
  const uploadUrl=String(session.uploadUrl||'').replace('{accountId}',String(accountId||''))
  if(!apiUrl||!accountId||(opts.attachments?.length&&!uploadUrl))throw new Error('Stalwart session missing endpoints')
  const metaRes=await fetch(apiUrl,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({
    using:['urn:ietf:params:jmap:core','urn:ietf:params:jmap:mail','urn:ietf:params:jmap:submission'],
    methodCalls:[['Identity/get',{accountId},'i0'],['Mailbox/get',{accountId,properties:['id','name','role']},'m0']]
  })})
  if(!metaRes.ok)throw new Error('Stalwart metadata failed ('+metaRes.status+')')
  const meta=await metaRes.json()
  const ids=(meta.methodResponses||[]).find((x:any)=>x?.[0]==='Identity/get')?.[1]?.list||[]
  const boxes=(meta.methodResponses||[]).find((x:any)=>x?.[0]==='Mailbox/get')?.[1]?.list||[]
  const routedFrom=String(route.outbound_from||'').toLowerCase()
  const identity=ids.find((x:any)=>String(x.email||'').toLowerCase()===routedFrom)
  const drafts=boxes.find((x:any)=>String(x.role||'').toLowerCase()==='drafts')
  const sent=boxes.find((x:any)=>String(x.role||'').toLowerCase()==='sent')
  if(!identity?.id||!drafts?.id||!sent?.id)throw new Error('Stalwart identity or Sent/Drafts mailbox unavailable')
  const attachments:any[]=[]
  for(const a of opts.attachments||[]){
    const up=await fetch(uploadUrl,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/pdf'},body:a.bytes})
    if(!up.ok)throw new Error('Attachment upload to Stalwart failed ('+up.status+')')
    const blob=await up.json()
    if(!blob?.blobId)throw new Error('Stalwart did not return an attachment blob id')
    attachments.push({blobId:blob.blobId,type:'application/pdf',name:a.name,disposition:'attachment'})
  }
  const bodyId='body'
  const draft:any={from:[{email:String(identity.email||t.username),name:String(route.display_name||'RomyLabs')}],to:[{email:opts.to}],subject:opts.subject,
    mailboxIds:{[drafts.id]:true},keywords:{'$draft':true},bodyValues:{[bodyId]:{value:opts.html,charset:'utf-8'}},htmlBody:[{partId:bodyId,type:'text/html'}]}
  if(attachments.length)draft.attachments=attachments
  const sendRes=await fetch(apiUrl,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({
    using:['urn:ietf:params:jmap:core','urn:ietf:params:jmap:mail','urn:ietf:params:jmap:submission'],
    methodCalls:[
      ['Email/set',{accountId,create:{draft}},'e0'],
      ['EmailSubmission/set',{accountId,create:{sendIt:{emailId:'#draft',identityId:identity.id}},onSuccessUpdateEmail:{'#sendIt':{['mailboxIds/'+drafts.id]:null,['mailboxIds/'+sent.id]:true,'keywords/$draft':null}}},'s0']
    ]
  })})
  if(!sendRes.ok)throw new Error('Stalwart send failed ('+sendRes.status+')')
  const sentBody=await sendRes.json()
  const sub=(sentBody.methodResponses||[]).find((x:any)=>x?.[0]==='EmailSubmission/set')?.[1]
  if(sub?.notCreated?.sendIt)throw new Error('Stalwart rejected the message')
  const submissionId=sub?.created?.sendIt?.id
  if(!submissionId)throw new Error('Stalwart did not confirm submission')
  const now=new Date().toISOString()
  await admin.from('emails').insert({
    tenant_id:route.tenant_id,recipient:opts.to,recipients:[opts.to],subject:opts.subject,
    body:opts.html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim().slice(0,2000),body_html:opts.html,
    triage:'Sent',status:'Sent',direction:'outbound',is_read:true,sender:String(identity.email||t.username),
    from_address:String(identity.email||t.username),reply_from:String(route.outbound_from),
    mailbox_owner:String(route.inbox_owner||'info@romylabs.com'),received_at:now,created_at:now,product_id:doc.product_key,
    message_id:'stalwart:'+String(submissionId),received_mailbox:String(route.outbound_from),route_id:route.id
  })
  return {submissionId:String(submissionId),recipient:opts.to,from:String(identity.email||t.username)}
}

/** It is `recipient`'s turn (sequential routing): issue a fresh personal link and email it. */
async function sendTurnEmail(admin:any,doc:any,recipient:any){
  const {data:link,error}=await admin.rpc('admin_romylabs_refresh_recipient_signing_link',{p_document_id:doc.id,p_recipient_id:recipient.id,p_expires_days:14})
  if(error||!link?.ok)throw new Error(error?.message||link?.error||'Could not prepare signing link')
  const url=PUBLIC_SIGN_BASE()+link.sign_url
  const html='<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#172033"><h2>'+esc(doc.firm_name)+' — Signature Requested</h2>'
    +'<p>Hi '+esc(recipient.name||'there')+',</p><p>It is now your turn to review and electronically sign this document.</p>'
    +'<div style="background:#f5f7fb;border-radius:10px;padding:14px 16px;margin:18px 0"><strong>'+esc(doc.title)+'</strong></div>'
    +'<p><a href="'+esc(url)+'" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:12px 18px;border-radius:8px;font-weight:700">Review &amp; Sign Document</a></p>'
    +'<p style="font-size:12px;color:#64748b">This link is personal to you. Please do not forward it.</p><p>Best Regards,<br><strong>'+esc(doc.firm_name)+'</strong><br>RomyLabs</p></div>'
  const mail=await sendMailViaProductRoute(admin,doc,{to:String(recipient.email),subject:'Signature Requested: '+String(doc.title||'Agreement'),html})
  await admin.rpc('admin_romylabs_esign_recipient_mark_sent',{p_recipient_id:recipient.id,p_event:'sent',p_submission_id:mail.submissionId})
  await appendEvent(admin,doc.id,'turn_notification_sent',{recipientId:recipient.id,actorName:'System',metadata:{recipient:recipient.email,submission_id:mail.submissionId,routing:'sequential'}})
  return mail
}

type SignCtx={admin:any;req:Request;doc:any;recipient:any;recipients:any[];signers:any[];body:any}
const uaOf=(req:Request)=>req.headers.get('user-agent')

function signedUrlPath(doc:any){return doc.status==='signed'&&doc.signed_path?doc.signed_path:doc.source_path}
function waitingOn(signers:any[],selfId:string){return signers.filter(s=>s.id!==selfId&&s.status!=='completed').map(s=>String(s.name||'Another signer'))}
function recipientTurn(doc:any,signers:any[],rec:any){
  if(doc.routing_mode!=='sequential')return true
  return !signers.some(s=>s.recipient_order<rec.recipient_order&&s.status!=='completed')
}

async function multiLoad(c:SignCtx){
  const {admin,req,doc,signers}=c
  let rec=c.recipient
  if(rec.role!=='signer')return json({error:'This link cannot be used to sign'},403)
  if(['pending','sent','viewed'].includes(String(doc.status))&&['pending','sent','viewed'].includes(String(rec.status))){
    const mv=await admin.rpc('romylabs_esign_mark_recipient_viewed',{p_recipient_id:rec.id})
    if(mv.data?.first_view){
      const openedAt=new Date().toISOString()
      rec={...rec,status:'viewed',opened_at:openedAt}
      await appendEvent(admin,doc.id,'viewed',{recipientId:rec.id,actorEmail:rec.email,actorName:rec.name,ipAddress:ip(req),userAgent:uaOf(req),metadata:{routing:doc.routing_mode},occurredAt:openedAt})
      try{
        const notice=await sendOwnerLifecycleNotice(admin,{...doc,signer_name:rec.name,signer_email:rec.email},'viewed')
        await appendEvent(admin,doc.id,'owner_viewed_notification_sent',{recipientId:rec.id,metadata:{submission_id:notice.submissionId,from:notice.from},occurredAt:new Date().toISOString()})
      }catch(notifyError){
        await appendEvent(admin,doc.id,'owner_viewed_notification_failed',{recipientId:rec.id,metadata:{error:String((notifyError as Error)?.message||notifyError).slice(0,240)}})
      }
    }else if(rec.status==='viewed'){
      const cutoff=new Date(Date.now()-30*60*1000).toISOString()
      const {data:recent}=await admin.from('romylabs_esign_events').select('id').eq('envelope_id',doc.id).eq('recipient_id',rec.id).eq('event_type','reopened').gte('occurred_at',cutoff).limit(1).maybeSingle()
      if(!recent){
        await appendEvent(admin,doc.id,'reopened',{recipientId:rec.id,actorEmail:rec.email,ipAddress:ip(req),userAgent:uaOf(req),metadata:{current_status:rec.status}})
        try{
          const notice=await sendOwnerLifecycleNotice(admin,{...doc,signer_name:rec.name,signer_email:rec.email},'reopened','The signer returned to the document after the original open.')
          await appendEvent(admin,doc.id,'owner_reopened_notification_sent',{recipientId:rec.id,metadata:{submission_id:notice.submissionId,from:notice.from}})
        }catch(notifyError){
          await appendEvent(admin,doc.id,'owner_reopened_notification_failed',{recipientId:rec.id,metadata:{error:String((notifyError as Error)?.message||notifyError).slice(0,240)}})
        }
      }
    }
  }
  const {data:u,error:ue}=await admin.storage.from(ESIGN_BUCKET).createSignedUrl(signedUrlPath(doc),600)
  if(ue||!u?.signedUrl)return json({error:'Could not open document'},500)
  const mine=ownFields(doc,rec,signers.length)
  const others=foreignFields(doc,rec,signers.length).map((f:any)=>{
    const owner=signers.find(s=>s.id===f.recipient_id)
    const entry=owner?.submission?.fields?.[f.id]
    return {id:f.id,type:f.type,label:f.label,page:f.page,x:f.x,y:f.y,w:f.w,h:f.h,recipient_order:owner?.recipient_order??null,
      recipient_name:owner?.name||null,completed:owner?.status==='completed',text:owner?.status==='completed'?(entry?.text??null):null}
  })
  return json({ok:true,document:{
    id:doc.id,title:doc.title,firm_name:doc.firm_name,signer_name:rec.name,signer_email:rec.email,fields:mine,other_fields:others,
    status:doc.status,signed_at:doc.signed_at,expires_at:doc.expires_at,file_url:u.signedUrl,multi:true,routing_mode:doc.routing_mode,
    recipient:{id:rec.id,name:rec.name,email:rec.email,status:rec.status,order:rec.recipient_order,completed_at:rec.completed_at||null},
    your_turn:recipientTurn(doc,signers,rec),
    participants:signers.map(s=>({name:s.name,order:s.recipient_order,status:s.status,you:s.id===rec.id}))
  }})
}

async function multiProgress(c:SignCtx){
  const {admin,req,doc,recipient:rec,signers,body:b}=c
  if(!['sent','viewed'].includes(String(doc.status))||['completed','declined','skipped'].includes(String(rec.status)))return json({ok:true,terminal:true,status:doc.status})
  const fields=ownFields(doc,rec,signers.length)
  const validIds=new Set(fields.map((f:any)=>String(f.id||'')).filter(Boolean))
  const completedIds=[...new Set((Array.isArray(b.completed_field_ids)?b.completed_field_ids.map((x:any)=>String(x||'')):[]).filter((id:string)=>validIds.has(id)))] as string[]
  const completedSet=new Set(completedIds)
  const required=fields.filter((f:any)=>f?.required!==false)
  const incomplete=required.filter((f:any)=>!completedSet.has(String(f.id||''))).map((f:any)=>({id:String(f.id||''),label:String(f.label||f.type||'Required field').slice(0,120),type:String(f.type||'text').slice(0,40),page:Math.max(1,Number(f.page||1)||1)}))
  const pageCount=Math.max(1,Math.min(500,Number(b.page_count||1)||1))
  const currentPage=Math.max(1,Math.min(pageCount,Number(b.current_page||1)||1))
  const requiredTotal=required.length
  const requiredCompleted=Math.max(0,requiredTotal-incomplete.length)
  const completionPercent=requiredTotal?Math.round(requiredCompleted/requiredTotal*100):100
  const incompletePages=[...new Set(incomplete.map((x:any)=>x.page))].sort((a:any,b:any)=>a-b)
  const metadata={current_page:currentPage,page_count:pageCount,required_total:requiredTotal,required_completed:requiredCompleted,completion_percent:completionPercent,completed_field_ids:completedIds,incomplete_fields:incomplete,incomplete_pages:incompletePages}
  const {data:last}=await admin.from('romylabs_esign_events').select('metadata').eq('envelope_id',doc.id).eq('recipient_id',rec.id).eq('event_type','progress').order('occurred_at',{ascending:false}).limit(1).maybeSingle()
  const prev=last?.metadata&&typeof last.metadata==='object'?last.metadata:{}
  const changed=Number(prev.completion_percent??-1)!==completionPercent||Number(prev.current_page??-1)!==currentPage||JSON.stringify(prev.incomplete_pages||[])!==JSON.stringify(incompletePages)
  if(changed)await appendEvent(admin,doc.id,'progress',{recipientId:rec.id,actorEmail:rec.email,ipAddress:ip(req),userAgent:uaOf(req),metadata})
  return json({ok:true,...metadata})
}

async function multiDecline(c:SignCtx){
  const {admin,req,doc,recipient:rec,body:b}=c
  const reason=String(b.reason||'').trim()
  if(!reason)return json({error:'A decline reason is required'},400)
  const {data:res,error}=await admin.rpc('romylabs_esign_decline_recipient',{p_recipient_id:rec.id,p_reason:reason})
  if(error)return json({error:'Could not decline document'},500)
  if(!res?.ok)return json({error:'Document is not available to decline'},409)
  await appendEvent(admin,doc.id,'declined',{recipientId:rec.id,actorEmail:rec.email,actorName:rec.name,ipAddress:ip(req),userAgent:uaOf(req),metadata:{reason},occurredAt:String(res.declined_at||new Date().toISOString())})
  try{
    const notice=await sendOwnerLifecycleNotice(admin,{...doc,signer_name:rec.name,signer_email:rec.email},'declined','Declined by '+String(rec.name||rec.email)+'. Reason: '+reason+' The whole envelope is stopped; other recipients were not able to sign.')
    await appendEvent(admin,doc.id,'owner_declined_notification_sent',{recipientId:rec.id,metadata:{submission_id:notice.submissionId,from:notice.from}})
  }catch(notifyError){
    await appendEvent(admin,doc.id,'owner_declined_notification_failed',{recipientId:rec.id,metadata:{error:String((notifyError as Error)?.message||notifyError).slice(0,240)}})
  }
  return json({ok:true,declined_at:res.declined_at})
}

async function multiSign(c:SignCtx){
  const {admin,req,doc,recipient:rec,signers,body:b}=c
  if(rec.role!=='signer')return json({error:'This link cannot be used to sign'},403)

  // Already signed by THIS recipient: idempotent. Also heals an envelope whose finalizer crashed.
  if(rec.status==='completed'){
    const claim=await admin.rpc('romylabs_esign_claim_finalize',{p_envelope_id:doc.id})
    if(claim.data?.claim===true){
      try{await finalizeMultiEnvelope(admin,doc.id,{ip:ip(req),ua:uaOf(req)})}catch(e){console.error('[office-agreement-file] finalize retry failed',e);await appendEvent(admin,doc.id,'finalize_failed',{metadata:{error:String((e as Error)?.message||e).slice(0,240),retry:true}})}
    }
    return json({ok:true,already_signed:true,signed_at:rec.completed_at,waiting_on:waitingOn(signers,rec.id)})
  }
  if(!['sent','viewed'].includes(String(doc.status)))return json({error:'Document is not available for signing'},409)
  if(['declined','skipped'].includes(String(rec.status)))return json({error:'Document is not available for signing'},409)
  if(!recipientTurn(doc,signers,rec))return json({error:'It is not your turn to sign yet. You will receive an email when it is your turn.'},409)

  const signatureName=String(b.signature_name||'').trim()
  const signatureMode=String(b.signature_mode||'type').toLowerCase()==='draw'?'draw':'type'
  const signatureDataUrl=String(b.signature_data_url||'')
  const values=b.values&&typeof b.values==='object'&&!Array.isArray(b.values)?b.values as Record<string,unknown>:{}
  if(!signatureName)return json({error:'Signature name is required'},400)
  if(signatureMode==='draw'&&!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(signatureDataUrl))return json({error:'A drawn PNG signature is required'},400)
  if(signatureMode==='draw'&&signatureDataUrl.length>2_500_000)return json({error:'Drawn signature is too large'},413)
  if(b.consent!==true)return json({error:'Electronic signature consent is required'},400)

  // Recipient isolation: a signer may only complete their OWN fields.
  const trespass=foreignFieldIdsInValues(values,doc,rec,signers.length)
  if(trespass.length){
    await appendEvent(admin,doc.id,'isolation_violation_blocked',{recipientId:rec.id,actorEmail:rec.email,ipAddress:ip(req),userAgent:uaOf(req),metadata:{attempted_field_ids:trespass.slice(0,20)}})
    return json({error:"You can only complete the fields assigned to you. Another recipient's fields cannot be filled by you."},403)
  }
  const mine=ownFields(doc,rec,signers.length)
  if(!mine.length)return json({error:'No fields are assigned to you on this document'},409)
  const fieldError=validateOwnFields(mine,values)
  if(fieldError)return json({error:fieldError},400)

  const submission=buildSubmission(mine,values,signatureName,rec)
  let imagePath:string|null=null
  if(signatureMode==='draw'){
    const bytes=Uint8Array.from(atob(signatureDataUrl.split(',')[1]||''),ch=>ch.charCodeAt(0))
    imagePath=`${doc.product_key}/${doc.external_office_id}/${doc.id}/recipients/${rec.id}/signature-${crypto.randomUUID()}.png`
    const {error:upErr}=await admin.storage.from(ESIGN_BUCKET).upload(imagePath,bytes,{contentType:'image/png',upsert:false})
    if(upErr)return json({error:'Could not save signature: '+upErr.message},500)
  }
  const {data:res,error:rpcErr}=await admin.rpc('romylabs_esign_submit_recipient',{
    p_recipient_id:rec.id,p_signature_name:signatureName,p_signature_mode:signatureMode,p_submission:submission,
    p_signature_image_path:imagePath,p_ip:ip(req),p_user_agent:uaOf(req)
  })
  const discardImage=async()=>{if(imagePath){try{await admin.storage.from(ESIGN_BUCKET).remove([imagePath])}catch(_){}}}
  if(rpcErr||!res){await discardImage();return json({error:'Could not record signature'},500)}
  if(!res.ok){
    await discardImage()
    if(res.code==='not_your_turn')return json({error:'It is not your turn to sign yet. You will receive an email when it is your turn.'},409)
    return json({error:'Document is not available for signing'},409)
  }
  if(res.already_signed){   // lost a duplicate-submission race: the first signature stands
    await discardImage()
    if(res.claim===true){try{await finalizeMultiEnvelope(admin,doc.id,{ip:ip(req),ua:uaOf(req)})}catch(e){console.error(e)}}
    return json({ok:true,already_signed:true,signed_at:res.completed_at,waiting_on:waitingOn(signers,rec.id)})
  }

  const completedAt=String(res.completed_at)
  let envelopeComplete=false,finalizeError:string|null=null,turnNotified=false
  if(res.claim===true){
    try{await finalizeMultiEnvelope(admin,doc.id,{ip:ip(req),ua:uaOf(req)});envelopeComplete=true}
    catch(e){
      finalizeError=String((e as Error)?.message||e).slice(0,240)
      console.error('[office-agreement-file] multi finalize failed',e)
      await appendEvent(admin,doc.id,'finalize_failed',{recipientId:rec.id,metadata:{error:finalizeError}})
    }
  }else{
    try{
      const notice=await sendOwnerLifecycleNotice(admin,{...doc,signer_name:rec.name,signer_email:rec.email},'recipient_signed',
        String(rec.name||rec.email)+' signed. Still waiting on: '+(waitingOn(signers,rec.id).join(', ')||'—')+'.')
      await appendEvent(admin,doc.id,'owner_recipient_signed_notification_sent',{recipientId:rec.id,metadata:{submission_id:notice.submissionId}})
    }catch(notifyError){
      await appendEvent(admin,doc.id,'owner_recipient_signed_notification_failed',{recipientId:rec.id,metadata:{error:String((notifyError as Error)?.message||notifyError).slice(0,240)}})
    }
    if(res.next_recipient_id){
      const next=signers.find(s=>s.id===res.next_recipient_id)
      if(next){
        try{await sendTurnEmail(admin,doc,next);turnNotified=true}
        catch(e){
          console.error('[office-agreement-file] next-turn email failed',e)
          await appendEvent(admin,doc.id,'turn_notification_failed',{recipientId:next.id,metadata:{error:String((e as Error)?.message||e).slice(0,240)}})
        }
      }
    }
  }
  return json({ok:true,signed_at:completedAt,envelope_complete:envelopeComplete,finalize_pending:res.claim===true&&!envelopeComplete,
    waiting_on:waitingOn(signers,rec.id),next_signer_notified:turnNotified})
}

/** Render the ONE completed PDF, complete the envelope, archive it and distribute it. Exactly-once is guaranteed by the DB claim. */
async function finalizeMultiEnvelope(admin:any,docId:string,ctx:{ip:string|null;ua:string|null}){
  const {data:doc,error:de}=await admin.from(DOCS).select('*').eq('id',docId).maybeSingle()
  if(de||!doc)throw new Error('Signing request not found')
  if(!['sent','viewed'].includes(String(doc.status)))return {skipped:true,status:doc.status}
  const recipients=await listRecipients(admin,docId)
  const signers=recipients.filter(r=>r.role==='signer')
  const open=signers.filter(r=>r.status!=='completed'||!r.submission)
  if(open.length)throw new Error(open.length+' signer(s) have not completed')

  const {data:file,error:fe}=await admin.storage.from(ESIGN_BUCKET).download(doc.source_path)
  if(fe||!file)throw new Error('Could not load source document')
  const sourceBytes=new Uint8Array(await file.arrayBuffer())
  const sourceHash=await sha256Bytes(sourceBytes)
  const parties:Party[]=[]
  for(const r of signers){
    let imageBytes:Uint8Array|null=null
    if(r.signature_mode==='draw'){
      if(!r.signature_image_path)throw new Error('Drawn signature missing for '+r.email)
      const {data:img,error:ie}=await admin.storage.from(ESIGN_BUCKET).download(r.signature_image_path)
      if(ie||!img)throw new Error('Could not load drawn signature for '+r.email)
      imageBytes=new Uint8Array(await img.arrayBuffer())
    }
    parties.push({recipient:r,fields:ownFields(doc,r,signers.length),submission:r.submission,signatureMode:r.signature_mode,signatureName:r.signature_name,imageBytes})
  }
  const {bytes:finalBytes}=await renderFinalPdf(sourceBytes,parties)
  const signedHash=await sha256Bytes(finalBytes)
  const now=new Date().toISOString()
  const attempt=crypto.randomUUID()
  const base=`${doc.product_key}/${doc.external_office_id}/${doc.id}`
  const signedPath=`${base}/signed-${attempt}-${safeFile(doc.source_filename)}`
  const certificatePath=`${base}/certificate-of-completion-${attempt}.pdf`
  const officeFacingPath=`${base}/completed-signed-${safeFile(String(doc.source_filename||'agreement.pdf'))}`

  const certRows=recipients.map(r=>({name:String(r.name||r.email),email:String(r.email),role:String(r.role),status:String(r.status),
    method:r.signature_mode,completedAt:r.completed_at||null,ip:r.signed_ip||null,userAgent:r.signed_user_agent||null}))
  const certificateBytes=await buildCertificateMulti({envelopeId:doc.id,title:String(doc.title||''),office:String(doc.firm_name||''),routing:String(doc.routing_mode||'simultaneous'),completedAt:now,sourceSha:sourceHash,signedSha:signedHash},certRows)
  const certificateHash=await sha256Bytes(certificateBytes)
  const stamped=isPoaDocument(doc)?{bytes:finalBytes,placed:false}:await stampCompletionMulti(finalBytes,Array.isArray(doc.fields)?doc.fields:[],signerNamesOf(recipients),now,String(doc.id))
  const officeFacingBytes=stamped.bytes

  const cleanupUnique=async()=>{try{await admin.storage.from(ESIGN_BUCKET).remove([signedPath,certificatePath])}catch(_){}}
  const {error:up1}=await admin.storage.from(ESIGN_BUCKET).upload(signedPath,finalBytes,{contentType:'application/pdf',upsert:false})
  if(up1)throw new Error('Could not save signed document: '+up1.message)
  const {error:up2}=await admin.storage.from(ESIGN_BUCKET).upload(certificatePath,certificateBytes,{contentType:'application/pdf',upsert:false})
  if(up2){await cleanupUnique();throw new Error('Could not save completion certificate: '+up2.message)}
  const {error:up3}=await admin.storage.from(ESIGN_BUCKET).upload(officeFacingPath,officeFacingBytes,{contentType:'application/pdf',upsert:true})
  if(up3){await cleanupUnique();throw new Error('Could not save completed signed document: '+up3.message)}

  const audit=[...(Array.isArray(doc.audit)?doc.audit:[]),{event:'signed',at:now,signers:signerNamesOf(signers),recipients:signers.length,routing_mode:doc.routing_mode,consent_to_esign:true}]
  const {data:updated,error:upd}=await admin.from(DOCS).update({
    status:'signed',signed_path:signedPath,signed_at:now,completed_at:now,
    signature_name:signerNamesOf(signers).join('; ').slice(0,300),signer_ip:ctx.ip,signer_user_agent:ctx.ua,
    source_sha256:sourceHash,signed_sha256:signedHash,certificate_path:certificatePath,certificate_sha256:certificateHash,
    envelope_settings:{...(doc.envelope_settings&&typeof doc.envelope_settings==='object'?doc.envelope_settings:{}),signature_method:'multi',signer_count:signers.length,completion_stamp_placed:stamped.placed},
    audit,updated_at:now
  }).eq('id',doc.id).in('status',['sent','viewed']).select('id').maybeSingle()
  if(upd){await cleanupUnique();throw new Error('Could not finalize envelope: '+upd.message)}
  if(!updated){await cleanupUnique();return {skipped:true,reason:'already_finalized'}}
  await appendEvent(admin,doc.id,'completed',{actorName:'System',metadata:{source_sha256:sourceHash,signed_sha256:signedHash,certificate_sha256:certificateHash,signer_count:signers.length,routing_mode:doc.routing_mode,completion_stamp_placed:stamped.placed},occurredAt:now})

  const finalDoc={...doc,signed_path:signedPath,certificate_path:certificatePath,status:'signed',completed_at:now}
  let archive:any=null
  try{
    const universal=await registerUniversalFirmDocuments(admin,finalDoc,officeFacingBytes,officeFacingPath)
    const legacy=await archiveCompletedOfficeDocuments(admin,finalDoc,officeFacingBytes)
    archive={universal,legacy}
    await appendEvent(admin,doc.id,'office_documents_archived',{metadata:{universal,legacy},occurredAt:new Date().toISOString()})
  }catch(archiveError){
    console.error('[office-agreement-file] multi archive failed',archiveError)
    await appendEvent(admin,doc.id,'office_documents_archive_failed',{metadata:{error:String((archiveError as Error)?.message||archiveError).slice(0,240)},occurredAt:new Date().toISOString()})
  }
  const distribution=await distributeCompletedCopies(admin,finalDoc,recipients,officeFacingBytes)
  const finalAudit=[...audit,...distribution.map(d=>({event:d.ok?'signed_copy_sent':'signed_copy_failed',at:new Date().toISOString(),recipient:d.to,submission_id:d.submissionId||null}))]
  await admin.from(DOCS).update({audit:finalAudit,updated_at:new Date().toISOString()}).eq('id',doc.id)
  return {ok:true,completed_at:now,archive,distribution}
}

/** Completed PDF → every authorised party (signers, cc recipients, and the RomyLabs owner inbox). One failure never blocks the others. */
async function distributeCompletedCopies(admin:any,doc:any,recipients:any[],pdfBytes:Uint8Array,only:string[]|null=null){
  const parties=new Map<string,{to:string;name:string;kind:'signer'|'cc'|'owner';recipientId:string|null}>()
  for(const r of recipients){
    if(r.role!=='signer'&&r.role!=='cc')continue
    const key=String(r.email).toLowerCase()
    parties.set(key,{to:String(r.email),name:String(r.name||r.email),kind:r.role==='cc'?'cc':'signer',recipientId:r.id})
  }
  if(!parties.has('romy@romylabs.com'))parties.set('romy@romylabs.com',{to:'romy@romylabs.com',name:'RomyLabs',kind:'owner',recipientId:null})
  const names=signerNamesOf(recipients)
  const results:{to:string;ok:boolean;submissionId?:string;error?:string}[]=[]
  for(const p of parties.values()){
    if(only&&!only.includes(p.to.toLowerCase()))continue
    const subject=(p.kind==='owner'?'Signed Contract: ':'Completed - ')+String(doc.title||'Agreement')
    const html='<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#172033"><h2>'+(p.kind==='owner'?esc(doc.firm_name)+' — agreement fully signed':'Your signed document is complete')+'</h2>'
      +'<p>Hi '+esc(p.name)+',</p><p>'+(p.kind==='owner'?'Every required recipient has signed':'All required recipients have signed')+' <strong>'+esc(doc.title)+'</strong>.</p>'
      +'<p>Signed by: '+esc(names.join(', '))+'.</p><p>The completed PDF is attached for your records.</p><p>RomyLabs</p></div>'
    try{
      const mail=await sendMailViaProductRoute(admin,doc,{to:p.to,subject,html,attachments:[{bytes:pdfBytes,name:'Signed - '+safeFile(String(doc.source_filename||'contract.pdf'))}]})
      results.push({to:p.to,ok:true,submissionId:mail.submissionId})
      await appendEvent(admin,doc.id,'signed_copy_sent',{recipientId:p.recipientId,actorName:'System',metadata:{recipient:p.to,kind:p.kind,submission_id:mail.submissionId,from:mail.from}})
    }catch(e){
      const message=String((e as Error)?.message||e).slice(0,240)
      console.error('[office-agreement-file] signed copy failed for',p.to,e)
      results.push({to:p.to,ok:false,error:message})
      await appendEvent(admin,doc.id,'signed_copy_failed',{recipientId:p.recipientId,actorName:'System',metadata:{recipient:p.to,kind:p.kind,error:message}})
    }
  }
  return results
}

serve(async(req)=>{
  if(req.method==='OPTIONS')return new Response('ok',{headers:corsHeaders})
  if(req.method!=='POST')return json({error:'POST only'},405)
  try{
    const url=Deno.env.get('SUPABASE_URL')!
    const serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const anonKey=Deno.env.get('SUPABASE_ANON_KEY')!
    const admin=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}})
    const b=await req.json().catch(()=>({}))
    const action=String(b.action||'')

    if(action==='archive_completed_esign_internal'){
      const internalToken=req.headers.get('x-internal-cron-token')||''
      const {data:authorized,error:authErr}=internalToken
        ?await admin.rpc('verify_internal_cron_token',{provided:internalToken})
        :{data:false,error:null}
      if(authErr||authorized!==true)return json({error:'Unauthorized'},401)
      const documentId=String(b.document_id||'')
      if(!documentId)return json({error:'document_id is required'},400)
      const {data:doc,error:de}=await admin.from('romylabs_office_signing_documents').select('*').eq('id',documentId).maybeSingle()
      if(de||!doc)return json({error:'Signing request not found'},404)
      if(doc.status!=='signed'||!doc.signed_path||!doc.certificate_path)return json({error:'Envelope is not completed'},409)
      try{
        const {data:signedObj,error:signedErr}=await admin.storage.from(ESIGN_BUCKET).download(String(doc.signed_path))
        if(signedErr||!signedObj)throw new Error('Could not load signed agreement')
        const signedBytes=new Uint8Array(await signedObj.arrayBuffer())
        const officeFacingSignedBytes=await stampCompletionOnDocument(
          signedBytes,
          doc,
          String(doc.signature_name||doc.signer_name||'Signer'),
          String(doc.completed_at||doc.signed_at||new Date().toISOString()),
          String(doc.source_sha256||''),
          String(doc.signed_sha256||''),
          String(doc.certificate_sha256||'')
        )
        const officeFacingPath=`${doc.product_key}/${doc.external_office_id}/${doc.id}/completed-signed-${safeFile(String(doc.source_filename||'agreement.pdf'))}`
        const {error:officeFacingUp}=await admin.storage.from(ESIGN_BUCKET).upload(officeFacingPath,officeFacingSignedBytes,{contentType:'application/pdf',upsert:true})
        if(officeFacingUp)throw officeFacingUp
        const universal=await registerUniversalFirmDocuments(admin,doc,officeFacingSignedBytes,officeFacingPath)
        const archived=await archiveCompletedOfficeDocuments(admin,doc,officeFacingSignedBytes)
        await appendEvent(admin,doc.id,'office_documents_archived',{actorName:'System',metadata:{universal,legacy:archived,backfill:true},occurredAt:new Date().toISOString()})
        return json({ok:true,universal,legacy:archived})
      }catch(e){
        await appendEvent(admin,doc.id,'office_documents_archive_failed',{actorName:'System',metadata:{error:String((e as Error)?.message||e).slice(0,240),backfill:true}})
        return json({error:String((e as Error)?.message||e)},500)
      }
    }

    // Token-scoped public signing actions. No anonymous database/storage access is exposed.
    if(action==='esign_load'||action==='esign_progress'||action==='esign_sign'||action==='esign_decline'){
      const rawSigningToken=String(b.token||'').trim()
      const tokenMatch=rawSigningToken.match(/[A-Fa-f0-9]{64}/)
      const signingToken=tokenMatch?.[0]||''
      if(signingToken.length!==64)return json({error:'Invalid signing link'},400)
      const hash=await sha256(signingToken)

      // Each recipient owns an independent token. Resolve the recipient FIRST so a co-signer's link can
      // never be mistaken for the envelope's primary (first) signer.
      const byRecipientToken=await admin.from('romylabs_esign_recipients').select('*').eq('token_hash',hash).maybeSingle()
      const tokenRecipient:any=byRecipientToken.data||null
      let {data:doc,error:de}=tokenRecipient
        ?await admin.from('romylabs_office_signing_documents').select('*').eq('id',tokenRecipient.envelope_id).maybeSingle()
        :await admin.from('romylabs_office_signing_documents').select('*').eq('token_hash',hash).maybeSingle()
      let aliasRecipientId:string|null=null

      // Resends/reminders rotate the current token, but every previously emailed
      // legitimate token remains valid for the same envelope until terminal state.
      if(!doc&&!de){
        const {data:alias,error:aliasError}=await admin.from('romylabs_esign_token_aliases')
          .select('envelope_id,recipient_id').eq('token_hash',hash).is('revoked_at',null).maybeSingle()
        if(aliasError)return json({error:'Could not validate signing link'},500)
        if(alias?.envelope_id){
          const resolved=await admin.from('romylabs_office_signing_documents').select('*').eq('id',alias.envelope_id).maybeSingle()
          doc=resolved.data
          de=resolved.error
          aliasRecipientId=alias.recipient_id||null
        }
      }

      if(de||!doc)return json({error:'Signing request not found'},404)

      let recipient:any=tokenRecipient&&tokenRecipient.envelope_id===doc.id?tokenRecipient:null
      if(!recipient&&aliasRecipientId){
        const rr=await admin.from('romylabs_esign_recipients').select('*').eq('id',aliasRecipientId).maybeSingle()
        recipient=rr.data
      }
      if(!recipient){
        const rr=await admin.from('romylabs_esign_recipients').select('*')
          .eq('envelope_id',doc.id).eq('role','signer').order('recipient_order',{ascending:true}).limit(1).maybeSingle()
        recipient=rr.data
      }
      if(doc.status==='void')return json({error:'This signing request was voided'},410)
      if(doc.expires_at&&new Date(doc.expires_at).getTime()<Date.now()&&doc.status!=='signed'){
        const expiredAt=new Date().toISOString()
        const expiredAudit=[...(Array.isArray(doc.audit)?doc.audit:[]),{event:'expired',at:expiredAt,actor:'system',source:'public_link'}]
        const {data:expiredRow}=await admin.from('romylabs_office_signing_documents')
          .update({status:'expired',updated_at:expiredAt,audit:expiredAudit})
          .eq('id',doc.id).in('status',['pending','sent','viewed']).select('id').maybeSingle()
        if(expiredRow){
          await admin.from('romylabs_esign_recipients')
            .update({status:'skipped',updated_at:expiredAt})
            .eq('envelope_id',doc.id).in('status',['pending','sent','viewed'])
          await appendEvent(admin,doc.id,'expired',{recipientId:recipient?.id,metadata:{source:'public_link'},occurredAt:expiredAt})
          try{
            const notice=await sendOwnerLifecycleNotice(admin,doc,'expired')
            await appendEvent(admin,doc.id,'owner_expired_notification_sent',{metadata:{submission_id:notice.submissionId,from:notice.from},occurredAt:new Date().toISOString()})
          }catch(notifyError){
            await appendEvent(admin,doc.id,'owner_expired_notification_failed',{metadata:{error:String((notifyError as Error)?.message||notifyError).slice(0,240)}})
          }
        }
        return json({error:'This signing link has expired'},410)
      }

      // Multi-recipient envelopes (more than one signer) are handled per recipient. A link may only ever act
      // as the recipient it was issued to. Single-signer envelopes fall through to the original code below.
      const envelopeRecipients=await listRecipients(admin,doc.id)
      const envelopeSigners=envelopeRecipients.filter(r=>r.role==='signer')
      if(envelopeSigners.length>1){
        const bound=Boolean((tokenRecipient&&tokenRecipient.envelope_id===doc.id)||aliasRecipientId)
        const own=bound&&recipient?envelopeRecipients.find(r=>r.id===recipient.id&&r.envelope_id===doc.id):null
        if(!own)return json({error:'Signing link is not valid for this envelope'},403)
        const sctx:SignCtx={admin,req,doc,recipient:own,recipients:envelopeRecipients,signers:envelopeSigners,body:b}
        if(action==='esign_load')return await multiLoad(sctx)
        if(action==='esign_progress')return await multiProgress(sctx)
        if(action==='esign_decline')return await multiDecline(sctx)
        return await multiSign(sctx)
      }

      if(action==='esign_load'){
        if(['pending','sent'].includes(String(doc.status||''))){
          const openedAt=new Date().toISOString()
          const sourceStatus=String(doc.status||'')
          const audit=[...(Array.isArray(doc.audit)?doc.audit:[]),{event:'viewed',at:openedAt,ip:ip(req),user_agent:req.headers.get('user-agent'),source_status:sourceStatus}]
          const {data:viewedRow}=await admin.from('romylabs_office_signing_documents')
            .update({status:'viewed',opened_at:openedAt,updated_at:openedAt,audit})
            .eq('id',doc.id).in('status',['pending','sent']).select('id').maybeSingle()
          if(viewedRow){
            if(recipient?.id)await admin.from('romylabs_esign_recipients').update({status:'viewed',opened_at:openedAt,updated_at:openedAt}).eq('id',recipient.id).in('status',['pending','sent'])
            await appendEvent(admin,doc.id,'viewed',{recipientId:recipient?.id,actorEmail:doc.signer_email,ipAddress:ip(req),userAgent:req.headers.get('user-agent'),metadata:{source_status:sourceStatus},occurredAt:openedAt})
            try{
              const notice=await sendOwnerLifecycleNotice(admin,doc,'viewed')
              await appendEvent(admin,doc.id,'owner_viewed_notification_sent',{metadata:{submission_id:notice.submissionId,from:notice.from},occurredAt:new Date().toISOString()})
            }catch(notifyError){
              console.error('[office-agreement-file] viewed notification failed',notifyError)
              await appendEvent(admin,doc.id,'owner_viewed_notification_failed',{metadata:{error:String((notifyError as Error)?.message||notifyError).slice(0,240)}})
            }
            doc={...doc,status:'viewed',opened_at:openedAt,updated_at:openedAt,audit}
            if(recipient)recipient={...recipient,status:'viewed',opened_at:openedAt,updated_at:openedAt}
          }
        }
        if(String(doc.status||'')==='viewed'){
          const cutoff=new Date(Date.now()-30*60*1000).toISOString()
          const {data:recentReopen}=await admin.from('romylabs_esign_events')
            .select('id').eq('envelope_id',doc.id).eq('event_type','reopened')
            .gte('occurred_at',cutoff).limit(1).maybeSingle()
          if(!recentReopen){
            const reopenedAt=new Date().toISOString()
            await appendEvent(admin,doc.id,'reopened',{
              recipientId:recipient?.id,actorEmail:doc.signer_email,ipAddress:ip(req),
              userAgent:req.headers.get('user-agent'),metadata:{current_status:String(doc.status||'')},occurredAt:reopenedAt
            })
            try{
              const notice=await sendOwnerLifecycleNotice(admin,doc,'reopened','The signer returned to the document after the original open.')
              await appendEvent(admin,doc.id,'owner_reopened_notification_sent',{metadata:{submission_id:notice.submissionId,from:notice.from},occurredAt:new Date().toISOString()})
            }catch(notifyError){
              await appendEvent(admin,doc.id,'owner_reopened_notification_failed',{metadata:{error:String((notifyError as Error)?.message||notifyError).slice(0,240)}})
            }
          }
        }
        const path=doc.status==='signed'&&doc.signed_path?doc.signed_path:doc.source_path
        const {data:u,error:ue}=await admin.storage.from(ESIGN_BUCKET).createSignedUrl(path,600)
        if(ue||!u?.signedUrl)return json({error:'Could not open document'},500)
        return json({ok:true,document:{id:doc.id,title:doc.title,firm_name:doc.firm_name,signer_name:doc.signer_name,signer_email:doc.signer_email,fields:doc.fields,status:doc.status,signed_at:doc.signed_at,expires_at:doc.expires_at,file_url:u.signedUrl}})
      }

      if(action==='esign_progress'){
        if(!['sent','viewed'].includes(String(doc.status||'')))return json({ok:true,terminal:true,status:doc.status})
        const fields=Array.isArray(doc.fields)?doc.fields:[]
        const validIds=new Set(fields.map((f:any)=>String(f.id||'')).filter(Boolean))
        const completedInput=Array.isArray(b.completed_field_ids)?b.completed_field_ids.map((x:any)=>String(x||'')):[]
        const completedIds=[...new Set(completedInput.filter((id:string)=>validIds.has(id)))]
        const completedSet=new Set(completedIds)
        const required=fields.filter((f:any)=>f?.required!==false)
        const incomplete=required
          .filter((f:any)=>!completedSet.has(String(f.id||'')))
          .map((f:any)=>({
            id:String(f.id||''),
            label:String(f.label||f.type||'Required field').slice(0,120),
            type:String(f.type||'text').slice(0,40),
            page:Math.max(1,Number(f.page||1)||1)
          }))
        const pageCount=Math.max(1,Math.min(500,Number(b.page_count||1)||1))
        const currentPage=Math.max(1,Math.min(pageCount,Number(b.current_page||1)||1))
        const requiredTotal=required.length
        const requiredCompleted=Math.max(0,requiredTotal-incomplete.length)
        const completionPercent=requiredTotal?Math.round(requiredCompleted/requiredTotal*100):100
        const incompletePages=[...new Set(incomplete.map((x:any)=>x.page))].sort((a:any,b:any)=>a-b)
        const metadata={
          current_page:currentPage,page_count:pageCount,
          required_total:requiredTotal,required_completed:requiredCompleted,
          completion_percent:completionPercent,completed_field_ids:completedIds,
          incomplete_fields:incomplete,incomplete_pages:incompletePages
        }
        const {data:lastProgress}=await admin.from('romylabs_esign_events')
          .select('metadata').eq('envelope_id',doc.id).eq('event_type','progress')
          .order('occurred_at',{ascending:false}).limit(1).maybeSingle()
        const prev=lastProgress?.metadata&&typeof lastProgress.metadata==='object'?lastProgress.metadata:{}
        const changed=Number(prev.completion_percent??-1)!==completionPercent ||
          Number(prev.current_page??-1)!==currentPage ||
          JSON.stringify(prev.incomplete_pages||[])!==JSON.stringify(incompletePages)
        if(changed){
          await appendEvent(admin,doc.id,'progress',{
            recipientId:recipient?.id,actorEmail:doc.signer_email,ipAddress:ip(req),
            userAgent:req.headers.get('user-agent'),metadata,occurredAt:new Date().toISOString()
          })
        }
        return json({ok:true,...metadata})
      }

      if(action==='esign_decline'){
        if(!['sent','viewed'].includes(doc.status))return json({error:'Document is not available to decline'},409)
        const reason=String(b.reason||'').trim()
        if(!reason)return json({error:'A decline reason is required'},400)
        const declinedAt=new Date().toISOString()
        const audit=[...(Array.isArray(doc.audit)?doc.audit:[]),{event:'declined',at:declinedAt,reason,email:doc.signer_email,ip:ip(req),user_agent:req.headers.get('user-agent')}]
        await admin.from('romylabs_office_signing_documents').update({status:'declined',declined_at:declinedAt,decline_reason:reason,updated_at:declinedAt,audit}).eq('id',doc.id).in('status',['sent','viewed'])
        if(recipient?.id)await admin.from('romylabs_esign_recipients').update({status:'declined',declined_at:declinedAt,decline_reason:reason,updated_at:declinedAt}).eq('id',recipient.id)
        await appendEvent(admin,doc.id,'declined',{recipientId:recipient?.id,actorEmail:doc.signer_email,ipAddress:ip(req),userAgent:req.headers.get('user-agent'),metadata:{reason},occurredAt:declinedAt})
        try{
          const notice=await sendOwnerLifecycleNotice(admin,doc,'declined','Reason: '+reason)
          await appendEvent(admin,doc.id,'owner_declined_notification_sent',{metadata:{submission_id:notice.submissionId,from:notice.from},occurredAt:new Date().toISOString()})
        }catch(notifyError){
          console.error('[office-agreement-file] declined notification failed',notifyError)
          await appendEvent(admin,doc.id,'owner_declined_notification_failed',{metadata:{error:String((notifyError as Error)?.message||notifyError).slice(0,240)}})
        }
        return json({ok:true,declined_at:declinedAt})
      }

      if(doc.status==='signed')return json({ok:true,already_signed:true,signed_at:doc.signed_at})
      if(!['sent','viewed'].includes(doc.status))return json({error:'Document is not available for signing'},409)
      const signatureName=String(b.signature_name||'').trim()
      const signatureMode=String(b.signature_mode||'type').toLowerCase()==='draw'?'draw':'type'
      const signatureDataUrl=String(b.signature_data_url||'')
      const values=b.values&&typeof b.values==='object'?b.values:{}
      if(!signatureName)return json({error:'Signature name is required'},400)
      if(signatureMode==='draw'&&!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(signatureDataUrl))return json({error:'A drawn PNG signature is required'},400)
      if(signatureMode==='draw'&&signatureDataUrl.length>2_500_000)return json({error:'Drawn signature is too large'},413)
      if(b.consent!==true)return json({error:'Electronic signature consent is required'},400)
      const fields=Array.isArray(doc.fields)?doc.fields:[]
      for(const f of fields){
        const value=String(values[f.id]??'').trim()
        if(f.required!==false&&!value&&!['date','signature','name','initials'].includes(f.type))return json({error:`Complete required field: ${f.label||f.type}`},400)
      }
      const {data:file,error:fe}=await admin.storage.from(ESIGN_BUCKET).download(doc.source_path)
      if(fe||!file)return json({error:'Could not load source document'},500)
      const sourceBytes=new Uint8Array(await file.arrayBuffer())
      const sourceHash=await sha256Bytes(sourceBytes)
      const pdf=await PDFDocument.load(sourceBytes)
      const regular=await pdf.embedFont(StandardFonts.Helvetica)
      const oblique=await pdf.embedFont(StandardFonts.HelveticaOblique)
      let signatureImage:any=null
      if(signatureMode==='draw'){
        const b64=signatureDataUrl.split(',')[1]||''
        const bytes=Uint8Array.from(atob(b64),c=>c.charCodeAt(0))
        signatureImage=await pdf.embedPng(bytes)
      }
      const pages=pdf.getPages()
      for(const f of fields){
        const page=pages[Math.max(0,Math.min(pages.length-1,Number(f.page||1)-1))]
        if(!page)continue
        const {width,height}=page.getSize()
        const x=Math.max(0,Math.min(1,Number(f.x||0)))*width
        const boxW=Math.max(.03,Math.min(1,Number(f.w||.22)))*width
        const boxH=Math.max(.02,Math.min(1,Number(f.h||.055)))*height
        const top=Math.max(0,Math.min(1,Number(f.y||0)))*height
        const y=Math.max(3,height-top-boxH+Math.min(3,boxH*.1))
        let text=String(values[f.id]??'').trim()
        if(f.type==='signature'&&signatureMode==='draw'&&signatureImage){
          const scale=Math.min((boxW-6)/signatureImage.width,(boxH-4)/signatureImage.height)
          const drawW=Math.max(8,signatureImage.width*scale)
          const drawH=Math.max(6,signatureImage.height*scale)
          page.drawImage(signatureImage,{x:x+3,y:y+Math.max(0,(boxH-drawH)/2),width:drawW,height:drawH})
          continue
        }
        if(f.type==='signature')text=signatureName
        if(f.type==='initials'&&!text)text=signatureName.split(/\s+/).filter(Boolean).map((p:string)=>p[0]).join('').slice(0,4).toUpperCase()
        if(f.type==='date')text=new Date().toLocaleDateString('en-US',{timeZone:'America/New_York'})
        if(f.type==='name'&&!text)text=doc.signer_name||signatureName
        const size=Math.max(8,Math.min(f.type==='signature'?18:12,boxH*.55))
        page.drawText(text.slice(0,200),{x:x+3,y:y+Math.max(0,(boxH-size)/2),size,font:f.type==='signature'?oblique:regular,color:rgb(.05,.12,.22),maxWidth:Math.max(10,boxW-6)})
      }
      const finalBytes=await pdf.save()
      const signedHash=await sha256Bytes(new Uint8Array(finalBytes))
      const signedPath=`${doc.product_key}/${doc.external_office_id}/${doc.id}/signed-${crypto.randomUUID()}-${safeFile(doc.source_filename)}`
      const {error:up}=await admin.storage.from(ESIGN_BUCKET).upload(signedPath,finalBytes,{contentType:'application/pdf',upsert:false})
      if(up)return json({error:'Could not save signed document: '+up.message},500)
      const now=new Date().toISOString()
      const audit=[...(Array.isArray(doc.audit)?doc.audit:[]),{event:'signed',at:now,signer:signatureName,email:doc.signer_email,signature_mode:signatureMode,consent_to_esign:true,ip:ip(req),user_agent:req.headers.get('user-agent')}]
      const certificate=await PDFDocument.create()
      const cp=certificate.addPage([612,792])
      const cf=await certificate.embedFont(StandardFonts.Helvetica)
      const cb=await certificate.embedFont(StandardFonts.HelveticaBold)
      let cy=744
      const line=(text:string,bold=false,size=10)=>{cp.drawText(text,{x:54,y:cy,size,font:bold?cb:cf,color:rgb(.08,.12,.18),maxWidth:504});cy-=size+9}
      line('Certificate of Completion',true,18)
      cy-=6
      line('Envelope ID: '+doc.id,true,10)
      line('Document: '+String(doc.title||''),false,10)
      line('Office: '+String(doc.firm_name||''),false,10)
      line('Signer: '+signatureName,false,10)
      line('Signer Email: '+String(doc.signer_email||''),false,10)
      line('Signature Method: '+(signatureMode==='draw'?'Drawn signature':'Typed signature'),false,10)
      line('Completed At: '+now,false,10)
      line('IP Address: '+String(ip(req)||'Unavailable'),false,10)
      line('User Agent: '+String(req.headers.get('user-agent')||'Unavailable').slice(0,120),false,9)
      cy-=8
      line('Source SHA-256',true,10); line(sourceHash,false,8)
      line('Signed PDF SHA-256',true,10); line(signedHash,false,8)
      cy-=8
      line('Electronic Records & Signature Consent: Accepted',true,10)
      line('This certificate records the signing event and document integrity hashes.',false,9)
      const certificateBytes=await certificate.save()
      const certificateHash=await sha256Bytes(new Uint8Array(certificateBytes))
      const certificatePath=`${doc.product_key}/${doc.external_office_id}/${doc.id}/certificate-of-completion.pdf`
      const {error:certUp}=await admin.storage.from(ESIGN_BUCKET).upload(certificatePath,certificateBytes,{contentType:'application/pdf',upsert:true})
      if(certUp)return json({error:'Could not save completion certificate: '+certUp.message},500)
      const officeFacingSignedBytes=await stampCompletionOnDocument(
        new Uint8Array(finalBytes),
        doc,
        signatureName,
        now,
        sourceHash,
        signedHash,
        certificateHash
      )
      const officeFacingPath=`${doc.product_key}/${doc.external_office_id}/${doc.id}/completed-signed-${safeFile(String(doc.source_filename||'agreement.pdf'))}`
      const {error:officeFacingUp}=await admin.storage.from(ESIGN_BUCKET).upload(officeFacingPath,officeFacingSignedBytes,{contentType:'application/pdf',upsert:true})
      if(officeFacingUp)return json({error:'Could not save completed signed document: '+officeFacingUp.message},500)

      const {data:updated,error:upd}=await admin.from('romylabs_office_signing_documents').update({
        status:'signed',signed_path:signedPath,signed_at:now,completed_at:now,
        signature_name:signatureName,signer_ip:ip(req),signer_user_agent:req.headers.get('user-agent'),
        source_sha256:sourceHash,signed_sha256:signedHash,certificate_path:certificatePath,certificate_sha256:certificateHash,
        envelope_settings:{...(doc.envelope_settings&&typeof doc.envelope_settings==='object'?doc.envelope_settings:{}),signature_method:signatureMode},
        audit,updated_at:now
      }).eq('id',doc.id).in('status',['sent','viewed']).select('id').maybeSingle()
      if(upd){await admin.storage.from(ESIGN_BUCKET).remove([signedPath]);return json({error:'Could not finalize signature'},500)}
      if(!updated){await admin.storage.from(ESIGN_BUCKET).remove([signedPath,certificatePath]);return json({error:'This document was already signed or is no longer signable'},409)}
      if(recipient?.id)await admin.from('romylabs_esign_recipients').update({status:'completed',completed_at:now,updated_at:now}).eq('id',recipient.id)
      await appendEvent(admin,doc.id,'completed',{recipientId:recipient?.id,actorEmail:doc.signer_email,actorName:signatureName,ipAddress:ip(req),userAgent:req.headers.get('user-agent'),metadata:{source_sha256:sourceHash,signed_sha256:signedHash,certificate_sha256:certificateHash,signature_mode:signatureMode},occurredAt:now})

      let officeArchive:any=null
      try{
        const universalArchive=await registerUniversalFirmDocuments(
          admin,
          {...doc,signed_path:signedPath,certificate_path:certificatePath},
          officeFacingSignedBytes,
          officeFacingPath
        )
        officeArchive=await archiveCompletedOfficeDocuments(admin,{...doc,signed_path:signedPath,certificate_path:certificatePath},officeFacingSignedBytes)
        await appendEvent(admin,doc.id,'office_documents_archived',{metadata:{universal:universalArchive,legacy:officeArchive},occurredAt:new Date().toISOString()})
      }catch(archiveError){
        console.error('[office-agreement-file] office archive failed',archiveError)
        await appendEvent(admin,doc.id,'office_documents_archive_failed',{metadata:{error:String((archiveError as Error)?.message||archiveError).slice(0,240)},occurredAt:new Date().toISOString()})
      }

      let ownerCopy:any=null,signerCopy:any=null
      try{
        ownerCopy=await sendSignedCopy(admin,doc,officeFacingSignedBytes)
        await appendEvent(admin,doc.id,'owner_signed_copy_sent',{metadata:{recipient:ownerCopy.recipient,submission_id:ownerCopy.submissionId,from:ownerCopy.from},occurredAt:new Date().toISOString()})
      }catch(notificationError){
        console.error('[office-agreement-file] signed owner copy failed',notificationError)
        await appendEvent(admin,doc.id,'owner_signed_copy_failed',{metadata:{error:String((notificationError as Error)?.message||notificationError).slice(0,240)}})
      }
      try{
        signerCopy=await sendSignedCopy(admin,doc,officeFacingSignedBytes,String(doc.signer_email))
        await appendEvent(admin,doc.id,'signer_signed_copy_sent',{metadata:{recipient:signerCopy.recipient,submission_id:signerCopy.submissionId,from:signerCopy.from},occurredAt:new Date().toISOString()})
      }catch(notificationError){
        console.error('[office-agreement-file] signed signer copy failed',notificationError)
        await appendEvent(admin,doc.id,'signer_signed_copy_failed',{metadata:{error:String((notificationError as Error)?.message||notificationError).slice(0,240)}})
      }
      const latestAudit=[...audit,
        {event:ownerCopy?'owner_signed_copy_sent':'owner_signed_copy_failed',at:new Date().toISOString(),recipient:ownerCopy?.recipient||null,from:ownerCopy?.from||null,submission_id:ownerCopy?.submissionId||null},
        {event:signerCopy?'signer_signed_copy_sent':'signer_signed_copy_failed',at:new Date().toISOString(),recipient:signerCopy?.recipient||String(doc.signer_email||''),from:signerCopy?.from||null,submission_id:signerCopy?.submissionId||null}
      ]
      await admin.from('romylabs_office_signing_documents').update({audit:latestAudit,updated_at:new Date().toISOString()}).eq('id',doc.id)

      return json({ok:true,signed_at:now,owner_copy_sent:!!ownerCopy,owner_copy_recipient:ownerCopy?.recipient||null,signer_copy_sent:!!signerCopy})
    }

    // Management actions require a real authenticated JWT. Platform admins can
    // manage every office; TaxRes office managers are limited to their own tenant.
    const token=(req.headers.get('Authorization')||'').replace('Bearer ','')
    if(!token)return json({error:'Missing authorization'},401)
    const asCaller=createClient(url,anonKey,{global:{headers:{Authorization:`Bearer ${token}`}}})
    const {data:{user},error:userErr}=await asCaller.auth.getUser()
    if(userErr||!user?.email)return json({error:'Invalid session'},401)
    const email=user.email.toLowerCase()
    const isPlatformAdmin=PLATFORM_ADMIN_EMAILS.has(email)

    async function canManageOffice(productKey:string,externalOfficeId:string){
      if(isPlatformAdmin)return true
      if(String(productKey||'').toLowerCase()!=='taxres_crm')return false
      if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(externalOfficeId||'')))return false
      const {data:emp}=await admin.from('employees')
        .select('access,role,perm_documents,status')
        .eq('tenant_id',externalOfficeId).ilike('email',email).maybeSingle()
      return !!emp&&String(emp.status||'Active')==='Active'&&(
        ['Super Admin','Admin','Manager'].includes(String(emp.access||''))||
        ['Super Admin','Admin','Manager'].includes(String(emp.role||''))||
        Number(emp.perm_documents||0)>=2
      )
    }

    if(action==='archive_completed_esign'){
      if(!isPlatformAdmin)return json({error:'Not authorized'},403)
      const documentId=String(b.document_id||'')
      if(!documentId)return json({error:'document_id is required'},400)
      const {data:doc,error:de}=await admin.from('romylabs_office_signing_documents').select('*').eq('id',documentId).maybeSingle()
      if(de||!doc)return json({error:'Signing request not found'},404)
      if(doc.status!=='signed'||!doc.signed_path||!doc.certificate_path)return json({error:'Envelope is not completed'},409)
      try{
        const {data:signedObj}=await admin.storage.from(ESIGN_BUCKET).download(String(doc.signed_path))
        const {data:certObj}=await admin.storage.from(ESIGN_BUCKET).download(String(doc.certificate_path))
        const signedSize=signedObj?Number((await signedObj.arrayBuffer()).byteLength):null
        const certificateSize=certObj?Number((await certObj.arrayBuffer()).byteLength):null
        const universal=await registerUniversalFirmDocuments(admin,doc,signedSize,certificateSize)
        const legacy=await archiveCompletedOfficeDocuments(admin,doc)
        await appendEvent(admin,doc.id,'office_documents_archived',{actorEmail:user.email,metadata:{universal,legacy,backfill:true},occurredAt:new Date().toISOString()})
        return json({ok:true,universal,legacy})
      }catch(e){
        await appendEvent(admin,doc.id,'office_documents_archive_failed',{actorEmail:user.email,metadata:{error:String((e as Error)?.message||e).slice(0,240),backfill:true}})
        return json({error:String((e as Error)?.message||e)},500)
      }
    }

    if(action==='esign_void'){
      const documentId=String(b.document_id||'')
      if(!documentId)return json({error:'document_id is required'},400)
      const {data:before,error:be}=await admin.from('romylabs_office_signing_documents').select('*').eq('id',documentId).maybeSingle()
      if(be||!before)return json({error:'Signing request not found'},404)
      if(!(await canManageOffice(before.product_key,before.external_office_id)))return json({error:'Not authorized'},403)
      const reason=String(b.reason||'').trim()
      const {data:result,error:re}=await asCaller.rpc('admin_romylabs_void_office_signing_document',{p_document_id:documentId,p_reason:reason||null})
      if(re||!result?.ok)return json({error:re?.message||result?.error||'Void failed'},400)
      const voidRecipients=await listRecipients(admin,documentId).catch(()=>[] as any[])
      if(voidRecipients.filter(r=>r.role==='signer').length>1){
        // Multi-recipient: every signer and copy recipient is told the envelope is void.
        for(const r of voidRecipients){
          try{
            const notice=await sendOwnerLifecycleNotice(admin,{...before,signer_name:r.name,signer_email:r.email},'voided',reason?('Reason: '+reason):'',String(r.email))
            await appendEvent(admin,documentId,'signer_void_notification_sent',{recipientId:r.id,actorEmail:user.email,metadata:{recipient:notice.recipient,submission_id:notice.submissionId,from:notice.from}})
          }catch(notifyError){
            await appendEvent(admin,documentId,'signer_void_notification_failed',{recipientId:r.id,actorEmail:user.email,metadata:{recipient:r.email,error:String((notifyError as Error)?.message||notifyError).slice(0,240)}})
          }
        }
        return json(result)
      }
      try{
        const notice=await sendOwnerLifecycleNotice(admin,before,'voided',reason?('Reason: '+reason):'',String(before.signer_email||''))
        await appendEvent(admin,documentId,'signer_void_notification_sent',{actorEmail:user.email,metadata:{recipient:notice.recipient,submission_id:notice.submissionId,from:notice.from}})
      }catch(notifyError){
        await appendEvent(admin,documentId,'signer_void_notification_failed',{actorEmail:user.email,metadata:{error:String((notifyError as Error)?.message||notifyError).slice(0,240)}})
      }
      return json(result)
    }

    if(action==='esign_detail'){
      const documentId=String(b.document_id||'')
      if(!documentId)return json({error:'document_id is required'},400)
      const {data:document,error:docError}=await admin.from('romylabs_office_signing_documents').select('*').eq('id',documentId).maybeSingle()
      if(docError||!document)return json({error:'Signing request not found'},404)
      if(!(await canManageOffice(document.product_key,document.external_office_id)))return json({error:'Not authorized'},403)
      const [rec,evt]=await Promise.all([
        admin.from('romylabs_esign_recipients')
          .select('id,recipient_order,role,name,email,status,auth_method,sent_at,opened_at,completed_at,declined_at,decline_reason,created_at,updated_at,last_reminder_at,reminder_count,delivery_error,delivery_failed_at,signature_mode,signed_ip')
          .eq('envelope_id',documentId).order('recipient_order',{ascending:true}),
        admin.from('romylabs_esign_events')
          .select('id,recipient_id,event_type,actor_email,actor_name,ip_address,user_agent,metadata,occurred_at')
          .eq('envelope_id',documentId).order('occurred_at',{ascending:true})
      ])
      if(rec.error||evt.error)return json({error:rec.error?.message||evt.error?.message||'Could not load signing audit'},500)
      return json({ok:true,document,recipients:rec.data||[],events:evt.data||[]})
    }

    // Recovery: finalize an envelope whose last signer signed but whose finalizer did not complete.
    if(action==='esign_retry_finalize'){
      const documentId=String(b.document_id||'')
      if(!documentId)return json({error:'document_id is required'},400)
      const {data:document}=await admin.from('romylabs_office_signing_documents').select('*').eq('id',documentId).maybeSingle()
      if(!document)return json({error:'Signing request not found'},404)
      if(!(await canManageOffice(document.product_key,document.external_office_id)))return json({error:'Not authorized'},403)
      const claim=await admin.rpc('romylabs_esign_claim_finalize',{p_envelope_id:documentId})
      if(claim.error)return json({error:'Could not claim finalization'},500)
      if(claim.data?.claim!==true)return json({ok:true,claimed:false,detail:claim.data})
      try{
        const out=await finalizeMultiEnvelope(admin,documentId,{ip:ip(req),ua:req.headers.get('user-agent')})
        await appendEvent(admin,documentId,'finalize_retried',{actorEmail:user.email,metadata:{ok:true}})
        return json({ok:true,claimed:true,result:out})
      }catch(e){
        await appendEvent(admin,documentId,'finalize_failed',{actorEmail:user.email,metadata:{error:String((e as Error)?.message||e).slice(0,240),retry:true}})
        return json({error:String((e as Error)?.message||e)},500)
      }
    }

    // Re-send the completed PDF to one recipient (or everyone) — e.g. after a delivery failure.
    if(action==='esign_resend_completed'){
      const documentId=String(b.document_id||'')
      if(!documentId)return json({error:'document_id is required'},400)
      const {data:document}=await admin.from('romylabs_office_signing_documents').select('*').eq('id',documentId).maybeSingle()
      if(!document)return json({error:'Signing request not found'},404)
      if(!(await canManageOffice(document.product_key,document.external_office_id)))return json({error:'Not authorized'},403)
      if(document.status!=='signed')return json({error:'Envelope is not completed'},409)
      const rcpts=await listRecipients(admin,documentId)
      const target=b.recipient_id?rcpts.find(r=>r.id===String(b.recipient_id)):null
      if(b.recipient_id&&!target)return json({error:'Recipient not found'},404)
      const {data:row}=await admin.from('romylabs_office_documents').select('file_path').eq('source_envelope_id',documentId).eq('document_kind','signed_agreement').maybeSingle()
      const {data:obj,error:oe}=await admin.storage.from(ESIGN_BUCKET).download(String(row?.file_path||document.signed_path))
      if(oe||!obj)return json({error:'Could not load the completed document'},500)
      const results=await distributeCompletedCopies(admin,document,rcpts,new Uint8Array(await obj.arrayBuffer()),target?[String(target.email).toLowerCase()]:null)
      return json({ok:results.every(r=>r.ok),results})
    }

    if(action==='esign_geturl'){
      const path=String(b.file_path||'')
      if(!path)return json({error:'file_path is required'},400)
      const [sourceMatch,signedMatch,certMatch,firmMatch]=await Promise.all([
        admin.from('romylabs_office_signing_documents').select('product_key,external_office_id').eq('source_path',path).limit(1).maybeSingle(),
        admin.from('romylabs_office_signing_documents').select('product_key,external_office_id').eq('signed_path',path).limit(1).maybeSingle(),
        admin.from('romylabs_office_signing_documents').select('product_key,external_office_id').eq('certificate_path',path).limit(1).maybeSingle(),
        admin.from('romylabs_office_documents').select('product_key,external_office_id').eq('file_path',path).limit(1).maybeSingle()
      ])
      const owner=sourceMatch.data||signedMatch.data||certMatch.data||firmMatch.data
      if(!owner)return json({error:'Document is not available to this office e-sign tool'},403)
      if(!(await canManageOffice(owner.product_key,owner.external_office_id)))return json({error:'Not authorized'},403)
      const {data,error}=await admin.storage.from(ESIGN_BUCKET).createSignedUrl(path,300)
      if(error)return json({error:error.message},400)
      return json({url:data.signedUrl})
    }

    // Legacy office-agreement file actions retained for platform admin only.
    if(!isPlatformAdmin)return json({error:'Not authorized'},403)
    if(action==='upload'){
      const {tenant_id,file_name,file_base64,content_type,label}=b
      if(!tenant_id||!file_name||!file_base64)return json({error:'tenant_id, file_name, and file_base64 are required'},400)
      const bytes=Uint8Array.from(atob(file_base64),c=>c.charCodeAt(0))
      const path=`${tenant_id}/${Date.now()}-${safeFile(file_name)}`
      const {error:upErr}=await admin.storage.from(LEGACY_BUCKET).upload(path,bytes,{contentType:content_type||'application/octet-stream',upsert:false})
      if(upErr)return json({error:'Upload failed: '+upErr.message},400)
      const {data:rpcData,error:rpcErr}=await admin.rpc('add_office_agreement',{p_tenant_id:tenant_id,p_file_name:file_name,p_file_path:path,p_file_size:bytes.length,p_label:label||null,p_uploaded_by:user.email})
      if(rpcErr){await admin.storage.from(LEGACY_BUCKET).remove([path]);return json({error:rpcErr.message},400)}
      return json(rpcData)
    }
    if(action==='geturl'){
      const {file_path}=b
      if(!file_path)return json({error:'file_path is required'},400)
      const {data,error}=await admin.storage.from(LEGACY_BUCKET).createSignedUrl(file_path,300)
      if(error)return json({error:error.message},400)
      return json({url:data.signedUrl})
    }
    if(action==='delete'){
      const {agreement_id}=b
      if(!agreement_id)return json({error:'agreement_id is required'},400)
      const {data:rpcData,error:rpcErr}=await admin.rpc('delete_office_agreement',{p_id:agreement_id})
      if(rpcErr)return json({error:rpcErr.message},400)
      const path=(rpcData as any)?.file_path
      if(path)await admin.storage.from(LEGACY_BUCKET).remove([path])
      return json({ok:true})
    }
    return json({error:'Unknown action'},400)
  }catch(e){console.error('[office-agreement-file]',e);return json({error:String((e as Error)?.message||e)},500)}
})
