import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {DESCRIPTION_TEMPLATE,hasDescriptionContent,descriptionForSave} from '../src/lib/timeEntryDescription.js'
assert.deepEqual(DESCRIPTION_TEMPLATE.split('\n\n'), ['Discussed:','Client advised:','Case development:','Outstanding items:','Next action:','Assigned to:','Follow-up date:'])
for(const blank of ['', '  \n ', DESCRIPTION_TEMPLATE, DESCRIPTION_TEMPLATE.toUpperCase(), 'Discussed:\nNext action:']) {assert.equal(hasDescriptionContent(blank),false);assert.equal(descriptionForSave(blank),null)}
for(const substantive of ['Called client','Discussed: Reviewed notice','Discussed:\nReviewed notice\nNext action:']) {assert.equal(hasDescriptionContent(substantive),true);assert.equal(descriptionForSave(substantive),substantive)}
assert.equal(descriptionForSave('  historical text  ',true),'  historical text  ')
const t=readFileSync('src/pages/TimeEntry.jsx','utf8')
for(const token of ['description: DESCRIPTION_TEMPLATE','description: e.description','descriptionForSave(form.description, !!editId)','!hasDescriptionContent(form.description)','shared_save_time_with_note','saveLock.current','requestId.current','setNoteChoice(\'\')']) assert.ok(t.includes(token),token)
console.log('PASS Round 9 template logic and Round 8 source integration; browser and DB E2E separate')
