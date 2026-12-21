import {readFile, writeFile, mkdir, unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {spawn,execFile} from 'node:child_process'
import {pipeline} from 'node:stream/promises'
import {buildSync} from 'esbuild'
import {chromium} from 'playwright-core'
import {reviewFrame, collectRanges} from './review.mjs'

const run=promisify(execFile)
const ffmpeg=process.env.FFMPEG || 'ffmpeg'
const ffprobe=process.env.FFPROBE || 'ffprobe'
const local=name=>fileURLToPath(new URL(name,import.meta.url))
const bundle=name=>buildSync({
  entryPoints:[local(name)],bundle:true,format:'iife',write:false,minify:true,legalComments:'inline'
}).outputFiles[0].text

export async function makeViewer(directory,plan,warnings=[]) {
  const page=await readFile(local('../assets/viewer.html'),'utf8')
  const licence=await readFile(local('../node_modules/three/LICENSE'),'utf8').catch(async ()=>{
    const source=await import('node:module')
    return readFile(join(source.createRequire(import.meta.url).resolve('three'),'..','..','LICENSE'),'utf8')
  })
  const code='/*!\n'+licence+'\n*/\n'+bundle('player.mjs')
  const safe=JSON.stringify({plan,warnings}).replaceAll('<','\\u003c')
  const html=page.replace('<!--SCENE-->',()=>safe)
    .replace('<!--PLAYER-->',()=>code.replace(/<\/script/gi,'<\\/script'))
  await writeFile(join(directory,'viewer.html'),html,{flag:'wx'})
}

async function verify(file,plan,shot) {
  const {stdout}=await run(ffprobe,['-v','error','-count_frames','-show_entries',
    'stream=codec_name,codec_type,width,height,r_frame_rate,nb_read_frames,pix_fmt,duration,start_time',
    '-of','json',file])
  const {streams}=JSON.parse(stdout), v=streams[0]
  if(streams.length!==1 || v.codec_type!=='video' || v.codec_name!=='h264' ||
     v.width!==plan.width || v.height!==plan.height || v.pix_fmt!=='yuv420p' ||
     v.r_frame_rate!==plan.fps+'/1' || Number(v.nb_read_frames)!==shot.frames ||
     !Number.isFinite(Number(v.start_time)) || !Number.isFinite(Number(v.duration)) ||
     Math.abs(Number(v.start_time))>.00001 || Math.abs(Number(v.duration)-shot.frames/plan.fps)>.00001) {
    throw Error('Ошибка проверки MP4 для '+shot.id)
  }
  return Number(v.nb_read_frames)
}

async function assemble(directory,plan,report){
  const list=join(directory,'sequence.ffconcat')
  const file=join(directory,'preview.mp4')
  // Only validated relative clip IDs go into this file. Keep subsecond cuts on the frame grid.
  const entries=report.shots.map(s=>'file '+s.video+'\nduration '+(s.frames/plan.fps).toFixed(9)+'\n')
  await writeFile(list,'ffconcat version 1.0\n'+entries.join(''))
  await run(ffmpeg,['-nostdin','-v','error','-n','-f','concat','-safe','1','-i',list,
    '-map','0:v:0','-an','-c:v','copy','-movflags','+faststart',file])
  await verify(file,plan,{id:'preview',frames:report.frames})
  await unlink(list)
}

async function encode(input,file,fps){
  const child=spawn(ffmpeg,['-nostdin','-v','error','-n','-f','image2pipe','-framerate',String(fps),
    '-c:v','png','-i','pipe:0','-an','-sn','-dn','-c:v','libx264','-preset','veryfast','-crf','15',
    '-pix_fmt','yuv420p','-vf','setsar=1','-movflags','+faststart',file],{stdio:['pipe','ignore','pipe']})
  let log=''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data',s=>{log=(log+s).slice(-2000)})
  const done=new Promise((resolve,reject)=>{
    child.once('error',reject)
    child.once('close',code=>code===0?resolve():reject(Error('FFmpeg '+code+' '+log)))
  })
  const results=await Promise.allSettled([done,pipeline(input,child.stdin)])
  for(const result of results) if(result.status==='rejected') throw result.reason
}

export async function render(directory,plan,selected){
  await Promise.all([run(ffmpeg,['-version']),run(ffprobe,['-version'])])
  const clips=join(directory,'clips'), review=join(directory,'review')
  await mkdir(clips)
  await mkdir(review)
  const options=process.env.PREVIS_CHROME?{executablePath:process.env.PREVIS_CHROME}:{channel:'chrome'}
  const browser=await chromium.launch({...options,headless:true,args:['--enable-unsafe-swiftshader','--disable-background-networking']})
  const report={width:plan.width,height:plan.height,fps:plan.fps,frames:0,shots:[],warnings:[]}
  try {
    const page=await browser.newPage({offline:true,serviceWorkers:'block'})
    const errors=[]
    page.on('pageerror',err=>errors.push(err))
    await page.addScriptTag({content:bundle('capture.mjs')})
    await page.evaluate(p=>window.createCapture(p),plan)
    for(const shot of selected){
      const file=join(clips,shot.id+'.mp4')
      const findings=[]
      async function* frames(){
        for(let local=0;local<shot.frames;local++){
          const {stats,png}=await page.evaluate(f=>window.capture(f),shot.start+local)
          if (errors.length) throw errors[0]
          const image=Buffer.from(png,'base64')
          if(!image.length) throw Error('Пустой кадр '+shot.id+' '+local)
          if(local===0) await writeFile(join(review,shot.id+'-first.png'),image)
          if(local===shot.frames-1) await writeFile(join(review,shot.id+'-last.png'),image)
          findings.push(...reviewFrame(shot,local,stats,plan))
          yield image
        }
      }
      await encode(frames(),file,plan.fps)
      const count=await verify(file,plan,shot)
      report.shots.push({id:shot.id,set:shot.set,start:shot.start,end:shot.end,frames:count,video:'clips/'+shot.id+'.mp4',...shot.board})
      report.frames+=count
      report.warnings.push(...collectRanges(findings))
      console.error(shot.id+' · '+count+' кадров')
    }
    await assemble(directory,plan,report)
    await writeFile(join(directory,'review.json'),JSON.stringify(report,null,2)+'\n')
    return report
  } finally {await browser.close()}
}
