// DocuSign ZIP extraction is local, bounded, PDF-only, and never writes to storage.
const MB=1024*1024, MAX_BYTES=100*MB, MAX_FILES=100
export const isDocumentZip=f=>/\.zip$/i.test(String(f?.name||''))
const fail=m=>{throw new Error(m)}
const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;return c>>>0})
function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return(c^0xffffffff)>>>0}
async function inflateBounded(input,expected){
 if(typeof DecompressionStream==='undefined')fail('This browser cannot extract compressed ZIPs. Use a current Chrome or Edge browser.')
 const reader=new Blob([input]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
 const output=new Uint8Array(expected);let at=0
 try{while(true){const {done,value}=await reader.read();if(done)break;if(at+value.length>expected)fail('ZIP expanded beyond its declared size');output.set(value,at);at+=value.length}}
 catch(e){await reader.cancel().catch(()=>{});throw e}
 finally{reader.releaseLock()}
 if(at!==expected)fail('ZIP entry size does not match its metadata')
 return output
}
export async function extractDocumentZip(file){
 if(!isDocumentZip(file)||!file.size||file.size>MAX_BYTES)fail('Choose a ZIP archive up to 100 MB')
 const bytes=new Uint8Array(await file.arrayBuffer()),v=new DataView(bytes.buffer)
 const u16=p=>v.getUint16(p,true),u32=p=>v.getUint32(p,true)
 let end=-1
 for(let p=bytes.length-22;p>=Math.max(0,bytes.length-65557);p--)if(u32(p)===0x06054b50&&p+22+u16(p+20)===bytes.length){end=p;break}
 if(end<0)fail('Invalid or unsupported ZIP archive')
 if(u16(end+4)||u16(end+6)||u16(end+8)!==u16(end+10))fail('Multi-part ZIPs are not supported')
 const count=u16(end+10),size=u32(end+12),start=u32(end+16)
 if(!count||count>MAX_FILES||start+size!==end)fail('Unsupported ZIP structure or more than 100 entries')
 const decoder=new TextDecoder('utf-8',{fatal:true}),entries=[],names=new Set()
 let p=start,total=0
 for(let i=0;i<count;i++){
  if(p+46>end||u32(p)!==0x02014b50)fail('Invalid ZIP directory')
  const flags=u16(p+8),method=u16(p+10),crc=u32(p+16),compressed=u32(p+20),expanded=u32(p+24),nl=u16(p+28),xl=u16(p+30),cl=u16(p+32),offset=u32(p+42)
  const next=p+46+nl+xl+cl
  if(next>end||!nl||u16(p+34)!==0||(flags&0x2041)||![0,8].includes(method))fail('Encrypted or unsupported ZIP entry')
  const raw=decoder.decode(bytes.subarray(p+46,p+46+nl)),mode=u32(p+38)>>>16
  p=next
  if(!raw||/[\x00-\x1f\x7f\\]/.test(raw)||raw.startsWith('/')||raw.includes(':')||raw.split('/').some(x=>x==='..'||x==='.'))fail('Unsafe ZIP filename')
  if((mode&0xf000)===0xa000)fail('ZIP contains a symbolic link')
  if(raw.endsWith('/')){if(expanded||compressed)fail('Invalid ZIP folder');continue}
  const name=raw.split('/').pop()
  if(!name||name.length>240||! /\.pdf$/i.test(name))fail('Only PDFs are supported inside document ZIPs. Extract other file types separately.')
  if(names.has(name.toLowerCase()))fail('ZIP contains duplicate PDF filenames')
  names.add(name.toLowerCase())
  total+=expanded
  if(!expanded||expanded>MAX_BYTES||total>MAX_BYTES||!compressed||offset+30>start)fail('ZIP exceeds the 100 MB extracted-size limit or contains invalid data')
  if(u32(offset)!==0x04034b50||u16(offset+6)!==flags||u16(offset+8)!==method)fail('ZIP entry header mismatch')
  const ln=u16(offset+26),lx=u16(offset+28),data=offset+30+ln+lx
  if(data+compressed>start||decoder.decode(bytes.subarray(offset+30,offset+30+ln))!==raw)fail('Invalid ZIP entry boundaries')
  if(method===0&&compressed!==expanded)fail('Invalid stored ZIP entry')
  entries.push({name,method,crc,compressed,expanded,data,offset})
 }
 if(p!==end||!entries.length)fail('ZIP does not contain supported PDFs')
 const ordered=[...entries].sort((a,b)=>a.offset-b.offset)
 for(let i=1;i<ordered.length;i++)if(ordered[i-1].data+ordered[i-1].compressed>ordered[i].offset)fail('Overlapping ZIP entries')
 const files=[]
 for(const e of entries){
  const input=bytes.subarray(e.data,e.data+e.compressed)
  const output=e.method===0?input:await inflateBounded(input,e.expanded)
  if(output.length!==e.expanded||crc32(output)!==e.crc)fail('ZIP integrity check failed: '+e.name)
  if(String.fromCharCode(...output.subarray(0,5))!=='%PDF-')fail('Invalid PDF: '+e.name)
  files.push(new File([output],e.name,{type:'application/pdf'}))
 }
 return files
}
