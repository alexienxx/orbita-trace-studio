import test from 'node:test'
import assert from 'node:assert/strict'
import {parse} from '../src/trace.js'
import {findSignals,QuietWatch,markerText} from '../src/signals.js'
import {readFileSync} from 'node:fs'
const spans=arr=>parse(arr.map(([name,start,ms=0,file],i)=>JSON.stringify({name,start,ms,file,id:String(i),run:'Demo',phase:'work'})).join('\n'))[0]
test('demo has negative controls, repeated pair, gap and coincident markers',()=>{
  const [clean,retry,events]=parse(readFileSync('examples/launch.ndjson','utf8'))
  for(const run of [clean,retry])assert.deepEqual(findSignals(run),[])
  assert.deepEqual(findSignals(events),[
    {kind:'repeat',from:1,at:6,width:2,count:3},
    {kind:'gap',at:7,from:6,ms:1675},
    {kind:'burst',from:8,at:15,count:6},
    {kind:'repeat',from:13,at:15,width:1,count:3}
  ])
  assert.deepEqual(findSignals(events,{burst:0,repeat:0,gap:0}),[])
  const [repeat,gap,burst]=findSignals(events).map(signal=>markerText(signal,events))
  assert.equal(repeat,'Repeat · '+events.items[1].name+' → '+events.items[2].name+' × 3')
  assert.equal(gap,'Gap · 1675 ms without recorded activity')
  assert.equal(burst,'Burst · '+events.items[15].name+' · peak 6 starts in 1 s')
})
test('overlap, nested work and equal timestamps do not manufacture a time gap',()=>{
  const r=spans([['A',0,6000],['B',1,5],['C',2000,5],['D',2000],['E',7000]])
  assert.deepEqual(findSignals(r),[{kind:'gap',from:0,at:4,ms:1000}])
})
test('rolling window excludes the left endpoint, separates files and rearms',()=>{
  const r=spans([['A',0],['A',100],['A',150,0,'other.py'],['A',1000],['A',1010],['A',1020],['A',2200],['A',2201],['A',2202]])
  assert.deepEqual(findSignals(r,{burst:3,repeat:0,gap:0}),[
    {kind:'burst',at:4,from:1,count:4},{kind:'burst',at:8,from:6,count:3}])
})
test('identical module labels with different sources never merge. Long motifs stay bounded',()=>{
  const r=spans(Array.from({length:80},(_,i)=>['A',i,0,'file'+(i%8)]))
  assert.deepEqual(findSignals(r,{burst:0}),[{kind:'repeat',from:0,at:23,width:8,count:10}])
  const max=spans(Array.from({length:1024},(_,i)=>['Worker',i/2]))
  const findings=findSignals(max)
  assert.deepEqual(findings.map(s=>s.count),[1024,1024])
})
test('quiet clock reports once, resets on activity, inactivity and disarming',()=>{
  const q=new QuietWatch()
  for(const base of [0,10000]){
    assert.equal(q.sample(base,3000,true,true),false)
    assert.equal(q.sample(base+2999,3000,false,true),false)
    assert.equal(q.sample(base+3000,3000,false,true),true)
    assert.equal(q.sample(base+4000,3000,false,true),false)
  }
  assert.equal(q.sample(25000,3000,false,false),false)
  assert.equal(q.sample(30000,3000,false,true),false)
  assert.equal(q.sample(36000,0,false,true),false)
})
test('1,000 deterministic simulations match an independent union and rate count',()=>{
  let seed=84602
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  for(let n=0;n<1000;n++){
    const r=spans(Array.from({length:24},()=>[rand()<.4?'A':'B',Math.floor(rand()*10000),Math.floor(rand()*650)]))
    const result=findSignals(r,{gap:250,burst:4,repeat:0})
    const gaps=[],bursts=new Set()
    for(const [i,e] of r.items.entries()){
      const prefix=r.items.slice(0,i)
      if(i && Math.max(...prefix.map(p=>p.end))<=e.start-250)gaps.push(i)
      if(prefix.filter(p=>p.name===e.name && p.start>e.start-1000).length>=3)bursts.add(e.name)
    }
    assert.deepEqual(result.filter(s=>s.kind==='gap').map(s=>s.at),gaps)
    assert.deepEqual(new Set(result.filter(s=>s.kind==='burst').map(s=>r.items[s.at].name)),bursts)
  }
})
