// Real local page. No substituted browser APIs, third-party workloads or profiles.
import {chromium,firefox,webkit} from 'playwright-core'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

const file='dist/Orbita-Check.html'
const url=pathToFileURL(file).href
const packaged=await readFile(file,'utf8')
const source=await readFile('Orbita.html')
assert.deepEqual(Buffer.from(packaged.match(/atob\('([A-Za-z0-9+/=]+)'\)/)[1],'base64'),source)
const digest=createHash('sha256').update(source).digest('hex')
const selected=process.argv.slice(2)
const engines={chromium,firefox,webkit,chrome:chromium,msedge:chromium}
let failed=0
for(const name of selected.length?selected:['chromium','firefox','webkit']){
  const engine=engines[name]
  const browser=await engine.launch(engine===chromium?{channel:name,args:['--mute-audio']}:{})
  try{
    const offline=process.env.STRICT_OFFLINE==='1'||process.platform!=='win32'||engine!==webkit
    const page=await browser.newPage({offline,viewport:{width:1280,height:840},deviceScaleFactor:2})
    const errors=[]
    await page.route(/^https?:/,route=>route.abort())
    page.on('pageerror',()=>errors.push('page error'))
    page.on('request',req=>{if(req.url()!==url)errors.push('unexpected request')})
    page.setDefaultTimeout(7500)
    await page.goto(url)
    const $=s=>page.locator(s)
    const clean=async()=>{
      assert.equal(await $('iframe,article').count(),0)
      assert.equal(await $('#advice').textContent(),'')
      assert(await $('#save').isHidden())
      assert(await $('#clear').isDisabled())
      assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length]),[0,0])
    }
    await clean()
    await $('#start').click()
    await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Testing Eco'))
    await $('#clear').click()
    await clean()
    await $('#start').click()
    await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Testing Eco'))
    await page.setViewportSize({width:390,height:844})
    await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('incomplete'))
    await clean()
    if(name!=='firefox')await page.setViewportSize({width:1280,height:840})
    else await page.emulateMedia({reducedMotion:'reduce'})
    await $('#start').click()
    await page.waitForFunction(()=>!document.querySelector('iframe'),null,{timeout:65000})
    assert.match(await $('#status').innerText(),/4 replays complete/)
    const advice=await $('#advice').innerText()
    assert.match(advice,/Graphics → (Auto|Eco|List only)/)
    if(name==='firefox')assert.doesNotMatch(advice,/Graphics → Auto/)
    assert.match(advice,await page.evaluate(()=>typeof window.showOpenFilePicker==='function')?/Follow file/:/Open trace/)
    assert.equal(await $('article').count(),4)
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    const saving=page.waitForEvent('download')
    await $('#save').click()
    const download=await saving
    assert.equal(download.suggestedFilename(),'Orbita-check.json')
    const report=JSON.parse(await readFile(await download.path(),'utf8'))
    assert.deepEqual(Object.keys(report),['version','viewer','scope','audioAPI','reducedMotion','results'])
    assert.equal(report.viewer,digest)
    assert.equal(report.scope,'browser-only')
    assert.equal(report.audioAPI,await page.evaluate(()=>typeof AudioContext==='function'))
    assert.equal(report.reducedMotion,name==='firefox')
    assert.deepEqual(report.results.map(r=>r.mode),['Eco','Studio','Ultra','Auto'])
    for(const row of report.results){
      assert.deepEqual(Object.keys(row),['mode','preset','events','elapsedMs','p90Ms','canvasMiB'])
      assert.equal(row.events,17)
      assert(row.elapsedMs>=3000 && row.p90Ms>0 && row.canvasMiB>0)
      if(row.mode!=='Auto')assert.equal(row.preset,row.mode)
      else if(name==='firefox')assert.equal(row.preset,'Eco')
    }
    await $('#clear').click()
    await clean()
    assert.deepEqual(errors,[])
    console.log(name,browser.version(),'offline',offline,'audio API',report.audioAPI,'Auto',report.results.at(-1).preset,'cancel, resize, 4 replays, report and reset passed')
    if(process.env.REQUIRE_FULL==='1')assert(offline && report.audioAPI,'Limited browser capabilities')
  }catch(e){
    failed++
    console.error(name,e.name,e.message.split('\n')[0].replace(/file:\/\/.*/,'local page').slice(0,120))
  }finally{await browser.close()}
}
if(failed)throw Error(failed+' portable checks failed')
