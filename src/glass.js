import {profiles,layout} from './trace.js'
export const colors={input:'#0878dc',read:'#008e9c',work:'#7531e8',output:'#d16105',state:'#c41b76',error:'#cd203f'}
export const color=e=>colors[e.status==='error'?'error':e.phase]
const clamp=(v,a,b)=>Math.max(a,Math.min(v,b))
export const tier=(p90,ram,cores,reduce)=>{
  if(reduce || ram<=2 || cores<=2 || p90>32)return 'Eco'
  return ram>=8 && cores>=8 && p90<=19?'Ultra':'Studio'
}
// Count sustained late paints, never idle gaps between bursts.
export class FrameBudget{
  late=0
  observe(mode,delta,auto){
    if(!auto || mode==='Eco' || !delta){
      this.late=0
      return mode
    }
    const target=1000/profiles[mode].fps
    this.late=delta>target*1.7?this.late+1:Math.max(0,this.late-1)
    if(this.late<6)return mode
    this.late=0
    return mode==='Ultra'?'Studio':'Eco'
  }
}
export function density(width,height,ratio,preset){
  const limit={Eco:850000,Studio:2000000,Ultra:4200000}[preset]
  const dpr=Number.isFinite(ratio) && ratio>0?ratio:1
  return Math.min(dpr,profiles[preset].density,4096/Math.max(1,width,height),
    Math.sqrt(limit/Math.max(1,width*height)))
}
function disc(g,x,y,r,fill){
  g.fillStyle=fill;g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fill()
}
function stops(grad,list){
  list.forEach((v,i)=>grad.addColorStop(i/(list.length-1),v))
  return grad
}
function chip(g,n,r,p){
  const {x,y,e}=n,c=color(e)
  g.save();g.translate(x,y)
  const metal=stops(g.createLinearGradient(-r,-r,r*.75,r),['#8993a2','#fafcff','#bac6d0','#727e8b','#faffff','#a2adb9','#303a45'])
  if(p.halo){g.shadowColor='#172b417a';g.shadowBlur=r*.42;g.shadowOffsetY=r*.24}
  disc(g,0,0,r,metal);g.shadowColor='transparent'
  disc(g,0,0,r*.92,'#657584')
  disc(g,0,0,r*.89,metal)
  disc(g,0,0,r*.80,'#f9fcff')
  disc(g,0,0,r*.77,c)
  disc(g,0,0,r*.72,stops(g.createRadialGradient(-r*.1,-r*.2,1,0,0,r*.76),[c,c,'#111f35']))
  for(let j=-5;j<=5;j++)for(let i=-5;i<=5;i++){
    let dx=i+(j%2)*.5,dist=Math.hypot(dx,j*.9)
    if(dist>5.2)continue
    disc(g,dx*r*.116,j*r*.104,r*.035,'rgba(255,255,255,'+(.96-.12*dist)+')')
  }
  if(p.halo){
    disc(g,0,0,r*1.35,stops(g.createRadialGradient(0,0,0,0,0,r*1.35),['#ffffffad',c+'36',c+'00']))
    if(p.halo===2){
      disc(g,0,0,r*.7,stops(g.createRadialGradient(0,0,0,0,0,r*.7),['#ffffffcc','#ffffff38','#ffffff00']))
    }
  }
  g.scale(1,.57)
  disc(g,0,-r*.53,r*.54,stops(g.createLinearGradient(0,-r,0,0),['#ffffff55','#ffffff00']))
  g.restore()
}
function tube(g,edge,r){
  const {a,b,path}=edge, c=color(b.e)
  const tint=g.createLinearGradient(a.x,a.y,b.x,b.y)
  tint.addColorStop(0,color(a.e));tint.addColorStop(1,c)
  const band=(w,style,dy=0)=>{
    g.save();g.translate(0,dy);g.lineWidth=w*r;g.strokeStyle=style;g.stroke(path);g.restore()
  }
  band(17,'#152c461a',4);band(15,'#536171');band(13,'#ffffff')
  band(11,'#94a4b4');band(8,tint);band(3,'#ffffff70',-1);band(1,'#ffffffcc',-2)
  if(a.x!==b.x && b.x-a.x>140){
    for(const t of [.34,.66]){
      const [x,y]=at(edge,t)
      const dx=(b.x-a.x)*1.5*(t*t+(1-t)**2),dy=(b.y-a.y)*6*t*(1-t)
      g.save();g.translate(x,y);g.rotate(Math.atan2(dy,dx));g.scale(r,r)
      g.fillStyle=stops(g.createLinearGradient(0,-10,0,10),['#4d5866','#ffffff','#aab5bf','#414f5d','#d6e0e9'])
      g.fillRect(-2,-9,4,18);g.fillRect(4,-9,2,18)
      g.restore()
    }
  }
}
function at({a,b},t){
  const x=a.x+(b.x-a.x)*(.5*t*t*t+.5*(1-(1-t)**3))
  return [x,a.y+(b.y-a.y)*t*t*(3-2*t)]
}
export const markerColors={repeat:'#6b42bd',burst:'#b53556',gap:'#9a5608'}
function badge(g,x,y,size,kind,order,dy){
  const c=markerColors[kind]
  if(dy<145){
    disc(g,x+size*.8,y-size*.72,7,'white')
    disc(g,x+size*.8,y-size*.72,5,c)
    return
  }
  const cy=y-size-28
  g.beginPath();g.moveTo(x,cy);g.lineTo(x,y-size-3)
  g.strokeStyle=c;g.lineWidth=1.5;g.stroke()
  g.font='600 12px "Segoe UI",sans-serif'
  const text='#'+(order+1)+' '+kind
  const w=g.measureText(text).width+18
  g.beginPath()
  if(g.roundRect)g.roundRect(x-w/2,cy-11,w,22,10)
  else g.rect(x-w/2,cy-11,w,22)
  g.fillStyle=c;g.fill()
  g.fillStyle='#fff';g.fillText(text,x,cy)
}
export class Stage{
  constructor(el,base,lights){
    this.el=el;this.base=base;this.lights=lights
    this.preset='Eco';this.zoom=1;this.pan=0;this.listOnly=false
  }
  set(run,keepView=false){
    this.map=run && !this.listOnly?layout(run):null
    if(!keepView){this.zoom=1;this.pan=0}
    this.resize()
  }
  context(canvas){
    try{
      const ctx=canvas.getContext('2d')
      if(ctx && !ctx.isContextLost?.())return ctx
    }catch{}
    return null
  }
  unavailable(){
    // Drop the map before the controller stops playback and clears the overlay.
    this.map=null
    this.onUnavailable()
  }
  resize(){
    const w=this.w=this.el.clientWidth,h=this.h=this.el.clientHeight
    this.dpr=window.devicePixelRatio||1
    const scale=this.map && w && h?density(w,h,this.dpr,this.preset):0
    const width=Math.floor(w*scale),height=Math.floor(h*scale)
    const layers=[this.base,this.lights]
    try{
      // Shrink before expanding. A portrait-to-landscape transition must
      // never allocate new width × old height, even for one assignment.
      for(const canvas of layers){
        if(canvas.width>width)canvas.width=width
        if(canvas.height>height)canvas.height=height
      }
      for(const canvas of layers){
        if(canvas.width<width)canvas.width=width
        if(canvas.height<height)canvas.height=height
        if(width && height){
          const ctx=this.context(canvas)
          if(!ctx)return this.unavailable()
          ctx.setTransform(scale,0,0,scale,0,0)
        }
      }
    }catch(error){
      if(!this.map)throw error
      return this.unavailable()
    }
    this.mb=(this.base.width*this.base.height*8/1048576).toFixed(1)
    this.paint()
  }
  paint(){
    if(!this.map || !this.base.width || !this.base.height){this.nodes=[];this.links=[];this.sparse=false;this.extent=0;return}
    const {w,h,map,zoom}=this
    const step=Math.max(140,Math.min(290,(w-174)/Math.max(1,map.columns-1)))*zoom
    this.extent=Math.max(0,(map.columns-1)*step+168-w)
    this.pan=clamp(this.pan,0,this.extent)
    const start=this.extent?84-this.pan:(w-(map.columns-1)*step)/2
    const dy=(h-24)/Math.max(2.35,map.rows)
    const r=this.r=Math.min(48,dy*.288,step*.285,(dy-(dy>112?54:24))/2.35)
    const g=this.context(this.base)
    if(!g)return this.unavailable()
    g.clearRect(0,0,w,h)
    for(const n of map.nodes){
      n.x=start+n.col*step;n.y=h*.5-12+n.row*dy
    }
    const p=profiles[this.preset]
    this.nodes=map.nodes.filter(n=>n.x>=-90&&n.x<=w+90)
    const links=map.links.filter(({a,b})=>a.x<w+50 && b.x>=-50)
    this.links=links.length<=160?links:links.filter(l=>l.b.x<w+50)
    this.sparse=this.links.length!==links.length
    for(const l of this.links){
      const {a,b}=l,x=(a.x+b.x)/2
      l.path=new Path2D()
      l.path.moveTo(a.x,a.y);l.path.bezierCurveTo(x,a.y,x,b.y,b.x,b.y)
      tube(g,l,Math.min(r/34,1))
    }
    g.textAlign='center';g.textBaseline='middle'
    for(const n of this.nodes){
      const {x,y,e}=n
      const size=r*(e.phase==='work' && map.rows<4?1.14:1)
      n.size=size
      chip(g,n,size,p)
      const mark=this.marks?.get(e.order)
      if(mark)badge(g,x,y,size,mark,e.order,dy)
      const text=e.name
      const max=Math.min(172,step-9)
      g.font='600 '+(r<26?12:15)+'px "Segoe UI",sans-serif'
      const label=g.measureText(text).width>max?text.slice(0,Math.floor(max/9)-1)+'…':text
      const baseline=y+size+(r<26?11:21)
      g.lineWidth=4;g.lineJoin='round';g.strokeStyle='#f3f7fbea'
      g.strokeText(label,x,baseline,max);g.fillStyle='#112437';g.fillText(label,x,baseline,max)
      if(e.ms!==null && dy>112){
        g.font='13px Consolas, monospace';g.fillStyle='#40576e'
        g.fillText((e.status==='error'?'! ':'')+e.ms+' ms',x,baseline+19,max)
      }
    }
  }
  reveal(i){
    if(!this.map)return
    const n=this.map.nodes.find(n=>n.e.order===i)
    if(n && (n.x<62 || n.x>this.w-62)){
      this.pan+=n.x-this.w*.5;this.paint()
    }
  }
  overlay(i,t=1,motion=false){
    if(!this.map || !this.lights.width || !this.lights.height)return
    const g=this.context(this.lights),p=profiles[this.preset]
    if(!g)return this.unavailable()
    g.clearRect(0,0,this.w,this.h)
    const selected=this.nodes.find(n=>n.e.order===i)
    if(selected){
      const {x,y,size,e}=selected,c=color(e)
      g.beginPath();g.arc(x,y,size+5,0,Math.PI*2)
      g.strokeStyle=c;g.lineWidth=1.6;g.stroke()
      if(p.halo){
        const r=size*1.52
        disc(g,x,y,r,stops(g.createRadialGradient(x,y,size*.55,x,y,r),[c+'00',c+'46',c+'00']))
      }
    }
    if(!motion)return
    if(selected){
      const {x,y,size}=selected
      const glow=Math.sin(t*Math.PI)
      disc(g,x,y,size*.73,'rgba(255,255,255,'+(.34*glow)+')')
    }
    for(const link of this.links){
      if(link.b.e.order!==i)continue
      const c=color(link.b.e)
      for(let j=p.particles-1;j>=0;j--){
        const [x,y]=at(link,Math.max(0,t-j*.021)),f=1-j/p.particles
        if(p.halo && j===0){
          const r=p.halo===2?34:19
          disc(g,x,y,r,stops(g.createRadialGradient(x,y,0,x,y,r),['white',c+'90',c+'00']))
        }
        disc(g,x,y,Math.max(1.5,this.r*.135*f),j?c:'#ffffff')
      }
    }
  }
}
