import assert from 'node:assert/strict'
import {test} from 'node:test'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'

const cli=fileURLToPath(new URL('../../skills/short-drama-previs/scripts/previs.mjs',import.meta.url))
const run=(cwd,...args)=>JSON.parse(execFileSync(process.execPath,[cli,...args],{cwd,encoding:'utf8',stdio:'pipe',timeout:60000}))
const untrusted='</script><script>window.injected=true</script>'

function project(t){
  const dir=mkdtempSync(join(tmpdir(),'shot list '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const stage=JSON.parse(readFileSync(new URL('../../skills/short-drama-previs/assets/workshop.json',import.meta.url),'utf8'))
  stage.width=144;stage.height=256
  const lines=stage.shots.map((s,i)=>[
    '## '+s.id.replace('MOTION-','SHOT-')+' · Стол '+(i+1),
    '- Длительность: '+s.frames/24+' с',
    '- Цель: Найти предмет '+(i+1),
    '- Крупность и ракурс: '+['Деталь с уровня стола, 48 мм.', 'Через отражение, 108 мм чуть сбоку.', 'Тесный парный план, 36 мм вполоборота.'][i],
    '- Камера: '+['Камера закреплена.','Неподвижно.','Подняться к окну.'][i],
    '- Начало: Взгляд на полку',
    '- Действие: '+untrusted,
    '- Конец: Вид на дверь',
    '- Звук: Секретная запись',
  ].join('\n')).join('\n\n')
  const save=(board=lines)=>writeFileSync(join(dir,'story.md'),board)
  writeFileSync(join(dir,'stage.json'),JSON.stringify(stage))
  save()
  return {dir,lines,save}
}
const args=['stage.json','--sheet','story.md']

test('the CLI pairs storyboard IDs with motion IDs and measures the planned cameras',t=>{
  const {dir}=project(t)
  const rows=run(dir,'scan','story.md')
  const result=run(dir,'check',...args)
  assert.equal(result.shots[0].source.id,'SHOT-EP008-021')
  assert.equal(result.shots[0].source.title,'Стол 1')
  assert.deepEqual(result.shots[0].source.direction,rows[0].direction)
  assert.deepEqual(result.shots[0].camera,{height:[1.16,1.16],mm:[48,48],distance:0,move:false})
  assert.equal(result.shots[2].camera.move,true)
  assert.ok(result.shots[2].camera.distance>.5)
  assert.ok(!JSON.stringify(result).includes('Секретная запись'))
  assert.deepEqual(Object.keys(run(dir,'check','stage.json').shots[0]),['id','start','end'])
})

test('camera conflicts stop check, view and render before any output',t=>{
  const {dir,lines,save}=project(t)
  for(const [a,b,re] of [['48 мм','70 мм',/021.*70 мм.*48 мм/],['36 мм','82 мм',/023.*82 мм.*36 мм/],
                          ['Подняться к окну.','Статичная.',/023.*неподвижна/]]){
    save(lines.replace(a,b))
    for(const cmd of ['check','view','render']){
      const opts=cmd==='check'?[]:['--out','result']
      assert.throws(()=>run(dir,cmd,...args,...opts),re)
      assert.ok(!existsSync(join(dir,'result')))
    }
  }
})

test('offline viewer follows the cut, treats the source as text and reports only the selected shot',async t=>{
  const {dir}=project(t)
  run(dir,'view',...args,'--out','view')
  const report=run(dir,'render',...args,'--out','export','--only','MOTION-EP008-021')
  assert.equal(report.shots.length,1)
  assert.equal(report.shots[0].source.id,'SHOT-EP008-021')
  assert.equal(report.shots[0].camera.move,false)
  const {chromium}=createRequire(cli)('playwright-core')
  const browser=await chromium.launch({...(process.env.PREVIS_CHROME ? {executablePath:process.env.PREVIS_CHROME}:{channel:'chrome'}),headless:true,args:['--enable-unsafe-swiftshader']})
  try{
    for(const [width,height,file] of [[1210,772,'view'],[360,720,'export']]){
      const page=await browser.newPage({offline:true,viewport:{width,height}})
      await page.goto(pathToFileURL(join(dir,file,'viewer.html')).href)
      await page.waitForFunction(()=>window.previsReady===true,null,{timeout:10000})
      assert.equal(await page.evaluate(()=>window.injected),undefined)
      await page.locator('#source summary').click({timeout:2500})
      const panel=page.locator('#source')
      assert.match(await panel.innerText(),/48 мм/)
      assert.ok((await panel.textContent()).includes(untrusted))
      await page.locator('#list button').last().click()
      assert.match(await panel.innerText(),/Найти предмет 3/)
      assert.doesNotMatch(await panel.innerText(),/Найти предмет 1/)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      assert.ok((await page.locator('canvas').boundingBox()).height>155)
      await page.close()
    }
  }finally{await browser.close()}
})
