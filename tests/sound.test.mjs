import test from 'node:test'
import assert from 'node:assert/strict'
import {texture,cueKind,sampleRate} from '../src/sound.js'
test('bounded local textures with soft loop seams and distinct spectra',()=>{
  const results=[]
  for(const name of ['water','arc']){
    const s=texture(name)
    assert.equal(s.length,2*sampleRate)
    assert.equal(Math.abs(s[0])+Math.abs(s.at(-1)),0)
    let energy=0,change=0
    for(let i=1;i<s.length;i++){
      assert(Math.abs(s[i])<=.601)
      energy+=s[i]**2;change+=(s[i]-s[i-1])**2
    }
    assert(energy/s.length>.001)
    results.push(change/energy)
  }
  assert(results[1]>results[0]*2)
  assert.throws(()=>texture('remote'))
})
test('routing honors phase, fallback, mute and error priority',()=>{
  const map={read:'arc',output:'mute',error:'water'}
  for(const [phase,status,expected] of [['work','ok','water'],['read','ok','arc'],['output','ok','mute'],['output','error','water']]){
    assert.equal(cueKind({phase,status},'water',map),expected)
  }
})
