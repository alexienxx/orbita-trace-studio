import {parse,append,profiles,MAX_BYTES} from './trace.js'
import {FrameBudget,Stage,colors,color,tier,markerColors} from './glass.js'
import {soundControls} from './sound.js'
import {findSignals,markerText,QuietWatch} from './signals.js'
const $=id=>document.getElementById(id)
const stage=new Stage($('stage'),$('base'),$('lights'))
const cap=/^#cap=(Eco|Studio|Ultra)$/.exec(location.hash)?.[1]||'Ultra'
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
let runs=[],run,idx=0,raf=0,active=false,origin=0,progress=0,lastPaint=0
let intent=0,epoch=0,timer=0,benchId=0,measuring=false,follow=false,sounded=-1
const sound=soundControls($,colors)
const say=msg=>$('status').textContent=msg
const ms=x=>x===null?'—':x>=1000?(x/1000).toFixed(2)+' s':Number(x.toFixed(3))+' ms'
function element(tag,value,cls){
  const node=document.createElement(tag)
  if(value!==undefined)node.textContent=value
  if(cls)node.className=cls
  return node
}
for(const [key,c] of Object.entries(colors)){
  const s=element('span'),i=element('i')
  i.style.setProperty('--color',c)
  s.append(i,key[0].toUpperCase()+key.slice(1));$('legend').append(s)
}
const marks=new Map(),quietWatch=new QuietWatch()
stage.marks=marks
function settings(){
  return {repeat:+$('repeat').value,burst:+$('burst').value,gap:+$('gap').value}
}
// One Tab stop per collection. A live reorder can change positions while
// the user is navigating, so preserve the focused technical ID, not its index.
function tabStop(list,target){
  const previous=list.querySelector('button[tabindex="0"]')
  if(previous && previous!==target)previous.tabIndex=-1
  if(target)target.tabIndex=0
}
function replaceChoices(list,frag){
  const active=list.contains(document.activeElement)?document.activeElement.dataset.key:null
  list.replaceChildren(frag)
  const restored=active?Array.from(list.children).find(b=>b.dataset.key===active):null
  tabStop(list,restored||list.querySelector('[aria-current=true]')||list.firstElementChild)
  if(restored){
    restored.focus({preventScroll:true})
    const offset=restored.getBoundingClientRect().top-list.getBoundingClientRect().top
    if(offset<0 || offset+restored.offsetHeight>list.clientHeight)list.scrollTop+=offset-20
  }
}
for(const id of ['timeline','signals','files']){
  const list=$(id)
  list.onfocusin=e=>{
    if(e.target.parentNode===list)tabStop(list,e.target)
  }
  list.onkeydown=e=>{
    if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.target.parentNode!==list)return
    let next
    switch(e.key){
      case 'ArrowDown':case 'ArrowRight':next=e.target.nextElementSibling;break
      case 'ArrowUp':case 'ArrowLeft':next=e.target.previousElementSibling;break
      case 'Home':next=list.firstElementChild;break
      case 'End':next=list.lastElementChild;break
      default:return
    }
    e.preventDefault()
    next?.focus()
  }
}
function scan(){
  marks.clear()
  const signals=run?findSignals(run,settings()):[]
  const frag=document.createDocumentFragment()
  for(const s of signals){
    const button=element('button')
    button.dataset.at=s.at
    button.dataset.kind=s.kind
    button.dataset.key=s.kind+':'+run.items[s.at].id
    button.tabIndex=-1
    button.style.setProperty('--flag',markerColors[s.kind])
    button.append(element('b','#'+(s.at+1)),element('span',markerText(s,run)))
    button.onclick=()=>{
      jump(s.at)
      sound.play(run.items[s.at],.28,true,s.kind)
    }
    frag.append(button)
    // Keep every finding in the inspector. Use one sound for coincident markers.
    if(!marks.has(s.at))marks.set(s.at,s.kind)
  }
  replaceChoices($('signals'),frag)
  $('signalCount').textContent=!run?'':signals.length+' marker'+(signals.length===1?'':'s')
  $('diagnosticNote').textContent=!run?'':
    signals.length?'Select a marker to inspect the event. Patterns can be intentional.':
    'No markers at current thresholds.'
}
function resetQuiet(){
  quietWatch.reset()
  $('quietNote').hidden=true
  $('quietNote').textContent=''
}
function observeFile(progress){
  const delayMs=+$('quiet').value
  const last=runs.at(-1)?.items.at(-1)
  if(!last || runs.at(-1)?.incomplete || !follow || document.hidden){
    resetQuiet();return
  }
  if(progress)resetQuiet()
  if(quietWatch.sample(performance.now(),delayMs,progress,true)){
    $('quietNote').hidden=false
    $('quietNote').textContent='Quiet file · No new complete events for at least '+(delayMs/1000)+' s. The producer may be idle or finished.'
    if(!active && sound.mode!=='flow')sound.play({phase:'quiet',after:[]},.4,true,'quiet')
  }
}
$('tune').onclick=()=>{
  $('limits').hidden=!$('limits').hidden
  $('tune').setAttribute('aria-expanded',String(!$('limits').hidden))
}
$('quiet').onchange=resetQuiet
for(const key of ['repeat','gap','burst'])$(key).onchange=()=>{
  stop();scan()
  if(run){stage.paint();drawRows();focus(idx,false)}
}
function describe(){
  if(stage.listOnly){
    $('profile').textContent='List only · Drawing surfaces released'
    return
  }
  if(measuring){
    $('profile').textContent='Checking frame time…'
    return
  }
  $('profile').textContent=($('quality').value==='Auto' && cap!=='Ultra'?'Auto cap '+cap+' · ':'')+stage.preset+' · ≤'+profiles[stage.preset].fps+' fps · '+stage.mb+' MiB canvas'+(stage.sparse?' · dense links simplified':'')
}
const frameBudget=new FrameBudget()
function adapt(delta){
  if(stage.listOnly)return
  const next=frameBudget.observe(stage.preset,delta,$('quality').value==='Auto' && !measuring)
  if(next!==stage.preset)quality(next)
}
function quality(mode){
  stage.preset=mode;stage.resize();stage.overlay(idx);describe()
}
function setListMode(enabled){
  if(stage.listOnly===enabled)return
  stop()
  stage.listOnly=enabled
  for(const id of ['stage','drawingTools','panTools'])$(id).hidden=enabled
  $('diagram').textContent=enabled?'↑ Back to event':'↑ Back to diagram'
  stage.set(run)
  syncScaleWatch()
  if(run){metrics();focus(idx)}
}
function graphicsLost(){
  $('graphicsNotice').textContent='Drawing unavailable. Use the event list or choose a graphics preset to retry.'
  $('quality').value='list'
  calibrate()
}
stage.onUnavailable=graphicsLost
for(const canvas of [stage.base,stage.lights])canvas.addEventListener('contextlost',()=>{
  if(!stage.listOnly)graphicsLost()
})
function calibrate(){
  stop()
  const key=++benchId
  const list=$('quality').value==='list'
  if(!list && !canDraw())return graphicsLost()
  if(!list)$('graphicsNotice').textContent=''
  setListMode(list)
  if(stage.listOnly){
    measuring=false
    $('profile').removeAttribute('title')
    describe()
    return
  }
  measuring=Boolean(run && !reduced.matches && $('quality').value==='Auto')
  $('profile').removeAttribute('title')
  if($('quality').value!=='Auto')return quality($('quality').value)
  quality('Eco')
  if(!measuring || document.hidden)return
  let prev=0
  const samples=[]
  function sampleFrame(t){
    if(key!==benchId || !run || document.hidden)return
    if(prev)samples.push(t-prev)
    prev=t
    // Probe the real viewport with representative paint work, no data leaves the tab.
    if(samples.length%4===0)stage.paint()
    // Never draw a pretend transition over a selection, replay or live pulse.
    if(!raf)stage.overlay(idx)
    if(samples.length<20)return requestAnimationFrame(sampleFrame)
    measuring=false
    const p90=samples.sort((a,b)=>a-b)[17]
    const chosen=tier(p90,navigator.deviceMemory||4,navigator.hardwareConcurrency||4,reduced.matches)
    quality(profiles[chosen].fps>profiles[cap].fps?cap:chosen)
    $('profile').title='Auto ceiling '+cap+'. Frame interval p90 '+p90.toFixed(1)+' ms. Canvas figure covers two RGBA surfaces only.'
  }
  requestAnimationFrame(sampleFrame)
}
// Transport controls own playback only. Auto has its own lifecycle.
function stop(){
  sound.stop()
  $('listen').disabled=false
  active=false;cancelAnimationFrame(raf);raf=0
  $('play').textContent='▶';$('play').setAttribute('aria-pressed','false')
  stage.overlay(idx);describe()
}
function drawRows(){
  const list=$('timeline')
  if(!run)return
  const q=$('filter').value.toLowerCase().trim(),frag=document.createDocumentFragment()
  for(const e of run.items){
    if(![e.name,e.file||'',e.kind||'',e.id,e.phase,e.status].join(' ').toLowerCase().includes(q))continue
    const btn=element('button',undefined,'event')
    btn.dataset.order=e.order
    btn.dataset.key=e.id
    btn.tabIndex=-1
    if(marks.has(e.order)){
      btn.classList.add('flag')
      btn.style.setProperty('--flag',markerColors[marks.get(e.order)])
    }
    btn.setAttribute('aria-current',String(idx===e.order))
    btn.onclick=()=>jump(e.order)
    const name=(e.status==='error'?'! ':'')+(e.kind && e.name!==e.kind?e.kind+' · ':'')+e.name
    btn.title=name+(e.file?' / '+e.file:'')
    const track=element('span',undefined,'track'),bar=element('b')
    const base=(e.start-run.start)/(run.elapsed||1)
    bar.style.left=(base*100)+'%';bar.style.width=(100*(e.ms||0)/(run.elapsed||1))+'%'
    bar.style.setProperty('--color',color(e));track.append(bar)
    btn.append(element('span',name,'label'),track,element('span',ms(e.ms??e.start),'time'))
    frag.append(btn)
  }
  replaceChoices(list,frag)
  $('matches').textContent=q?list.childElementCount+' of '+run.items.length+' events':''
  $('keys').hidden=!list.childElementCount
  if(!list.childElementCount)list.textContent='No matching events.'
}
function coverage(){
  $('coverage').textContent=run?.incomplete?'Incomplete capture · Only recorded spans are shown.':''
}
function metrics(){
  coverage()
  const spans=run.mode==='spans'
  const unknown=spans?run.items.filter(e=>e.status==='observed').length:0
  const outcomes=unknown===run.items.length?['Errors','Unknown']
    :unknown?['Errors / unknown',run.errors+' / '+unknown]:['Errors',run.errors]
  const metrics=[
    ['Elapsed',ms(run.elapsed)],['Spans',run.items.length],['Active union',ms(run.busy)],outcomes
  ]
  $('summary').replaceChildren(...metrics.map(([label,value])=>{
    const d=element('div',undefined,'metric')
    d.append(element('small',label),element('strong',value));return d
  }))
  $('chartTitle').textContent=spans?'Span durations':'Observed offsets'
  $('filesTitle').textContent=run.files.length?'Files · calls / inclusive time':''
  const files=document.createDocumentFragment()
  for(const f of run.files){
    const btn=element('button',undefined,'event')
    btn.append(element('span',(f.errors?'! ':'')+f.name,'label'),element('span','×'+f.count),element('span',ms(f.total),'time'))
    btn.title='Inspect longest span in '+f.name
    btn.onclick=()=>jump(f.focus)
    btn.dataset.key=f.name
    btn.tabIndex=-1
    files.append(btn)
  }
  replaceChoices($('files'),files)
  $('hint').textContent='Edges follow declared links. File totals can overlap.'
  if(stage.extent)$('hint').textContent+=' Drag to pan.'
  $('pan').hidden=!stage.extent
  $('pan').max=stage.extent;$('pan').value=stage.pan
}
function focus(i,reveal=true){
  idx=i
  for(const b of $('signals').querySelectorAll('[aria-current=true]'))b.removeAttribute('aria-current')
  for(const b of $('signals').querySelectorAll('[data-at="'+i+'"]'))b.setAttribute('aria-current','true')
  const e=run.items[i]
  $('count').textContent=(idx+1)+' / '+run.items.length
  $('seek').value=idx
  $('seek').setAttribute('aria-valuetext',(idx+1)+' of '+run.items.length+' · '+e.name)
  $('diagram').hidden=false
  $('selection').hidden=false
  $('selection').style.setProperty('--color',color(e))
  $('eventName').textContent=e.name
  $('eventInfo').textContent=[e.status==='error'?'Error':e.kind||e.phase,e.ms===null?'':ms(e.ms)].filter(Boolean).join(' · ')
  $('prev').disabled=!i;$('next').disabled=i===run.items.length-1
  const row=$('timeline').querySelector('[data-order="'+i+'"]')
  $('timeline').querySelector('[aria-current=true]')?.setAttribute('aria-current','false')
  if(row){
    row.setAttribute('aria-current','true')
    if(!$('timeline').contains(document.activeElement))tabStop($('timeline'),row)
    if(reveal && (!$('timeline').contains(document.activeElement)||row===document.activeElement)){
      const offset=row.getBoundingClientRect().top-$('timeline').getBoundingClientRect().top
      if(offset<0 || offset+row.offsetHeight>$('timeline').clientHeight)$('timeline').scrollTop+=offset-60
    }
  }
  const lines=[e.kind||e.phase,e.file?e.file+(e.line?':'+e.line:''):'',e.status==='error'?'Error':e.status==='observed'?'Outcome unknown':'']
  lines.push('Start '+ms(e.start))
  if(e.ms!==null)lines.push('Duration '+ms(e.ms))
  const detail=$('detail')
  const readingLink=detail.contains(document.activeElement)
  detail.replaceChildren(element('strong',e.name),lines.filter(Boolean).join(' · '))
  if(e.after.length){
    const parents=element('div',e.kind?'Previous event':'Linked from','parents')
    for(const id of e.after){
      const parent=run.ids.get(id)
      const link=element('button','#'+(parent.order+1)+' · '+parent.name)
      link.onclick=()=>{jump(parent.order);$('inspector').focus()}
      parents.append(link)
    }
    detail.append(parents)
  }
  if(readingLink)$('inspector').focus({preventScroll:true})
  if(reveal)stage.reveal(i)
  stage.overlay(i);$('pan').value=stage.pan
}
function jump(i){
  if(!run)return
  stop();progress=0;focus(Math.max(0,Math.min(run.items.length-1,i)))
}
function replay(){
  if(!run||active)return stop()
  stop()
  if(idx===run.items.length-1){progress=0;focus(0)}
  active=true;origin=lastPaint=0;sounded=-1
  $('listen').disabled=true
  $('play').textContent='Ⅱ';$('play').setAttribute('aria-pressed','true')
  if(idx===0 && !progress)sound.play(run.items[0],.12)
  raf=requestAnimationFrame(tick)
}
function tick(t){
  if(!active)return
  raf=requestAnimationFrame(tick)
  const target=1000/profiles[stage.preset].fps
  if(!origin)origin=t
  const delta=t-lastPaint
  if(lastPaint && delta<target-1)return
  adapt(lastPaint?t-lastPaint:0)
  lastPaint=t
  // Preserve the fraction of this edge across pauses and speed changes.
  let elapsed=t-origin
  origin=t
  const rate=$('speed').value
  let i=idx,d=0
  while(i+1<run.items.length){
    const gap=run.items[i+1].start-run.items[i].start
    d=rate==='guided'?Math.min(1600,540+gap*.2):gap/Number(rate)
    if(i===idx)elapsed+=d*progress
    if(elapsed<d)break
    elapsed-=d;i++
  }
  progress=i===run.items.length-1?0:elapsed/d
  let crossed
  for(let n=idx+1;n<=i;n++)if(marks.has(n))crossed=n
  if(i!==idx)focus(i)
  if(i===run.items.length-1){
    const skipped=sounded!==i
    stop()
    // A group of simultaneous spans can finish in a single frame.
    if(crossed!==undefined && sound.mode!=='flow')sound.play(run.items[crossed],.14,true,marks.get(crossed))
    else if(skipped)sound.play(run.items[i],.14)
    return
  }
  if(crossed!==undefined && sound.mode!=='flow')sound.play(run.items[crossed],.14,true,marks.get(crossed))
  stage.reveal(i+1);$('pan').value=stage.pan
  if(!reduced.matches)stage.overlay(i+1,progress,true)
  if(sounded!==i+1){
    sound.play(run.items[i+1],(d-elapsed)/1000,sounded===-1)
    sounded=i+1
  }
}

