// Deno tests for the pure multi-recipient PDF logic (real pdf-lib, real pdfjs text extraction).
//   deno test -A tests/esign-multi-recipient/pdf.test.ts
import nodeAssert from 'node:assert/strict'
const assert = (c: unknown, m?: string) => nodeAssert.ok(c, m)
const assertEquals = (a: unknown, b: unknown, m?: string) => nodeAssert.deepStrictEqual(a, b, m)
const assertNotEquals = (a: unknown, b: unknown, m?: string) => nodeAssert.notDeepStrictEqual(a, b, m)
import { PDFDocument, StandardFonts } from 'npm:pdf-lib@1.17.1'
import * as pdfjs from 'npm:pdfjs-dist@4.10.38/legacy/build/pdf.mjs'
import { deflateSync } from 'node:zlib'
import {
  buildCertificateMulti, buildSubmission, foreignFieldIdsInValues, ownFields, renderFinalPdf, stampCompletionMulti,
  validateOwnFields, type EsignField, type Party,
} from '../../supabase/functions/office-agreement-file/esign-multi.ts'

const R = [
  { id: 'r-carter', name: 'Christopher Carter', email: 'carter147@hotmail.com' },
  { id: 'r-allen', name: 'Mr. L. Allen', email: 'lallen@allentaxaccounting.com' },
  { id: 'r-romy', name: 'Romy Cruz', email: 'romy@romylabs.com' },
]
// seven-page agreement; signature + date blocks on page 7 (the Pinnacle contract shape)
const f = (id: string, rid: string, type: string, y: number, x = .1, w = .3): EsignField => ({ id, type, label: type, page: 7, x, y, w, h: .045, required: true, recipient_id: rid })
const FIELDS: EsignField[] = [
  f('c-sig', 'r-carter', 'signature', .50), f('c-date', 'r-carter', 'date', .50, .55, .2),
  f('a-sig', 'r-allen', 'signature', .62), f('a-date', 'r-allen', 'date', .62, .55, .2), f('a-init', 'r-allen', 'initials', .62, .8, .1),
  f('m-sig', 'r-romy', 'signature', .74), f('m-date', 'r-romy', 'date', .74, .55, .2), f('m-title', 'r-romy', 'title', .74, .8, .15),
]
const doc = { id: 'env-1', fields: FIELDS }

async function sevenPageAgreement() {
  const d = await PDFDocument.create(); const font = await d.embedFont(StandardFonts.Helvetica)
  for (let i = 1; i <= 7; i++) d.addPage([612, 792]).drawText(`PINNACLE SERVICE AGREEMENT — PAGE ${i} OF 7`, { x: 72, y: 720, size: 12, font })
  return new Uint8Array(await d.save())
}
function png(w = 40, h = 16): Uint8Array {   // tiny valid RGBA PNG: a dark bar (stands in for a drawn signature)
  const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (b: Uint8Array) => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0 }
  const chunk = (t: string, d: Uint8Array) => { const o = new Uint8Array(12 + d.length), v = new DataView(o.buffer); v.setUint32(0, d.length); o.set(new TextEncoder().encode(t), 4); o.set(d, 8); v.setUint32(8 + d.length, crc(o.subarray(4, 8 + d.length))); return o }
  const ihdr = new Uint8Array(13), iv = new DataView(ihdr.buffer); iv.setUint32(0, w); iv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 6
  const raw = new Uint8Array((w * 4 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * (w * 4 + 1) + 1 + x * 4; raw.set([10, 20, 120, 255], i) }
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', new Uint8Array(deflateSync(raw))), chunk('IEND', new Uint8Array())]
  return Uint8Array.from(parts.flatMap(p => [...p]))
}
async function textItems(bytes: Uint8Array, pageNo: number) {
  const d = await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: true }).promise
  const p = await d.getPage(pageNo); const tc = await p.getTextContent()
  return tc.items.map((i: any) => ({ str: i.str as string, x: i.transform[4] as number, y: i.transform[5] as number }))
}
const party = (r: typeof R[number], values: Record<string, string>, sigName: string, mode: 'type' | 'draw' = 'type', imageBytes: Uint8Array | null = null): Party => {
  const own = ownFields(doc, r, 3)
  return { recipient: { ...r, role: 'signer' }, fields: own, submission: buildSubmission(own, values, sigName, r, new Date('2026-12-11T15:00:00Z')), signatureMode: mode, signatureName: sigName, imageBytes }
}

