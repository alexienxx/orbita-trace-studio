// Diagnostics use only the selected run. No wall clock is inferred for ordinal data.
const moduleKey=e=>[e.kind||'',e.phase,e.file||'',e.name].join('|')
export function findSignals(run,{repeat=3,burst=6,gap=1000}={}){
  const events=run.items,keys=events.map(moduleKey),timed=run.mode!=='ordinal'
  const signals=[],windows=new Map()
  let covered=events[0].start,coverIndex=0,repeatUntil=-1
  for(let i=0;i<events.length;i++){
    const e=events[i]
    if(timed && gap && e.start-covered>=gap){
      signals.push({kind:'gap',at:i,from:coverIndex,ms:e.start-covered})
    }
    if(e.end>=covered){covered=e.end;coverIndex=i}
    if(timed && burst){
      // A single marker at each threshold crossing in a rolling second.
      const key=keys[i]
      if(!windows.has(key))windows.set(key,{indices:[],head:0})
      const w=windows.get(key)
      while(w.head<w.indices.length && events[w.indices[w.head]].start<=e.start-1000)w.head++
      if(w.indices.length-w.head<burst)w.open=null
      w.indices.push(i)
      const count=w.indices.length-w.head
      if(count>=burst){
        if(!w.open){
          w.open={kind:'burst',at:i,from:w.indices[w.head],count}
          signals.push(w.open)
        }else w.open.count=Math.max(w.open.count,count)
      }
    }
    if(repeat && i>repeatUntil){
      // Smallest consecutive motif. The marker belongs to the event that
      // confirmed the pattern, even when later arrivals lengthen it.
      for(let width=1;width<=8 && width*repeat<=i+1;width++){
        const from=i+1-width*repeat
        if(from<=repeatUntil)continue
        let j=from+width
        while(j<=i && keys[j]===keys[j-width])j++
        if(j<=i)continue
        while(j<keys.length && keys[j]===keys[j-width])j++
        const count=Math.floor((j-from)/width)
        repeatUntil=from+count*width-1
        signals.push({kind:'repeat',from,at:i,width,count})
        break
      }
    }
  }
  return signals
}

// Only advancing, visible observations count toward live silence.
// A quiet trace is evidence about the file, never proof the producer crashed.
export class QuietWatch{
  reset(){this.since=null;this.reported=false}
  sample(time,delay,progress,eligible){
    if(!eligible || !delay){this.reset();return false}
    if(progress || this.since==null){
      this.since=time;this.reported=false
    }
    if(this.reported || time-this.since<delay)return false
    this.reported=true
    return true
  }
}

export function markerText(s,run){
  if(s.kind==='gap')return 'Gap · '+Number(s.ms.toFixed(2))+' ms without recorded activity'
  if(s.kind==='burst')return 'Burst · '+run.items[s.at].name+' · peak '+s.count+' starts in 1 s'
  const names=run.items.slice(s.from,s.from+s.width).map(e=>e.name)
  return 'Repeat · '+names.join(' → ')+' × '+s.count
}
