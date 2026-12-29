// Local Node.js adapter. No loader hooks, automatic patching or third-party packages.
import {AsyncLocalStorage} from 'node:async_hooks'
import {openSync, closeSync, writeSync} from 'node:fs'
import {types} from 'node:util'
import {performance} from 'node:perf_hooks'

function valid(value,pattern){
  if(typeof value!=='string'||!pattern.test(value))throw new TypeError('Invalid technical label')
  return value
}
const roundMs=n=>Math.round(n*1000)/1000

export class Trace{
  #parent=new AsyncLocalStorage()
  #pending=[]
  #written=0
  #seq=0
  #fd
  #run
  #limit
  #start
  #failed=false
  #truncated=false
  constructor(path,{run='Local',limit=1024}={}){
    this.#run=valid(run,/^[\w][\w-]{0,31}$/)
    if(typeof path!=='string'||!/\.(ndjson|jsonl)$/.test(path)||!Number.isInteger(limit)||limit<1||limit>1024)
      throw new RangeError('Invalid extension or limit')
    this.#limit=limit
    this.#fd=openSync(path,'wx',0o600)
    this.#start=performance.now()
  }
  get stopped(){return this.#failed||this.#truncated}
  close(){
    if(this.#fd===undefined)return
    if(this.#pending.length)this.#failed=true
    this.#pending=[]
    if(this.stopped && this.#written){
      const notice={run:this.#run,capture:'incomplete',records:this.#written}
      try{writeSync(this.#fd,JSON.stringify(notice)+'\n')}catch{this.#failed=true}
    }
    try{closeSync(this.#fd)}catch{this.#failed=true}
    this.#fd=undefined
    this.#parent.disable()
  }
  #end(row,status){
    row.ms=roundMs(performance.now()-this.#start-row.start)
    row.start=roundMs(row.start)
    row.status=status
    while(!this.#failed && this.#pending[0]?.status){
      const ready=this.#pending.shift()
      try{
        const data=JSON.stringify(ready)+'\n'
        if(data.length>769||ready.start>86400000||ready.ms>86400000||
          writeSync(this.#fd,data)!==data.length)this.#failed=true
        else this.#written++
      }catch{this.#failed=true}
    }
  }
  wrap(fn,{name=fn?.name,phase='work',file,line}={}){
    if(typeof fn!=='function'||types.isGeneratorFunction(fn))throw new TypeError('Select a regular or async function')
    const labels={name:valid(name,/^[a-zA-Z0-9][\w .-]{0,47}$/),phase:valid(phase,/^(input|read|work|output|state)$/)}
    if(file!==undefined)labels.file=valid(file,/^\w[\w.-]{0,79}$/)
    if(line!==undefined){
      if(!file||!Number.isInteger(line)||line<1||line>10000000)throw new RangeError('Invalid line')
      labels.line=line
    }
    const recorder=this
    return function measured(...args){
      if(new.target)throw new TypeError('Constructors are not supported')
      // A caller can keep this binding after close. The file and its status are final.
      if(recorder.#fd===undefined)return Reflect.apply(fn,this,args)
      if(recorder.stopped||recorder.#seq>=recorder.#limit){
        recorder.#truncated=true
        return Reflect.apply(fn,this,args)
      }
      const parent=recorder.#parent.getStore()
      const row={...labels,run:recorder.#run,id:'wrap-'+(++recorder.#seq),
        after:parent?[parent]:[],start:performance.now()-recorder.#start}
      recorder.#pending.push(row)
      try{
        const value=recorder.#parent.run(row.id,()=>Reflect.apply(fn,this,args))
        if(types.isPromise(value)){
          return value.then(result=>{recorder.#end(row,'ok');return result},
            error=>{recorder.#end(row,'error');throw error})
        }
        recorder.#end(row,'ok')
        return value
      }catch(error){
        recorder.#end(row,'error')
        throw error
      }
    }
  }
}