Deno.test('ownFields: each recipient owns only their own fields; legacy single-signer owns everything', () => {
  assertEquals(ownFields(doc, R[0], 3).map(x => x.id), ['c-sig', 'c-date'])
  assertEquals(ownFields(doc, R[1], 3).map(x => x.id), ['a-sig', 'a-date', 'a-init'])
  assertEquals(ownFields(doc, R[2], 3).map(x => x.id), ['m-sig', 'm-date', 'm-title'])
  const legacy = { fields: [{ id: 'x', type: 'signature' }, { id: 'y', type: 'date' }] }
  assertEquals(ownFields(legacy, { id: 'solo' }, 1).map(x => x.id), ['x', 'y'])
})

Deno.test('isolation: values targeting another recipient\'s field are detected', () => {
  assertEquals(foreignFieldIdsInValues({ 'c-sig': 'x', 'a-sig': 'FORGED', 'm-title': 'CEO' }, doc, R[0], 3).sort(), ['a-sig', 'm-title'])
  assertEquals(foreignFieldIdsInValues({ 'c-sig': 'x', unknown: 'ignored-not-a-field' }, doc, R[0], 3), [])
})

Deno.test('validateOwnFields: only the recipient\'s own required fields are enforced', () => {
  assertEquals(validateOwnFields(ownFields(doc, R[0], 3), {}), null, 'Carter has only signature+date (auto) — nothing else required')
  assertEquals(validateOwnFields(ownFields(doc, R[2], 3), {}), 'Complete required field: title', 'Romy must fill his own title field')
  assertEquals(validateOwnFields(ownFields(doc, R[2], 3), { 'm-title': 'Owner' }), null)
})

Deno.test('buildSubmission freezes the recipient\'s own text/date at signing time; ignores foreign values', () => {
  const s = buildSubmission(ownFields(doc, R[1], 3), { 'a-init': '', 'c-sig': 'FORGED' }, 'L Allen', R[1], new Date('2026-12-11T15:00:00Z'))
  assertEquals(Object.keys(s.fields).sort(), ['a-date', 'a-init', 'a-sig'])
  assertEquals(s.fields['a-sig'].text, 'L Allen'); assertEquals(s.fields['a-init'].text, 'LA'); assertEquals(s.fields['a-date'].text, '12/11/2026')
})

Deno.test('renderFinalPdf: ONE 7-page PDF with all three signers on page 7, correct positions, other pages untouched', async () => {
  const source = await sevenPageAgreement()
  const parties = [party(R[0], {}, 'Christopher Carter'), party(R[1], {}, 'L. Allen'), party(R[2], { 'm-title': 'Owner' }, 'Romy Cruz')]
  const { bytes, drawn } = await renderFinalPdf(source, parties)
  assertEquals(drawn, 8)
  assertEquals((await PDFDocument.load(bytes)).getPageCount(), 7)
  const p7 = await textItems(bytes, 7)
  const at = (s: string) => p7.find(i => i.str.includes(s))!
  assert(at('Christopher Carter') && at('L. Allen') && at('Romy Cruz'), 'all three signatures present on page 7')
  // y descends the page: Carter(.50) above Allen(.62) above Romy(.74)
  assert(at('Christopher Carter').y > at('L. Allen').y && at('L. Allen').y > at('Romy Cruz').y)
  assertEquals(p7.filter(i => i.str === '12/11/2026').length, 3, 'three dates, one per recipient')
  assert(p7.some(i => i.str === 'LA') && p7.some(i => i.str === 'Owner'))
  for (const n of [1, 2, 3, 4, 5, 6]) assertEquals((await textItems(bytes, n)).map(i => i.str).join(''), `PINNACLE SERVICE AGREEMENT — PAGE ${n} OF 7`, `page ${n} unchanged`)
})

Deno.test('renderFinalPdf: drawn signatures embed as images; typed ones as text; mixed methods in one envelope', async () => {
  const source = await sevenPageAgreement()
  const { bytes } = await renderFinalPdf(source, [party(R[0], {}, 'Christopher Carter', 'draw', png()), party(R[1], {}, 'L. Allen'), party(R[2], { 'm-title': 'Owner' }, 'Romy Cruz', 'draw', png())])
  const d = await PDFDocument.load(bytes)
  const xobjs = d.getPages()[6].node.Resources()!.lookup((await import('npm:pdf-lib@1.17.1')).PDFName.of('XObject'))
  assertEquals(((xobjs as any).keys()).length, 2, 'two drawn signature images on page 7')
  const p7 = (await textItems(bytes, 7)).map(i => i.str)
  assert(p7.includes('L. Allen') && !p7.includes('Christopher Carter'), 'typed signature is text; drawn signature is an image, not text')
})

