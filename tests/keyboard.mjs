import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'

const browser=await chromium.launch({channel:process.argv[2]||'chrome',args:['--mute-audio']})
try{
  const url=pathToFileURL('Orbita.html').href
  const p=await browser.newPage({offline:true,viewport:{width:360,height:720},forcedColors:'active',reducedMotion:'reduce'})
  const issues=[]
  p.on('pageerror',()=>issues.push('page error'))
  p.on('request',r=>{if(r.url()!==url)issues.push('unexpected request')})
  p.setDefaultTimeout(7500)
  await p.goto(url+'#list')
  const rows=p.locator('#timeline button')
  assert.equal(await rows.count(),8)
  await rows.first().focus()
  await p.keyboard.press('ArrowDown')
  assert.equal(await rows.nth(1).evaluate(b=>b===document.activeElement),true)
  await p.keyboard.press('Enter')
  assert.equal(await p.locator('#eventName').textContent(),'Catalog')
  assert.equal(await p.locator('#count').textContent(),'2 / 8')
  assert.equal(await p.locator('#timeline button[tabindex="0"]').count(),1)
  assert.deepEqual(await p.locator('canvas').evaluateAll(all=>all.map(c=>[c.width,c.height])),[[0,0],[0,0]])
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  const reset=p.getByRole('button',{name:'Clear',exact:true})
  await reset.focus()
  await p.keyboard.press('Enter')
  assert.equal(await rows.count(),0)
  assert.equal(await p.locator('#eventName').textContent(),'')
  assert.deepEqual(issues,[])
  console.log('Keyboard selection, narrow layout, forced colors, List only and reset passed')
}finally{await browser.close()}
