import { useRef } from 'react'
// Round 13 deployment sync: shared TCR, TaxRes and Centurion document navigation only.
export default function DocumentPreviewNavigation({index,count,onStep,scopeLabel='',translate=(en,es)=>document.documentElement.lang?.startsWith('es')?es:en}) {
  const touch=useRef(null)
  const previous=index>0
  const next=index>=0 && index<count-1
  function step(delta){if((delta===-1&&previous)||(delta===1&&next))onStep(delta)}
  return <div role="group" aria-label={translate('Document navigation','Navegación de documentos')} data-document-preview-navigation
    style={{display:'flex',flexShrink:0,alignItems:'center',justifyContent:'center',flexWrap:'wrap',gap:'6px 12px',padding:'6px 10px',borderBottom:'1px solid var(--br)',background:'var(--sf)',color:'var(--tx)',touchAction:'pan-y',minWidth:0}}
    onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowLeft'?-1:1)}}}
    onTouchStart={e=>{touch.current=e.touches.length===1?e.touches[0].clientX:null}}
    onTouchCancel={()=>{touch.current=null}}
    onTouchEnd={e=>{const x=touch.current;touch.current=null;if(x!==null&&e.changedTouches.length&&Math.abs(e.changedTouches[0].clientX-x)>45)step(e.changedTouches[0].clientX<x?1:-1)}}>
    <button type="button" className="btn sec" aria-label={translate('Previous document','Documento anterior')} disabled={!previous} onClick={()=>step(-1)}>{translate('← Previous','← Anterior')}</button>
    <span aria-live="polite" style={{fontSize:12,fontWeight:700,textAlign:'center',fontVariantNumeric:'tabular-nums'}}>{index>=0?translate('File '+(index+1)+' of '+count+(scopeLabel?' '+scopeLabel:''),'Archivo '+(index+1)+' de '+count+(scopeLabel?' en esta página':'')):translate('Outside current filter','Fuera del filtro actual')}</span>
    <button type="button" className="btn sec" aria-label={translate('Next document','Documento siguiente')} disabled={!next} onClick={()=>step(1)}>{translate('Next →','Siguiente →')}</button>
  </div>
}
