// Training & Help Center — static, searchable help for one CRM office.
// No network calls, no database tables. Content comes from the office's own content module.
import { useEffect, useMemo, useState } from 'react'
import { getStoredLanguage } from '../lib/i18n'

export default function HelpCenter({ content, allowed = true, onDownload }) {
  const C = content
  const [lang, setLang] = useState(() => getStoredLanguage())
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('all')
  const [role, setRole] = useState('all')
  const [open, setOpen] = useState(null)
  const [shot, setShot] = useState({})
  useEffect(() => {
    const on = () => setLang(getStoredLanguage())
    window.addEventListener('taxres-language-change', on)
    window.addEventListener('storage', on)
    return () => { window.removeEventListener('taxres-language-change', on); window.removeEventListener('storage', on) }
  }, [])
  const t = (o) => (o && (o[lang] || o.en)) || ''
  const topics = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return C.HELP_TOPICS.filter(x => (cat === 'all' || x.cat === cat) && (role === 'all' || x.roles.includes('all') || x.roles.includes(role))
      && (!needle || [t(x.title), (x.steps[lang] || x.steps.en).join(' '), t(x.note)].join(' ').toLowerCase().includes(needle)))
  }, [q, cat, role, lang, C])
  const faq = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return C.HELP_FAQ.filter(f => !needle || (t(f.q) + ' ' + t(f.a)).toLowerCase().includes(needle))
  }, [q, lang, C])
  const U = (k) => t(C.HELP_UI[k])
  const card = { background: 'var(--s1)', border: '1px solid var(--br)', borderRadius: 12, padding: 16 }
  const ctl = { padding: '9px 12px', borderRadius: 8, border: '1px solid var(--br)', background: 'var(--s2)', color: 'var(--tx)', fontSize: 14, minHeight: 40 }
  if (!allowed) return <p role="status" data-testid="help-unavailable">{U('unavailable')}</p>
  return (
    <section aria-label={U('title')} data-testid="help-center" data-lang={lang} style={{ color: 'var(--tx)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 14 }}>
        <h2 style={{ fontSize: 20, margin: 0, flex: '1 1 220px' }}>{U('title')}</h2>
        <span style={{ fontSize: 12, color: 'var(--t3)' }}>{U('draft')} · v{C.HELP_VERSION}</span>
        {onDownload
          ? <button type="button" onClick={onDownload} data-testid="help-download" style={{ ...ctl, cursor: 'pointer' }}>📥 {U('download')}</button>
          : <a href={C.HELP_MANUAL_URL} download data-testid="help-download" style={{ ...ctl, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>📥 {U('download')}</a>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 10, marginBottom: 16 }}>
        <input type="search" aria-label={U('search')} placeholder={U('search')} value={q} onChange={e => setQ(e.target.value)} style={{ ...ctl, gridColumn: 'span 2' }} data-testid="help-search" />
        <select aria-label={U('category')} value={cat} onChange={e => setCat(e.target.value)} style={ctl} data-testid="help-cat">
          <option value="all">{U('category')}: {U('all')}</option>
          {C.HELP_CATEGORIES.map(c => <option key={c.id} value={c.id}>{t(c)}</option>)}
        </select>
        <select aria-label={U('role')} value={role} onChange={e => setRole(e.target.value)} style={ctl} data-testid="help-role">
          {C.HELP_ROLES.map(r => <option key={r.id} value={r.id}>{U('role')}: {t(r)}</option>)}
        </select>
      </div>
      {topics.length === 0 && <p role="status">{U('none')}</p>}
      <div style={{ display: 'grid', gap: 10 }}>
        {topics.map(x => {
          const isOpen = open === x.id
          return (
            <article key={x.id} style={card} data-testid={'topic-' + x.id}>
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : x.id)}
                style={{ all: 'unset', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', gap: 10, width: '100%', fontWeight: 700, fontSize: 15 }}>
                <span>{t(x.title)}</span><span aria-hidden>{isOpen ? '−' : '+'}</span>
              </button>
              {isOpen && <div style={{ marginTop: 10 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t3)', textTransform: 'uppercase' }}>{U('steps')}</div>
                <ol style={{ lineHeight: 1.7, paddingLeft: 22, margin: '6px 0 10px' }}>{(x.steps[lang] || x.steps.en).map((s, i) => <li key={i}>{s}</li>)}</ol>
                {x.note && <p style={{ background: 'var(--s2)', borderLeft: '3px solid var(--blue)', padding: '8px 10px', margin: '0 0 10px', fontSize: 13 }}>{t(x.note)}</p>}
                <p style={{ fontSize: 12, color: 'var(--t3)', margin: '0 0 8px' }}><strong>{U('evidence')}:</strong> {t(C.HELP_EVIDENCE[x.ev])}</p>
                {x.img && <>
                  <button type="button" onClick={() => setShot(s => ({ ...s, [x.id]: !s[x.id] }))} style={ctl}>{shot[x.id] ? U('hide') : U('screenshot')}</button>
                  {shot[x.id] && <img src={'/help/' + x.img} alt={t(x.title)} loading="lazy" style={{ display: 'block', maxWidth: '100%', marginTop: 10, borderRadius: 8, border: '1px solid var(--br)' }} />}
                </>}
              </div>}
            </article>
          )
        })}
      </div>
      <h3 style={{ fontSize: 17, margin: '22px 0 10px' }}>{U('faq')}</h3>
      <div style={{ display: 'grid', gap: 8 }} data-testid="help-faq">
        {faq.map((f, i) => <details key={i} style={card}><summary style={{ cursor: 'pointer', fontWeight: 600 }}>{t(f.q)}</summary><p style={{ margin: '8px 0 0', lineHeight: 1.6 }}>{t(f.a)}</p></details>)}
      </div>
      <h3 style={{ fontSize: 17, margin: '22px 0 10px' }}>{U('versions')}</h3>
      <div style={card} data-testid="help-versions">
        {C.HELP_VERSIONS.map(v => <p key={v.v} style={{ margin: '0 0 8px', fontSize: 13 }}><strong>{v.v}</strong> · {v.date} — {t(v)}</p>)}
      </div>
    </section>
  )
}
