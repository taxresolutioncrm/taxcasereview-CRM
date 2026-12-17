import { useState, useEffect } from 'react'
import { US_TIME_ZONES, formatUSZone } from '../../lib/globalTimeZones'
import './globalTimeZones.css'

// Isolate clock ticks from the search, navigation and other CRM content.
export default function GlobalTimeZoneStrip({ language }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const tick = () => { const next = new Date(); setNow(previous => Math.floor(previous.getTime()/60000) === Math.floor(next.getTime()/60000) ? previous : next) }
    const interval = setInterval(tick, 1000)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(interval); document.removeEventListener('visibilitychange', tick) }
  }, [])
  return (
    <section className="shared-global-timezones" data-no-translate="true" aria-label={language === 'es' ? 'Zonas horarias de Estados Unidos' : 'US time zones'}>
      {US_TIME_ZONES.map(([en, es, zone]) => {
        const label = language === 'es' ? es : en
        const {time,date} = formatUSZone(now,zone,language)
        return <div className="shared-zone-cell" key={zone} title={label + ' · ' + date}>
          <div className="shared-zone-heading">
            <span className="shared-zone-label">{label}</span>
            <time dateTime={now.toISOString()} className="shared-zone-time">{time}</time>
          </div>
          <span className="shared-zone-date">{date}</span>
        </div>
      })}
    </section>
  )
}

