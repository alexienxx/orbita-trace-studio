export const MAX_BYTES = 2097152
export const phases = ['input','read','work','output','state']
export const profiles = {
  Eco:{fps:24,density:1,particles:1,halo:0},
  Studio:{fps:40,density:1.5,particles:4,halo:1},
  Ultra:{fps:60,density:2,particles:9,halo:2}
}
function check(ok,line,why='Invalid record'){
  if(!ok) throw Error(why+(line?' · line '+line:''))
}
function row(record,i){
  // Flat schema. No escaping or extra keys. Count separators to detect duplicates.
  check(record.length<=768 && !record.includes('\\'),i)
  let d
  try { d=JSON.parse(record) } catch {check(false,i,'Invalid JSON')}
  if(d?.capture!==undefined){
    check(Object.keys(d).sort().join(',')==='capture,records,run' &&
      record.split(':').length===4 && d.capture==='incomplete' &&
      typeof d.run==='string' && Number.isInteger(d.records) && d.records>0,i,'Invalid capture notice')
    return d
  }
  const keys=['run','id','name','file','line','start','ms','phase','after','status']
  check(d && Object.getPrototypeOf(d)===Object.prototype &&
    Object.keys(d).every(k=>keys.includes(k)) &&
    record.split(':').length-1===Object.keys(d).length,i,'Invalid span fields')
  const valid=k=>typeof k==='string' && /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,31}$/.test(k)
  check(valid(d.run)&&valid(d.id),i)
  check(typeof d.name==='string' && /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,47}$/.test(d.name),i)
  check(d.file===undefined || (typeof d.file==='string' && /^[\w][\w.-]{0,79}$/.test(d.file)),i)
  check(d.line===undefined || (d.file && Number.isSafeInteger(d.line) && d.line>0 && d.line<=1e7),i)
  check(phases.includes(d.phase) && (d.status===undefined||['ok','observed','error'].includes(d.status)),i)
  for(const t of [d.start,d.ms]) check(Number.isFinite(t) && t>=0 && t<=86400000,i,'Invalid time')
  const after=d.after===undefined?[]:d.after
  check(Array.isArray(after) && after.length<=16 && new Set(after).size===after.length &&
    after.every(valid),i,'Invalid links')
  return {...d,after,end:d.start+d.ms,status:d.status||'observed',index:i}
}
function analyze(id,items,mode){
  const ids=new Map()
  // Resolve in producer order before ordering by start time. Links can overlap.
  for(const e of items){
    check(!ids.has(e.id),e.index,'Duplicate span ID')
    check(e.after.every(k=>ids.has(k) && ids.get(k).start<=e.start),e.index,'Missing or later predecessor')
    e.depth=e.after.reduce((n,k)=>Math.max(n,1+ids.get(k).depth),0)
    ids.set(e.id,e)
  }
  const latest=items.at(-1)
  items.sort((a,b)=>a.start-b.start||a.index-b.index)
  const start=items[0].start, end=Math.max(...items.map(e=>e.end))
  const files=new Map()
  let busy=0,tail=start
  items.forEach((e,i)=>{
    e.order=i
    busy+=Math.max(0,e.end-Math.max(tail,e.start))
    tail=Math.max(tail,e.end)
    if(!e.file)return
    if(!files.has(e.file))files.set(e.file,{name:e.file,total:0,count:0,errors:0,max:0,focus:i})
    const f=files.get(e.file)
    f.count++;f.total+=e.ms;f.errors+=Number(e.status==='error')
    if(f.max<e.ms){f.max=e.ms;f.focus=i}
  })
  return {id,items,latest,ids,mode,start,end,elapsed:end-start,busy,
    errors:items.filter(e=>e.status==='error').length,files:[...files.values()].sort((a,b)=>b.total-a.total)}
}
export function parse(raw,mode='spans'){
  return parseRecords(raw,mode,false)
}
function parseRecords(raw,mode,allowEmpty){
  check(typeof raw==='string' && raw.length<=MAX_BYTES && new TextEncoder().encode(raw).length<=MAX_BYTES,0,'File too large')
  check(mode==='spans')
  const runs=new Map(),incomplete=new Set()
  let n=0
  for(const record of raw.split(/\r?\n/)){
    ++n
    check(n<=8192,n,'Too many lines')
    if(record==='')continue
    {
      const e=row(record,n)
      check(!incomplete.has(e.run),n,'Unexpected record after capture notice')
      if(e.capture){
        check(runs.get(e.run)?.length===e.records,n,'Invalid capture count')
        incomplete.add(e.run)
        continue
      }
      if(!runs.has(e.run))runs.set(e.run,[])
      const items=runs.get(e.run)
      items.push(e)
      check(items.length<=1024,n,'Too many spans')
    }
    check(runs.size<=128,n,'Too many runs')
  }
  check(allowEmpty || runs.size,0,'Empty trace')
  return [...runs].map(([id,list])=>{
    const result=analyze(id,list,mode)
    result.incomplete=incomplete.has(id)
    return result
  })
}
export function append(previous,raw,mode='spans'){
  check(typeof raw==='string' && raw.length<=MAX_BYTES && new TextEncoder().encode(raw).length<=MAX_BYTES,0,'File too large')
  const complete=raw.slice(0,raw.lastIndexOf('\n')+1)
  check(complete.startsWith(previous),0,'File replaced or truncated. Reopen to confirm')
  if(complete===previous)return null
  return {complete,runs:parseRecords(complete,mode,true)}
}
export function layout(run){
  const cols=[],nodes=[],links=[]
  for(const e of run.items)(cols[e.depth]??=[]).push(e)
  const chunks=[]
  for(const bucket of cols)for(let i=0;i<bucket.length;i+=5)chunks.push(bucket.slice(i,i+5))
  const positions=new Map()
  chunks.forEach((c,j)=>c.forEach((e,i)=>{
    const node={e,col:j,row:i-(c.length-1)/2}
    positions.set(e.id,node);nodes.push(node)
  }))
  for(const b of nodes)for(const id of b.e.after) links.push({a:positions.get(id),b})
  return {nodes,links,columns:chunks.length,rows:Math.max(...chunks.map(c=>c.length))}
}
