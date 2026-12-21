import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {compile,sample} from '../../skills/short-drama-previs/scripts/timeline.mjs'

test('cloth detail moves with the fastener, releases and settles without exposing the actor',()=>{
 const stage=JSON.parse(readFileSync(new URL('../../skills/short-drama-previs/assets/drape.json',import.meta.url)))
 const plan=compile(stage)
 const bottom=[]
 for(let f=0;f<plan.frames;f++){
  const objects=sample(plan,f).objects
  assert.ok(!objects.some(o=>o.kind==='actor' && o.visible))
  const shawl=objects.find(o=>o.kind==='cloth'),clip=objects.find(o=>o.id==='clip')
  const end=shawl.rows.at(-1)[0]
  if(clip.visible)assert.deepEqual(clip.p,end)
  assert.ok(Math.max(...shawl.rows.at(-1).map(q=>q[2]))-Math.min(...shawl.rows.at(-1).map(q=>q[2]))>.02)
  bottom.push(end[0])
 }
 assert.ok(Math.min(...bottom)<bottom[0]-.05)
 assert.ok(Math.max(...bottom)>bottom[0]+.01)
 assert.ok(Math.abs(bottom.at(-1)-bottom[0])<.003)
})
