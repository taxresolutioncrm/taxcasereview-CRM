import React,{useEffect,useMemo,useRef,useState} from 'react'
import EnvelopeDetails from './EnvelopeDetails'
import {createRestoreRelayAgreementPdf} from '../../lib/restoreRelayAgreementPdf'
import {normalizeStripePaymentLink,restoreRelaySigningAndPaymentEmail,RESTORE_RELAY_MONTHLY_CENTS,RESTORE_RELAY_MONTHS} from '../../lib/restoreRelayPaymentProtocol'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjsLib.GlobalWorkerOptions.workerSrc=pdfWorker

const BRAND={
  taxres_crm:{name:'TaxRes CRM',email:'romy@taxrescrm.net'},camvella:{name:'Camvella',email:'romy@camvella.com'},
  arcvena:{name:'Arcvena',email:'info@arcvena.com'},bocasync:{name:'BocaSync',email:'support@bocasync.com'},
  groundivo:{name:'Groundivo',email:'romy@groundivo.com'},oculivo:{name:'Oculivo',email:'romy@oculivo.com'},
  restore_relay:{name:'RestoreRelay',email:'romy@restorerelay.com'},
  romylabs:{name:'RomyLabs',email:'info@romylabs.com'},
}
const STATUS={draft:'#64748b',sent:'#6366f1',viewed:'#0ea5e9',signed:'#10b981',declined:'#ef4444',expired:'#f59e0b',void:'#475569'}
const FIELD_META={
  signature:{label:'Signature',w:.28,h:.055},initials:{label:'Initials',w:.13,h:.05},date:{label:'Date Signed',w:.18,h:.045},
  name:{label:'Full Name',w:.24,h:.045},title:{label:'Title',w:.2,h:.045},text:{label:'Text',w:.24,h:.045},
}
const RCOLORS=['#6366f1','#f59e0b','#10b981','#ec4899','#0ea5e9','#a855f7','#ef4444','#14b8a6','#84cc16','#f97316']
const RSTATUS={pending:'#64748b',sent:'#6366f1',viewed:'#0ea5e9',completed:'#10b981',declined:'#ef4444',skipped:'#475569'}
const EMAIL_RE=/^[^\s@]+@[^\s@]+\.[^\s@]+$/
const dt=v=>v?new Date(v).toLocaleString('en-US',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'}):'—'
const clean=v=>String(v||'document.pdf').replace(/[^a-zA-Z0-9._-]/g,'_')

export default function UniversalOfficeESign({supabase,productKey,externalOfficeId,firmName,contactName='',contactEmail='',contactPhone=''}){
  const brand=BRAND[productKey]||BRAND.romylabs
  const [docs,setDocs]=useState([])
  const [firmDocs,setFirmDocs]=useState([])
  const [file,setFile]=useState(null)
  const [contractSetup,setContractSetup]=useState({business:firmName||'',additionalTerms:''})
  const [isRestoreRelayAgreement,setIsRestoreRelayAgreement]=useState(false)
  const [pdf,setPdf]=useState(null)
  const [page,setPage]=useState(1)
  const [size,setSize]=useState({w:0,h:0})
  const [tool,setTool]=useState('signature')
  const [fields,setFields]=useState([])
  const [title,setTitle]=useState('')
  const [signer,setSigner]=useState({name:contactName||'',email:contactEmail||'',phone:contactPhone||''})
  const [working,setWorking]=useState(false)
  const [loading,setLoading]=useState(true)
  const [msg,setMsg]=useState('')
  const [error,setError]=useState('')
  const [detailDoc,setDetailDoc]=useState(null)
  // Multi-recipient: the existing "signer" inputs are always recipient #1 (key r0). Anything added here makes the envelope multi-recipient.
  const [extraRecipients,setExtraRecipients]=useState([])
  const [routing,setRouting]=useState('simultaneous')
  const [activeKey,setActiveKey]=useState('r0')
  const [envRecipients,setEnvRecipients]=useState({})
  const canvasRef=useRef(null)
  const firmDocInputRef=useRef(null)

  async function load(){
    if(!productKey||!externalOfficeId)return
    setLoading(true);setError('')
    const [{data:esignData,error:esignError},{data:firmData,error:firmError}]=await Promise.all([
      supabase.rpc('admin_romylabs_office_signing_documents',{p_product_key:productKey,p_external_office_id:String(externalOfficeId)}),
      supabase.rpc('admin_romylabs_office_documents',{p_product_key:productKey,p_external_office_id:String(externalOfficeId)}),
    ])
    if(esignError){setError(esignError.message);setDocs([])}else setDocs(Array.isArray(esignData)?esignData:[])
    // Per-recipient status for multi-recipient envelopes (no tokens or submissions are returned).
    const rcp=await supabase.rpc('admin_romylabs_office_esign_recipients',{p_product_key:productKey,p_external_office_id:String(externalOfficeId)})
    const grouped={}
    if(!rcp.error&&Array.isArray(rcp.data))for(const r of rcp.data){(grouped[r.envelope_id]=grouped[r.envelope_id]||[]).push(r)}
    setEnvRecipients(grouped)
    if(firmError){setError(v=>v||firmError.message);setFirmDocs([])}else setFirmDocs(Array.isArray(firmData)?firmData:[])
    setLoading(false)
  }
  useEffect(()=>{load()},[productKey,externalOfficeId])

  useEffect(()=>{
    let cancelled=false
    async function render(){
      if(!pdf||!canvasRef.current)return
      const p=await pdf.getPage(page)
      const viewport=p.getViewport({scale:1.25})
      const canvas=canvasRef.current
      const ctx=canvas.getContext('2d')
      canvas.width=viewport.width;canvas.height=viewport.height
      canvas.style.width=`${viewport.width}px`;canvas.style.height=`${viewport.height}px`
      if(!cancelled){setSize({w:viewport.width,h:viewport.height});await p.render({canvasContext:ctx,viewport}).promise}
    }
    render().catch(e=>setError(e.message||String(e)))
    return()=>{cancelled=true}
  },[pdf,page])

  async function chooseFile(e){
    const f=e.target.files?.[0]
    if(!f)return
    setError('');setMsg('')
    if(f.type!=='application/pdf'&&!f.name.toLowerCase().endsWith('.pdf')){setError('Upload a PDF contract. Word files should be saved/exported as PDF before sending.');return}
    if(f.size>25*1024*1024){setError('PDF must be 25 MB or smaller.');return}
    try{
      const bytes=new Uint8Array(await f.arrayBuffer())
      const doc=await pdfjsLib.getDocument({data:bytes}).promise
      setFile(f);setPdf(doc);setPage(1);setFields([]);setIsRestoreRelayAgreement(false);setTitle(f.name.replace(/\.pdf$/i,''))
    }catch(err){setError('Could not open this PDF: '+(err.message||String(err)))}
  }

  async function useRestoreRelayTemplate(){
    if(working)return
    setWorking(true);setError('');setMsg('')
    try{
      const customer=contractSetup.business.trim()
      if(!customer)throw Error('Enter the customer legal business name before creating the agreement.')
      const result=await createRestoreRelayAgreementPdf({customer,monthlyPrice:(RESTORE_RELAY_MONTHLY_CENTS/100).toFixed(2),months:RESTORE_RELAY_MONTHS,additionalTerms:contractSetup.additionalTerms})
      const uploaded=new File([result.bytes],result.fileName,{type:'application/pdf'})
      const document=await pdfjsLib.getDocument({data:new Uint8Array(result.bytes)}).promise
      // The final page includes both parties' signature lines; required customer signature
      // is positioned over the Customer signature line for visual review prior to sending.
      const signaturePage=result.signaturePage
      setFile(uploaded);setPdf(document);setPage(signaturePage)
      setTitle(`Restore Relay Professional Plan — ${customer} — ${RESTORE_RELAY_MONTHS} Month Agreement`)
      setIsRestoreRelayAgreement(true)
      setFields([{id:crypto.randomUUID(),type:'signature',label:'Customer Signature',page:signaturePage,x:.12,y:Math.max(.05,Math.min(.91,result.signatureTop)),w:.36,h:.055,required:true}])
      setMsg('Agreement generated. Review the PDF and adjust the signature field before sending.')
    }catch(e){setError(String(e?.message||e))}
    finally{setWorking(false)}
  }

  const allRecipients=[{key:'r0',name:signer.name,email:signer.email,role:'signer'},...extraRecipients]
  const isMulti=extraRecipients.length>0
  const colorOf=key=>RCOLORS[Math.max(0,allRecipients.findIndex(r=>r.key===key))%RCOLORS.length]
  const nameOf=key=>{const r=allRecipients.find(x=>x.key===key);return r?(r.name||r.email||'Recipient'):'Recipient'}
  function addRecipient(){
    const key='r'+Date.now().toString(36)+Math.random().toString(36).slice(2,5)
    setExtraRecipients(v=>v.length>=9?v:[...v,{key,name:'',email:'',role:'signer'}])
  }
  function updateRecipient(key,patch){setExtraRecipients(v=>v.map(r=>r.key===key?{...r,...patch}:r))}
  function removeRecipient(key){
    const owned=fields.filter(f=>f.recipient_key===key).length
    if(owned&&!window.confirm(`Remove this recipient and their ${owned} field${owned===1?'':'s'}?`))return
    setFields(all=>all.filter(f=>f.recipient_key!==key))
    setExtraRecipients(v=>v.filter(r=>r.key!==key))
    setActiveKey(k=>k===key?'r0':k)
  }
  function addField(e){
    if(!pdf||!size.w||!size.h)return
    const rect=e.currentTarget.getBoundingClientRect()
    const meta=FIELD_META[tool]
    const x=Math.max(0,Math.min(.98-meta.w,(e.clientX-rect.left)/rect.width-meta.w/2))
    const y=Math.max(0,Math.min(.98-meta.h,(e.clientY-rect.top)/rect.height-meta.h/2))
    setFields(v=>[...v,{id:crypto.randomUUID(),type:tool,label:meta.label,page,x,y,w:meta.w,h:meta.h,required:true,recipient_key:allRecipients.some(r=>r.key===activeKey&&r.role==='signer')?activeKey:'r0'}])
  }

  // Shared editor for all RomyLabs offices. Move fields or drag their
  // bottom-right resize handles; persist exact normalized size in envelope.
  function adjustField(e,f,action='move'){
    if(e.pointerType==='mouse'&&e.button!==0)return
    e.preventDefault();e.stopPropagation()
    const layer=e.currentTarget.closest('[data-pdf-field-layer]')
    const rect=layer?.getBoundingClientRect()
    if(!rect?.width||!rect?.height)return
    const sx=e.clientX,sy=e.clientY
    const initial={x:f.x,y:f.y,w:f.w,h:f.h}
    const clamp=(value,min,max)=>Math.max(min,Math.min(max,value))
    const onMove=ev=>{
      if(ev.pointerId!==e.pointerId)return
      const dx=(ev.clientX-sx)/rect.width
      const dy=(ev.clientY-sy)/rect.height
      setFields(all=>all.map(field=>{
        if(field.id!==f.id)return field
        if(action==='resize')return {...field,
          w:clamp(initial.w+dx,.045,1-initial.x),
          h:clamp(initial.h+dy,.018,1-initial.y)}
        return {...field,
          x:clamp(initial.x+dx,0,1-initial.w),
          y:clamp(initial.y+dy,0,1-initial.h)}
      }))
    }
    const finish=()=>{
      window.removeEventListener('pointermove',onMove)
      window.removeEventListener('pointerup',finish)
      window.removeEventListener('pointercancel',finish)
    }
    window.addEventListener('pointermove',onMove)
    window.addEventListener('pointerup',finish)
    window.addEventListener('pointercancel',finish)
  }

  async function sendMail(url,recipient,titleText,eventName='sent',paymentUrl='',customerName=''){
    const html=paymentUrl ? restoreRelaySigningAndPaymentEmail({signUrl:url,paymentUrl,recipientName:recipient.name,customerName:customerName||firmName,title:titleText}) : `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#172033"><h2>${brand.name} — Signature Requested</h2><p>Hi ${recipient.name||'there'},</p><p><strong>${firmName}</strong> has a document ready for your review and electronic signature.</p><div style="background:#f5f7fb;border-radius:10px;padding:14px 16px;margin:18px 0"><strong>${titleText}</strong></div><p><a href="${url}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:12px 18px;border-radius:8px;font-weight:700">Review & Sign Document</a></p><p style="font-size:12px;color:#64748b">This secure signing link expires in 14 days.</p><p>Best Regards,<br><strong>${brand.name}</strong><br>RomyLabs</p></div>`
    const {data,error:e}=await supabase.functions.invoke('send-email',{body:{kind:'office_esign_request',product_key:productKey,external_office_id:String(externalOfficeId),to:recipient.email,subject:paymentUrl?`Restore Relay Agreement + $399 Payment — ${customerName||firmName}`:`Signature Requested: ${titleText}`,html,tenant_id:'a0000000-0000-0000-0000-000000000001',from_name:brand.name,esign_event:eventName}})
    const serverError=e?.context&&typeof e.context.clone==='function'
      ?await e.context.clone().json().catch(()=>null):null
    if(e||!data?.success)throw new Error(data?.error||serverError?.error||e?.message||'Email send failed')
    if(data?.esign_state_sync?.ok===false)throw new Error('Email accepted but envelope status did not update. Do not resend: '+String(data.esign_state_sync.error||'status sync failed'))

  }

  async function sendDocument(){
    if(!file){setError('Choose a PDF contract first.');return}
    if(!signer.email){setError('Signer email is required.');return}
    if(!title.trim()){setError('Document title is required.');return}
    if(!fields.some(f=>f.type==='signature')){setError('Place at least one Signature field on the document.');return}
    const needsRestoreRelayLink=productKey==='restore_relay' && isRestoreRelayAgreement
    if(isMulti){
      if(needsRestoreRelayLink){setError('The Restore Relay subscription agreement (with its Stripe payment link) supports exactly one recipient. Remove the extra recipients to send it.');return}
      return sendMultiRecipientDocument()
    }
    if(!window.confirm(needsRestoreRelayLink
      ? `Send ONE email to ${signer.email} with the six-month $399/month Restore Relay agreement and a single Stripe subscription checkout? First installment at checkout, five subsequent monthly installments, cancellation after period six.`
      : `Send “${title}” to ${signer.email} for signature?`))return
    setWorking(true);setError('');setMsg('')
    let path=''
    let createdRequest=false
    let confirmedStripeLink=''
    try{
      if(needsRestoreRelayLink){
        // Server verifies the live recurring price and returns the one reusable
        // single-customer link. Never trust a pasted one-time payment URL or
        // a user checkbox as proof of a bounded subscription.
        const {data:linkResult,error:linkError}=await supabase.functions.invoke('romylabs-stripe-checkout',{
          body:{action:'restore_relay_six_month_link',office_name:contractSetup.business.trim()||firmName,office_ref:String(externalOfficeId)}
        })
        // Supabase FunctionsHttpError otherwise hides the JSON cause behind
        // "Edge Function returned a non-2xx status code".
        const checkoutFailure=linkError?.context && typeof linkError.context.clone==='function'
          ? await linkError.context.clone().json().catch(()=>null) : null
        if(linkError||!linkResult?.ok||linkResult?.monthly_amount_cents!==39900||
           linkResult?.number_of_payments!==6)
          throw new Error(linkResult?.error||checkoutFailure?.error||linkError?.message||'Verified six-payment Stripe link is unavailable. No email was sent.')
        confirmedStripeLink=normalizeStripePaymentLink(linkResult.link_url)
      }
      path=`${productKey}/${externalOfficeId}/${Date.now()}-${clean(file.name)}`
      const up=await supabase.storage.from('romylabs-esign').upload(path,file,{contentType:'application/pdf',upsert:false})
      if(up.error)throw up.error
      const {data,error:e}=await supabase.rpc('admin_romylabs_create_office_signing_document',{
        p_product_key:productKey,p_external_office_id:String(externalOfficeId),p_firm_name:firmName,p_title:title.trim(),
        p_source_filename:file.name,p_source_path:path,p_signer_name:signer.name||null,p_signer_email:signer.email,p_fields:fields.map(({recipient_key,...rest})=>rest),p_expires_days:14,
      })
      if(e||!data?.ok)throw new Error(e?.message||data?.error||'Could not create signing request')
      createdRequest=true
      if(confirmedStripeLink){
        // Persist the checkout link on the specific office e-sign envelope so
        // resending the signing link does not silently omit the payment CTA.
        const saved=await supabase.rpc('admin_romylabs_set_restore_relay_signing_payment_link',{
          p_document_id:data.id,p_payment_url:confirmedStripeLink
        })
        if(saved.error||saved.data!==true)throw new Error(saved.error?.message||'Could not save Stripe payment link on the agreement. No email was sent.')
      }
      const signUrl=`${window.location.origin}${data.sign_url}`
      await sendMail(signUrl,signer,title.trim(),'sent',confirmedStripeLink,contractSetup.business.trim()||firmName)
      setMsg(confirmedStripeLink ? `One email sent to ${signer.email} with BOTH signing and the verified six-payment Stripe subscription link ✓` : `Sent “${title}” to ${signer.email} for signature ✓`)
      setFile(null);setPdf(null);setFields([]);setTitle('');setPage(1);setIsRestoreRelayAgreement(false)
      await load()
    }catch(e){
      if(path&&!createdRequest){ try{ await supabase.storage.from('romylabs-esign').remove([path]) }catch(_){} }
      setError(e.message||String(e))
    }
    setWorking(false)
  }

  async function sendMultiRecipientDocument(){
    const people=allRecipients.map(r=>({key:r.key,name:String(r.name||'').trim(),email:String(r.email||'').trim().toLowerCase(),role:r.role}))
    const signers=people.filter(r=>r.role==='signer')
    if(signers.length<1){setError('At least one recipient must be a signer.');return}
    for(const r of people){
      if(!EMAIL_RE.test(r.email)){setError(`Enter a valid email for ${r.name||'every recipient'}.`);return}
      if(r.role==='signer'&&!r.name){setError(`Enter a name for ${r.email}.`);return}
    }
    if(new Set(people.map(r=>r.email)).size!==people.length){setError('Every recipient needs a unique email address.');return}
    for(const r of signers){
      if(!fields.some(f=>f.recipient_key===r.key&&f.type==='signature')){setError(`Place a Signature field for ${r.name}. Select them under “Place fields for”, then click the document.`);return}
    }
    if(fields.some(f=>!people.some(r=>r.key===f.recipient_key&&r.role==='signer'))){setError('Every field must be assigned to a signer.');return}
    const sequential=routing==='sequential'&&signers.length>1
    const mailNow=sequential?signers.slice(0,1):signers
    if(!window.confirm(`Send “${title}” to ${signers.length} signer${signers.length===1?'':'s'}${people.length>signers.length?` (+${people.length-signers.length} copy recipient${people.length-signers.length===1?'':'s'})`:''}?\n\n`+
      (sequential?`Signing order: ${signers.map((r,i)=>`${i+1}. ${r.name}`).join('  →  ')}. Each signer is emailed when it is their turn.`:'All signers are emailed now and can sign in any order.')))return
    setWorking(true);setError('');setMsg('')
    let path='',created=null
    try{
      path=`${productKey}/${externalOfficeId}/${Date.now()}-${clean(file.name)}`
      const up=await supabase.storage.from('romylabs-esign').upload(path,file,{contentType:'application/pdf',upsert:false})
      if(up.error)throw up.error
      const {data,error:e}=await supabase.rpc('admin_romylabs_create_office_signing_envelope',{
        p_product_key:productKey,p_external_office_id:String(externalOfficeId),p_firm_name:firmName,p_title:title.trim(),
        p_source_filename:file.name,p_source_path:path,p_recipients:people,p_fields:fields,p_routing_mode:sequential?'sequential':'simultaneous',p_expires_days:14,
      })
      if(e||!data?.ok)throw new Error(e?.message||data?.error||'Could not create signing request')
      created=data
      const failures=[]
      for(const target of mailNow){
        const rcp=data.recipients.find(r=>r.key===target.key)
        try{await sendMail(`${window.location.origin}${rcp.sign_url}`,{name:rcp.name,email:rcp.email},title.trim(),'sent')}
        catch(mailError){
          failures.push(`${rcp.name} <${rcp.email}>: ${mailError.message||mailError}`)
          await supabase.rpc('admin_romylabs_esign_recipient_mark_failed',{p_recipient_id:rcp.id,p_error:String(mailError.message||mailError).slice(0,240)})
        }
      }
      if(failures.length)setError('Envelope created, but some emails failed — use the per-recipient Send button on the dashboard to retry:\n'+failures.join('\n'))
      else setMsg(`Sent “${title}” to ${mailNow.length} signer${mailNow.length===1?'':'s'} for signature ✓${sequential?' Remaining signers are emailed in order.':''}`)
      setFile(null);setPdf(null);setFields([]);setTitle('');setPage(1);setIsRestoreRelayAgreement(false);setExtraRecipients([]);setActiveKey('r0');setRouting('simultaneous')
      await load()
    }catch(err){
      if(path&&!created){ try{ await supabase.storage.from('romylabs-esign').remove([path]) }catch(_){} }
      setError(err.message||String(err))
    }
    setWorking(false)
  }

  // Per-recipient send / resend / reminder: rotates only THAT recipient's link; everyone else's link and signature are untouched.
  async function resendRecipient(row,rcp,kind){
    const verb=kind==='reminder'?'Send a reminder':rcp.status==='pending'?'Send the signing request':'Resend a fresh signing link'
    if(!window.confirm(`${verb} to ${rcp.name||rcp.email} <${rcp.email}>?`))return
    setWorking(true);setError('');setMsg('')
    try{
      const {data,error:e}=await supabase.rpc('admin_romylabs_refresh_recipient_signing_link',{p_document_id:row.id,p_recipient_id:rcp.id,p_expires_days:14})
      if(e||!data?.ok)throw new Error(e?.message||data?.error||'Could not prepare signing link')
      const eventName=kind==='reminder'?'reminder':rcp.status==='pending'?'sent':'resent'
      try{await sendMail(`${window.location.origin}${data.sign_url}`,{name:rcp.name,email:rcp.email},row.title,eventName)}
      catch(mailError){
        await supabase.rpc('admin_romylabs_esign_recipient_mark_failed',{p_recipient_id:rcp.id,p_error:String(mailError.message||mailError).slice(0,240)})
        throw mailError
      }
      setMsg(`Sent to ${rcp.name||rcp.email} ✓`);await load()
    }catch(err){setError(err.message||String(err))}
    setWorking(false)
  }
  async function resendCompletedCopy(row,rcp){
    if(!window.confirm(`Email the completed PDF to ${rcp?`${rcp.name||rcp.email} <${rcp.email}>`:'every recipient'}?`))return
    setWorking(true);setError('');setMsg('')
    const {data,error:e}=await supabase.functions.invoke('office-agreement-file',{body:{action:'esign_resend_completed',document_id:row.id,recipient_id:rcp?.id||null}})
    setWorking(false)
    if(e||!data?.ok)setError(e?.message||data?.error||(data?.results||[]).filter(r=>!r.ok).map(r=>`${r.to}: ${r.error}`).join('\n')||'Could not resend the completed document')
    else{setMsg('Completed document sent ✓');await load()}
  }
  async function retryFinalize(row){
    if(!window.confirm('Every signer has signed but the final document was not finished. Finish it now?'))return
    setWorking(true);setError('');setMsg('')
    const {data,error:e}=await supabase.functions.invoke('office-agreement-file',{body:{action:'esign_retry_finalize',document_id:row.id}})
    setWorking(false)
    if(e||!data?.ok)setError(e?.message||data?.error||'Could not finish the envelope');else{setMsg('Envelope finished and distributed ✓');await load()}
  }

  async function openFile(row,kind='source'){
    const filePath=kind==='signed'?row.signed_path:kind==='certificate'?row.certificate_path:row.source_path
    if(!filePath)return
    const {data,error:e}=await supabase.functions.invoke('office-agreement-file',{body:{action:'esign_geturl',file_path:filePath}})
    if(e||!data?.url){setError(e?.message||data?.error||'Could not open document');return}
    window.open(data.url,'_blank','noopener,noreferrer')
  }


  async function openFirmDocument(row){
    if(!row?.file_path)return
    const {data,error:e}=await supabase.functions.invoke('office-agreement-file',{body:{action:'esign_geturl',file_path:row.file_path}})
    if(e||!data?.url){setError(e?.message||data?.error||'Could not open document');return}
    window.open(data.url,'_blank','noopener,noreferrer')
  }

  async function uploadFirmDocument(e){
    const f=e.target.files?.[0]
    e.target.value=''
    if(!f)return
    if(f.type!=='application/pdf'&&!f.name.toLowerCase().endsWith('.pdf')){setError('Firm documents must be PDF files.');return}
    if(f.size>25*1024*1024){setError('PDF must be 25 MB or smaller.');return}
    setWorking(true);setError('');setMsg('')
    const path=`${productKey}/${externalOfficeId}/firm-documents/${Date.now()}-${clean(f.name)}`
    try{
      const up=await supabase.storage.from('romylabs-esign').upload(path,f,{contentType:'application/pdf',upsert:false})
      if(up.error)throw up.error
      const {error:dbError}=await supabase.from('romylabs_office_documents').insert({
        product_key:productKey,
        external_office_id:String(externalOfficeId),
        firm_name:firmName,
        name:f.name,
        file_path:path,
        file_size:f.size,
        mime_type:'application/pdf',
        document_kind:'manual',
        uploaded_by:'platform-admin',
      })
      if(dbError){
        try{await supabase.storage.from('romylabs-esign').remove([path])}catch(_){}
        throw dbError
      }
      setMsg('Firm document uploaded ✓')
      await load()
    }catch(err){setError(err.message||String(err))}
    setWorking(false)
  }

  async function deleteFirmDocument(row){
    if(!window.confirm(`Remove “${row.name}” from this office?`))return
    setWorking(true);setError('');setMsg('')
    try{
      const {error:storageError}=await supabase.storage.from('romylabs-esign').remove([row.file_path])
      if(storageError)throw storageError
      const {error:dbError}=await supabase.from('romylabs_office_documents').delete().eq('id',row.id)
      if(dbError)throw dbError
      setMsg('Firm document removed')
      await load()
    }catch(err){setError(err.message||String(err))}
    setWorking(false)
  }

  async function resend(row){
    if(!window.confirm(`${row.status==='pending'?'Send the existing prepared signing request':'Resend a fresh signing link'} to ${row.signer_email}?`))return
    setWorking(true);setError('');setMsg('')
    try{
      const {data,error:e}=await supabase.rpc('admin_romylabs_refresh_office_signing_link',{p_document_id:row.id,p_expires_days:14})
      if(e||!data?.ok)throw new Error(e?.message||data?.error||'Could not refresh signing link')
      const storedStripeLink=String(row.envelope_settings?.restore_relay_first_installment_stripe_link||'')
      if(storedStripeLink)normalizeStripePaymentLink(storedStripeLink)
      await sendMail(`${window.location.origin}${data.sign_url}`,{name:row.signer_name,email:row.signer_email},row.title,'resent',storedStripeLink,row.firm_name)
      setMsg('Signing link sent and recorded ✓');await load()
    }catch(e){setError(e.message||String(e))}
    setWorking(false)
  }

  async function voidDoc(row){
    const reason=window.prompt('Reason for voiding this signing request?');if(reason===null)return
    setWorking(true);setError('');setMsg('')
    const {data,error:e}=await supabase.functions.invoke('office-agreement-file',{body:{action:'esign_void',document_id:row.id,reason:reason||null}})
    setWorking(false)
    if(e||!data?.ok)setError(e?.message||data?.error||'Void failed');else{setMsg('Signing request voided and recipient notified ✓');await load()}
  }

  const currentFields=useMemo(()=>fields.filter(f=>f.page===page),[fields,page])
  return <div style={{display:'grid',gap:16}}>
    <section style={{background:'rgba(255,255,255,.025)',border:'1px solid rgba(99,102,241,.18)',borderRadius:12,padding:18}}>
      <div style={{display:'flex',justifyContent:'space-between',gap:14,alignItems:'center',marginBottom:14}}>
        <div><div style={{fontSize:16,fontWeight:900,color:'#fff'}}>Documents & E-Sign</div><div style={{fontSize:11,color:'#64748b',marginTop:3}}>Upload a contract, place signature fields, and send it like DocuSign.</div></div>
        <label style={{padding:'9px 12px',borderRadius:8,background:'#6366f1',color:'#fff',fontWeight:900,fontSize:11,cursor:'pointer'}}>+ Upload Contract<input type="file" accept="application/pdf,.pdf" onChange={chooseFile} style={{display:'none'}}/></label>
      </div>

      {productKey==='restore_relay'&&<div style={{padding:13,marginBottom:15,borderRadius:10,background:'rgba(16,185,129,.055)',border:'1px solid rgba(16,185,129,.24)'}}>
        <div style={{fontSize:12,fontWeight:900,color:'#a7f3d0',marginBottom:5}}>Restore Relay · Subscription Agreement Template</div>
        <div style={{fontSize:10,color:'#94a3b8',marginBottom:12}}>Generate the six-month $399 contract here, then email BOTH the secure signing link and the Stripe first-payment link in one message. No separate PDF upload required.</div>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(145px,1fr))',gap:9,marginBottom:10}}>
          <label style={{fontSize:9,color:'#94a3b8',fontWeight:800}}>Customer legal business name<input value={contractSetup.business} onChange={e=>setContractSetup(s=>({...s,business:e.target.value}))} style={inputStyle}/></label>
          <label style={{fontSize:9,color:'#94a3b8',fontWeight:800}}>Monthly price (USD)<input value="$399.00" readOnly aria-readonly="true" style={inputStyle}/></label>
          <label style={{fontSize:9,color:'#94a3b8',fontWeight:800}}>Months<input value="6" readOnly aria-readonly="true" style={inputStyle}/></label>
        </div>
        <div style={{padding:'11px 12px',border:'1px solid rgba(16,185,129,.35)',background:'rgba(16,185,129,.06)',borderRadius:8,color:'#cbd5e1',fontSize:11,lineHeight:1.6,marginBottom:10}}>
          Stripe payment checkout is generated and verified automatically when you send this agreement:
          <strong> $399/month for six periods, first installment at checkout, five monthly renewals, and automatic cancellation after the sixth period.</strong>
          No separate one-time link or payment confirmation checkbox is required.
        </div>
        <label style={{fontSize:9,color:'#94a3b8',fontWeight:800}}>Additional terms (optional, reviewed before sending)<textarea rows={2} value={contractSetup.additionalTerms} onChange={e=>setContractSetup(s=>({...s,additionalTerms:e.target.value}))} style={{...inputStyle,resize:'vertical'}}/></label>
        <div style={{display:'flex',alignItems:'center',gap:12,marginTop:11,flexWrap:'wrap'}}>
          <button type="button" disabled={working} onClick={useRestoreRelayTemplate} style={{padding:'9px 12px',borderRadius:8,border:'none',background:'#059669',color:'#fff',fontWeight:900,cursor:'pointer'}}>Generate Agreement for E-Sign</button>
          <span style={{fontSize:10,color:'#94a3b8'}}>Total: $2,394.00 · No automatic renewal</span>
        </div>
      </div>}

      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(190px,1fr))',gap:8,marginBottom:12}}>
        <label style={{fontSize:9,color:'#64748b',fontWeight:800,textTransform:'uppercase'}}>Document title<input value={title} onChange={e=>setTitle(e.target.value)} placeholder="Service Agreement" style={inputStyle}/></label>
        <label style={{fontSize:9,color:'#64748b',fontWeight:800,textTransform:'uppercase'}}>Signer name<input value={signer.name} onChange={e=>setSigner(s=>({...s,name:e.target.value}))} style={inputStyle}/></label>
        <label style={{fontSize:9,color:'#64748b',fontWeight:800,textTransform:'uppercase'}}>Signer email<input type="email" value={signer.email} onChange={e=>setSigner(s=>({...s,email:e.target.value}))} style={inputStyle}/></label>
      </div>

      <div style={{marginBottom:12,padding:11,borderRadius:9,border:'1px solid rgba(99,102,241,.14)',background:'rgba(15,23,42,.35)'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:10,flexWrap:'wrap'}}>
          <div style={{fontSize:10,fontWeight:900,color:'#94a3b8',textTransform:'uppercase'}}>Recipients {isMulti?`· ${allRecipients.length}`:'· 1 (add more for multi-party signing)'}</div>
          <div style={{display:'flex',gap:8,alignItems:'center'}}>
            {allRecipients.filter(r=>r.role==='signer').length>1&&<label style={{fontSize:9,color:'#94a3b8',fontWeight:800}}>Signing order <select value={routing} onChange={e=>setRouting(e.target.value)} style={{...inputStyle,width:'auto',display:'inline-block',marginTop:0}}><option value="simultaneous">All at once (any order)</option><option value="sequential">One after another (in list order)</option></select></label>}
            <button type="button" onClick={addRecipient} style={smallBtn}>+ Add recipient</button>
          </div>
        </div>
        {isMulti&&<div style={{display:'grid',gap:7,marginTop:9}}>
          <div style={{display:'flex',alignItems:'center',gap:7,fontSize:10,color:'#cbd5e1'}}><span style={{width:10,height:10,borderRadius:3,background:colorOf('r0')}}/> <strong>1.</strong> {signer.name||'Signer name'} · {signer.email||'signer email'} <em style={{color:'#64748b'}}>(signer — edit above)</em></div>
          {extraRecipients.map((r,i)=><div key={r.key} style={{display:'grid',gridTemplateColumns:'14px 24px minmax(110px,1fr) minmax(150px,1.3fr) 110px 28px',gap:7,alignItems:'center'}}>
            <span style={{width:10,height:10,borderRadius:3,background:colorOf(r.key)}}/>
            <span style={{fontSize:10,fontWeight:900,color:'#cbd5e1'}}>{i+2}.</span>
            <input aria-label="Recipient name" placeholder="Full name" value={r.name} onChange={e=>updateRecipient(r.key,{name:e.target.value})} style={{...inputStyle,marginTop:0}}/>
            <input aria-label="Recipient email" type="email" placeholder="email@example.com" value={r.email} onChange={e=>updateRecipient(r.key,{email:e.target.value})} style={{...inputStyle,marginTop:0}}/>
            <select aria-label="Recipient role" value={r.role} onChange={e=>{updateRecipient(r.key,{role:e.target.value});if(e.target.value==='cc')setFields(all=>all.filter(f=>f.recipient_key!==r.key))}} style={{...inputStyle,marginTop:0}}><option value="signer">Signer</option><option value="cc">Gets copy only</option></select>
            <button type="button" aria-label="Remove recipient" onClick={()=>removeRecipient(r.key)} style={{width:26,height:26,borderRadius:13,border:'none',background:'#ef4444',color:'#fff',fontWeight:900,cursor:'pointer'}}>×</button>
          </div>)}
        </div>}
      </div>

      {pdf&&<div style={{display:'grid',gridTemplateColumns:'160px minmax(0,1fr)',gap:14,alignItems:'start'}}>
        <div style={{display:'grid',gap:7}}>
          {isMulti&&<><div style={{fontSize:10,fontWeight:900,color:'#94a3b8',textTransform:'uppercase'}}>Place fields for</div>
          {allRecipients.filter(r=>r.role==='signer').map(r=><button key={r.key} type="button" onClick={()=>setActiveKey(r.key)} style={{padding:'7px 9px',textAlign:'left',borderRadius:7,border:`2px solid ${activeKey===r.key?colorOf(r.key):'transparent'}`,background:colorOf(r.key)+'26',color:'#e2e8f0',fontSize:10,fontWeight:800,cursor:'pointer',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{r.name||r.email||'New signer'} <span style={{color:'#94a3b8',fontWeight:600}}>({fields.filter(f=>f.recipient_key===r.key).length})</span></button>)}</>}
          <div style={{fontSize:10,fontWeight:900,color:'#94a3b8',textTransform:'uppercase'}}>Place fields</div>
          {Object.entries(FIELD_META).map(([k,m])=><button key={k} onClick={()=>setTool(k)} style={{padding:'8px 9px',textAlign:'left',borderRadius:7,border:`1px solid ${tool===k?'#6366f1':'rgba(99,102,241,.16)'}`,background:tool===k?'rgba(99,102,241,.18)':'rgba(255,255,255,.025)',color:tool===k?'#c7d2fe':'#94a3b8',fontSize:10,fontWeight:800,cursor:'pointer'}}>{m.label}</button>)}
          <div style={{fontSize:9,color:'#64748b',lineHeight:1.45}}>Choose a field, then click the PDF to place it. Drag the box to move it; drag the bottom-right corner to resize width and height. Use × to remove it.</div>
          <button disabled={working} onClick={sendDocument} style={{marginTop:5,padding:'10px 12px',borderRadius:8,border:'none',background:'#10b981',color:'#052e16',fontWeight:900,fontSize:11,cursor:'pointer'}}>Send for Signature</button>
        </div>
        <div style={{minWidth:0}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:7,fontSize:10,color:'#94a3b8'}}><span>{file?.name}</span><span><button disabled={page<=1} onClick={()=>setPage(p=>p-1)} style={navBtn}>←</button> Page {page} of {pdf.numPages} <button disabled={page>=pdf.numPages} onClick={()=>setPage(p=>p+1)} style={navBtn}>→</button></span></div>
          <div style={{maxWidth:'100%',overflow:'auto',borderRadius:8,border:'1px solid rgba(148,163,184,.2)',background:'#fff'}}>
            <div data-pdf-field-layer onClick={addField} style={{position:'relative',display:'inline-block',width:size.w||'auto',height:size.h||'auto',cursor:'crosshair'}}>
              <canvas ref={canvasRef} style={{display:'block',maxWidth:'none'}}/>
              {currentFields.map(f=><div key={f.id}
                onPointerDown={e=>adjustField(e,f,'move')}
                onClick={e=>e.stopPropagation()}
                style={{position:'absolute',left:`${f.x*100}%`,top:`${f.y*100}%`,width:`${f.w*100}%`,height:`${f.h*100}%`,
                  boxSizing:'border-box',border:`2px solid ${isMulti?colorOf(f.recipient_key):'#6366f1'}`,background:isMulti?colorOf(f.recipient_key)+'33':'rgba(99,102,241,.16)',borderRadius:5,
                  color:'#1e1b4b',fontSize:10,fontWeight:900,display:'flex',alignItems:'center',justifyContent:'center',
                  cursor:'move',touchAction:'none',userSelect:'none'}}>
                <span style={{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',pointerEvents:'none',padding:'0 8px'}}>{FIELD_META[f.type]?.label||f.type}{isMulti?` · ${nameOf(f.recipient_key)}`:''}</span>
                <button type="button" aria-label="Remove field" onPointerDown={e=>e.stopPropagation()}
                  onClick={e=>{e.stopPropagation();setFields(all=>all.filter(x=>x.id!==f.id))}}
                  style={{position:'absolute',right:-7,top:-8,width:17,height:17,borderRadius:9,border:'none',background:'#ef4444',color:'#fff',fontSize:10,fontWeight:900,cursor:'pointer',padding:0}}>×</button>
                <div role="button" tabIndex={0} aria-label="Resize field" title="Drag corner to resize this field"
                  onPointerDown={e=>adjustField(e,f,'resize')} onClick={e=>e.stopPropagation()}
                  onKeyDown={e=>{
                    const dx=e.key==='ArrowRight'?.01:e.key==='ArrowLeft'?-.01:0
                    const dy=e.key==='ArrowDown'?.01:e.key==='ArrowUp'?-.01:0
                    if(!dx&&!dy)return
                    e.preventDefault();e.stopPropagation()
                    setFields(all=>all.map(field=>field.id===f.id?{...field,
                      w:Math.max(.045,Math.min(1-field.x,field.w+dx)),
                      h:Math.max(.018,Math.min(1-field.y,field.h+dy))}:field))
                  }}
                  style={{position:'absolute',right:-4,bottom:-4,width:15,height:15,background:'#4f46e5',border:'2px solid #fff',
                    borderRadius:3,cursor:'nwse-resize',touchAction:'none',boxSizing:'border-box'}}/>
              </div>)}
            </div>
          </div>
        </div>
      </div>}
      {!pdf&&<div style={{padding:'24px 18px',border:'1px dashed rgba(99,102,241,.22)',borderRadius:10,textAlign:'center',color:'#64748b',fontSize:11}}>Upload a PDF contract to start placing signature fields.</div>}
      {msg&&<div style={{fontSize:10,color:'#10b981',marginTop:10}}>{msg}</div>}{error&&<div style={{fontSize:10,color:'#f87171',marginTop:10,lineHeight:1.5}}>{error}</div>}
    </section>

    <section style={{background:'rgba(255,255,255,.025)',border:'1px solid rgba(99,102,241,.18)',borderRadius:12,padding:18}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,marginBottom:14,flexWrap:'wrap'}}>
        <div>
          <div style={{fontSize:15,fontWeight:900,color:'#fff'}}>Envelope Dashboard</div>
          <div style={{fontSize:10,color:'#64748b',marginTop:3}}>Track every contract from sent through completion without opening another screen.</div>
        </div>
        <div style={{display:'flex',gap:7,flexWrap:'wrap'}}>
          <Stat label="Total" value={docs.length}/>
          <Stat label="Waiting" value={docs.filter(d=>['sent','viewed'].includes(d.status)).length}/>
          <Stat label="Signed" value={docs.filter(d=>d.status==='signed').length}/>
          <Stat label="Declined" value={docs.filter(d=>d.status==='declined').length}/>
        </div>
      </div>

      {loading?<div style={{fontSize:11,color:'#64748b'}}>Loading envelopes…</div>:docs.length===0?<div style={{fontSize:11,color:'#64748b'}}>No documents have been sent for signature yet.</div>:docs.map(row=>{
        const c=STATUS[row.status]||'#64748b'
        const signedAt=row.signed_at||row.completed_at
        const method=row.envelope_settings?.signature_method==='draw'?'Draw':'Type'
        const daysLeft=row.expires_at?Math.max(0,Math.ceil((new Date(row.expires_at)-Date.now())/86400000)):null
        const rcps=envRecipients[row.id]||[]
        const rowSigners=rcps.filter(r=>r.role==='signer')
        const multiRow=rowSigners.length>1
        const doneCount=rowSigners.filter(r=>r.status==='completed').length
        const stages=[
          ['Sent',!!row.sent_at,dt(row.sent_at)],
          ['Viewed',!!row.opened_at,dt(row.opened_at)],
          ['Signed',!!signedAt,dt(signedAt)],
        ]
        return <div key={row.id} style={{padding:15,borderRadius:10,border:'1px solid rgba(99,102,241,.16)',background:'rgba(15,23,42,.52)',marginBottom:10}}>
          <div style={{display:'flex',justifyContent:'space-between',gap:14,alignItems:'start',flexWrap:'wrap'}}>
            <div style={{minWidth:240,flex:'1 1 360px'}}>
              <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
                <span style={{fontSize:9,fontWeight:900,color:c,textTransform:'uppercase',padding:'4px 7px',borderRadius:999,border:'1px solid '+c+'55',background:c+'14'}}>{row.status}</span>
                <strong style={{fontSize:12,color:'#f8fafc'}}>{row.title}</strong>
              </div>
              <div style={{fontSize:9,color:'#64748b',marginTop:5}}>Envelope ID · {row.id}</div>
            </div>
            <div style={{display:'flex',gap:6,flexWrap:'wrap',justifyContent:'flex-end'}}>
              <button onClick={()=>openFile(row,'source')} style={smallBtn}>Original</button>
              {row.signed_path&&<button onClick={()=>openFile(row,'signed')} style={{...smallBtn,color:'#34d399',borderColor:'rgba(16,185,129,.28)',background:'rgba(16,185,129,.08)'}}>Signed PDF</button>}
              <button onClick={()=>setDetailDoc(row)} style={{...smallBtn,color:'#e2e8f0'}}>Full Audit</button>
            </div>
          </div>

          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(170px,1fr))',gap:7,marginTop:12}}>
            <Info label="From" value={brand.email}/>
            <Info label={multiRow?'Recipients':'Recipient'} value={multiRow?`${rowSigners.length} signers · ${doneCount} signed${rcps.length>rowSigners.length?` · ${rcps.length-rowSigners.length} copy`:''}`:(row.signer_name?row.signer_name+' · ':'')+(row.signer_email||'')}/>
            <Info label="Signature" value={method}/>
            <Info label="Expires" value={row.expires_at?dt(row.expires_at)+(daysLeft!==null?' · '+daysLeft+'d left':''):'—'}/>
          </div>

          {multiRow&&<div style={{display:'grid',gap:6,marginTop:10}}>
            {rcps.map(r=>{
              const rc=RSTATUS[r.status]||'#64748b'
              const open=!['signed','void','declined','expired'].includes(row.status)
              const outOfTurn=row.routing_mode==='sequential'&&rowSigners.some(x=>x.recipient_order<r.recipient_order&&x.status!=='completed')
              const canAct=open&&r.role==='signer'&&!outOfTurn&&!['completed','declined','skipped'].includes(r.status)
              return <div key={r.id} style={{display:'flex',justifyContent:'space-between',gap:10,alignItems:'center',flexWrap:'wrap',padding:'8px 10px',borderRadius:8,border:'1px solid '+rc+'33',background:rc+'0f'}}>
                <div style={{minWidth:200,flex:'1 1 260px'}}>
                  <div style={{display:'flex',gap:7,alignItems:'center',flexWrap:'wrap'}}>
                    <span style={{fontSize:9,fontWeight:900,color:'#94a3b8'}}>{r.role==='signer'?(row.routing_mode==='sequential'?`#${r.recipient_order}`:'Signer'):'Copy'}</span>
                    <strong style={{fontSize:11,color:'#f1f5f9'}}>{r.name||r.email}</strong>
                    <span style={{fontSize:8,fontWeight:900,color:rc,textTransform:'uppercase',padding:'2px 6px',borderRadius:999,border:'1px solid '+rc+'55'}}>{r.role==='cc'?'copy only':r.status==='pending'&&row.routing_mode==='sequential'?'waiting for turn':r.status}</span>
                  </div>
                  <div style={{fontSize:9,color:'#64748b',marginTop:3}}>{r.email} · Sent {dt(r.sent_at)} · Viewed {dt(r.opened_at)}{r.completed_at?` · Signed ${dt(r.completed_at)}`:''}{r.reminder_count?` · ${r.reminder_count} reminder${r.reminder_count===1?'':'s'}`:''}</div>
                  {r.delivery_error&&<div style={{fontSize:9,color:'#f87171',marginTop:3}}>Delivery problem: {r.delivery_error}</div>}
                  {r.decline_reason&&<div style={{fontSize:9,color:'#f87171',marginTop:3}}>Declined: {r.decline_reason}</div>}
                </div>
                <div style={{display:'flex',gap:6}}>
                  {canAct&&<button disabled={working} onClick={()=>resendRecipient(row,r,'resend')} style={smallBtn}>{r.status==='pending'?'Send':'Resend'}</button>}
                  {canAct&&['sent','viewed'].includes(r.status)&&<button disabled={working} onClick={()=>resendRecipient(row,r,'reminder')} style={smallBtn}>Remind</button>}
                  {row.status==='signed'&&<button disabled={working} onClick={()=>resendCompletedCopy(row,r)} style={smallBtn}>Resend signed copy</button>}
                </div>
              </div>
            })}
            {['sent','viewed'].includes(row.status)&&doneCount===rowSigners.length&&<div style={{display:'flex',justifyContent:'space-between',gap:8,alignItems:'center',padding:'8px 10px',borderRadius:8,border:'1px solid rgba(245,158,11,.3)',background:'rgba(245,158,11,.07)',fontSize:10,color:'#fcd34d'}}>All signers have signed but the final document has not been completed.<button disabled={working} onClick={()=>retryFinalize(row)} style={smallBtn}>Finish envelope</button></div>}
          </div>}

          <div style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:6,marginTop:10}}>
            {stages.map(([label,ok,time],i)=><div key={label} style={{position:'relative',padding:'9px 10px',borderRadius:8,border:'1px solid '+(ok?'rgba(16,185,129,.22)':'rgba(100,116,139,.14)'),background:ok?'rgba(16,185,129,.08)':'rgba(100,116,139,.06)'}}>
              <div style={{fontSize:9,fontWeight:900,color:ok?'#34d399':'#64748b'}}>{ok?'✓ ':''}{label}</div>
              <div style={{fontSize:8,color:'#64748b',marginTop:3}}>{time}</div>
              {i<2&&<div style={{position:'absolute',right:-6,top:'50%',width:6,height:1,background:'rgba(99,102,241,.25)'}}/>}
            </div>)}
          </div>

          <div style={{display:'flex',justifyContent:'space-between',gap:10,alignItems:'center',flexWrap:'wrap',marginTop:10,paddingTop:9,borderTop:'1px solid rgba(148,163,184,.08)'}}>
            <div style={{display:'flex',gap:12,flexWrap:'wrap',fontSize:9,color:'#64748b'}}>
              <span>Reminders: <strong style={{color:'#cbd5e1'}}>{row.reminder_enabled?'On':'Off'}</strong></span>
              <span>Last reminder: <strong style={{color:'#cbd5e1'}}>{dt(row.last_reminder_at)}</strong></span>
              {row.decline_reason&&<span style={{color:'#f87171'}}>Declined: {row.decline_reason}</span>}
            </div>
            {!['signed','void','declined'].includes(row.status)&&<div style={{display:'flex',gap:6}}>
              {!multiRow&&<button disabled={working} onClick={()=>resend(row)} style={smallBtn}>{row.status==='pending'?'Send Now':'Resend'}</button>}
              <button disabled={working} onClick={()=>voidDoc(row)} style={{...smallBtn,color:'#f87171',borderColor:'rgba(239,68,68,.25)',background:'rgba(239,68,68,.06)'}}>Void</button>
            </div>}
          </div>
        </div>
      })}
    </section>
    <section style={{marginTop:24}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,marginBottom:12,flexWrap:'wrap'}}>
        <div style={{fontSize:12,fontWeight:900,color:'#64748b',textTransform:'uppercase',letterSpacing:'.08em'}}>Firm Documents</div>
        <button disabled={working} onClick={()=>firmDocInputRef.current?.click()} style={{padding:'9px 14px',borderRadius:9,border:'none',background:'#7c3aed',color:'#fff',fontSize:11,fontWeight:900,cursor:'pointer'}}>📎 Upload Document</button>
        <input ref={firmDocInputRef} type="file" accept="application/pdf,.pdf" onChange={uploadFirmDocument} style={{display:'none'}}/>
      </div>
      <div style={{background:'rgba(255,255,255,.025)',border:'1px solid rgba(99,102,241,.18)',borderRadius:12,padding:16}}>
        {firmDocs.length===0
          ? <div style={{padding:'28px 12px',textAlign:'center',color:'#475569',fontSize:11}}>No documents uploaded yet. Completed signed documents will appear here automatically.</div>
          : <div style={{display:'grid',gap:8}}>
              {firmDocs.map(row=><div key={row.id} style={{display:'flex',justifyContent:'space-between',gap:12,alignItems:'center',padding:'10px 11px',borderRadius:8,border:'1px solid rgba(99,102,241,.12)',background:'rgba(15,23,42,.45)'}}>
                <div style={{minWidth:0}}>
                  <div style={{fontSize:11,fontWeight:900,color:'#e2e8f0',wordBreak:'break-word'}}>{row.name}</div>
                  <div style={{fontSize:9,color:'#64748b',marginTop:3}}>{row.document_kind==='signed_agreement'?'Signed Agreement':'Firm Document'}{row.file_size?` · ${Math.max(1,Math.round(Number(row.file_size)/1024))} KB`:''}{row.created_at?` · ${dt(row.created_at)}`:''}</div>
                </div>
                <div style={{display:'flex',gap:6,flexShrink:0}}>
                  <button onClick={()=>openFirmDocument(row)} style={smallBtn}>Open</button>
                  {row.document_kind==='manual'&&<button disabled={working} onClick={()=>deleteFirmDocument(row)} style={{...smallBtn,color:'#f87171',borderColor:'rgba(239,68,68,.25)',background:'rgba(239,68,68,.06)'}}>Remove</button>}
                </div>
              </div>)}
            </div>}
      </div>
    </section>
    {detailDoc&&<EnvelopeDetails supabase={supabase} row={detailDoc} brand={brand} onClose={()=>setDetailDoc(null)} onOpenFile={openFile}/>} 
  </div>
}

