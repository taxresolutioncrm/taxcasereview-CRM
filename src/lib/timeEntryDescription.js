export const DESCRIPTION_FIELDS = ['Discussed', 'Client advised', 'Case development', 'Outstanding items', 'Next action', 'Assigned to', 'Follow-up date']
export const DESCRIPTION_TEMPLATE = DESCRIPTION_FIELDS.map(label => label + ':').join('\n\n')
export function hasDescriptionContent(value) {
  return String(value ?? '').split(/\r?\n/).some(line => {
    const normalized = line.trim().toLowerCase()
    return normalized !== '' && !DESCRIPTION_FIELDS.some(label => normalized === (label + ':').toLowerCase())
  })
}
export function descriptionForSave(value, editing = false) {
  if (editing) return value || null
  return hasDescriptionContent(value) ? String(value).trim() : null
}
