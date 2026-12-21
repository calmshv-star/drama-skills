import test from 'node:test'
import assert from 'node:assert/strict'
import {reviewFrame, collectRanges} from '../../skills/short-drama-previs/scripts/review.mjs'

const actor=(directPixels,reflectedPixels,x=0.25)=>({directPixels,reflectedPixels,pixels:directPixels+reflectedPixels,x,y:0.5})
const shot={id:'mirror',frames:4,expect:{hidden:['porter'],reflectionOnly:['painter']},
 checks:[{from:2,to:4,visible:['brush']}]}

test('detect one stray pixel, the second figure, and a disappearing prop only on required frames',()=>{
 const row={painter:actor(0,120),porter:actor(0,0)}
 assert.deepEqual(reviewFrame(shot,0,row),[])
 const marks=reviewFrame(shot,2,{...row,porter:actor(0,1),painter:actor(2,120)})
 assert.deepEqual(marks.map(m=>m.id).sort(),['brush','painter','porter'])
 assert.deepEqual(reviewFrame(shot,3,{...row,brush:actor(1,0)}),[])
 assert.equal(reviewFrame(shot,0,{painter:actor(90,0)}).length,1)
})

test('check the projected axis, group consecutive frames only and preserve gaps',()=>{
 const wide={id:'wide',frames:10,expect:{leftOf:[['a','b']],directOnly:['a']}}
 const good={a:actor(80,0),b:actor(66,0,.7)}
 const bad={...good,b:actor(40,0,.1)}
 const findings=[0,1,2,4,8].flatMap(f=>reviewFrame(wide,f,f===2?good:bad))
 assert.deepEqual(collectRanges(findings).map(x=>[x.from,x.to]),[[0,2],[4,5],[8,9]])
 assert.equal(reviewFrame(wide,3,{a:actor(0,2),b:actor(100,0,.7)})[0].id,'a')
})

test('flag partial loss of fine props on selected frames and avoid repeat warnings at zero',()=>{
 const detail={id:'close',frames:4,expect:{visible:['thread']},checks:[{from:1,to:3,minPixels:{thread:80}}]}
 const testAt=(frame,pixels)=>reviewFrame(detail,frame,{thread:actor(0,pixels)}).map(m=>m.kind)
 assert.deepEqual(testAt(0,1),[])
 assert.deepEqual(testAt(1,79),['small'])
 assert.deepEqual(testAt(2,80),[])
 assert.deepEqual(testAt(2,0),['missing'])
 assert.deepEqual(testAt(3,79),[])
})

test('warn about a persistent actor sliver at the frame edge but never a prop or a brief entry',()=>{
 const plan={sets:[{id:'room',objects:[{id:'blue',kind:'actor'},{id:'hem',kind:'cloth'}]}]}
 const stats={blue:actor(2800,0,.957),hem:actor(900,0,.955)}
 const close={id:'slow',set:'room',frames:14}
 const findings=Array.from({length:14},(_,f)=>reviewFrame(close,f,f===8?{}:stats,plan)).flat()
 assert.deepEqual(collectRanges(findings),[{shot:'slow',kind:'edge',id:'blue',from:0,to:8}])
 assert.deepEqual(reviewFrame(close,0,{blue:actor(20000,0,.74)},plan),[])
})
