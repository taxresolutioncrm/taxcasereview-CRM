import sys,json
from playwright.sync_api import sync_playwright
out=[];res={}
def chk(n,c,d=''): res[n]=bool(c); print(('PASS' if c else 'FAIL'),n,d)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    for (name,w,h,theme,lang) in [('desktop-dark-en',1280,900,'dark','en'),('desktop-light-en',1280,900,'light','en'),('mobile-dark-es',390,800,'dark','es'),('mobile-light-es',390,800,'light','es'),('desktop-dark-es',1280,900,'dark','es')]:
        ctx=b.new_context(viewport={'width':w,'height':h})
        pg=ctx.new_page(); errs=[]
        pg.on('pageerror',lambda e:errs.append(str(e)))
        pg.add_init_script(f"localStorage.setItem('tcr-language','{lang}')")
        pg.goto('http://localhost:5199/harness-help.html'); pg.wait_for_selector('[data-testid=help-center]')
        if theme=='light': pg.evaluate("document.documentElement.classList.add('light')")
        chk(name+': language applied',pg.get_attribute('[data-testid=help-center]','data-lang')==lang)
        chk(name+': no page errors',not errs,str(errs))
        # horizontal overflow
        ov=pg.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
        chk(name+': no horizontal overflow',ov)
        pg.click('[data-testid=topic-case-notes] button')
        pg.wait_for_selector('[data-testid=topic-case-notes] ol')
        steps=pg.inner_text('[data-testid=topic-case-notes] ol')
        chk(name+': steps in correct language',('Escriba las notas' in steps) if lang=='es' else ('Write work notes' in steps))
        chk(name+': no screenshot button (none authored yet)',pg.locator('[data-testid=topic-case-notes] button').count()==1)
        # contrast of body text vs card background
        col=pg.evaluate("""()=>{const a=document.querySelector('[data-testid=topic-case-notes]');const s=getComputedStyle(a);return [s.color,s.backgroundColor, getComputedStyle(document.body).backgroundColor]}""")
        print('  colors',col)
        pg.screenshot(path=f'/tmp/hc-{name}.png',full_page=False)
        # search
        pg.fill('[data-testid=help-search]','deadline' if lang=='en' else 'fecha')
        n=pg.locator('article[data-testid^=topic-]').count()
        chk(name+': search filters topics',0<n<10,str(n))
        pg.fill('[data-testid=help-search]','zzzxxyy'); chk(name+': empty state',pg.locator('[role=status]').count()==1)
        pg.fill('[data-testid=help-search]','')
        pg.select_option('[data-testid=help-role]','management'); chk(name+': role filter',0<pg.locator('article[data-testid^=topic-]').count()<15)
        pg.select_option('[data-testid=help-role]','all'); pg.select_option('[data-testid=help-cat]','close'); chk(name+': category filter',pg.locator('article[data-testid^=topic-]').count()==1)
        chk(name+': download link',pg.get_attribute('a[download]','href').endswith('.pdf'))
        chk(name+': faq + versions present',pg.locator('[data-testid=help-faq] details').count()==6 and pg.locator('[data-testid=help-versions] p').count()==1)
        ctx.close()
    b.close()
print('FAILS',[k for k,v in res.items() if not v])
