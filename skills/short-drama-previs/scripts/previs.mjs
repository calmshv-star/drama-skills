#!/usr/bin/env node
import {parseArgs} from 'node:util'
import {basename,dirname,join,resolve} from 'node:path'
import {lstat,readFile,mkdtemp,rename,rm} from 'node:fs/promises'
import {compile,sample} from './timeline.mjs'
import {readSheet,matchSheet} from './sheet.mjs'
import {checkDirection} from './direction.mjs'
import {prepareBindings,writeBindings} from './handoff.mjs'

const options=Object.fromEntries(['sheet','out','bindings','only'].map(k=>[k,{type:'string'}]))
options.help={type:'boolean',short:'h'}
const usage=[
 'node scripts/previs.mjs scan <sheet.md>',
 'node scripts/previs.mjs check <stage.json> [--sheet source.md] [--bindings refs.json]',
 'node scripts/previs.mjs view <stage.json> --out <new-directory> [--sheet source.md]',
 'node scripts/previs.mjs render <stage.json> --out <new-directory> [--only id] [--sheet source.md] [--bindings refs.json]'
].join('\n')
const print=data=>console.log(JSON.stringify(data,null,2))
async function text(path) {
  if(!(await lstat(path)).isFile()) throw Error('Нужен обычный локальный файл без ссылки')
  return (await readFile(path,'utf8')).replace(/^\uFEFF/,'')
}
async function fresh(path) {
  try {await lstat(path)}
  catch(e) {if(e.code==='ENOENT') return; throw e}
  throw Error('Укажите новую папку. Уже существует '+path)
}
async function main(){
  const {positionals:args,values:o}=parseArgs({options,allowPositionals:true})
  const [cmd,file]=args
  if(o.help) return console.log(usage)
  if(args.length!==2 || !['scan','check','view','render'].includes(cmd))throw Error(usage)
  if(cmd==='scan'){
    if(Object.keys(o).length)throw Error(usage)
    return print(readSheet(await text(file)))
  }
  if((cmd!=='render' && o.only!==undefined) || (cmd==='view' && o.bindings!==undefined) ||
     (cmd==='check' && o.out!==undefined) || (cmd!=='check' && !o.out)) throw Error(usage)
  const plan=compile(JSON.parse(await text(file)))
  if(o.sheet!==undefined) {
    const rows=matchSheet(plan,readSheet(await text(o.sheet)))
    rows.forEach(({id,title,direction},i)=>{
      if(!direction)return
      const shot=plan.shots[i]
      shot.board={source:{id,title,direction},camera:checkDirection(shot,direction)}
    })
  }
  const selected=o.only===undefined?plan.shots:plan.shots.filter(s=>s.id===o.only)
  if(!selected.length)throw Error('Неизвестный план '+o.only)
  for(const shot of plan.shots) {
    // Checking every camera segment avoids missing a crossing between two key poses.
    for(let i=0;i<shot.camera.length;i++) {
      const a=shot.camera[i], b=shot.camera[i+1]
      sample(plan,shot.start+a.at)
      if(!b || a.ease==='hold')continue
      for(let f=a.at+1;f<b.at;f++)sample(plan,shot.start+f)
    }
  }
  const bindings=o.bindings===undefined?null:await prepareBindings(plan,o.bindings,selected)
  const summary={fps:plan.fps,frames:plan.frames,seconds:plan.frames/plan.fps,
    shots:plan.shots.map(({id,start,end,board})=>({id,start,end,...board})),bindings:bindings?.records.length??0}
  if(cmd==='check')return print(summary)
  const out=resolve(o.out), parent=dirname(out)
  await fresh(out)
  const {render,makeViewer}=await import('./render.mjs')
  const staging=await mkdtemp(join(parent,'.'+basename(out)+'-'))
  let published=false
  try {
    const report=cmd==='render'?await render(staging,plan,selected):null
    if(bindings)await writeBindings(bindings,staging)
    await makeViewer(staging,plan,report?.warnings??[])
    await fresh(out)
    await rename(staging,out)
    published=true
    print(report??summary)
  } finally {
    if(!published)await rm(staging,{recursive:true,force:true})
  }
}
main().catch(e=>{console.error('ERROR · '+e.message);process.exitCode=1})
