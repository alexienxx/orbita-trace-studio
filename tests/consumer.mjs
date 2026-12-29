// End-user smoke run against the actual portable HTML and examples in this checkout.
// Requires the browser binaries to be provisioned locally. Never downloads them.
import {chromium,firefox,webkit} from 'playwright-core'
import {execFileSync} from 'node:child_process'
import {readFile,mkdtemp,copyFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {parse} from '../src/trace.js'

const cwd=await mkdtemp(join(tmpdir(),'ORBITA test # città '))
const app=join(cwd,'Orbita.html')
await copyFile('Orbita.html',app)
const url=pathToFileURL(app).href
const {version}=JSON.parse(await readFile('package.json','utf8'))
const win=process.platform==='win32'
const py=win?'py':'python3'
const pyOpts=win?['-3.11','-B']:['-B']
const cases=[
  [py,[...pyOpts,resolve('examples/checkout.py')],'checkout.ndjson','Checkout'],
  [py,[...pyOpts,resolve('examples/pipeline.py')],'pipeline.ndjson','PythonBatch'],
  [process.execPath,[resolve('examples/pipeline.mjs')],'node-pipeline.ndjson','NodeBatch']
]
for(const [cmd,args,file,run] of cases){
  const opts={cwd,windowsHide:true,stdio:'pipe'}
  execFileSync(cmd,args,opts)
  const data=await readFile(join(cwd,file),'utf8')
  const [record]=parse(data)
  assert.equal(record.id,run)
  if(run==='Checkout'){
    const [root]=record.items
    assert.equal(root.name,'checkout')
    for(const name of ['quantities','price']){
      const children=record.items.filter(x=>x.name===name)
      assert.equal(children.length,1)
      assert.deepEqual(children[0].after,[root.id])
    }
  }else{
    assert.equal(record.items.length,run==='NodeBatch'?7:5)
    assert(record.items.every(e=>e.status==='ok'))
    const root=record.items[0]
    const branches=record.items.filter(e=>e.after.includes(root.id))
    assert.equal(branches.length,2)
    assert(branches.every(e=>record.items.some(child=>child.after.includes(e.id))))
  }
  assert.throws(()=>execFileSync(cmd,args,opts),err=>err.status===1&&/exists/.test(err.stderr)&&!err.stderr.toString().includes(cwd))
  assert.equal(await readFile(join(cwd,file),'utf8'),data)
  console.log(run,record.items.length,'records, repeat protected')
}

const selected=process.argv.slice(2)
const targets=selected.length?selected:win?['chromium','chrome','msedge','firefox','webkit']:['chromium','firefox','webkit']
let failed=0
for(const name of targets){
  let browser
  try{
    const engine={chrome:chromium,msedge:chromium,chromium,firefox,webkit}[name]
    const opts={headless:true}
    if(engine===chromium)Object.assign(opts,{channel:name,args:['--mute-audio']})
    browser=await engine.launch(opts)
    // Windows WebKit 26 rejects both file: and local Blob reads under
    // protocol offline. Keep the strict reproduction as a separate release check.
    const strict=process.env.STRICT_OFFLINE==='1'||!win||engine!==webkit
    const page=await browser.newPage({offline:strict,viewport:{width:1366,height:768}})
    await page.route(/^https?:/,route=>route.abort())
    const issues=[]
    // Keep interception active across successive imports. Toggling the
    // browser subscription at every click can miss Firefox's chooser.
    let prompts=0
    page.on('filechooser',()=>{prompts++})
    page.on('pageerror',e=>issues.push(e.message))
    page.on('request',req=>{if(req.url()!==url)issues.push('external request')})
    page.setDefaultTimeout(7500)
    const $=s=>page.locator(s)
    await page.goto(url+'#list')
    assert.equal(await $('#quality').inputValue(),'list')
    assert.equal(await $('#timeline button').count(),8)
    assert.deepEqual(await $('canvas').evaluateAll(all=>all.map(c=>[c.width,c.height])),[[0,0],[0,0]])
    await $('#timeline button').last().click()
    await $('#quality').selectOption('Eco')
    assert.equal(await $('#count').innerText(),'8 / 8')
    assert(Number(await $('#base').getAttribute('width'))>0)
    await page.goto(url)
    await page.reload()
    console.log(name,strict?'protocol offline + URL blocking':'URL blocking only')
    await page.waitForFunction(()=>document.querySelector('#profile').title.includes('p90'))
    assert.match(await $('#summary').innerText(),/954 ms/)
    assert((await $('footer').textContent()).includes(version))
    assert(await $('#startup').isHidden())
    await $('#guide summary').click()
    assert.match(await $('#fileSupport').innerText(),/Follow file|Reopen the file/)
    const sampleDownload=page.waitForEvent('download')
    await $('#example').click()
    const sample=await sampleDownload
    assert.equal(sample.suggestedFilename(),'Orbita-example.ndjson')
    assert.equal(await readFile(await sample.path(),'utf8'),(await readFile('examples/launch.ndjson','utf8')).replaceAll('\r\n','\n'))
    await $('#guide summary').click()
    await $('#quality').selectOption('list')
    await $('#seek').focus()
    await page.keyboard.press('ArrowRight')
    assert.equal(await $('#count').innerText(),'2 / 8')
    assert(await $('#stage').isHidden())
    assert.deepEqual(await page.locator('canvas').evaluateAll(all=>all.map(c=>c.width*c.height)),[0,0])
    await $('#detail button').first().click()
    assert.equal(await $('#eventName').innerText(),'Gateway')
    await $('#speed').selectOption('4')
    await $('#play').click()
    await page.waitForFunction(()=>document.querySelector('#count').textContent==='8 / 8')
    await $('#reset').click()
    await $('#sampleBtn').click()
    assert.equal(await $('#quality').inputValue(),'list')
    assert.equal(await $('#base').getAttribute('width'),'0')
    await $('#bench').click()
    await page.waitForFunction(()=>document.querySelector('#profile').title.includes('p90'))
    assert(await $('#stage').isVisible())
    assert(Number(await $('#base').getAttribute('width'))>0)
    const key=k=>page.keyboard.press(k)
    const focused=selector=>page.evaluate(s=>document.activeElement.matches(s),selector)
    await $('#filter').focus()
    await key('Tab')
    assert(await focused('#timeline button:first-child'))
    await key('End')
    assert(await focused('#timeline button:last-child'))
    await key('Home')
    for(let i=0;i<4;i++)await key('ArrowDown')
    await key('Enter')
    assert.equal(await $('#eventName').innerText(),'Checkout')
    assert.match(await $('#seek').getAttribute('aria-valuetext'),/5 of 8/)
    assert.equal(await $('#timeline button[tabindex="0"]').count(),1)
    await $('#inspect').click()
    assert(await focused('#inspector'))
    assert.equal(await $('#detail button').count(),2)
    await $('#detail button').last().click()
    assert.equal(await $('#eventName').innerText(),'Pricing')
    assert.equal(await $('#count').innerText(),'4 / 8')
    await $('#diagram').click()
    assert(await focused('#seek'))
    await $('#filter').fill('api.py')
    assert.equal(await $('#matches').innerText(),'2 of 8 events')
    await key('Tab')
    await key('ArrowDown')
    await key('Enter')
    assert.equal(await $('#eventName').innerText(),'Delivery')
    await $('#sampleBtn').click()
    assert.equal(await $('#audio').getAttribute('aria-pressed'),'false')
    for(const preset of ['Eco','Studio','Ultra']){
      await $('#quality').selectOption(preset)
      await $('#runs').selectOption({label:'Signals'})
      assert.equal(await $('#signals button').count(),4)
      await $('#speed').selectOption('4')
      await $('#play').click()
      await page.waitForFunction(()=>document.querySelector('#count').textContent==='17 / 17')
      assert.match(await $('#profile').innerText(),new RegExp(preset))
      assert.equal(await $('#play').innerText(),'▶')
    }
    // An empty-looking search can still hold an undo record in the old control.
    const search=$('#filter')
    const edit=async()=>{
      await search.fill('Module 15')
      await search.fill('')
    }
    const checkBoundary=async()=>{
      assert.equal(await search.inputValue(),'')
      await search.press('ControlOrMeta+z')
      assert.equal(await search.inputValue(),'','Previous filter restored across trace boundary')
    }
    await edit()
    await $('#runs').selectOption({index:0})
    await checkBoundary()
    await edit()
    await $('#reset').click()
    await $('#sampleBtn').click()
    await checkBoundary()
    await edit()
    const picker=await page.evaluate(()=>typeof window.showOpenFilePicker==='function')
    if(!picker){
      assert.equal(await $('#follow').innerText(),'Refresh file')
      const refreshed=page.waitForEvent('filechooser')
      await $('#follow').click()
      assert.match(await $('#status').innerText(),/Open trace/)
      await (await refreshed).setFiles(join(cwd,cases[0][2]))
      await page.waitForFunction(id=>document.querySelector('#runs option')?.textContent===id,cases[0][3])
      assert.equal(prompts,1)
      await checkBoundary()
      await $('#reset').click()
    }
    for(const [,,file,run] of cases){
      const chooser=page.waitForEvent('filechooser')
      await $('#open').click()
      await (await chooser).setFiles(join(cwd,file))
      await page.waitForFunction(id=>document.querySelector('#runs option')?.textContent===id,run)
      await checkBoundary()
      assert.equal(await $('#timeline button').count(),parse(await readFile(join(cwd,file),'utf8'))[0].items.length)
      await $('#timeline button').last().click()
      assert.match(await $('#detail').innerText(),/Linked from/)
      const download=page.waitForEvent('download')
      await $('#export').click()
      const csv=await readFile(await (await download).path(),'utf8')
      assert(csv.includes(run+',')&&!csv.includes(cwd))
      await $('#reset').click()
      assert.equal(await $('#timeline button').count(),0)
      for(const field of ['eventName','eventInfo','matches','detail'])
        assert.equal(await $('#'+field).textContent(),'')
      assert.equal(await $('#seek').getAttribute('aria-valuetext'),null)
      assert(await $('#selection').isHidden())
      assert(await $('#diagram').isHidden())
    }
    assert.equal(prompts,cases.length+(picker?0:1))
    await $('#sampleBtn').click()
    await page.setViewportSize({width:390,height:844})
    const audio=await page.evaluate(()=>typeof AudioContext==='function')
    await $('#audio').click()
    if(audio){
      await $('#routing').click()
      assert.equal(await $('#routes select').count(),6)
    }else{
      assert.match(await $('#audioNote').innerText(),/Sound unavailable/)
      assert.equal(await $('#audio').getAttribute('aria-pressed'),'false')
      assert(await $('#mix').isHidden())
    }
    await $('#tune').click()
    for(const width of [390,320,768]){
      await page.setViewportSize({width,height:844})
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      assert(await $('#inspect').isVisible())
    }
    await page.setViewportSize({width:390,height:844})
    if(audio)await $('#audio').click()
    assert.deepEqual(issues,[])
    console.log(name,browser.version(),'3 presets, 3 traces, CSV, narrow layout · native picker',picker,'audio UI',audio)
    if(!audio||!strict){
      console.warn('LIMITED · strict offline and audio required for full qualification')
      if(process.env.REQUIRE_FULL==='1')throw Error('Missing capability')
    }
  }catch(e){
    failed++
    console.error(name,browser?.version(),e.message.slice(0,800),e.stack.split('\n').at(-1))
  }finally{if(browser)await browser.close()}
}
if(failed)throw Error(failed+' browser checks failed')
