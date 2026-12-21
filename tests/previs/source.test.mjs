import test from 'node:test'
import assert from 'node:assert/strict'
import {readSheet, matchSheet} from '../../skills/short-drama-previs/scripts/sheet.mjs'

const source = [
 '# Раскадровка', '## SHOT-EP005-014 · Смена караула',
 '- Длительность: 2,5 с', '- Конец: На столе остался ключ.',
 '~~~', '## SHOT-EP005-000', '- Длительность: 8s','~~~',
 '## SHOT-EP005-015 · Рука', '- Длительность: 2s'
].join('\n')

test('measure durations in frames, preserve order and ignore fenced examples', () => {
 const rows=readSheet(source)
 assert.deepEqual(rows.map(x=>[x.id,x.frames,x.start,x.end]),[
   ['SHOT-EP005-014',60,0,60],['SHOT-EP005-015',48,60,108]])
 assert.equal(rows[0].title,'Смена караула')
 assert.doesNotThrow(()=>matchSheet({shots:rows},rows))
 assert.throws(()=>matchSheet({shots:rows.slice().reverse()},rows))
 assert.throws(()=>matchSheet({shots:[rows[0],{...rows[1],frames:50}]},rows))
})

test('retain MOTION IDs and exclude music or separate GROUP headings',()=>{
 const rows=readSheet('## MOTION-EP005-011 · Часы\n- Длительность: 3.25s\n## MUSIC-EP005-001\n## GROUP-EP005-001')
 assert.deepEqual(rows.map(x=>[x.id,x.frames]),[['MOTION-EP005-011',78]])
 assert.throws(()=>readSheet(source.replace('2,5 с','0 с')))
 assert.throws(()=>readSheet(source+'\n'+source))
 assert.throws(()=>readSheet('## SHOT-EP001-001\n### Диалог\nДлительность: 5s'))
})

test('a subset must follow the order and IDs of the source',()=>{
 const rows=readSheet(source)
 assert.doesNotThrow(()=>matchSheet({shots:rows.slice(1)},rows))
 assert.throws(()=>matchSheet({shots:[{...rows[1],id:'SHOT-EP005-108'}]},rows))
})
