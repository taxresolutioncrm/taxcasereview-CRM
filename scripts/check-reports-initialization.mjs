import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const source=readFileSync('src/pages/Reports.jsx','utf8')
const start=source.indexOf('export default function Reports()')
const end=source.indexOf('  const [loading, setLoading]',start)
const init=source.slice(start,end).replace('export default function Reports()','function Reports()')+'return tab\n}\nreturn Reports()'
for(const departments of [['resolution','sales'],['resolution','preparation','bookkeeping','formation','hr','sales'],['resolution']])for(const tab of ['overview','cases','books']){
 const updates=[]
 const value=new Function('useApp','useOfficeWorkspace','FIRM','TABS','useEffect','useNavigate','useState',init)(()=>({user:{},myTenantId:'fixture'}),()=>({departments}),{},[{key:'overview'},{key:'cases'},{key:'books'}],fn=>fn(),()=>{},()=>[tab,next=>updates.push(next)])
 assert.equal(value,tab)
 assert.deepEqual(updates,tab==='books'&&!departments.includes('bookkeeping')?['overview']:[])
}
console.log('PASS Reports initialization and department tab fallback')
