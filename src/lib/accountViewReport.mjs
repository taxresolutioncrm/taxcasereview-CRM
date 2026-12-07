export const columns=[['client_name','Account'],['status','Status'],['associate','Associate'],['archived','Archived'],['last_view','Last Recorded View'],['viewed_by','Viewed By'],['days','Days'],['evidence','Evidence']]
export const ranges=[['all','All View Dates'],['recent7','Last 7 Days'],['recent14','Last 14 Days'],['30','30+ Days'],['60','60+ Days'],['90','90+ Days'],['120','120+ Days']]
export const assignment=v=>{const s=String(v??'').trim();return !s||s.toLowerCase()==='unassigned'?'':s}
export function reportRows(rows,asOf,range,status,associate,unknown,sort){
 return rows.map(r=>{const t=r.last_view?Date.parse(r.last_view):NaN;const known=Number.isFinite(t)&&t<=asOf;return {...r,associate:assignment(r.associate),last_view:known?r.last_view:null,viewed_by:known?r.viewed_by:null,days:known?Math.floor((asOf-t)/86400000):null,evidence:known?'Recorded view':'Unknown historical view history'}}).filter(r=>{
 const active=!r.archived&&String(r.status||'Active').trim().toLowerCase()==='active'
 if(status==='active'&&!active||status==='nonactive'&&active)return false
 if(associate==='unassigned'&&r.associate||associate!=='all'&&associate!=='unassigned'&&r.associate!==associate)return false
 if(range.startsWith('recent'))return r.last_view!==null&&asOf-Date.parse(r.last_view)<=Number(range.slice(6))*86400000
 if(r.days===null)return unknown
 return range==='all'||r.days>=Number(range)
 }).sort((a,b)=>{const key=sort.key;const val=r=>key==='last_view'?(r.last_view?Date.parse(r.last_view):null):r[key];const x=val(a),y=val(b);const missing=v=>v===null||v===undefined||v==='';if(missing(x)||missing(y)){if(missing(x)!==missing(y))return missing(x)?1:-1}else{const c=typeof x==='number'||typeof x==='boolean'?Number(x)-Number(y):String(x).localeCompare(String(y));if(c)return sort.direction==='asc'?c:-c}return String(a.client_id).localeCompare(String(b.client_id))})
}
