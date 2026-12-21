import test from 'node:test'
import assert from 'node:assert/strict'
import {readSheet, matchSheet} from '../../skills/short-drama-previs/scripts/sheet.mjs'

const section = (id, lines = [], seconds = 2) =>
  ['## ' + id, '- Длительность: ' + seconds + ' с', ...lines].join('\n')
const shot = (id, frames = 48) => ({id, frames})

test('retain each storyboard direction as text and keep numeric cut times', () => {
  const script = [
    '\uFEFF## SHOT-EP042-105 · Обсерватория',
    'Цель: Показать новый сигнал.',
    '* Длительность: 2,5 с',
    '- Крупность и ракурс: Деталь шкалы, 75 мм.',
    '  - Камера:  Зафиксировать: ось на делении «0».  ',
    '- Начало: Стрелка у нуля.',
    '* Действие: Стрелка сдвигается на 5 делений.',
    '- Конец: Горит индикатор <A> & <B>.',
    '- Звук: Сигнал.',
    section('SHOT-EP042-106', ['- Камера: Мягкий отъезд.'])
  ].join('\n').replaceAll('\n', '\r\n')
  assert.deepEqual(readSheet(script), [
    {
      id:'SHOT-EP042-105', title:'Обсерватория', frames:60, start:0, end:60,
      direction:{
        purpose:'Показать новый сигнал.', angle:'Деталь шкалы, 75 мм.',
        move:'Зафиксировать: ось на делении «0».', begin:'Стрелка у нуля.',
        act:'Стрелка сдвигается на 5 делений.', finish:'Горит индикатор <A> & <B>.'
      }
    },
    {id:'SHOT-EP042-106', title:'SHOT-EP042-106', frames:48, start:60, end:108,
      direction:{move:'Мягкий отъезд.'}}
  ])
})

test('ignore empty and unrelated fields, fenced samples and nested prompts', () => {
  const [row] = readSheet(section('SHOT-EP042-107', [
    '- Цель:    ', '- Начало: Фонарь погас.',
    '~~~text', '- Камера: 20 мм', '~~~', '> - Конец: За рамкой.',
    '- Примечание: Действие: Повернуть.', '- __proto__: Проба.',
    '### Пример', '- Крупность и ракурс: 35 мм.', '- Камера: Поворот.'
  ]))
  assert.deepEqual(row.direction, {begin:'Фонарь погас.'})
})

test('minimal sheets and motion prompts keep their original row shape', () => {
  const rows = readSheet([
    section('SHOT-CUE', ['- Конец: ']),
    section('MOTION-EP042-108', ['- Камера: Описание для генератора.', '- Конец: Затемнение.'])
  ].join('\n'))
  assert.deepEqual(rows, [
    {id:'SHOT-CUE', title:'SHOT-CUE', frames:48, start:0, end:48},
    {id:'MOTION-EP042-108', title:'MOTION-EP042-108', frames:48, start:48, end:96}
  ])
})

test('match a subset in edit order, preserve source offsets and return original rows', () => {
  const rows = readSheet([
    section('SHOT-EP042-100'), section('SHOT-EP042-112', ['- Конец: Снег.']),
    section('SHOT-EP042-101'), section('MOTION-EP042-125')
  ].join('\n'))
  const plan = {shots:[shot('MOTION-EP042-112'), shot('SHOT-EP042-125')]}
  const snapshots = structuredClone({plan, rows})
  const picked = matchSheet(plan, rows)
  assert.equal(picked.length, 2)
  assert.equal(picked[0], rows[1])
  assert.equal(picked[1], rows[3])
  assert.deepEqual({plan, rows}, snapshots)
  assert.throws(() => matchSheet({shots:plan.shots.toReversed()}, rows))
  assert.throws(() => matchSheet({shots:[shot('MOTION-EP042-112', 72)]}, rows))
  assert.throws(() => matchSheet({shots:[shot('SHOT-EP042-112'), shot('MOTION-EP042-112')]}, rows))
})

test('an exact ID takes precedence over a counterpart, even on duration or order errors', () => {
  const rows = readSheet([
    section('SHOT-EP042-114'), section('MOTION-EP042-114', [], 3), section('SHOT-EP042-115')
  ].join('\n'))
  const exact = shot('MOTION-EP042-114', 72)
  assert.equal(matchSheet({shots:[exact]}, rows)[0], rows[1])
  assert.throws(() => matchSheet({shots:[shot(exact.id)]}, rows))
  assert.throws(() => matchSheet({shots:[exact, shot('SHOT-EP042-114')]}, rows))
  assert.throws(() => matchSheet({shots:[exact]}, [rows[1], rows[1]]))
})

test('do not infer counterparts across episodes, custom names or alternate takes', () => {
  const ids = ['SHOT-EP042-103-A', 'SHOT-EP042-103-B', 'SHOT-EP043-103', 'SHOT-TEASER']
  const rows = readSheet(ids.map(id => section(id)).join('\n'))
  for (const id of ['MOTION-EP042-103', 'MOTION-EP042-103-A', 'MOTION-TEASER', 'MOTION-EP043-13']) {
    assert.throws(() => matchSheet({shots:[shot(id)]}, rows))
  }
  assert.deepEqual(matchSheet({shots:ids.map(id => shot(id))}, rows), rows)
})
