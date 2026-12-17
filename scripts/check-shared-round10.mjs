import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {US_TIME_ZONES,formatUSZone} from '../src/lib/globalTimeZones.js'
assert.deepEqual(US_TIME_ZONES.map(z=>z[2]),['America/New_York','America/Chicago','America/Denver','America/Los_Angeles','America/Anchorage','Pacific/Honolulu'])
for(const [instant,expected] of [['2026-01-15T18:00:00Z',['1:00 PM','12:00 PM','11:00 AM','10:00 AM','9:00 AM','8:00 AM']],['2026-07-15T18:00:00Z',['2:00 PM','1:00 PM','12:00 PM','11:00 AM','10:00 AM','8:00 AM']]]) {
 assert.deepEqual(US_TIME_ZONES.map(z=>formatUSZone(new Date(instant),z[2]).time),expected)
}
assert.equal(formatUSZone(new Date('2026-03-08T06:59:00Z'),'America/New_York').time,'1:59 AM')
assert.equal(formatUSZone(new Date('2026-03-08T07:00:00Z'),'America/New_York').time,'3:00 AM')
assert.equal(formatUSZone(new Date('2026-11-01T05:59:00Z'),'America/New_York').time,'1:59 AM')
assert.equal(formatUSZone(new Date('2026-11-01T06:00:00Z'),'America/New_York').time,'1:00 AM')
assert.match(formatUSZone(new Date('2026-07-15T04:01:00Z'),'Pacific/Honolulu').date,/Jul 14/)
assert.match(formatUSZone(new Date('2026-07-15T04:01:00Z'),'America/New_York').date,/Jul 15/)
for(const instant of ['2026-01-15T18:00:00Z','2026-07-15T18:00:00Z','2026-07-15T04:01:00Z']) {
 for(const [, , zone] of US_TIME_ZONES) {
  const now=new Date(instant)
  const en=formatUSZone(now,zone,'en').time
  const es=formatUSZone(now,zone,'es').time
  assert.equal(es,en,'Language switching must preserve the entire clock string, including uppercase AM/PM')
  assert.match(es,/^\d{1,2}:\d{2} (AM|PM)$/)
 }
}
assert.deepEqual(US_TIME_ZONES.map(z=>z[1]),['Este','Central','Montaña','Pacífico','Alaska','Hawái'])
const read=p=>readFileSync(p,'utf8')
const top=read('src/components/layout/TopBar.jsx'),clock=read('src/components/layout/GlobalTimeZoneStrip.jsx'),css=read('src/components/layout/globalTimeZones.css'),dash=read('src/pages/Dashboard.jsx'),app=read('src/App.jsx'),shell=read('src/index.css')
assert.ok(top.includes('<GlobalTimeZoneStrip language={language} />'))
assert.ok(!top.includes('className="topbar-clock"')&&!dash.includes('tax-dashboard-timezones'))
for(const token of ['<GlobalSearch','mobile-search-toggle','topbar-create-controls','setMobileNavOpen','setLanguageState','newDrawer'])assert.ok(top.includes(token),token)
for(const token of ['clearInterval(interval)','removeEventListener','visibilitychange'])assert.ok(clock.includes(token),token)
assert.ok(!clock.includes('supabase'))
assert.ok(css.includes('repeat(6,minmax(0,1fr))')&&css.includes('repeat(3,minmax(0,1fr))')&&css.includes('tabular-nums'))
assert.ok(app.indexOf('<TopBar onNew={handleNew} />')<app.indexOf('<div className="page-content">'))
assert.match(shell,/\.page-content\s*\{[^}]*overflow-y: auto/)
console.log('PASS Round 10: six winter/summer clocks, DST, date rollover, Spanish, shell and header source contracts')

assert.ok(clock.includes('className="shared-zone-heading"'),'Label and time must share a centered group')
assert.match(css,/\.shared-zone-heading\s*\{[^}]*justify-content:center/)
assert.match(css,/\.shared-zone-cell\s*\{[^}]*align-items:center/)
assert.ok(css.includes('padding:3px 8px')&&css.includes('@container (max-width:820px)'),'Compact padding and narrow-header fallback must remain')
assert.ok(!css.includes('justify-self:end'),'Clock label must not drift to the right edge')
