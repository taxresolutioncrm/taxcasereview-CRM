// Office-neutral historical workbook parser; saved deals remain review-only drafts.
// The Nashville Clients template is supported, but is not required.
const key = v => String(v??'').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g,'')
const txt = v => String(v??'').trim()
const money = v => {
 if(v===null||v===undefined||v==='') return null
 if(typeof v==='number') return Number.isFinite(v)?v:null
 const raw=txt(v),neg=raw.startsWith('(')&&raw.endsWith(')')
 const n=Number(raw.replace(/[$,()\s]/g,''))
 return Number.isFinite(n)?(neg?-Math.abs(n):n):null
}
const cols={
 id:['dealid','legacyid','contractid','clientid','externalid','id','recordid'],
 client:['clientname','client','customername','customer','accountname'],
 total:['contracttotal','contractamount','contractvalue','totalcontract','amount','total'],
 opener:['opener','openingrep','openingrepresentative','openedby'],
 closer:['closer','closingrep','closingrepresentative','closedby'],
 tbd:['tbd','tbdamount','outstanding','remainingbalance'],
 notes:['notes','salesnotes','comments'],
 signed:['signedon','contractsignedon','signingdate','contractsigned','signeddate'],
}
const locate = (headers,aliases) => headers.findIndex(h=>aliases.includes(h))
function dateOf(v,XLSX){
 if(!v)return null
 if(v instanceof Date && Number.isFinite(v.getTime()))return v.toISOString().slice(0,10)
 if(typeof v==='number'){
  const d=XLSX.SSF.parse_date_code(v)
  return d&&d.y>=1900&&d.y<=2100?[d.y,String(d.m).padStart(2,'0'),String(d.d).padStart(2,'0')].join('-'):null
 }
 const val=txt(v)
 if(/^\d{4}-\d{2}-\d{2}$/.test(val))return val
 const m=val.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/)
 return m&&Number(m[1])<=12&&Number(m[2])<=31
  ?[m[3],m[1].padStart(2,'0'),m[2].padStart(2,'0')].join('-'):null
}
function paymentPairs(headers){
 const pairs=new Map()
 headers.forEach((h,i)=>{
  const m=h.match(/^(?:payment|installment|pmt)(\d{1,2})(date|due|duedate|amount|paid|status)$/)
  if(!m)return
  const n=Number(m[1]),p=pairs.get(n)||{}
  if(['date','due','duedate'].includes(m[2]))p.date=i
  if(m[2]==='amount')p.amount=i
  if(['paid','status'].includes(m[2]))p.paid=i
  pairs.set(n,p)
 })
 return [...pairs.values()].filter(p=>p.date!==undefined&&p.amount!==undefined)
}
const flag=v=>['yes','paid','y','true'].includes(txt(v).toLowerCase())?'Yes':
 ['no','unpaid','n','false'].includes(txt(v).toLowerCase())?'No':'Unverified'

