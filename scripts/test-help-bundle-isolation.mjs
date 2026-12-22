// Proves tenant help text is NOT in the built frontend bundle (usage: node scripts/test-help-bundle-isolation.mjs <dist-dir>).
import fs from 'node:fs'
import path from 'node:path'
const dist = process.argv[2] || 'dist'
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])
const files = walk(dist).filter(f => /\.(js|css|html|json|map)$/.test(f))
const blob = files.map(f => fs.readFileSync(f, 'utf8')).join('\n')
const esc = s => JSON.stringify(s).slice(1, -1)
let checked = 0, leaks = []
for (const n of ['tcr', 'taxres', 'centurion']) {
  const D = JSON.parse(fs.readFileSync(`help-content/${n}.json`, 'utf8'))
  const strings = []
  for (const t of D.HELP_TOPICS) { strings.push(...t.steps.en, ...t.steps.es, t.title.en, t.title.es); if (t.note) strings.push(t.note.en, t.note.es) }
  for (const f of D.HELP_FAQ) strings.push(f.q.en, f.a.en, f.a.es)
  for (const s of strings.filter(s => s.length >= 30)) { checked++; if (blob.includes(s) || blob.includes(esc(s))) leaks.push(n + ': ' + s.slice(0, 60)) }
}
console.log(`files scanned: ${files.length}; help strings checked: ${checked}; leaks: ${leaks.length}`)
if (leaks.length) { console.log(leaks.slice(0, 10).join('\n')); process.exit(1) }
