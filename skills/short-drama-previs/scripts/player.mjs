import {sample} from './timeline.mjs'
import {createWorld} from './world.mjs'

const $ = id=>document.getElementById(id)
const {plan,warnings} = JSON.parse($('data').textContent)
const {shots,fps,frames,width,height} = plan
const canvas=$('canvas'),range=$('frame'),mode=$('mode')
canvas.width=width
canvas.height=height
function resize(){
  const rect=$('screen').getBoundingClientRect()
  const scale=Math.min(rect.width/width,rect.height/height)*.96
  canvas.style.width=width*scale+'px'
  canvas.style.height=height*scale+'px'
}
new ResizeObserver(resize).observe($('screen'))
const world=createWorld(canvas,plan)
const n=x=>String(x).padStart(2,'0')
const stamp=f=>[Math.floor(f/(60*fps)),Math.floor(f/fps)%60,f%fps].map(n).join(':')
const names={edge:'Проверь край силуэта',small:'Мало пикселей',missing:'Не виден',unexpected:'Попал в кадр',order:'Проверить стороны',reflectionOnly:'Проверить отражение',directOnly:'Проверить прямой вид'}
let frame=0,active=-1,playing=false,origin=0,request
function showBoard(board){
  const box=$('brief')
  $('source').hidden=!board
  box.replaceChildren()
  if(!board)return
  const {source,camera}=board
  const row=(name,value)=>{
    if(!value)return
    const label=document.createElement('strong')
    label.textContent=name
    box.append(label,document.createTextNode(value))
  }
  row(source.id,source.title)
  const names={purpose:'Цель',angle:'Крупность и ракурс',move:'Камера',begin:'Начало',act:'Действие',finish:'Конец'}
  for(const [key,name] of Object.entries(names))row(name,source.direction[key])
  const fmt=x=>String(+x.toFixed(3)).replace('.',',')
  const range=a=>Array.from(new Set(a.map(fmt))).join('–')
  const movement=camera.move?'путь камеры '+fmt(camera.distance)+' м':'камера неподвижна'
  row('В 3D-монтаже',range(camera.mm)+' мм · высота '+range(camera.height)+' м · '+movement)
  box.scrollTop=0
}
function go(f) {
  frame=Math.min(frames-1,Math.max(0,f))
  let state=sample(plan,frame)
  const {index,local}=state, shot=shots[index]
  if(mode.value!=='edit' && mode.value!=='overview'){
    const cam=Number(mode.value)
    if(shots[cam].set===shot.set) state=sample(plan,frame,cam)
    else mode.value='edit'
  }
  world.draw(state,{overview:mode.value==='overview'})
  if(index!==active){
    active=index
    buttons.forEach(({button,segment},i)=>{
      button.setAttribute('aria-current',i===active?'true':'false')
      segment.classList.toggle('on',i===active)
      mode.options[i+2].disabled=shots[i].set!==shot.set
    })
    buttons[active].button.scrollIntoView({block:'nearest',inline:'nearest'})
    showBoard(shot.board)
    $('title').textContent=shot.title
    $('slate').textContent='ПЛАН '+n(index+1)+' / '+n(shots.length)
  }
  const editCamera=mode.value==='edit' || mode.value===String(index)
  $('warn').textContent=!editCamera ? '' : warnings.filter(x=>x.shot===shot.id&&x.from<=local&&local<x.to)
    .map(x=>names[x.kind]+' · '+x.id).join('   ')
  $('lens').textContent=shot.set+'  /  '+Number(state.camera.mm.toFixed(1))+' мм  /  кадр '+(local+1)+' из '+shot.frames
  $('clock').textContent=stamp(frame)+' / '+stamp(frames)
  $('counter').textContent=(frame+1)+' из '+frames
  range.value=frame
}

function stop(){playing=false; cancelAnimationFrame(request); $('play').textContent='Смотреть'}
function seek(frame){stop();go(frame)}
function tick(){
  const f=Math.floor((performance.now()-origin)*fps/1000)
  if(f>=frames){seek(frames-1);return}
  if(f!==frame)go(f)
  request=requestAnimationFrame(tick)
}
function play(){
  if(playing){stop();return}
  if(frame===frames-1)go(0)
  playing=true
  $('play').textContent='Пауза'
  origin=performance.now()-frame*1000/fps
  request=requestAnimationFrame(tick)
}
function cut(dir){
  if(shots.length===1)return seek(dir<0?0:frames-1)
  const marks=shots.slice(1).map(s=>s.start)
  const closest=marks.reduce((a,b)=>Math.abs(a-frame)<=Math.abs(b-frame)?a:b)
  seek(closest+(dir<0?-1:0))
}

const buttons=shots.map((s,i)=>{
  const button=document.createElement('button')
  for(const [type,txt] of [['small',n(i+1)],['span',s.title],['small',+(s.frames/fps).toFixed(2)+' с']]){
    const node=document.createElement(type)
    node.textContent=txt
    button.append(node)
  }
  button.title=s.id
  button.onclick=()=>seek(s.start)
  $('list').append(button)
  const segment=document.createElement('i')
  segment.style.flex=s.frames+' 1 0'
  $('timeline').insertBefore(segment,range)
  mode.add(new Option('Камера '+n(i+1)+' · '+s.title,String(i)))
  return {button,segment}
})
$('spec').textContent=width+' × '+height+' · '+fps+' кадр/с'
range.max=frames-1
range.oninput=()=>seek(Number(range.value))
mode.onchange=()=>go(frame)
$('play').onclick=play
$('back').onclick=()=>seek(frame-1)
$('next').onclick=()=>seek(frame+1)
window.addEventListener('keydown',e=>{
  if(e.ctrlKey||e.altKey||e.metaKey||e.target===mode)return
  if(e.code==='Space' && ['BUTTON','SUMMARY'].includes(e.target.tagName))return
  const actions={
    Space:play,ArrowLeft:()=>seek(frame-1),ArrowRight:()=>seek(frame+1),
    KeyW:()=>{mode.value=mode.value==='overview'?'edit':'overview';go(frame)},
    KeyC:()=>{mode.value=mode.value===String(active)?'edit':String(active);go(frame)},
    BracketLeft:()=>cut(-1),BracketRight:()=>cut(1)
  }
  if(Object.hasOwn(actions,e.code)){e.preventDefault();actions[e.code]()}
})
go(0)
window.previsReady=true
