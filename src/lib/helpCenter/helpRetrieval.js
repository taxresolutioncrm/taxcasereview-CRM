// Picks approved help topics for an employee's training question and builds the
// documentation block sent to the existing AI assistant as context. Pure functions:
// no network, no storage, no other office's content (the caller passes its own content).
const STOP = new Set(('the a an and or of to in on for with is are do does how i my me can what where when which it this that '
  + 'el la los las un una y o de del en para con es son como mi me puedo que donde cuando cual lo esto eso se al por').split(' '))
const ROLE_MAP = { 'Tax Associate': 'associate', EA: 'associate', CPA: 'associate', Attorney: 'associate', Para: 'para',
  Manager: 'management', 'Sales Manager': 'management', 'Sales Rep': 'sales', Admin: 'admin', 'Super Admin': 'admin' }

export function roleToHelpRole(access) { return ROLE_MAP[access] || 'all' }
export function tokens(text) {
  return String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/)
    .filter(w => w.length > 2 && !STOP.has(w)).map(w => w.replace(/(ing|ed|es|s)$/, ''))
}
export function retrieveHelp(question, content, { lang = 'en', role = 'all', limit = 3, minScore = 2 } = {}) {
  const qt = new Set(tokens(question))
  if (!qt.size) return []
  const scored = content.HELP_TOPICS
    .filter(x => x.roles.includes('all') || x.roles.includes(role) || role === 'admin' || role === 'management')
    .map(x => {
      const title = tokens(x.title.en + ' ' + x.title.es)
      const body = tokens((x.steps.en || []).join(' ') + ' ' + (x.steps.es || []).join(' ') + ' ' + (x.note ? x.note.en + ' ' + x.note.es : ''))
      let score = 0
      for (const w of qt) { if (title.includes(w)) score += 3; else if (body.includes(w)) score += 1 }
      return { x, score }
    }).filter(r => r.score >= minScore).sort((a, b) => b.score - a.score).slice(0, limit)
  return scored.map(r => r.x)
}
export function buildTrainingContext(question, content, opts = {}) {
  const { lang = 'en', maxChars = 2200 } = opts
  const hits = retrieveHelp(question, content, opts)
  if (!hits.length) return ''
  const t = o => (o && (o[lang] || o.en)) || ''
  let out = `[APPROVED TRAINING DOCUMENTATION — ${content.HELP_CRM.toUpperCase()} CRM, version ${content.HELP_VERSION}. This is the ONLY source for CRM how-to answers. `
    + 'Answer from these sections only. Name the section title you used. State its evidence label. If the question is not covered, say the documentation does not cover it; never claim a feature exists that is not listed. '
    + 'Explain steps only: do not offer to change any account, client or setting. The CRM enforces each employee\'s permissions.]\n'
  for (const x of hits) {
    const block = `\n## ${t(x.title)} (section ${x.id}) | evidence: ${t(content.HELP_EVIDENCE[x.ev])} | intended roles: ${x.roles.join(', ')}\n`
      + (x.steps[lang] || x.steps.en).map((s, i) => `${i + 1}. ${s}`).join('\n') + (x.note ? `\nNote: ${t(x.note)}` : '') + '\n'
    if ((out + block).length > maxChars) break
    out += block
  }
  return out
}
