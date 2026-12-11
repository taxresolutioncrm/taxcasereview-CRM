// Multi-recipient e-sign: pure logic used by office-agreement-file (kept in the function folder so every deploy path bundles it; unit-tested with Deno).
// No network, no database access in this file — everything here is deterministic given its inputs.
import { PDFDocument, StandardFonts, rgb } from 'npm:pdf-lib@1.17.1'

export type EsignField = {
  id: string; type: string; label?: string; page?: number; x?: number; y?: number; w?: number; h?: number
  required?: boolean; recipient_id?: string; recipient_key?: string; recipient_order?: number
}
export type StoredEntry = { type: string; text: string }
export type Submission = { fields: Record<string, StoredEntry>; signed_date: string }
export type Party = {
  recipient: { id: string; name?: string | null; email: string; role?: string; recipient_order?: number }
  fields: EsignField[]
  submission: Submission | null
  signatureMode?: 'type' | 'draw' | null
  signatureName?: string | null
  imageBytes?: Uint8Array | null
}

export const MAX_TEXT = 200

export function autoInitials(name: string) {
  return String(name || '').split(/\s+/).filter(Boolean).map(p => p[0]).join('').slice(0, 4).toUpperCase()
}
export function todayET(d = new Date()) {
  return d.toLocaleDateString('en-US', { timeZone: 'America/New_York' })
}

/** Fields that belong to one recipient. Legacy single-signer envelopes carry no recipient_id: all fields are the signer's. */
export function ownFields(doc: any, recipient: any, signerCount: number): EsignField[] {
  const fields: EsignField[] = Array.isArray(doc?.fields) ? doc.fields : []
  const rid = String(recipient?.id || '')
  return fields.filter(f => f?.recipient_id ? String(f.recipient_id) === rid : signerCount <= 1)
}
export function foreignFields(doc: any, recipient: any, signerCount: number): EsignField[] {
  const mine = new Set(ownFields(doc, recipient, signerCount).map(f => String(f.id)))
  return (Array.isArray(doc?.fields) ? doc.fields : []).filter((f: EsignField) => !mine.has(String(f.id)))
}

/** Ids a client tried to fill that are NOT its own — a recipient must never be able to complete someone else's field. */
export function foreignFieldIdsInValues(values: Record<string, unknown>, doc: any, recipient: any, signerCount: number): string[] {
  const mine = new Set(ownFields(doc, recipient, signerCount).map(f => String(f.id)))
  const all = new Set((Array.isArray(doc?.fields) ? doc.fields : []).map((f: EsignField) => String(f.id)))
  return Object.keys(values || {}).filter(id => all.has(id) && !mine.has(id))
}

/** Same required-field rule as the single-signer flow, applied to the recipient's own fields only. */
export function validateOwnFields(fields: EsignField[], values: Record<string, unknown>): string | null {
  for (const f of fields) {
    const value = String(values?.[f.id] ?? '').trim()
    if (f.required !== false && !value && !['date', 'signature', 'name', 'initials'].includes(f.type)) {
      return `Complete required field: ${f.label || f.type}`
    }
  }
  return null
}

/** Freeze exactly what this recipient signed, at the moment they signed (their own date, their own text). */
export function buildSubmission(fields: EsignField[], values: Record<string, unknown>, signatureName: string, recipient: { name?: string | null }, now = new Date()): Submission {
  const out: Record<string, StoredEntry> = {}
  const date = todayET(now)
  for (const f of fields) {
    let text = String(values?.[f.id] ?? '').trim()
    if (f.type === 'signature') text = signatureName
    else if (f.type === 'initials') text = text || autoInitials(signatureName)
    else if (f.type === 'date') text = date
    else if (f.type === 'name') text = text || String(recipient?.name || signatureName)
    out[f.id] = { type: f.type, text: text.slice(0, MAX_TEXT) }
  }
  return { fields: out, signed_date: date }
}