Deno.test('rendering is order-independent and each recipient only ever draws their own fields', async () => {
  const source = await sevenPageAgreement()
  const base = [party(R[0], {}, 'Carter'), party(R[1], {}, 'Allen'), party(R[2], { 'm-title': 'Owner' }, 'Romy')]
  const a = await textItems((await renderFinalPdf(source, base)).bytes, 7)
  const b = await textItems((await renderFinalPdf(source, [...base].reverse())).bytes, 7)
  assertEquals(a.map(i => i.str).sort(), b.map(i => i.str).sort())
  // a malicious/accidental extra submission entry for someone else's field is never drawn
  const tampered = party(R[0], {}, 'Carter'); tampered.submission!.fields['a-sig'] = { type: 'signature', text: 'FORGED-BY-CARTER' }
  const t = await textItems((await renderFinalPdf(source, [tampered, base[1], base[2]])).bytes, 7)
  assert(!t.some(i => i.str.includes('FORGED')), 'foreign field entries are ignored at render time')
})

Deno.test('renderFinalPdf refuses to build with a recipient who has not signed', async () => {
  const p = party(R[0], {}, 'Carter'); const bad = { ...party(R[1], {}, 'Allen'), submission: null }
  let threw = false; try { await renderFinalPdf(await sevenPageAgreement(), [p, bad]) } catch { threw = true }
  assert(threw)
})

Deno.test('completion stamp never covers a signing field; skipped when no safe spot exists', async () => {
  const source = await sevenPageAgreement()
  const { bytes } = await renderFinalPdf(source, [party(R[0], {}, 'Carter'), party(R[1], {}, 'Allen'), party(R[2], { 'm-title': 'Owner' }, 'Romy')])
  const stamped = await stampCompletionMulti(bytes, FIELDS, ['Carter', 'Allen', 'Romy'], '2026-12-11T15:00:00.000Z', 'env-1')
  assert(stamped.placed)
  const p7 = await textItems(stamped.bytes, 7)
  const stampTop = p7.find(i => i.str === 'E-SIGNATURE COMPLETION')!
  for (const fld of FIELDS) { const fy = 792 - fld.y! * 792, fx = fld.x! * 612; const near = Math.abs(stampTop.y - fy) < 40 && stampTop.x < fx + fld.w! * 612 + 40 && stampTop.x + 214 > fx - 40; assert(!near, 'stamp is clear of field ' + fld.id) }
  const full: EsignField[] = [{ id: 'a', type: 'text', page: 7, x: 0, y: 0, w: 1, h: 1 }]
  const none = await stampCompletionMulti(bytes, full, ['A'], 'now', 'env-1')
  assertEquals(none.placed, false); assertEquals(none.bytes, bytes)
})

Deno.test('certificate lists every participant, paginates for many recipients, includes both hashes', async () => {
  const rows = [
    { name: 'Christopher Carter', email: 'carter147@hotmail.com', role: 'signer', status: 'completed', method: 'type', completedAt: '2026-12-11T15:01:00Z', ip: '1.1.1.1', userAgent: 'UA-A' },
    { name: 'Mr. L. Allen', email: 'lallen@allentaxaccounting.com', role: 'signer', status: 'completed', method: 'draw', completedAt: '2026-12-11T15:02:00Z', ip: '2.2.2.2', userAgent: 'UA-B' },
    { name: 'Romy Cruz', email: 'romy@romylabs.com', role: 'signer', status: 'completed', method: 'type', completedAt: '2026-12-11T15:03:00Z', ip: '3.3.3.3', userAgent: 'UA-C' },
    { name: 'Bookkeeper', email: 'cc@x.com', role: 'cc', status: 'sent' },
  ]
  const cert = await buildCertificateMulti({ envelopeId: 'env-1', title: 'Pinnacle Agreement', office: 'Pinnacle Tax Solutions', routing: 'simultaneous', completedAt: '2026-12-11T15:03:01Z', sourceSha: 'a'.repeat(64), signedSha: 'b'.repeat(64) }, rows)
  const text = (await textItems(cert, 1)).map(i => i.str).join(' ')
  for (const s of ['Christopher Carter', 'lallen@allentaxaccounting.com', 'Drawn signature', '3.3.3.3', 'Copy recipient', 'a'.repeat(64), 'b'.repeat(64), 'Simultaneous']) assert(text.includes(s), 'certificate contains ' + s)
  const many = Array.from({ length: 10 }, (_, i) => ({ ...rows[0], name: 'Signer ' + i, email: `s${i}@x.com` }))
  const big = await buildCertificateMulti({ envelopeId: 'e', title: 't', office: 'o', routing: 'sequential', completedAt: 'c', sourceSha: 'a', signedSha: 'b' }, many)
  assert((await PDFDocument.load(big)).getPageCount() >= 2, 'long participant lists paginate')
  assertNotEquals((await PDFDocument.load(big)).getPageCount(), 0)
})
