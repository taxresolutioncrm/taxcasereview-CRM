export const CALENDAR_ZONES=[['Eastern','Este','America/New_York'],['Central','Central','America/Chicago'],['Mountain','Montaña','America/Denver'],['Pacific','Pacífico','America/Los_Angeles'],['Alaska','Alaska','America/Anchorage'],['Hawaii','Hawái','Pacific/Honolulu']]
export function localDateKey(date){return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-')}
export function localAppointmentInstant(date,time){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||!/^\d{2}:\d{2}$/.test(time||''))return null
 const value=new Date(date+'T'+time+':00')
 if(!Number.isFinite(value.getTime())||localDateKey(value)!==date||String(value.getHours()).padStart(2,'0')+':'+String(value.getMinutes()).padStart(2,'0')!==time)return null
 return value
}
export function zoneTime(instant,zone,locale='en-US'){
 return new Intl.DateTimeFormat(locale,{timeZone:zone,month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(instant)
}
export function searchClientDocuments(docs,folders,query,tenantId,clientId){
 const terms=String(query||'').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
 const map=new Map(folders.map(f=>[String(f.id),f]))
 return docs.filter(d=>{
  if(String(d.tenant_id)!==String(tenantId)||String(d.client_id)!==String(clientId))return false
  const names=[],seen=new Set()
  let current=map.get(String(d.client_document_folder_id||''))
  while(current&&!seen.has(String(current.id))){seen.add(String(current.id));names.push(current.name);current=map.get(String(current.parent_folder_id||''))}
  const metadata=[d.file_name,d.filename,d.original_file_name,d.name,d.docType,d.type,d.storage_path,d.canopy_folder_name,d.canopy_folder_path,d.canopy_id_path,...names].filter(Boolean).join(' ').toLocaleLowerCase()
  return terms.every(t=>metadata.includes(t))
 })
}