function rectOf(f: EsignField, pageW: number, pageH: number) {
  const x = Math.max(0, Math.min(1, Number(f.x || 0))) * pageW
  const boxW = Math.max(.03, Math.min(1, Number(f.w || .22))) * pageW
  const boxH = Math.max(.02, Math.min(1, Number(f.h || .055))) * pageH
  const top = Math.max(0, Math.min(1, Number(f.y || 0))) * pageH
  const y = Math.max(3, pageH - top - boxH + Math.min(3, boxH * .1))
  return { x, y, boxW, boxH }
}

/** Render ONE final PDF from the original source plus every recipient's frozen submission. */
export async function renderFinalPdf(sourceBytes: Uint8Array, parties: Party[]): Promise<{ bytes: Uint8Array; drawn: number }> {
  const pdf = await PDFDocument.load(sourceBytes)
  const regular = await pdf.embedFont(StandardFonts.Helvetica)
  const oblique = await pdf.embedFont(StandardFonts.HelveticaOblique)
  const pages = pdf.getPages()
  let drawn = 0
  for (const party of parties) {
    if (!party.submission) throw new Error('Cannot render: recipient ' + party.recipient.email + ' has no submission')
    const image = party.signatureMode === 'draw' && party.imageBytes ? await pdf.embedPng(party.imageBytes) : null
    for (const f of party.fields) {   // ONLY this recipient's own fields — isolation by construction
      const entry = party.submission.fields[f.id]
      if (!entry) continue
      const page = pages[Math.max(0, Math.min(pages.length - 1, Number(f.page || 1) - 1))]
      if (!page) continue
      const { width, height } = page.getSize()
      const { x, y, boxW, boxH } = rectOf(f, width, height)
      if (f.type === 'signature' && image) {
        const scale = Math.min((boxW - 6) / image.width, (boxH - 4) / image.height)
        const drawW = Math.max(8, image.width * scale), drawH = Math.max(6, image.height * scale)
        page.drawImage(image, { x: x + 3, y: y + Math.max(0, (boxH - drawH) / 2), width: drawW, height: drawH })
        drawn++
        continue
      }
      const size = Math.max(8, Math.min(f.type === 'signature' ? 18 : 12, boxH * .55))
      page.drawText(String(entry.text || '').slice(0, MAX_TEXT), {
        x: x + 3, y: y + Math.max(0, (boxH - size) / 2), size,
        font: f.type === 'signature' ? oblique : regular, color: rgb(.05, .12, .22), maxWidth: Math.max(10, boxW - 6),
      })
      drawn++
    }
  }
  return { bytes: new Uint8Array(await pdf.save()), drawn }
}

/**
 * Compact completion stamp on the last page. It is only drawn where it cannot cover a signing field
 * (customer-facing contracts must never have a signature obscured); otherwise the PDF is returned untouched.
 */
