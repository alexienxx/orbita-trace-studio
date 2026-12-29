import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync as file} from 'node:fs'
import {parse,append,layout,MAX_BYTES} from '../src/trace.js'
import {FrameBudget,tier,density} from '../src/glass.js'
const read=f=>file('examples/'+f,'utf8')
const demo=read('launch.ndjson')
const a=demo.split('\n')[0]
const event=JSON.parse(a)
test('elapsed uses wall time, busy uses union, file totals include retries',()=>{
 const [ok,retry]=parse(demo)
 assert.equal(ok.elapsed,954)
 assert.equal(ok.busy,942)
 assert.equal(ok.ids.get('e').depth,3)
 assert.equal(layout(ok).links.length,8)
 assert.equal(retry.errors,1)
 assert.deepEqual(retry.files[0],{name:'stock.rs',count:2,total:472,errors:1,max:360,focus:2})
 assert.equal(retry.items[2].status,'error')
})
test('unrelated roots have no fabricated links and concurrency survives sorting',()=>{
 const [r]=parse(a+'\n'+JSON.stringify({...event,id:'b',ms:200})+'\n'+JSON.stringify({...event,id:'c',start:3,ms:7,after:['a']}))
 assert.equal(r.elapsed,200);assert.equal(r.busy,200)
 assert.equal(layout(r).links.length,1)
})
test('out-of-order, duplicate, malformed and unbounded records fail closed',()=>{
 for(const data of [a+'\n'+a,a.replace('"run"', '"run":"z","run"'),'{',a.repeat(600), ' '.repeat(MAX_BYTES+1)])assert.throws(()=>parse(data))
 for(const change of [{file:'../conf'},{file:'C:/file'},{line:0},{ms:-1},{after:['a']},{after:['missing']},{id:'=a'},{phase:'unknown'},{text:'no'},{name:'<img>'}]){
   assert.throws(()=>parse(JSON.stringify({...event,...change})))
 }
 assert.throws(()=>parse(a,'unsupported'))
})
test('append confirms only whole records, rejects deletion and rotation',()=>{
 const prefix=a+'\n', next=JSON.stringify({...event,id:'b'})
 assert.equal(append(prefix,prefix+next.slice(0,20)),null)
 assert.equal(append(prefix,prefix+next+'\n').runs[0].items.length,2)
 assert.throws(()=>append(prefix,''))
 assert.throws(()=>append(prefix,next+'\n'))
})
test('large graph remains bounded and every event is reachable',()=>{
 const data=Array.from({length:1025},(_,i)=>JSON.stringify({...event,id:String(i),after:i?[String(i-1)]:[]}))
 assert.throws(()=>parse(data.join('\n')))
 const g=layout(parse(data.slice(0,-1).join('\n'))[0])
 assert.equal(g.columns,1024);assert.equal(g.links.length,1023)
})
test('performance tiers and surface ceilings',()=>{
 assert.equal(tier(45,8,16,false),'Eco')
 assert.equal(tier(16,2,16,false),'Eco')
 assert.equal(tier(16,8,16,true),'Eco')
 assert.equal(tier(22,4,8,false),'Studio')
 assert.equal(tier(16,8,8,false),'Ultra')
 for(const [preset,limit] of Object.entries({Eco:850000,Studio:2000000,Ultra:4200000})){
  const pixels=7680*4320*density(7680,4320,4,preset)**2
  assert.ok(pixels<=limit+1)
  for(const [w,h] of [[30720,330],[320,18000],[1366,800]]){
   for(const dpr of [0,undefined,NaN,Infinity,1.25,4]){
    const scale=density(w,h,dpr,preset)
    assert.ok(scale>0 && w*scale<=4096 && h*scale<=4096 && w*h*scale**2<=limit+1)
   }
  }
 }
})

test('frame pressure applies only to sustained work in Auto',()=>{
 const budget=new FrameBudget()
 let mode='Ultra'
 const sample=(n,ms,auto=true)=>{for(let i=0;i<n;i++)mode=budget.observe(mode,ms,auto)}
 sample(20,90,false)
 sample(5,40)
 sample(1,0) // new burst
 sample(5,40)
 assert.equal(mode,'Ultra')
 sample(1,40)
 assert.equal(mode,'Studio')
 sample(20,33.3)
 assert.equal(mode,'Studio')
 sample(6,60)
 assert.equal(mode,'Eco')
 sample(12,10)
 assert.equal(mode,'Eco')
})

test('live preamble waits through empty records only and keeps the prefix',()=>{
 const {complete,runs}=append('','\n\r\n{')
 assert.equal(complete,'\n\r\n')
 assert.deepEqual(runs,[])
 assert.equal(append(complete,complete+a+'\n').runs[0].items.length,1)
 assert.throws(()=>parse(complete),/Empty trace/)
 assert.throws(()=>append(complete,a+'\n'),/truncated/)
 assert.throws(()=>append('','\n'.repeat(8192)),/Too many lines/)
 assert.throws(()=>append('',' '.repeat(MAX_BYTES+1)),/too large/)
 assert.throws(()=>append('',' \n'),/Invalid JSON/)
})
test('capture notices are counted, terminal and scoped to one run',()=>{
 const seal={run:event.run,capture:'incomplete',records:1}
 const marked=a+'\n'+JSON.stringify(seal)
 const other=JSON.stringify({...event,run:'Other'})
 const [one,two]=parse(marked+'\n'+other)
 assert(one.incomplete)
 assert.equal(one.items.length,1)
 assert.equal(one.latest.id,event.id)
 assert.equal(two.incomplete,false)
 for(const diff of [{run:'Another'},{capture:'complete'},{records:2},{records:'1'},{extra:'secret'}])
   assert.throws(()=>parse(a+'\n'+JSON.stringify({...seal,...diff})))
 assert.throws(()=>parse(marked+'\n'+JSON.stringify({...event,id:'new'})))
 assert.throws(()=>parse(marked+'\n'+JSON.stringify(seal)))
 assert.throws(()=>parse(marked.replace('"records":1','"records":2,"records":1')))
})
