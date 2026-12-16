import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {activeSidebarSection} from '../src/lib/activeSidebarSection.js'
import {US_TIME_ZONES,formatUSZone} from '../src/lib/globalTimeZones.js'
const source=readFileSync('src/components/layout/Sidebar.jsx','utf8')
const sectionBlock=source.slice(source.indexOf('const SECTIONS = ['),source.indexOf('export default function Sidebar'))
const sections=Function(sectionBlock.replace(/icon:\s*\w+/g,'icon:null')+';return SECTIONS')()
const fixtures=[['/',null],['/clients','clientwork'],['/clients/example','clientwork'],['/email',null],['/email-blast','clientwork'],['/payments','billing'],['/employees','firm'],['/employee','hr'],['/sales-board','sales'],['/sms','comms'],['/irsforms','irs'],['/unknown',null]]
for(const [path,expected] of fixtures)assert.equal(activeSidebarSection(path,sections),expected,path)
assert.equal(activeSidebarSection('/clients',sections.filter(s=>s.key!=='clientwork')),null)
assert.ok(source.includes('useState(() => activeSectionKey)')&&source.includes('setOpenKey(activeSectionKey)')&&source.includes('[location.pathname, activeSectionKey]'))
assert.ok(source.includes('setOpenKey(prev => prev === key ? null : key)'))
assert.ok(source.includes('section.always || openKey === section.key'))
for(const token of ['getRecentClients(activeTenantId, user?.email)','Search recent clients','setMobileNavOpen(false)', "can('view', item.section)",'salesPermissions[item.salesRight]'])assert.ok(source.includes(token),token)
for(const instant of ['2026-01-15T18:00:00Z','2026-07-15T18:00:00Z','2026-07-15T04:00:00Z','2026-07-15T16:00:00Z','2026-03-08T06:59:00Z','2026-03-08T07:00:00Z','2026-11-01T05:59:00Z','2026-11-01T06:00:00Z'])for(const [,,zone] of US_TIME_ZONES){
 const en=formatUSZone(new Date(instant),zone,'en'),es=formatUSZone(new Date(instant),zone,'es')
 assert.equal(en.time,es.time);assert.match(en.time,/^\d{1,2}:\d{2} (AM|PM)$/)
}
assert.equal(formatUSZone(new Date('2026-07-15T04:00:00Z'),'America/New_York','es').time,'12:00 AM')
assert.equal(formatUSZone(new Date('2026-07-15T16:00:00Z'),'America/New_York','es').time,'12:00 PM')
console.log('PASS Round 11: 13 route-selection cases, 48 paired clock cases, midnight/noon, manual accordion and sidebar source contracts')
