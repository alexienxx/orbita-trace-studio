import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Trace} from '../sdk/orbita.mjs'
import {parse} from '../src/trace.js'

function setup(limit=1024){
  const file=join(mkdtempSync(join(tmpdir(),'orbita ')),'local.ndjson')
  const trace=new Trace(file,{limit})
  return {file,trace,rows:()=>parse(readFileSync(file,'utf8'))[0].items}
}
test('real synchronous return, this binding, private error and no overwrite',()=>{
  const {file,trace,rows}=setup()
  const object={v:2,op:trace.wrap(function increment(n){return n+this.v})}
  const bad=new Error('private content')
  const fail=trace.wrap(function fail(){throw bad})
  assert.equal(object.op(3),5)
  assert.throws(fail,e=>e===bad)
  trace.close()
  assert.throws(()=>new Trace(file),{code:'EEXIST'})
  assert.deepEqual(rows().map(r=>r.status),['ok','error'])
  assert(!readFileSync(file,'utf8').includes('private'))
})
test('concurrent async branches, errors, no cross-linking or payload storage',async()=>{
  const {trace,rows}=setup()
  const fault=Error('private')
  const child=trace.wrap(async function read(n){
    await new Promise(resolve=>setTimeout(resolve,5))
    if(n===2)throw fault
    return n
  })
  const parent=trace.wrap(async function task(n){
    await Promise.resolve()
    return child(n)
  })
  const result=await Promise.allSettled([parent(1),parent(2)])
  trace.close()
  assert.equal(result[0].value,1)
  assert.equal(result[1].reason,fault)
  const [a,b,x,y]=rows()
  assert.deepEqual([a.after,b.after,x.after,y.after],[[],[],[a.id],[b.id]])
  assert.deepEqual([a.status,b.status,x.status,y.status],['ok','error','ok','error'])
})
test('limits and late completion preserve the application result',async()=>{
  const {trace,rows}=setup(1)
  const op=trace.wrap(function math(x){return x**2})
  assert.equal(op(3),9)
  assert.equal(op(4),16)
  trace.close()
  assert.equal(op(7),49)
  assert(trace.stopped)
  assert.equal(rows().length,1)
  const {trace:t,file}=setup()
  const pending=t.wrap(async function wait(){return 42})()
  t.close()
  assert.equal(await pending,42)
  assert(t.stopped)
  assert.equal(readFileSync(file).length,0)
})
test('source labels with valid line numbers reach the reader but never capture arguments',()=>{
  const {trace,file,rows}=setup()
  const calculate=trace.wrap(Math.max,{name:'Compute',file:'calc.mjs',line:42})
  assert.equal(calculate(98349261,4),98349261)
  assert.throws(()=>new calculate(),TypeError)
  trace.close()
  assert.deepEqual(rows().map(({name,file,line})=>[name,file,line]),[['Compute','calc.mjs',42]])
  assert(!readFileSync(file,'utf8').includes('98349261'))
})

test('invalid inputs never execute or emit rows',()=>{
  const {file,trace}=setup()
  assert.throws(()=>trace.wrap(function* gen(){}))
  for(const item of [{file:'../bad'},{line:1},{phase:'missing'},{name:'unsafe;'}])
    assert.throws(()=>trace.wrap(Math.min,item))
  trace.close()
  assert.equal(readFileSync(file).length,0)
})

test('exact limit and actual loss differ on disk without any phantom span',()=>{
  for(const n of [2,3]){
    const {file,trace}=setup(2)
    const call=trace.wrap(Math.abs,{name:'Compute'})
    for(let i=0;i<n;i++)assert.equal(call(-7),7)
    trace.close()
    trace.close()
    const result=parse(readFileSync(file,'utf8'))[0]
    assert.equal(result.incomplete,n>2)
    assert.equal(result.items.length,2)
    assert.equal(result.errors,0)
  }
})

test('closed captures stay sealed when application bindings outlive the session',async()=>{
  for(const limit of [1,2]){
    const {trace,file}=setup(limit)
    const receiver={offset:3,call:trace.wrap(function add(n){return n+this.offset})}
    const late=trace.wrap(async function read(n){return n})
    const problem=new Error('application failure')
    const fail=trace.wrap(function fail(){throw problem})
    assert.equal(receiver.call(4),7)
    trace.close()
    const original=readFileSync(file)
    assert.equal(trace.stopped,false)
    assert.equal(receiver.call(5),8)
    assert.equal(await late(6),6)
    assert.throws(fail,e=>e===problem)
    trace.close()
    assert.equal(trace.stopped,false)
    assert.deepEqual(readFileSync(file),original)
    assert.equal(parse(original.toString())[0].incomplete,false)
  }
})

test('closing during a live operation marks the prefix exactly once, even after settlement',async()=>{
  const {trace,file}=setup()
  trace.wrap(Math.abs)(-1)
  const pending=trace.wrap(async function read(){return 9})()
  trace.close()
  const original=readFileSync(file)
  assert.equal(trace.stopped,true)
  const run=parse(original.toString())[0]
  assert.equal(run.incomplete,true)
  assert.equal(run.items.length,1)
  assert.equal(await pending,9)
  trace.close()
  assert.equal(trace.stopped,true)
  assert.deepEqual(readFileSync(file),original)
})
