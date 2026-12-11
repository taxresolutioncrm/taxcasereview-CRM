// Fake Stalwart (JMAP) server: records every message that would have been delivered, with attachment bytes.
export type Sent = { to: string; subject: string; html: string; attachments: { name: string; bytes: Uint8Array }[] }
export const outbox: Sent[] = []
export const failFor = new Set<string>()      // recipient addresses whose submission is rejected
const blobs = new Map<string, Uint8Array>(); let n = 0, sub = 0
export function installMail() {
  const real = globalThis.fetch
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(typeof input === 'string' ? input : input.url)
    if (!url.startsWith('https://mail.test.local')) return real(input, init)
    const J = (o: any, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } })
    if (url.endsWith('/.well-known/jmap')) return J({ apiUrl: 'https://mail.test.local/jmap', uploadUrl: 'https://mail.test.local/upload/{accountId}/', primaryAccounts: { 'urn:ietf:params:jmap:mail': 'acc1' }, accounts: { acc1: {} } })
    if (url.includes('/upload/')) { const id = 'blob-' + (++n); blobs.set(id, new Uint8Array(await new Response(init.body).arrayBuffer())); return J({ blobId: id }) }
    const body = JSON.parse(init.body); const calls = body.methodCalls
    if (calls[0][0] === 'Identity/get') return J({ methodResponses: [['Identity/get', { list: [{ id: 'id1', email: 'contracts@romylabs.com' }] }, 'i0'], ['Mailbox/get', { list: [{ id: 'mb-d', role: 'drafts' }, { id: 'mb-s', role: 'sent' }] }, 'm0']] })
    const d = calls[0][1].create.draft; const to = d.to[0].email
    if (failFor.has(to.toLowerCase())) return J({ methodResponses: [['Email/set', {}, 'e0'], ['EmailSubmission/set', { notCreated: { sendIt: { type: 'forbidden' } } }, 's0']] })
    outbox.push({ to, subject: d.subject, html: d.bodyValues.body.value, attachments: (d.attachments || []).map((a: any) => ({ name: a.name, bytes: blobs.get(a.blobId)! })) })
    return J({ methodResponses: [['Email/set', { created: { draft: { id: 'em' } } }, 'e0'], ['EmailSubmission/set', { created: { sendIt: { id: 'sub-' + (++sub) } } }, 's0']] })
  }) as any
}
