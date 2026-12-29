// Real viewer with synthetic display changes. These are browser emulations,
// not physical monitor or driver qualification. No browser profile is reused.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'

const browser=await chromium.launch({channel:'chromium',args:['--disable-gpu','--mute-audio']})
try{
  const page=await browser.newPage({offline:true,viewport:{width:960,height:720}})
  page.setDefaultTimeout(7500)
  const url=pathToFileURL('Orbita.html').href
  const errors=[]
  page.on('pageerror',()=>errors.push('page error'))
  page.on('request',req=>{if(req.url()!==url)errors.push('unexpected request')})
  const $=s=>page.locator(s)
  const sizes=()=>$('canvas').evaluateAll(cs=>cs.map(c=>[c.width,c.height]))
  const settle=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
  const client=await page.context().newCDPSession(page)
  await page.goto(url)
  await $('#quality').selectOption('Ultra')
  await $('#timeline button').last().click()
  await $('#filter').fill('Gate')
  const width=await $('#stage').evaluate(el=>el.clientWidth)
  for(const dpr of [2,1.25,1]){
    await client.send('Emulation.setDeviceMetricsOverride',{width:960,height:720,deviceScaleFactor:dpr,mobile:false})
    try{
      await page.waitForFunction(w=>document.querySelector('#lights').width===w,Math.floor(width*dpr))
    }catch(error){
      console.error('Requested DPR',dpr,'original width',width,await page.evaluate(()=>({
        dpr:window.devicePixelRatio,styleWidth:document.querySelector('#stage').clientWidth,
        width:document.querySelector('#lights').width,profile:document.querySelector('#profile').textContent,
        resolutionMatches:matchMedia('(resolution: '+window.devicePixelRatio+'dppx)').matches
      })))
      throw error
    }
    const [base,lights]=await sizes()
    assert.deepEqual(base,lights)
    assert.equal(base[0],Math.floor(width*dpr))
  }
  // Stress the drawing area without allocating an equally huge physical screen.
  for(const [w,h] of [[18000,330],[330,18000],[0,330],[900,390]]){
    await $('#stage').evaluate((el,[w,h])=>{
      el.style.width=w+'px'
      el.style.height=h+'px'
    },[w,h])
    await settle()
    const [base,lights]=await sizes()
    assert.deepEqual(base,lights)
    if(w){
      assert(base.every(n=>n>0 && n<=4096))
      assert(base[0]*base[1]<=4200000)
    }else assert.deepEqual(base,[0,0])
  }
  await page.emulateMedia({forcedColors:'active',reducedMotion:'reduce'})
  await page.goto(url+'#list')
  await $('#stage').waitFor({state:'hidden'})
  assert.deepEqual(await sizes(),[[0,0],[0,0]])
  assert.equal(await $('#filter').inputValue(),'Gate')
  assert.equal(await $('#count').innerText(),'8 / 8')
  await $('#bench').click()
  assert.match(await $('#profile').innerText(),/Eco/)
  assert.equal(await $('#count').innerText(),'8 / 8')
  assert.deepEqual(errors,[])
  console.log('Software path · DPR 1/2/1.25/1 · wide, tall, hidden, text only and recovery passed')
}finally{await browser.close()}
