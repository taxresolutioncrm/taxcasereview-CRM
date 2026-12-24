const safe = (value: unknown) => String(value ?? '').replace(/[\r\n]+/g,' ').trim()

// Same mail path as the daily briefing: send-email rejects server-to-server calls.
// JMAP submission must return a real submission id; no Gmail or optimistic fallback.
export async function sendViaStalwartJmap(opts: { host:string, username:string, password:string, fromAddress?:string, replyTo?:string, fromName:string, to:string, subject:string, html?:string, text?:string }) {
  const base = `https://${opts.host.replace(/^https?:\/\//,'').replace(/\/$/,'')}`
  const auth = 'Basic ' + btoa(`${opts.username}:${opts.password}`)
  const sessionRes = await fetch(`${base}/.well-known/jmap`, { headers:{ Authorization:auth, Accept:'application/json' } })
  if (!sessionRes.ok) throw new Error(`Stalwart JMAP session failed (${sessionRes.status})`)
  const session = await sessionRes.json()
  const apiUrl = String(session?.apiUrl || '').replace('{accountId}','')
  const accountId = session?.primaryAccounts?.['urn:ietf:params:jmap:mail'] || Object.keys(session?.accounts || {})[0]
  if (!apiUrl || !accountId) throw new Error('Stalwart JMAP session missing mail account')

  const metaRes = await fetch(apiUrl, {
    method:'POST',
    headers:{ Authorization:auth, 'Content-Type':'application/json', Accept:'application/json' },
    body:JSON.stringify({
      using:['urn:ietf:params:jmap:core','urn:ietf:params:jmap:mail','urn:ietf:params:jmap:submission'],
      methodCalls:[
        ['Identity/get',{accountId},'i0'],
        ['Mailbox/get',{accountId,properties:['id','name','role']},'m0'],
      ],
    }),
  })
  if (!metaRes.ok) throw new Error(`Stalwart JMAP metadata failed (${metaRes.status})`)
  const meta = await metaRes.json()
  const identityList = meta?.methodResponses?.find((x:any)=>x?.[0]==='Identity/get')?.[1]?.list || []
  const mailboxes = meta?.methodResponses?.find((x:any)=>x?.[0]==='Mailbox/get')?.[1]?.list || []
  const fromAddress = safe(opts.fromAddress || opts.username).toLowerCase()
  const identity = identityList.find((x:any)=>String(x?.email||'').toLowerCase()===fromAddress)
  const drafts = mailboxes.find((x:any)=>String(x?.role||'').toLowerCase()==='drafts')
  const sentBox = mailboxes.find((x:any)=>String(x?.role||'').toLowerCase()==='sent')
  if (!identity?.id) throw new Error(`Stalwart does not authorize sender identity ${fromAddress}`)
  if (!drafts?.id || !sentBox?.id) throw new Error('Stalwart Drafts or Sent mailbox unavailable')

  const bodyPartId='body'
  const createEmail:any = {
    from:[{email:fromAddress,name:opts.fromName||undefined}],
    to:[{email:opts.to}],
    ...(opts.replyTo ? {replyTo:[{email:opts.replyTo}]} : {}),
    subject:opts.subject,
    mailboxIds:{[drafts.id]:true},
    keywords:{'$draft':true},
    bodyValues:{[bodyPartId]:{value:opts.html || opts.text || '',charset:'utf-8'}},
  }
  if (opts.html) createEmail.htmlBody=[{partId:bodyPartId,type:'text/html'}]
  else createEmail.textBody=[{partId:bodyPartId,type:'text/plain'}]

  const sendRes = await fetch(apiUrl, {
    method:'POST',
    headers:{ Authorization:auth, 'Content-Type':'application/json', Accept:'application/json' },
    body:JSON.stringify({
      using:['urn:ietf:params:jmap:core','urn:ietf:params:jmap:mail','urn:ietf:params:jmap:submission'],
      methodCalls:[
        ['Email/set',{accountId,create:{draft:createEmail}},'e0'],
        ['EmailSubmission/set',{
          accountId,
          create:{sendIt:{emailId:'#draft',identityId:identity.id}},
          onSuccessUpdateEmail:{
            '#sendIt':{
              [`mailboxIds/${drafts.id}`]:null,
              [`mailboxIds/${sentBox.id}`]:true,
              'keywords/$draft':null,
            },
          },
        },'s0'],
      ],
    }),
  })
  if (!sendRes.ok) throw new Error(`Stalwart JMAP send failed (${sendRes.status})`)
  const sent = await sendRes.json()
  const submission = sent?.methodResponses?.find((x:any)=>x?.[0]==='EmailSubmission/set')?.[1]
  const notCreated = submission?.notCreated?.sendIt
  if (notCreated) throw new Error(`Stalwart JMAP rejected send: ${notCreated.description || notCreated.type || 'unknown error'}`)
  if (!submission?.created?.sendIt?.id) throw new Error('Stalwart JMAP did not confirm message submission')
  return { submissionId:String(submission.created.sendIt.id), accountId:String(accountId) }
}

