// Local, non-musical sound effects. No samples, microphone, storage or network.
// Both mono loops use 384,000 bytes of PCM together, regardless of trace size.
export const sampleRate=24000
export function texture(kind){
  if(kind!=='water' && kind!=='arc')throw Error('Unknown texture')
  const pcm=new Float32Array(sampleRate*2)
  let seed=38127
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  let low=0,mid=0,slow=0,spark=0,phase=0
  for(let i=0;i<pcm.length;i++){
    const t=i/sampleRate,white=rand()*2-1
    low+=.032*(white-low)
    mid+=.36*(white-mid)
    slow+=.005*(white-slow)
    if(kind==='water'){
      // Low rush with rippling, brighter eddies.
      pcm[i]=(low-slow+.21*(mid-low))*(.87+.13*Math.cos(t*9)+.09*Math.sin(t*21))
    }else{
      // An uneven electrical arc with tiny sputtering discharges.
      if(rand()<.0028)spark=.4+rand()*.6
      spark*=.986
      phase+=(92+slow*148+spark*49)*2*Math.PI/sampleRate
      const buzz=.08*Math.tanh(4*Math.sin(phase))
      pcm[i]=buzz+(.10+spark*.53)*(white-mid)+(.09+spark*.27)*(mid-low)
    }
  }
  if(kind==='water'){
    for(let n=0;n<148;n++){
      const at=Math.floor(rand()*(pcm.length-3200))
      const pitch=(290+2400*rand()**2)*2*Math.PI/sampleRate
      const size=.04+.105*rand()
      for(let j=0;j<3200;j++){
        const life=j/550
        pcm[at+j]+=size*Math.sin(j*pitch*(1+.042*life))*Math.min(1,j/55)*Math.exp(-life)
      }
    }
  }
  // Soften the loop seam and bound the summed peak of overlapping fades.
  for(let i=0;i<pcm.length;i++){
    pcm[i]=.6*Math.tanh(1.7*pcm[i])*Math.min(1,i/96,(pcm.length-i-1)/96)
  }
  return pcm
}

export function cueKind(event,theme,routing){
  const phase=event.status==='error'?'error':event.phase
  return routing[phase]||theme
}

// Shared by real-time playback and the offline rendering tests.
export const rhythms={
  repeat:{kind:'water',beats:2,span:.36,rate:1.35},
  burst:{kind:'arc',beats:3,span:.33,rate:1.15},
  gap:{kind:'water',beats:1,span:.6,rate:.65},
  quiet:{kind:'arc',beats:2,span:.68,rate:.55}
}
export function pipeVoice(ctx,master,buffer,kind,rate,seconds,pan,offset,signal){
  const start=ctx.currentTime,span=Math.max(.08,Math.min(1.6,seconds))
  const src=ctx.createBufferSource(),gain=ctx.createGain(),stereo=ctx.createStereoPanner()
  src.buffer=buffer;src.loop=true
  src.playbackRate.value=rate
  const envelope=gain.gain
  envelope.setValueAtTime(0,start)
  if(signal){
    const step=span/signal.beats
    for(let i=0;i<signal.beats;i++){
      const t=start+step*i
      envelope.setValueAtTime(0,t)
      envelope.linearRampToValueAtTime(.92,t+.012)
      envelope.linearRampToValueAtTime(0,t+step*.68)
    }
    if(signal===rhythms.gap)src.playbackRate.linearRampToValueAtTime(.35,start+span)
  }else{
    envelope.linearRampToValueAtTime(1,start+Math.min(span/3,kind==='water'?.055:.009))
    envelope.linearRampToValueAtTime(kind==='water'?.80:.30,start+span*.85)
    envelope.linearRampToValueAtTime(0,start+span+.045)
  }
  stereo.pan.setValueAtTime(-.44,start)
  stereo.pan.linearRampToValueAtTime(pan,start+span)
  src.connect(gain).connect(stereo).connect(master)
  src.start(start,offset)
  src.stop(start+span+.05)
  return src
}

