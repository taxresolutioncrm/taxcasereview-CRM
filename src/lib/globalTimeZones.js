export const US_TIME_ZONES = [["Eastern","Este","America/New_York"],["Central","Central","America/Chicago"],["Mountain","Montaña","America/Denver"],["Pacific","Pacífico","America/Los_Angeles"],["Alaska","Alaska","America/Anchorage"],["Hawaii","Hawái","Pacific/Honolulu"]]
export function formatUSZone(now, zone, language='en') {
  const locale=language==='es'?'es-US':'en-US'
  return {
    time: now.toLocaleTimeString(locale,{timeZone:zone,hour:'numeric',minute:'2-digit',hour12:language!=='es'}),
    date: now.toLocaleDateString(locale,{timeZone:zone,weekday:'short',month:'short',day:'numeric'})
  }
}