export async function stampCompletionMulti(pdfBytes: Uint8Array, allFields: EsignField[], signerNames: string[], completedAt: string, envelopeId: string): Promise<{ bytes: Uint8Array; placed: boolean }> {
  const pdf = await PDFDocument.load(pdfBytes)
  const pages = pdf.getPages()
  if (!pages.length) return { bytes: pdfBytes, placed: false }
  const lastIndex = pages.length - 1
  const page = pages[lastIndex]
  const { width, height } = page.getSize()
  const names = signerNames.slice(0, 6)
  const lines = 3 + names.length
  const boxW = Math.min(214, width - 24), boxH = 16 + lines * 9
  const m = 12, pad = 40   // keep-out margin around every field on this page
  const candidates = [
    { x: width - boxW - m, y: m }, { x: m, y: m },
    { x: width - boxW - m, y: height - boxH - m }, { x: m, y: height - boxH - m },
  ]
  const keepOut = allFields.filter(f => Number(f.page || 1) - 1 === lastIndex).map(f => {
    const r = rectOf(f, width, height); return { x1: r.x - pad, y1: r.y - pad, x2: r.x + r.boxW + pad, y2: r.y + r.boxH + pad }
  })
  const spot = candidates.find(c => !keepOut.some(k => c.x < k.x2 && c.x + boxW > k.x1 && c.y < k.y2 && c.y + boxH > k.y1))
  if (!spot) return { bytes: pdfBytes, placed: false }
  const regular = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  page.drawRectangle({ x: spot.x, y: spot.y, width: boxW, height: boxH, borderWidth: .6, borderColor: rgb(.55, .60, .68), color: rgb(.97, .98, .99), opacity: .94 })
  let cy = spot.y + boxH - 12
  page.drawText('E-SIGNATURE COMPLETION', { x: spot.x + 8, y: cy, size: 7.5, font: bold, color: rgb(.08, .12, .18) }); cy -= 10
  for (const n of names) { page.drawText(('Signed: ' + n).slice(0, 44), { x: spot.x + 8, y: cy, size: 6.8, font: regular, color: rgb(.10, .15, .22) }); cy -= 9 }
  page.drawText('Completed: ' + completedAt, { x: spot.x + 8, y: cy, size: 6.2, font: regular, color: rgb(.18, .22, .30) }); cy -= 9
  page.drawText(('Envelope: ' + envelopeId).slice(0, 52), { x: spot.x + 8, y: cy, size: 5.6, font: regular, color: rgb(.25, .30, .38) })
  return { bytes: new Uint8Array(await pdf.save()), placed: true }
}

export type CertRow = { name: string; email: string; role: string; status: string; method?: string | null; completedAt?: string | null; ip?: string | null; userAgent?: string | null }

/** Certificate of Completion listing every participant. Paginates so any recipient count fits. */
export async function buildCertificateMulti(info: { envelopeId: string; title: string; office: string; routing: string; completedAt: string; sourceSha: string; signedSha: string }, rows: CertRow[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  let page = pdf.addPage([612, 792]); let cy = 744
  const ensure = (need: number) => { if (cy - need < 54) { page = pdf.addPage([612, 792]); cy = 744 } }
  const line = (text: string, b = false, size = 10, indent = 0) => {
    ensure(size + 9)
    page.drawText(text, { x: 54 + indent, y: cy, size, font: b ? bold : font, color: rgb(.08, .12, .18), maxWidth: 504 - indent }); cy -= size + 9
  }
  line('Certificate of Completion', true, 18); cy -= 6
  line('Envelope ID: ' + info.envelopeId, true)
  line('Document: ' + info.title)
  line('Office: ' + info.office)
  line('Routing: ' + (info.routing === 'sequential' ? 'Sequential (in order)' : 'Simultaneous'))
  line('Completed At: ' + info.completedAt)
  cy -= 6
  line('Participants', true, 12)
  rows.forEach((r, i) => {
    ensure(80)
    line(`${i + 1}. ${r.name || r.email}  (${r.role === 'cc' ? 'Copy recipient' : 'Signer'})`, true, 10)
    line('Email: ' + r.email, false, 9, 14)
    if (r.role !== 'cc') {
      line('Status: ' + r.status + (r.completedAt ? '  ·  ' + r.completedAt : ''), false, 9, 14)
      line('Signature method: ' + (r.method === 'draw' ? 'Drawn signature' : 'Typed signature') + '  ·  IP: ' + String(r.ip || 'Unavailable'), false, 9, 14)
      line('User agent: ' + String(r.userAgent || 'Unavailable').slice(0, 100), false, 8, 14)
    }
  })
  cy -= 6
  line('Source SHA-256', true); line(info.sourceSha, false, 8)
  line('Signed PDF SHA-256', true); line(info.signedSha, false, 8)
  cy -= 6
  line('Electronic Records & Signature Consent: Accepted by every signer', true)
  line('This certificate records each signing event and the document integrity hashes.', false, 9)
  return new Uint8Array(await pdf.save())
}
