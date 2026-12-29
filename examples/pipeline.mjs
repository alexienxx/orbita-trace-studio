// Node.js 22+ · real asynchronous file reads and hashing, no payload in the trace.
import {Trace} from '../sdk/orbita.mjs'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'

function measure(){
  try{return new Trace('node-pipeline.ndjson',{run:'NodeBatch'})}
  catch(err){
    if(err.code==='EEXIST'){
      console.error('node-pipeline.ndjson exists. Use a fresh directory.')
      process.exit(1)
    }
    throw err
  }
}
const trace=measure()
try{
  const read=trace.wrap(readFile,{name:'Read',phase:'read',file:'fs.mjs'})
  const digest=trace.wrap(bytes=>createHash('sha256').update(bytes).digest('hex'),
    {name:'Digest',phase:'work',file:'pipeline.mjs'})
  const task=trace.wrap(async function fingerprint(){
    return digest(await read(new URL('./pipeline.mjs',import.meta.url)))
  },{file:'pipeline.mjs'})
  const run=trace.wrap(async function batch(){return Promise.all([task(),task()])},{phase:'input',file:'pipeline.mjs'})
  const [left,right]=await run()
  if(left!==right)throw Error('Different results')
}finally{trace.close()}
if(trace.stopped)throw Error('Capture incomplete')
console.log('Open node-pipeline.ndjson in ORBITA')