function resetFilter(){
  // Setting an already empty value can preserve native undo across traces.
  const old=$('filter'),focused=document.activeElement===old
  const fresh=old.cloneNode(false)
  fresh.value=''
  fresh.oninput=drawRows
  old.replaceWith(fresh)
  if(focused)fresh.focus({preventScroll:true})
}
function selectRun(n,live=false,arrival,continuing=false){
  stop();progress=0
  run=runs[n];idx=live?(arrival??run.latest.order):0
  $('runs').value=n
  $('seek').max=run.items.length-1
  $('speed').disabled=false
  if(!continuing)resetFilter()
  scan();stage.set(run,continuing);drawRows();metrics();focus(idx)
  syncScaleWatch()
  for(const id of ['seek','play','export','runs','filter'])$(id).disabled=false
  $('play').disabled=run.items.length===1
  if(!live)calibrate()
  else describe()
}
function load(data,name,live=false,newSource=false){
  const first=newSource || !run
  const next=data.at(-1)
  // The timeline uses start times. Follow and sonify only newly received
  // events, in producer order, even when a sibling finishes out of order.
  const previous=live&&!first?runs.at(-1):null
  const prior=previous?.id===next.id?previous:null
  const arrivals=live && !first?next.items.filter(e=>{
    const old=prior?.ids.get(e.id)
    return !old || old.kind!==e.kind || old.name!==e.name
  }).sort((a,b)=>a.index-b.index):[]
  const untouched=prior && !arrivals.length && prior.items.length===next.items.length
  if(untouched && follow && run===prior){
    // Another run grew. Keep the current selection, zoom and playback.
    prior.incomplete=next.incomplete
    coverage()
    data[data.length-1]=prior
    runs=data
    return
  }
  runs=data;$('source').textContent=name
  $('runs').replaceChildren(...data.map((r,i)=>new Option(r.id,i)))
  selectRun(live?data.length-1:0,live,arrivals.at(-1)?.order,Boolean(prior && prior===run))
  if(first&&live)calibrate()
  else if(live && arrivals.length && !document.hidden){
    if(sound.mode!=='flow'){
      const recent=arrivals.findLast(e=>marks.has(e.order))
      if(recent)sound.play(recent,.35,true,marks.get(recent.order))
    }
    if(stage.listOnly || reduced.matches){
      sound.play(run.items[idx],.35)
      return
    }
    // Highlight the most recent arrivals in a burst, retain every event for replay.
    const burst=arrivals.slice(-5),begin=performance.now()
    let last=0,heard=-1
    function pulse(now){
      const f=(now-begin)/680
      if(f>=1){stage.overlay(idx);raf=0;return}
      if(now-last>1000/profiles[stage.preset].fps){
        adapt(last?now-last:0)
        last=now
        const progress=Math.max(0,f)*burst.length
        const target=burst[Math.floor(progress)].order
        stage.overlay(target,progress%1,true)
        if(heard!==target){
          heard=target;sound.play(run.items[target],.68/burst.length)
        }
      }
      raf=requestAnimationFrame(pulse)
    }
    raf=requestAnimationFrame(pulse)
  }
}
function disconnect(cancelPending=true){
  if(cancelPending)++intent
  ++epoch;clearTimeout(timer);follow=false;resume=()=>{}
  resetQuiet()
  updateFollowLabel()
  stop()
}
function clear(){
  ++benchId;measuring=false;$('profile').removeAttribute('title')
  disconnect();runs=[];run=null;idx=0;drag=null
  coverage();scan();stage.set(null);describe()
  syncScaleWatch()
  $('diagram').hidden=true
  $('selection').hidden=true
  $('keys').hidden=true
  $('seek').removeAttribute('aria-valuetext')
  $('seek').max=0
  $('chartTitle').textContent='Timeline'
  for(const id of ['count','hint','summary','timeline','files','detail','filesTitle','eventName','eventInfo','matches'])$(id).replaceChildren()
  $('runs').replaceChildren();resetFilter();$('seek').value=0
  $('pan').max=0;$('pan').value=0
  $('source').textContent='Local viewer';$('empty').hidden=false;$('pan').hidden=true
  for(const id of ['prev','next','seek','play','export','runs','speed','filter'])$(id).disabled=true
  say('')
}
function useTrace(data,name,live,newSource=false){
  $('empty').hidden=true
  load(data,name,live,newSource)
}
function demo(){
  disconnect();say('');useTrace(parse(sample),'Demo · Synthetic trace',false)
}
function fail(err){
  const reason=err?.constructor===Error && /^(Invalid|Empty|Missing|File |Too many|Unknown|Unexpected|Duplicate)/.test(err.message)?err.message:'File unavailable'
  say(reason+'. Open a valid .jsonl or .ndjson file up to 2 MiB.')
}
async function readTrace(file,stream=false){
  if(!file || file.size>MAX_BYTES || !/\.(ndjson|jsonl)$/i.test(file.name))throw Error('Invalid file')
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer(),{stream})
  return [raw,'spans']
}
// A selection request and the active reader have separate lifetimes. Validate
// the candidate before taking over. Clear and newer choices invalidate both
// late reads and delayed replies from the native picker.
async function openTrace(file,request=++intent){
  if(!file)return
  try{
    const [raw,mode]=await readTrace(file)
    if(request!==intent)return
    const data=parse(raw,mode)
    disconnect();say('');useTrace(data,'Local file · '+mode,false)
  }catch(e){if(request===intent)fail(e)}
}
async function watch(handle,request){
  let key,previous='',busy=false,stamp='',waiting=true,skipped=0
  const stale=()=>key===undefined ? request!==intent : key!==epoch || document.hidden
  async function poll(){
    if(busy || stale())return
    busy=true
    try{
      const file=await handle.getFile()
      const current=file.lastModified+'-'+file.size
      if(stale())return
      // Coarse timestamps can hide a replacement with the same byte count.
      // Revalidate the committed prefix every fifth unchanged visible poll.
      if(current===stamp && ++skipped<5){
        if(!waiting)observeFile(false)
        return
      }
      const [raw,mode]=await readTrace(file,true)
      if(stale())return
      const next=append(previous,raw,mode)
      if(key===undefined){
        // An empty but valid stream can be followed while the old snapshot
        // remains available. Do not mix the two runs, even with identical IDs.
        disconnect();key=epoch
        follow=true;resume=poll
        $('follow').textContent='Stop following'
        $('source').textContent=run?'Waiting · Previous snapshot':'Waiting · Local file'
        say('Waiting for a complete line…')
      }
      stamp=current;skipped=0
      const advanced=Boolean(next && next.runs.length && next.complete.slice(previous.length).trim())
      if(next)previous=next.complete
      if(advanced){
        useTrace(next.runs,'Live · Local file',true,waiting)
        waiting=false;say('')
      }
      if(!waiting)observeFile(advanced)
    }catch(e){
      if(key===undefined){
        if(request===intent)fail(e)
      }else if(epoch===key){
        disconnect(false)
        $('source').textContent=run?'Stopped · Last valid snapshot':'Stopped · No snapshot'
        fail(e)
      }
    }finally{
      busy=false
      if(epoch===key && !document.hidden)timer=setTimeout(poll,1000)
    }
  }
  await poll()
}
let resume=()=>{}
function workspaceSnapshot(){
  const root=document.documentElement
  const data=root.getAttribute('data-orbita-snapshot')
  root.removeAttribute('data-orbita-snapshot')
  $('sources').hidden=true
  const embedded=window.self!==window.top
  $('export').hidden=embedded
  $('empty').textContent='No snapshot displayed'
  const footer=document.querySelector('footer')
  footer.firstChild.textContent=embedded
    ? 'Notebook snapshot · Clear resets this view. Saved cell outputs and checkpoints can retain this trace. '
    : 'Portable report · The trace is stored in this file. Clear resets this view. Reload to restore. '
  $('reset').onclick=clear
  clear()
  try{
    if(!data || data.length>4*Math.ceil(MAX_BYTES/3))throw Error('Invalid snapshot')
    const raw=atob(data)
    if(raw.length>MAX_BYTES)throw Error('Invalid snapshot')
    useTrace(parse(raw),'Workspace · Snapshot',false)
  }catch{
    say('Invalid workspace snapshot. Export a complete trace again.')
  }
}
function downloadFile(name,type,content){
  const a=element('a')
  a.href=URL.createObjectURL(new Blob([content],{type}))
  a.download=name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),2000)
}
function updateFollowLabel(){
  const live=typeof window.showOpenFilePicker==='function'
  $('follow').textContent=live?'◉  Follow file':'Refresh file'
  $('follow').title=live?'Watch a local file for new complete lines':'Choose the file again to load a fresh snapshot'
}
function fileControls(){
  updateFollowLabel()
  $('guide').hidden=false
  window.addEventListener('hashchange',()=>{
    if(location.hash==='#list'){$('quality').value='list';calibrate()}
  })
  if(!stage.listOnly)$('quality').value='Auto'
  $('fileSupport').textContent=window.showOpenFilePicker
    ? 'Follow file checks for complete lines once a second in a visible tab. The last five new events in a batch light up. Use Play to revisit the full run.'
    : 'This browser supports snapshots. Reopen the file to refresh it. For live updates, use desktop Chrome or Edge.'
  $('example').onclick=()=>downloadFile('Orbita-example.ndjson','application/x-ndjson',sample)
  $('sampleBtn').onclick=demo
  $('open').onclick=()=>$('upload').click()
  $('upload').onchange=ev=>{
    const f=ev.target.files[0];ev.target.value='';openTrace(f)
  }
  $('follow').onclick=async()=>{
    if(follow){
      disconnect();$('source').textContent=run?'Stopped · Local file':'Stopped · No snapshot';say('Following stopped.');return
    }
    if(typeof window.showOpenFilePicker!=='function'){
      say('Open trace again to refresh the snapshot. Live updates require file access support.')
      $('upload').click()
      return
    }
    const request=++intent
    try{
      const [handle]=await showOpenFilePicker({types:[{description:'Local trace',accept:{'text/plain':['.ndjson','.jsonl']}}]})
      if(request===intent)watch(handle,request)
    }catch(e){if(request===intent && e.name!=='AbortError')fail(e)}
  }
  document.ondragover=e=>e.preventDefault()
  document.ondrop=async e=>{
    e.preventDefault()
    const file=e.dataTransfer?.files[0],item=e.dataTransfer?.items[0],request=++intent
    if(!file || !item?.getAsFileSystemHandle)return openTrace(file,request)
    try{
      const handle=await item.getAsFileSystemHandle()
      if(request!==intent)return
      if(handle?.kind==='file')watch(handle,request)
      else openTrace(file,request)
    }catch{if(request===intent)openTrace(file,request)}
  }
  $('reset').onclick=clear
  demo()
}
$('export').onclick=()=>{
  if(!run)return
  // Every text field has an allowlisted first character. No payload or paths.
  const text=['run,id,module,phase,file,line,start_ms,duration_ms,status,after,event,capture',
    ...run.items.map(e=>[run.id,e.id,e.name,e.phase,e.file,e.line,e.start,
      e.ms,e.status,e.after.join('|'),e.kind,run.incomplete?'incomplete':'unverified'].join(','))].join('\r\n')
  downloadFile('Orbita-'+run.id+'.csv','text/csv',text)
}
$('runs').onchange=e=>selectRun(+e.target.value)
$('diagram').onclick=()=>{
  stop()
  focus(idx)
  $('seek').focus({preventScroll:true})
  const target=stage.listOnly?$('seek'):stage.el
  target.scrollIntoView({block:'center'})
}
$('inspect').onclick=()=>{
  stop()
  $('inspector').focus({preventScroll:true})
  $('inspector').scrollIntoView({block:'start'})
}
$('play').onclick=replay
$('prev').onclick=()=>{jump(idx-1);sound.play(run.items[idx],.25,true,marks.get(idx))}
$('next').onclick=()=>{jump(idx+1);sound.play(run.items[idx],.25,true,marks.get(idx))}
$('seek').oninput=e=>jump(+e.target.value)
$('quality').onchange=calibrate
$('bench').onclick=()=>{$('quality').value='Auto';calibrate()}
$('speed').onchange=stop
function zoom(amount){
  if(!run)return
  stop()
  stage.zoom=amount?Math.min(2.5,Math.max(.75,stage.zoom*amount)):1
  stage.pan=0;stage.paint();focus(idx);metrics()
}
$('fit').onclick=()=>zoom(0)
$('plus').onclick=()=>zoom(1.25)
$('minus').onclick=()=>zoom(.8)
let drag
stage.el.onpointerdown=e=>{
  if(!run)return
  stop();drag={x:e.clientX,pan:stage.pan}
  stage.el.setPointerCapture(e.pointerId)
}
stage.el.onpointermove=e=>{
  if(!drag || !run || !stage.extent)return
  stage.pan=drag.pan+drag.x-e.clientX;stage.paint();stage.overlay(idx);$('pan').value=stage.pan
}
stage.el.onpointercancel=()=>{drag=null}
stage.el.onpointerup=e=>{
  const last=drag;drag=null
  if(!last||!run||Math.abs(last.x-e.clientX)>5)return
  const box=stage.el.getBoundingClientRect()
  const n=stage.nodes.find(n=>Math.hypot(n.x-e.clientX+box.left,n.y-e.clientY+box.top)<n.size+12)
  if(n)jump(n.e.order)
}
$('pan').oninput=e=>{stop();stage.pan=+e.target.value;stage.paint();stage.overlay(idx)}
function resizeStage(){
  const visible=stage.nodes?.some(n=>n.e.order===idx && n.x>=0 && n.x<=stage.w)
  stage.resize()
  if(run && visible)stage.reveal(idx)
  stage.overlay(idx);describe();if(run)metrics()
}
if(window.ResizeObserver)new ResizeObserver(resizeStage).observe(stage.el)
else window.addEventListener('resize',resizeStage)
function onMedia(query,fn){
  if(query.addEventListener){
    query.addEventListener('change',fn)
    return ()=>query.removeEventListener('change',fn)
  }
  query.addListener(fn)
  return ()=>query.removeListener(fn)
}
// A change of monitor can alter the pixel ratio without a resize or even
// a resolution media event. No polling while the viewer is idle or hidden.
let scaleTimer=0,unbindScale
function stopScaleWatch(){
  clearInterval(scaleTimer);scaleTimer=0
  unbindScale?.();unbindScale=undefined
}
function syncScaleWatch(){
  if(document.hidden || !stage.map)return stopScaleWatch()
  if(scaleTimer)return
  const ratio=stage.dpr
  function checkScale(){
    if(document.hidden || !stage.map)return stopScaleWatch()
    const current=window.devicePixelRatio||1
    if(current===ratio)return
    stopScaleWatch()
    if(current!==stage.dpr)resizeStage()
    syncScaleWatch()
  }
  unbindScale=onMedia(matchMedia('(resolution: '+ratio+'dppx)'),checkScale)
  scaleTimer=setInterval(checkScale,1500)
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){++benchId;stop();clearTimeout(timer);resetQuiet()}
  else if(measuring)calibrate()
  else if(stage.map && stage.dpr!==(window.devicePixelRatio||1))resizeStage()
  syncScaleWatch()
  if(follow)resume()
})
window.addEventListener('pagehide',()=>{
  stopScaleWatch()
  ++benchId
  stop()
  // A standalone tab can be kept alive in the back-forward cache. Drop the
  // selected trace and the reader before the document leaves the screen.
  if(!$('sources').hidden)clear()
})
function canDraw(){
  return typeof Path2D==='function' && [stage.base,stage.lights].every(canvas=>stage.context(canvas))
}
onMedia(reduced,calibrate)
if(location.hash==='#list'){
  $('quality').value='list'
  calibrate()
}else if(!canDraw())graphicsLost()
if(document.documentElement.hasAttribute('data-orbita-snapshot'))workspaceSnapshot()
else fileControls()
$('startup').hidden=true