function Stat({label,value}){return <div style={{minWidth:64,padding:'7px 9px',borderRadius:8,border:'1px solid rgba(99,102,241,.16)',background:'rgba(99,102,241,.06)'}}><div style={{fontSize:8,fontWeight:900,color:'#64748b',textTransform:'uppercase'}}>{label}</div><div style={{fontSize:14,fontWeight:900,color:'#fff',marginTop:2}}>{value}</div></div>}
function Info({label,value}){return <div style={{padding:'8px 9px',borderRadius:8,border:'1px solid rgba(148,163,184,.09)',background:'rgba(255,255,255,.02)'}}><div style={{fontSize:8,fontWeight:900,color:'#64748b',textTransform:'uppercase'}}>{label}</div><div style={{fontSize:9,color:'#e2e8f0',marginTop:3,wordBreak:'break-word'}}>{value||'—'}</div></div>}

const inputStyle={display:'block',width:'100%',boxSizing:'border-box',marginTop:5,padding:'8px 9px',borderRadius:7,border:'1px solid rgba(99,102,241,.2)',background:'rgba(255,255,255,.035)',color:'#e2e8f0',fontSize:12}
const smallBtn={fontSize:9,padding:'5px 8px',borderRadius:6,border:'1px solid rgba(99,102,241,.25)',background:'rgba(99,102,241,.08)',color:'#a5b4fc',cursor:'pointer'}
const navBtn={fontSize:10,padding:'2px 6px',borderRadius:5,border:'1px solid rgba(99,102,241,.2)',background:'rgba(99,102,241,.06)',color:'#94a3b8',cursor:'pointer'}
