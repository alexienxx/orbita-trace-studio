// Real offline tab, picker, download and history navigation. Synthetic traces only.
import {chromium,firefox,webkit} from 'playwright-core'
import {mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

const root=await mkdtemp(join(tmpdir(),'orbita local check '))
const viewer=pathToFileURL('Orbita.html').href
const neighbor=join(root,'blank.html')
await writeFile(neighbor,'<!doctype html><title>Local page</title>',{flag:'wx'})
const local=pathToFileURL(neighbor).href
const engines={chromium,firefox,webkit,chrome:chromium,msedge:chromium}
const requested=process.argv.slice(2)
for(const name of requested.length?requested:['chromium','firefox','webkit']){
  const engine=engines[name]
  const b=await engine.launch(engine===chromium?{channel:name,args:['--mute-audio']}:{} )
  try{
    const offline=process.env.STRICT_OFFLINE==='1'||process.platform!=='win32'||engine!==webkit
    const ctx=await b.newContext({offline,viewport:{width:320,height:780},reducedMotion:'reduce'})
    const unexpected=[]
    ctx.on('request',req=>{if(![viewer,local].includes(req.url()))unexpected.push('request')})
    await ctx.route(/^https?:/,r=>r.abort())
    const p=await ctx.newPage()
    p.setDefaultTimeout(7500)
    p.on('pageerror',()=>unexpected.push('page error'))
    const $=s=>p.locator(s)
    const storage=async()=>{
      assert.deepEqual(await p.evaluate(()=>[localStorage.length,sessionStorage.length]),[0,0])
      assert.deepEqual(await ctx.cookies(),[])
      assert.deepEqual(unexpected,[])
    }
    await p.goto(viewer)
    await $('#reset').click()
    await storage()
    assert.equal(await $('#timeline button').count(),0)
    assert.equal(await $('#audio').getAttribute('aria-pressed'),'false')
    await $('#guide summary').click()
    assert(await p.evaluate(()=>document.documentElement.scrollWidth===innerWidth))
    const result=p.waitForEvent('download')
    await $('#example').click()
    const out=join(root,name+'.ndjson')
    await (await result).saveAs(out)
    assert.equal(await readFile(out,'utf8'),(await readFile('examples/launch.ndjson','utf8')).replaceAll('\r\n','\n'))
    await $('#guide summary').click()
    if(engine===chromium)await p.emulateMedia({forcedColors:'active',reducedMotion:'reduce'})
    await $('#quality').selectOption('list')
    const pick=p.waitForEvent('filechooser')
    await $('#open').click()
    await (await pick).setFiles(out)
    await p.waitForFunction(()=>document.querySelector('#source').textContent.startsWith('Local file'))
    assert.equal(await $('#timeline button').count(),8)
    await $('#filter').fill('Checkout')
    assert.equal(await $('#timeline button').count(),1)
    await $('#filter').press('Tab')
    assert(await $('#timeline button').evaluate(el=>el===document.activeElement))
    if(engine===chromium){
      assert(await p.evaluate(()=>matchMedia('(forced-colors: active)').matches))
      const outline=await $('#timeline button').evaluate(el=>getComputedStyle(el).outlineStyle)
      assert.equal(outline,'dashed')
    }
    await p.keyboard.press('Enter')
    assert.equal(await $('#detail button').count(),2)
    assert.equal(await $('#base').getAttribute('width'),'0')
    await storage()
    await p.goto(local)
    await p.goBack()
    await $('#reset').waitFor()
    assert.equal(await $('#filter').inputValue(),'')
    assert.doesNotMatch(await $('#source').innerText(),/Local file/i)
    await storage()
    const plain=await b.newPage({offline,javaScriptEnabled:false})
    await plain.goto(viewer)
    assert.match(await plain.locator('#startup').innerText(),/JavaScript enabled/)
    console.log(name,b.version(),'protocol offline',offline,'first launch, guide, file round trip, list, back, storage and no-JS message passed')
  }finally{await b.close()}
}
