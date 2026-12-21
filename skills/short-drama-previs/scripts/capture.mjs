import {sample} from './timeline.mjs'
import {createWorld} from './world.mjs'

// A separate page for export. No viewer controls or text enter the WebGL canvas.
window.createCapture = plan=>{
  const canvas=document.createElement('canvas')
  canvas.width=plan.width
  canvas.height=plan.height
  document.body.append(canvas)
  const world=createWorld(canvas,plan)
  window.capture = frame=>{
    const state=sample(plan,frame)
    const stats=world.draw(state,{measure:true})
    if (canvas.getContext('webgl2')?.isContextLost()) throw Error('WebGL context lost')
    return {stats, png:canvas.toDataURL('image/png').split(',')[1]}
  }
}
