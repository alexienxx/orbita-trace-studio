// Real local append, including a sibling reported after a later-starting call.
import {chromium} from 'playwright-core'
import {appendFile,mkdtemp,writeFile,readFile,stat,utimes} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

const file=join(await mkdtemp(join(tmpdir(),'orbita-arrivals-')),'events.ndjson')
const span=(id,start,parent,run='A')=>JSON.stringify({
  id,run,name:id,file:id+'.py',start,ms:0,phase:'work',after:parent?[parent]:[]
})+'\n'
await writeFile(file,span('root',0)+span('left',200,'root')+span('right',300,'root'))
const browser=await chromium.launch({channel:process.argv[2]||'chromium',args:['--mute-audio']})
try{
  const page=await browser.newPage({offline:true,viewport:{width:1600,height:940}})
  const url=pathToFileURL('Orbita.html').href
  const issues=[]
  page.on('request',req=>{if(req.url()!==url)issues.push('external request')})
  page.on('pageerror',()=>issues.push('page error'))
  const cdp=await page.context().newCDPSession(page)
  let cues=0
  await cdp.send('WebAudio.enable')
  cdp.on('WebAudio.audioNodeCreated',e=>{if(e.node.nodeType==='AudioBufferSource')cues++})
  const $=s=>page.locator(s)
  page.setDefaultTimeout(7500)
  await page.goto(url)
  await $('#audio').click()
  const data={items:[],files:[file],dragOperationsMask:1}
  for(const type of ['dragEnter','dragOver','drop'])
    await cdp.send('Input.dispatchDragEvent',{type,x:200,y:300,data})
  const wait=async n=>{
    await page.waitForFunction(n=>document.querySelectorAll('#timeline button').length===n,n)
    await page.waitForTimeout(900)
  }
  await wait(3)
  assert.equal(cues,0)
  const motion=page.evaluate(async()=>{
    const canvas=document.querySelector('#lights'),ctx=canvas.getContext('2d')
    const frames=new Set(),deadline=performance.now()+4000
    let leftmost=canvas.width,advance=0
    while(performance.now()<deadline && (frames.size<4 || advance<.08)){
      await new Promise(resolve=>requestAnimationFrame(resolve))
      if(document.querySelectorAll('#timeline button').length!==4)continue
      // Measure actual nontransparent pixel locations, without saving pixels.
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data
      let sum=0,left=canvas.width
      for(let i=3;i<pixels.length;i+=4)if(pixels[i]){
        sum+=i
        left=Math.min(left,(i>>2)%canvas.width)
      }
      if(left===canvas.width)continue
      frames.add(sum)
      leftmost=Math.min(leftmost,left)
      advance=Math.max(advance,(left-leftmost)/canvas.width)
    }
    return {frames:frames.size,advance}
  })
  await appendFile(file,span('early',100,'root'))
  await wait(4)
  const movement=await motion
  assert(movement.frames>=4,'a live append must change the overlay through multiple frames')
  // The root sits left of its new child. A pulsing selection ring alone
  // cannot traverse eight percent of the 1600px viewport.
  assert(movement.advance>=.08,'the light must progress along the link to the new child')
  console.log('Linked arrival',movement)
  const late={cues,selected:await $('#detail strong').innerText(),count:await $('#count').innerText()}
  await $('#files button').filter({hasText:'right.py'}).click()
  const fileFocus=await $('#detail strong').innerText()
  await appendFile(file,span('newRoot',0,null,'B')+span('child',50,'newRoot','B'))
  await wait(2)
  assert.equal(await $('#runs option:checked').innerText(),'B')
  await $('#timeline button').first().click()
  const baseline=cues
  await appendFile(file,span('another',310,'root'))
  await page.waitForTimeout(1800)
  assert.equal(cues,baseline)
  assert.equal(await $('#detail strong').innerText(),'newRoot')
  assert.equal(await $('#runs option:checked').innerText(),'B')
  await $('#runs').selectOption({label:'A'})
  assert.equal(await $('#timeline button').count(),5)
  // Force a stable, coarse timestamp before replacing the prefix in place.
  const stamp=new Date('2020-03-01T10:00:00Z')
  await utimes(file,stamp,stamp)
  await page.waitForTimeout(1700)
  const before=await stat(file)
  await writeFile(file,(await readFile(file,'utf8')).replaceAll('root','edit'))
  await utimes(file,stamp,stamp)
  const after=await stat(file)
  assert.equal(after.size,before.size)
  assert.equal(after.mtimeMs,before.mtimeMs)
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('File replaced'))
  assert.equal(await $('#source').textContent(),'Stopped · Last valid snapshot')
  assert.equal(await $('#timeline button').count(),5)
  assert.match(await $('#timeline').textContent(),/root/)
  assert.doesNotMatch(await $('#timeline').textContent(),/edit/)
  await $('#audio').click()
  await $('#sampleBtn').click()
  await $('#timeline button').last().click()
  const ring=()=>$('#lights').evaluate(c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(x=>x>0))
  assert(await ring())
  await page.setViewportSize({width:390,height:844})
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  const visible=await ring()
  console.log({late,fileFocus,visible})
  assert.deepEqual(late,{cues:1,selected:'early',count:'2 / 4'})
  assert.equal(fileFocus,'right')
  assert(visible,'selection lost across viewport change')
  assert.deepEqual(issues,[])
}finally{await browser.close()}
