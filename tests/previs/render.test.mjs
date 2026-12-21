import assert from 'node:assert/strict'
import {test} from 'node:test'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'

const cli = fileURLToPath(new URL('../../skills/short-drama-previs/scripts/previs.mjs',import.meta.url))
const run = (cwd,...args) => execFileSync(process.execPath,[cli,...args],{cwd,encoding:'utf8',stdio:'pipe',timeout:120000})
const json = path => JSON.parse(readFileSync(path,'utf8'))

test('render frame-accurate muted guides, verify a cut and send only visible names to the viewer',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'local stage '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const stage=json(fileURLToPath(new URL('../../skills/short-drama-previs/assets/workshop.json',import.meta.url)))
  stage.width=144; stage.height=256
  stage.shots[0].title='</script><script>window.injected=1</script>'
  stage.shots[0].checks=[{from:2,to:5,hidden:['tech']}]
  writeFileSync(join(dir,'stage.json'),JSON.stringify(stage))
  writeFileSync(join(dir,'links.json'),JSON.stringify(stage.shots.map(s=>({id:s.id,prompt:'<Video 1> Single take.'}))))
  const check=JSON.parse(run(dir,'check','stage.json','--bindings','links.json'))
  assert.equal(check.frames,240)
  assert.ok(!existsSync(join(dir,'clips')))
  const out=join(dir,'первый сбор')
  run(dir,'render','stage.json','--out',out,'--bindings','links.json')
  const report=json(join(out,'review.json'))
  assert.equal(report.frames,240)
  assert.ok(!report.warnings.some(w=>w.kind==='edge'))
  assert.ok(report.warnings.some(w=>w.id==='tech' && w.from===2 && w.to===5))
  assert.equal(json(join(out,'h3.json')).length,3)
  for(const s of stage.shots){
    const path=join(out,'clips',s.id+'.mp4')
    const streams=JSON.parse(execFileSync(process.env.FFPROBE||'ffprobe',['-v','error','-show_streams','-of','json',path])).streams
    assert.equal(streams.length,1)
    assert.equal(+streams[0].nb_frames,s.frames)
    assert.equal(streams[0].r_frame_rate,'24/1')
    assert.equal(streams[0].codec_name,'h264')
    assert.equal(streams[0].width,144)
    assert.equal(streams[0].height,256)
    for (const end of ['first','last']) assert.ok(existsSync(join(out,'review',s.id+'-'+end+'.png')))
  }
  assert.throws(()=>run(dir,'render','stage.json','--out',out))
  assert.equal(json(join(out,'review.json')).frames,240)
  const pick=join(dir,'pick')
  run(dir,'render','stage.json','--out',pick,'--bindings','links.json','--only',stage.shots[2].id)
  const report2=json(join(pick,'review.json'))
  assert.equal(report2.frames,96)
  assert.equal(report2.shots[0].start,144)
  assert.deepEqual(json(join(pick,'h3.json')).map(x=>x.id),[stage.shots[2].id])
  assert.deepEqual(readFileSync(join(pick,'review',stage.shots[2].id+'-first.png')),
                   readFileSync(join(out,'review',stage.shots[2].id+'-first.png')))
  const {chromium}=createRequire(cli)('playwright-core')
  const browser=await chromium.launch({...(process.env.PREVIS_CHROME ? {executablePath:process.env.PREVIS_CHROME}:{channel:'chrome'}),headless:true,args:['--enable-unsafe-swiftshader']})
  try {
    const page=await browser.newPage({offline:true})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto(pathToFileURL(join(out,'viewer.html')).href)
    await page.waitForFunction(()=>window.previsReady===true,null,{timeout:10000})
    assert.equal(await page.evaluate(()=>window.injected),undefined)
    await page.keyboard.press('ArrowRight')
    assert.equal(await page.locator('#frame').inputValue(),'1')
    await page.keyboard.press('ArrowRight')
    assert.match(await page.locator('#warn').textContent(),/tech/)
    await page.keyboard.press('w')
    assert.equal(await page.locator('#warn').textContent(),'')
    assert.equal(await page.locator('#mode').inputValue(),'overview')
    await page.keyboard.press('c')
    assert.equal(await page.locator('#mode').inputValue(),'0')
    await page.keyboard.press(']')
    assert.equal(await page.locator('#frame').inputValue(),'72')
    assert.deepEqual(errors,[])
  } finally {await browser.close()}
  for(const [root,frames] of [[out,240],[pick,96]]){
    const path=join(root,'preview.mp4')
    const {streams}=JSON.parse(execFileSync(process.env.FFPROBE||'ffprobe',['-v','error','-show_streams','-of','json',path]))
    assert.equal(streams.length,1)
    assert.equal(streams[0].codec_type,'video')
    assert.equal(+streams[0].nb_frames,frames)
    assert.equal(streams[0].avg_frame_rate,'24/1')
    assert.equal(+streams[0].duration,frames/24)
  }
})
