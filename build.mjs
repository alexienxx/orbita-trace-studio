import {Script} from 'node:vm'
import {readFileSync as read, writeFileSync, mkdirSync, lstatSync, renameSync, unlinkSync} from 'node:fs'
import {randomUUID,createHash} from 'node:crypto'
import {parse} from './src/trace.js'
const file=p=>read(p,'utf8').replaceAll('\r\n','\n')
const demo=file('examples/launch.ndjson')
parse(demo)
const modules=['trace','glass','sound','signals','app'].map(n=>file('src/'+n+'.js').replace(/^import .*$/gm,'').replace(/^export /gm,'')).join('\n')
if(/[\x60\\]|\$\{/.test(demo))throw Error('Invalid sample')
const js="(()=>{\n'use strict';\nconst sample=\x60"+demo+"\x60;\n"+modules+"\n})()"
if(/<\/script/i.test(js))throw Error('Unexpected markup')
new Script(js,{filename:'viewer.js'})
const {version}=JSON.parse(file('package.json'))
if(!/^\d+\.\d+\.\d+(-rc\.\d+)?$/.test(version))throw Error('Unexpected viewer version')
const template=file('src/index.html').replace('__VERSION__',version).replace('__STYLE__',()=>file('src/style.css'))
const hash=s=>createHash('sha256').update(s).digest('base64')
mkdirSync('dist',{recursive:true})
const directory=lstatSync('dist')
if(!directory.isDirectory() || directory.isSymbolicLink())throw Error('Use a regular dist directory')
export function emit(target,content){
  const current=lstatSync(target,{throwIfNoEntry:false})
  if(current && (!current.isFile() || current.nlink!==1))throw Error('Use a regular build target')
  if(current && read(target,'utf8')===content)return
  const temporary=target+'.'+randomUUID()+'.tmp'
  writeFileSync(temporary,content,{flag:'wx'})
  try{renameSync(temporary,target)}catch(error){unlinkSync(temporary);throw error}
}
const standalone=template.replace('__SCRIPT__',()=>js).replace('__HASH__',hash(js)).replace('<html lang="it">','<html lang="en">')
for(const target of ['Orbita.html','dist/Orbita.html'])emit(target,standalone)