export class PipeSound{
  constructor(onError){
    this.onError=onError
    this.voices=new Set()
    this.cache=new Map()
    this.routing={}
    this.theme='water'
    this.mode='flow'
    this.alertUntil=0
    this.rate=1
    this.volume=.25
    this.last=-Infinity
    this.sequence=0
  }
  enable(){
    try{
      const ctx=this.ctx=new AudioContext({latencyHint:'interactive'})
      this.master=ctx.createGain()
      this.master.gain.value=this.volume*.48
      this.master.connect(ctx.destination)
      ctx.resume().then(()=>{
        if(this.ctx===ctx && !this.voices.size)this.rest()
      },()=>this.failedContext(ctx))
    }catch{this.fail()}
  }
  fail(){
    this.close();this.onError()
  }
  level(value){
    this.volume=value
    if(this.master)this.master.gain.setTargetAtTime(value*.48,this.ctx.currentTime,.012)
  }
  rest(){
    clearTimeout(this.timer)
    const ctx=this.ctx
    if(ctx)this.timer=setTimeout(()=>{
      if(ctx===this.ctx && !this.voices.size)ctx.suspend().catch(()=>this.failedContext(ctx))
    },250)
  }
  failedContext(ctx){
    if(ctx===this.ctx)this.fail()
  }
  stop(){
    this.alertUntil=0
    this.last=-Infinity
    for(const src of this.voices){
      src.onended=null;src.stop();src.disconnect()
    }
    this.voices.clear();this.rest()
  }
  close(){
    this.stop();clearTimeout(this.timer)
    const ctx=this.ctx
    this.ctx=null;this.master=null;this.cache.clear()
    if(ctx)ctx.close().catch(()=>{})
  }
  play(event,seconds,force=false,marker){
    const ctx=this.ctx
    if(!ctx || !this.volume || document.hidden)return
    const signal=this.mode==='flow'?null:rhythms[marker]
    if(this.mode==='alerts' && !signal && event.phase!=='preview')return
    if(!signal && this.voices.size && ctx.currentTime<this.alertUntil)return
    const routed=cueKind(event,this.theme,this.routing)
    if(routed==='mute')return
    const kind=signal?.kind||routed
    if(!signal && !force && ctx.currentTime-this.last<.065 && this.voices.size)return
    if(signal){
      this.stop()
      this.alertUntil=ctx.currentTime+signal.span
    }
    try{
      clearTimeout(this.timer)
      // Also cancel a pending suspension if playback restarts across the idle boundary.
      ctx.resume().catch(()=>this.failedContext(ctx))
      if(!this.cache.has(kind)){
        const pcm=texture(kind)
        const buffer=ctx.createBuffer(1,pcm.length,sampleRate)
        buffer.copyToChannel(pcm,0)
        this.cache.set(kind,buffer)
      }
      if(this.voices.size>=2){
        const oldest=this.voices.values().next().value
        oldest.onended=null;oldest.stop();oldest.disconnect();this.voices.delete(oldest)
      }
      const pan=event.after.length>1?.12:.44
      const src=pipeVoice(ctx,this.master,this.cache.get(kind),kind,signal?.rate??this.rate,
        signal?.span??seconds,pan,(this.sequence++*.38197)%2,signal)
      this.last=ctx.currentTime
      this.voices.add(src)
      src.onended=()=>{
        this.voices.delete(src);src.disconnect()
        if(!this.voices.size)this.rest()
      }
    }catch{this.failedContext(ctx)}
  }
}

// No sound during calibration, loading or seeking.
export function soundControls($,colors){
  const sound=new PipeSound(()=>audioUI(false,'Sound unavailable. Visual playback is still available.'))
  function audioUI(on,message='Optional · Synthesized on this device'){
    $('audio').setAttribute('aria-pressed',String(on))
    $('audioState').textContent=on?'On':'Off'
    $('mix').hidden=!on
    $('audioNote').hidden=on
    $('audioNote').textContent=message
    if(!on){
      $('routes').hidden=true
      $('routing').setAttribute('aria-expanded','false')
    }
  }
  $('audio').onclick=()=>{
    if(sound.ctx){sound.close();audioUI(false)}
    else{audioUI(true);sound.enable()}
  }
  $('theme').onchange=e=>{sound.stop();sound.theme=e.target.value}
  $('sonify').onchange=e=>{sound.stop();sound.mode=e.target.value}
  $('volume').oninput=e=>{
    sound.level(+e.target.value/100)
    $('volValue').textContent=e.target.value+'%'
  }
  $('tempo').oninput=e=>{
    sound.rate=+e.target.value/100
    $('rateValue').textContent=sound.rate.toFixed(2)+'×'
  }
  $('listen').onclick=()=>{
    sound.stop()
    sound.play({phase:'preview',after:[]},1,true)
  }
  $('routing').onclick=()=>{
    $('routes').hidden=!$('routes').hidden
    $('routing').setAttribute('aria-expanded',String(!$('routes').hidden))
  }
  for(const [key,c] of Object.entries(colors)){
    const label=document.createElement('label'),dot=document.createElement('i'),choice=document.createElement('select')
    dot.style.setProperty('--color',c)
    choice.append(new Option('Default',''),new Option('Water','water'),new Option('Electricity','arc'),new Option('Silent','mute'))
    choice.setAttribute('aria-label',key[0].toUpperCase()+key.slice(1))
    choice.onchange=()=>{sound.stop();sound.routing[key]=choice.value}
    label.append(dot,key[0].toUpperCase()+key.slice(1),choice)
    $('routes').append(label)
  }
  window.addEventListener('pagehide',()=>{sound.close();audioUI(false)})
  return sound
}
