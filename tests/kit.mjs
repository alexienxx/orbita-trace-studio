// Start from the archive and a trusted digest, not a local dist directory.
// Never execute the SDK, a captured job, or the user's browser profile.
import assert from 'node:assert/strict'
import {verifyKit} from '../tools/verify-kit.mjs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,lstat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium,firefox,webkit} from 'playwright-core'

const [file,digest,...targets]=process.argv.slice(2)
assert(file && /^[a-f0-9]{64}$/.test(digest),'Provide a ZIP and the independent full SHA-256')
const info=await lstat(file)
assert(info.isFile() && info.size<2*1024*1024)
const pin=process.env.ORBITA_TRUSTED_KEY_SHA256
const archive=pin===undefined ? await readFile(file) : await verifyKit(file,digest,pin)
const hash=data=>createHash('sha256').update(data).digest('hex')
assert.equal(hash(archive),digest,'Archive digest mismatch')
const root=await mkdtemp(join(tmpdir(),'ORBITA kit # '))
const win=process.platform==='win32'
const names=['Orbita.html','Orbita-Check.html','START-HERE.txt','LICENSE','NOTICE','kit.cdx.json']
execFileSync(win?'py':'python3',[...(win?['-3.11']:[]),'-I','-B','-c',[
  'import io,sys,pathlib,zipfile',
  'root=pathlib.Path(sys.argv[1])',
  'with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:',
  '    if z.namelist()!=sys.argv[2:]: raise ValueError("Unexpected kit members")',
  '    for entry in z.infolist():',
  '        if entry.compress_type or entry.file_size>1048576 or entry.external_attr>>16!=0o100600: raise ValueError("Unexpected kit type")',
  '        with (root/entry.filename).open("xb") as f: f.write(z.read(entry))'
].join('\n'),root,...names],{input:archive,windowsHide:true})
const [app,check,guide,license,notice,bom]=await Promise.all(names.map(n=>readFile(join(root,n))))
assert.equal(hash(license),'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30')
assert.match(notice.toString(),/Original concept and design/)
assert.match(guide.toString(),/ENGLISH[\s\S]*ITALIANO/)
const manifest=JSON.parse(bom)
assert.deepEqual(manifest.metadata.component.licenses,[{license:{id:'Apache-2.0'}}])
assert.equal(manifest.bomFormat,'CycloneDX')
assert.equal(manifest.specVersion,'1.6')
assert.equal(manifest.metadata.component.name,'orbita-trace-studio')
assert.deepEqual(manifest.components.map(c=>[c.name,c.hashes,c.version]),
  [app,check,guide,license,notice].map((data,i)=>[names[i],[{alg:'SHA-256',content:hash(data)}],manifest.metadata.component.version]))
assert.deepEqual(Buffer.from(check.toString().match(/atob\('([A-Za-z0-9+/=]+)'\)/)[1],'base64'),app)
const url=pathToFileURL(join(root,names[0])).href
const probe='https://orbita.invalid/blocked'
for(const name of targets.length?targets:['chromium','firefox','webkit']){
  const engine={chromium,firefox,webkit,chrome:chromium,msedge:chromium}[name]
  const browser=await engine.launch(engine===chromium?{channel:name,args:['--mute-audio']}:{} )
  try{
    const context=await browser.newContext({serviceWorkers:'block'})
    const traffic=[]
    context.on('request',req=>{if(req.url()!==url)traffic.push(req.url()===probe?'control':'unexpected')})
    // Route all HTTP(S) requests to an abort before the network, including the control.
    let intercepted=0
    await context.route(/^https?:/,route=>{intercepted++;return route.abort()})
    const control=await context.newPage()
    await assert.rejects(control.goto(probe,{timeout:5000}))
    await control.close()
    assert.equal(intercepted,1)
    assert.deepEqual(traffic,['control'])
    const page=await context.newPage()
    page.setDefaultTimeout(7500)
    page.on('pageerror',()=>traffic.push('page error'))
    await page.goto(url)
    const $=s=>page.locator(s)
    await $('#timeline button').first().waitFor()
    assert((await $('footer').textContent()).includes(manifest.metadata.component.version))
    const idle=async()=>{
      assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length]),[0,0])
      assert.deepEqual(await context.cookies(),[])
      assert.deepEqual(traffic,['control'])
      assert.equal(intercepted,1)
    }
    await idle()
    await $('#guide summary').click()
    const result=page.waitForEvent('download')
    await $('#example').click()
    const saved=join(root,name+'.ndjson')
    await (await result).saveAs(saved)
    await $('#guide summary').click()
    await $('#reset').click()
    await idle()
    await $('#upload').setInputFiles(saved)
    await page.waitForFunction(()=>document.querySelector('#timeline button')!==null)
    await $('#runs').selectOption({label:'Signals'})
    assert.equal(await $('#signals button').count(),4)
    await $('#filter').fill('Stage')
    await $('#reset').click()
    assert.equal(await $('#filter').inputValue(),'')
    assert.equal(await $('#timeline button').count(),0)
    await idle()
    console.log(name,manifest.metadata.component.version,'ZIP, inventory, offline round trip, network control and clear passed')
  }finally{await browser.close()}
}
