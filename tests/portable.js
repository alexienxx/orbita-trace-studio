'use strict'
const get=id=>document.getElementById(id)
const statusLine=get('status'),preview=get('preview'),start=get('start'),clear=get('clear'),save=get('save')
const modes=['Eco','Studio','Ultra','Auto']
const budgets={Eco:850000,Studio:2000000,Ultra:4200000}
let active=null,report=null,download=null
function revoke(){
  if(!download)return
  clearTimeout(download.timer)
  URL.revokeObjectURL(download.url)
  download=null
}
function release(){
  if(active){
    cancelAnimationFrame(active.raf)
    clearTimeout(active.deadline)
    active=null
  }
  preview.replaceChildren()
  preview.hidden=true
  start.disabled=false
  clear.textContent='Clear'
}
function reset(message){
  revoke()
  release()
  report=null
  get('advice').replaceChildren()
  get('results').replaceChildren()
  save.hidden=true
  clear.disabled=true
  statusLine.textContent=message
}
function advise(rows,reduced,canPick){
  const auto=rows.find(row=>row.mode==='Auto')
  const eco=rows.find(row=>row.mode==='Eco')
  const advice=get('advice')
  const title=document.createElement('strong')
  const detail=document.createElement('div')
  const slow=auto.p90Ms>32
  const list=slow && eco.p90Ms>1000/24
  const choice=list?'List only':slow || reduced?'Eco':'Auto'
  title.textContent='Orbita.html  ·  Start with Graphics → '+choice
  detail.textContent=(list?'Even Eco missed its frame interval. Read the timeline without drawing. ':
    reduced?'Reduced motion is active. ':slow?'Auto slowed down during playback. ':
    'Auto finished on '+auto.preset+' at this window size. ')+
    (canPick?'Try Follow file for live traces if the browser grants access.':
      'Use Open trace again to refresh snapshots. Live file access is unavailable here.')
  advice.replaceChildren(title,detail)
}
function show(row){
  const card=document.createElement('article')
  for(const [tag,text] of [['small',row.mode.toUpperCase()+' · '+row.events+' EVENTS'],
    ['b',row.p90Ms+' ms p90'],['div',row.canvasMiB+' MiB canvas'],
    ['div',row.mode==='Auto'?'Ended on '+row.preset:row.elapsedMs+' ms replay']]){
    const label=document.createElement(tag)
    label.textContent=text
    card.append(label)
  }
  get('results').append(card)
}
function run(){
  if(active || document.hidden)return
  reset('Starting local viewer…')
  const frame=document.createElement('iframe')
  const state=active={frame,rows:[],index:0,width:innerWidth,height:innerHeight,dpr:window.devicePixelRatio}
  start.disabled=true
  clear.disabled=false
  clear.textContent='Stop & clear'
  frame.title='Synthetic ORBITA replay'
  frame.tabIndex=-1
  const fail=()=>{if(active===state)reset('Check incomplete. Keep the tab visible at the same size and scale. For text only, open Orbita.html#list from the local folder.')}
  state.deadline=setTimeout(fail,60000)
  function check(condition){if(!condition)throw Error('Incomplete measurement')}
  function step(now){
    if(active!==state)return
    try{
      check(!document.hidden && state.width===innerWidth && state.height===innerHeight && state.dpr===window.devicePixelRatio)
      const doc=frame.contentDocument
      const ui=id=>doc.getElementById(id)
      const select=(id,value)=>{
        ui(id).value=value
        ui(id).dispatchEvent(new Event('change'))
        check(ui(id).value===value)
      }
      const mode=modes[state.index]
      if(state.phase==='ready'){
        select('quality',mode)
        select('runs','2')
        select('speed','1')
        check(ui('runs').selectedOptions[0].textContent==='Signals' && ui('count').textContent==='1 / 17')
        check(doc.querySelectorAll('#signals button').length===4)
        check(ui('audio').getAttribute('aria-pressed')==='false')
        statusLine.textContent='Testing '+mode+' · '+(state.index+1)+' of 4'
        state.phase='prepared'
        state.started=now
      }else if(state.phase==='prepared'){
        if(!ui('profile').textContent.includes('Checking') && now-state.started>=150){
          frame.contentWindow.scrollTo(0,ui('stage').getBoundingClientRect().top+frame.contentWindow.scrollY)
          preview.style.height=(ui('stage').clientHeight)+'px'
          ui('play').click()
          check(ui('play').textContent==='Ⅱ')
          state.phase='playing'
          state.started=state.last=now
          state.times=[]
          state.progress=false
        }
      }else{
        const delta=now-state.last
        if(delta>0)state.times.push(delta)
        state.last=now
        if(ui('count').textContent!=='1 / 17' && ui('count').textContent!=='17 / 17')state.progress=true
        if(ui('play').textContent==='▶'){
          check(state.progress && ui('count').textContent==='17 / 17' && state.times.length>=10)
          const preset=Object.keys(budgets).find(name=>ui('profile').textContent.startsWith(name+' ·'))
          check(preset && (mode==='Auto'||mode===preset))
          const pixels=ui('base').width*ui('base').height
          check(pixels>0 && pixels<=budgets[preset] && pixels===ui('lights').width*ui('lights').height)
          // Sample only the synthetic overlay, after timing has finished.
          const layer=ui('lights')
          check(layer.getContext('2d').getImageData(0,0,layer.width,layer.height).data.some(v=>v>0))
          state.times.sort((a,b)=>a-b)
          const row={mode,preset,events:17,elapsedMs:Math.round(now-state.started),
            p90Ms:Number(state.times[Math.ceil(.9*state.times.length)-1].toFixed(1)),
            canvasMiB:Number((pixels*8/1048576).toFixed(2))}
          state.rows.push(row)
          show(row)
          state.index++
          state.phase='ready'
          if(state.index===modes.length){
            ui('reset').click()
            check(!ui('base').width && !ui('lights').width && !doc.querySelector('#timeline button'))
            const audioAPI=typeof frame.contentWindow.AudioContext==='function'
            const reducedMotion=frame.contentWindow.matchMedia('(prefers-reduced-motion: reduce)').matches
            report={version:1,viewer:get('digest').textContent,scope:'browser-only',audioAPI,reducedMotion,results:state.rows}
            advise(state.rows,reducedMotion,typeof window.showOpenFilePicker==='function')
            release()
            save.hidden=false
            statusLine.textContent='4 replays complete · '+(audioAPI?'Web Audio API detected':'Web Audio API unavailable')+
              (reducedMotion?' · Reduced motion':'')
            return
          }
        }
      }
      state.raf=requestAnimationFrame(step)
    }catch{fail()}
  }
  try{
    frame.onload=()=>{
      if(active!==state || state.phase)return
      try{
        frame.contentWindow.addEventListener('error',fail)
        frame.contentWindow.addEventListener('unhandledrejection',fail)
        state.phase='ready'
        state.raf=requestAnimationFrame(step)
      }catch{fail()}
    }
    frame.srcdoc=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob('__HTML__'),c=>c.charCodeAt(0)))
    preview.style.height='344px'
    preview.hidden=false
    preview.append(frame)
  }catch{fail()}
}
start.onclick=run
clear.onclick=()=>reset('Cleared · No measurement running')
document.addEventListener('visibilitychange',()=>{
  if(active && document.hidden)reset('Interrupted · Keep this tab visible during the check.')
})
window.addEventListener('pagehide',()=>reset('Cleared'))
save.onclick=()=>{
  if(!report || active)return
  revoke()
  const link=document.createElement('a')
  link.download='Orbita-check.json'
  link.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}))
  download={url:link.href,timer:setTimeout(revoke,30000)}
  link.click()
}
if(location.protocol!=='file:' || window.top!==window){
  start.disabled=true
  statusLine.textContent='Open this file directly from the local disk.'
}
