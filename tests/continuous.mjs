// Optional sustained file test. Run with node tests/continuous.mjs from the checkout.
import assert from 'node:assert/strict'
import {mkdtemp,readFile,appendFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright-core'
const dir=await mkdtemp(join(tmpdir(),'orbita-continuity-'))
const url=pathToFileURL('Orbita.html').href
const file=join(dir,'continuous.ndjson')
const b=await chromium.launch({channel:'chromium',args:['--mute-audio']})
try {
 const p=await b.newPage({offline:true,viewport:{width:1366,height:768}})
 const cdp=await p.context().newCDPSession(p)
 const errors=[]
 p.on('pageerror',()=>errors.push('error'));p.on('request',req=>{if(req.url()!==url)errors.push('request')})
 await p.goto(url)
 const $=s=>p.locator(s)
 const data={items:[],files:[file],dragOperationsMask:1}
 await writeFile(file,'')
 for(const type of ['dragEnter','dragOver','drop'])await cdp.send('Input.dispatchDragEvent',{type,x:200,y:300,data})
 let count=0
 const wait=async n=>p.waitForFunction(n=>document.querySelector('#count').textContent.endsWith(' / '+n),n,{timeout:9000})
 const make=()=>{const id=++count;return JSON.stringify({id:'s'+id,run:'Run',name:id%32?'Work':'Marker',start:id%2?10000+id:id,phase:'work',ms:5,after:[]})+'\n'}
 for(let batch=0;batch<32;batch++){
   let text=Array.from({length:32},make).join('')
   if(batch%4===0){
     await appendFile(file,text.slice(0,20))
     await p.waitForTimeout(1100)
     text=text.slice(20)
   }
   await appendFile(file,text)
   await wait(count)
   if(batch===0)await $('#filter').fill('Marker')
   assert.equal(await $('#timeline button').count(),batch+1)
   assert.equal(await $('#detail strong').textContent(),'Marker')
   if(batch%5===1){
     await $('#upload').setInputFiles({name:'invalid.ndjson',mimeType:'text/plain',buffer:Buffer.from('broken\n')})
     await p.waitForFunction(()=>document.querySelector('#status').textContent.includes('Invalid'))
   }
 }
 await $('#filter').fill('')
 assert.equal(await $('#timeline button').count(),1024)
 const [download]=await Promise.all([p.waitForEvent('download'),$('#export').click()])
 const csv=await readFile(await download.path(),'utf8')
 assert.equal(csv.trim().split('\n').length,1025)
 const ids=new Set(csv.trim().split('\n').slice(1).map(row=>row.split(',')[1]))
 assert.equal(ids.size,1024)
 for(let i=1;i<=1024;i++)assert(ids.has('s'+i))
 await $('#reset').click()
 await appendFile(file,make())
 await p.waitForTimeout(1700)
 assert.equal(await $('#timeline button').count(),0)
 assert.deepEqual(errors,[])
 console.log('32 batches, 8 split writes, 7 rejected switches, 1024 distinct CSV IDs, late arrivals, filter and reset passed')
}finally{await b.close()}
