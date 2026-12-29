import {Script} from 'node:vm'
// Build the standalone browser check. Embed the unchanged local viewer.
import {emit} from '../build.mjs'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const read=f=>readFileSync(f,'utf8').replaceAll('\r\n','\n')
const hash=(text,fmt='base64')=>createHash('sha256').update(text).digest(fmt)
const viewer=read('Orbita.html')
if(!viewer.includes("connect-src 'none'") || /Authorization|fetch\(|XMLHttpRequest|new WebSocket/.test(viewer))
  throw Error('Standalone build must be independent of host')
const scripts=Array.from(viewer.matchAll(/<script>([\s\S]*?)<\/script>/g))
if(scripts.length!==1 || !viewer.includes("script-src 'sha256-"+hash(scripts[0][1])+"'"))throw Error('Viewer script mismatch')
const script=read('tests/portable.js').replace('__HTML__',()=>Buffer.from(viewer).toString('base64'))
if(/<\/script/i.test(script))throw Error('Unexpected markup')
new Script(script,{filename:'graphics-check.js'})
const html=read('tests/portable.html').replace('__CHECK__',hash(script)).replace('__VIEWER__',hash(scripts[0][1]))
  .replace('__DIGEST__',hash(viewer,'hex')).replace('__SCRIPT__',()=>script)
emit('dist/Orbita-Check.html',html)
console.log('Orbita-Check.html',hash(html,'hex'))

// Inventory only the standalone desktop kit. Build tools and browsers are not shipped.
const {name,version}=JSON.parse(read('package.json'))
const docs=['START-HERE.txt','LICENSE','NOTICE'].map(path=>[path,read(path)])
if(hash(docs[1][1],'hex')!=='cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30')
  throw Error('Unexpected Apache license text')
for(const [path,text] of docs)emit('dist/'+path,text)
const components=[['Orbita.html',viewer],['Orbita-Check.html',html],...docs].map(([file,text])=>({
  type:'file','bom-ref':file,name:file,version,
  hashes:[{alg:'SHA-256',content:hash(text,'hex')}]
}))
const bom={
  bomFormat:'CycloneDX',specVersion:'1.6',version:1,
  metadata:{component:{type:'application',name,version,'bom-ref':'desktop-kit',licenses:[{license:{id:'Apache-2.0'}}]}},
  components,
  dependencies:[{ref:'desktop-kit',dependsOn:components.map(c=>c.name)},
    ...components.map(c=>({ref:c.name,dependsOn:c.name==='Orbita-Check.html'?['Orbita.html']:[]}))]
}
emit('dist/kit.cdx.json',JSON.stringify(bom,null,2)+'\n')