export async function parseOfficeSalesWorkbook(file){
 if(!file||!/\.xlsx$/i.test(file.name))throw new Error('Select an office .xlsx workbook')
 if(file.size>15*1024*1024)throw new Error('Workbook must be 15 MB or smaller')
 const imported=await import('xlsx')
 const XLSX=imported.default||imported
 const workbook=XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:true,cellFormula:false})
 let best=null
 for(const sheetName of workbook.SheetNames){
  const rows=XLSX.utils.sheet_to_json(workbook.Sheets[sheetName],{header:1,raw:true,defval:'',blankrows:false})
  for(let at=0;at<Math.min(rows.length,20);at++){
   const headers=(rows[at]||[]).map(key)
   const indexes=Object.fromEntries(Object.entries(cols).map(([k,names])=>[k,locate(headers,names)]))
   if(indexes.client<0||indexes.total<0)continue
   const score=Object.values(indexes).filter(n=>n>=0).length
   if(!best||score>best.score)best={sheetName,rows,headers,indexes,at,score}
  }
 }
 if(!best)throw new Error('The workbook must have Client Name and Contract Amount column headers')
 const {sheetName,rows,headers,indexes,at}=best
 let pairs=paymentPairs(headers)
 if(!pairs.length&&sheetName.toLowerCase()==='clients'&&headers[0]==='clientid')
  pairs=Array.from({length:12},(_,i)=>({date:10+i*2,amount:11+i*2}))
 const basename=file.name.replace(/\.xlsx$/i,'').replace(/[^A-Za-z0-9._ -]/g,'_').slice(0,40)
 const seen=new Set(),deals=[],issues=[]
 for(let n=at+1;n<rows.length;n++){
  const row=rows[n]||[],client=txt(row[indexes.client]),amt=money(row[indexes.total])
  if(!client&&!txt(row[indexes.total]))continue
  if(!client){issues.push('Row '+(n+1)+': no client name');continue}
  const sourceId=indexes.id>=0?txt(row[indexes.id]):''
  const legacy_id=(sourceId||basename+'-'+sheetName.replace(/[^A-Za-z0-9]/g,'_')+'-'+(n+1)).slice(0,100)
  if(!/^[A-Za-z0-9._:/ -]+$/.test(legacy_id)){issues.push('Row '+(n+1)+': invalid external ID');continue}
  if(seen.has(legacy_id)){issues.push('Row '+(n+1)+': duplicate deal '+legacy_id);continue}
  seen.add(legacy_id)
  const installments=[]
  for(const p of pairs){
   const raw=row[p.amount]
   if(raw===''||raw===null||raw===undefined)continue
   const amount=money(raw),due_on=dateOf(row[p.date],XLSX)
   if(!amount||!due_on){issues.push('Row '+(n+1)+': incomplete installment; manual review required');continue}
   installments.push({due_on,amount,excel_paid_flag:p.paid===undefined?'Unverified':flag(row[p.paid])})
  }
  const contract_total=amt??0,tbd_amount=indexes.tbd>=0?(money(row[indexes.tbd])??0):0
  const signed_on=indexes.signed>=0?dateOf(row[indexes.signed],XLSX):null
  if(contract_total<=0)issues.push('Row '+(n+1)+': contract amount requires review')
  deals.push({legacy_id,client_name:client.slice(0,240),
   opener:indexes.opener>=0?txt(row[indexes.opener]).slice(0,150):'',
   closer:indexes.closer>=0?txt(row[indexes.closer]).slice(0,150):'',
   contract_total,tbd_amount,signed_on,
   notes:indexes.notes>=0?txt(row[indexes.notes]).slice(0,3000):'',
   source_file:file.name,source_sheet:sheetName,source_row:n+1,installments})
 }
 if(!deals.length)throw new Error('No valid deal records found')
 if(deals.length>200)throw new Error('Import up to 200 deal records at once')
 const contract=deals.reduce((v,d)=>v+d.contract_total,0)
 const scheduled=deals.reduce((v,d)=>v+d.installments.reduce((x,i)=>x+i.amount,0),0)
 const tbd=deals.reduce((v,d)=>v+d.tbd_amount,0)
 const mismatches=deals.filter(d=>Math.abs(d.contract_total-d.tbd_amount-d.installments.reduce((x,i)=>x+i.amount,0))>.005)
 return {deals,people:[],summary:{
  deals:deals.length,contract,scheduled,tbd,difference:contract-scheduled-tbd,
  mismatches:mismatches.map(d=>({id:d.legacy_id,difference:d.contract_total-d.tbd_amount-d.installments.reduce((x,i)=>x+i.amount,0)})),
  negative_adjustments:deals.flatMap(d=>d.installments).filter(i=>i.amount<0).length,
  zero_or_negative_contracts:deals.filter(d=>d.contract_total<=0).map(d=>d.legacy_id),
  issues,source_file:file.name,source_sheet:sheetName
 }}
}
