import test from 'node:test'
import assert from 'node:assert/strict'
import {compile} from '../../skills/short-drama-previs/scripts/timeline.mjs'
import {checkDirection} from '../../skills/short-drama-previs/scripts/direction.mjs'

function take(...keys) {
  return fromCamera({at:0, eye:[0,1,4], look:[0,1,0], mm:36}, ...keys)
}

function fromCamera(...camera) {
  return compile({
    version:1, width:360, height:640, fps:24,
    sets:[{id:'room', background:'#dddddd', objects:[]}],
    shots:[{id:'SHOT-A', set:'room', frames:48, camera}],
  }).shots[0]
}

test('one unambiguous lens must match every key, including an intermediate zoom', () => {
  const shot = take({at:12, mm:70}, {at:47, mm:36})
  for (const [angle, lens] of [
    ['Через отражение, 50 мм чуть сбоку от героя.', 50],
    ['Средний план, 40 мм с высоты груди.', 40],
    ['Средний план 45 мм.', 45],
    ['Сверху. Объектив 32,5\u202fмм.', 32.5],
    ['36 мм на уровне глаз.', 36],
    ['Оптика — 36mm.', 36],
    ['Полуобщий, 32 мм немного сбоку.', 32],
    ['Через плечо (42 мм).', 42],
  ]) {
    assert.throws(() => checkDirection(shot, {angle}), error =>
      error.message.includes(shot.id) && error.message.includes(String(lens)), angle)
  }
  assert.doesNotThrow(() => checkDirection(take(), {angle:'Сбоку, 36 мм.'}))
})

test('static camera excludes an out-and-back move, pan, reverse view and zoom', () => {
  const shots = [
    take({at:10, eye:[1,1,4]}, {at:47, eye:[0,1,4]}),
    take({at:22, look:[1,1,0]}),
    take({at:23, ease:'hold'}, {at:24, look:[0,1,7]}),
    take({at:47, mm:38}),
  ]
  for (const shot of shots) {
    for (const move of ['Камера закреплена.', 'Статичная.', 'Неподвижно.', ' КАМЕРА  СТАТИЧНА ']) {
      assert.throws(() => checkDirection(shot, {move}), /SHOT-A.*камер/iu, move)
    }
  }
})

test('report sums all segments in metres and retains interior lens and height extrema', () => {
  const shot = take({at:8, eye:[3,5,4], mm:72}, {at:15, eye:[0,1,4]}, {at:47, mm:24})
  const original = structuredClone(shot)
  const expected = {height:[1,5], mm:[24,72], distance:10, move:true}
  assert.deepEqual(checkDirection(shot), expected)
  assert.deepEqual(JSON.parse(JSON.stringify(checkDirection(shot, {}))), expected)
  assert.deepEqual(shot, original)
  for (const change of [{look:[1,1,0]}, {mm:37}]) {
    const report = checkDirection(take({at:24, ...change}))
    assert.equal(report.distance, 0)
    assert.equal(report.move, true)
  }
})

test('a changing target distance on the same ray leaves the camera locked', () => {
  const shot = take({at:12, look:[0,1,-1]}, {at:32, look:[0,1,3.8]})
  const still = {height:[1,1], mm:[36,36], distance:0, move:false}
  assert.deepEqual(checkDirection(shot, {move:'Неподвижно.'}), still)
  assert.deepEqual(checkDirection(take(), {move:'Камера закреплена.'}), still)
  const diagonal = fromCamera({at:0, eye:[0,0,0], look:[0.1,0.2,0.3], mm:36}, {at:47, look:[0.3,0.6,0.9]})
  assert.equal(checkDirection(diagonal, {move:'Статичная.'}).move, false)
})

test('ambiguous measurements, dimensions and partial holds remain for review', () => {
  const shot = take({at:47, eye:[1,1,4]})
  for (const angle of [
    '35–55 мм.', 'От 28 до 50 мм.', '24 мм или 35 мм.', '35 / 50 мм.',
    'Около 45 мм.', '50 мм или шире.', 'Метка 25 мм, крупно.',
    'Крупный план, кольцо диаметром 12 мм.', 'Крупно, 12 мм над столом.',
    'Крупный план, 12 мм выше столешницы.', 'В кадре объектив 70 мм.',
    'Крупный план, не объектив 25 мм.', 'На витрине деталь 12 мм.',
    'Зазор между створками 40 мм.', 'Знак «85 мм» слева.', 'План на 2 секунды, 35 мм.',
  ]) assert.doesNotThrow(() => checkDirection(shot, {angle}), angle)
  for (const move of [
    'Почти неподвижно.', 'Статична первые две секунды, потом едет.',
    'Камера закреплена. Потом наклон.', 'Книга неподвижна.', 'Камера на штативе.',
  ]) assert.doesNotThrow(() => checkDirection(shot, {move}), move)
  assert.doesNotThrow(() => checkDirection(shot, {
    purpose:'50 мм', begin:'Камера закреплена.', act:'Статичная.', finish:'Неподвижно.',
  }))
})

test('recognise a single lens in descriptive shot labels and leave object sizes alone',()=>{
  const shot=take()
  for (const angle of [
    'Деталь с уровня стола, 64 мм.', 'Тесный парный план, 46 мм вполоборота.',
    'Средне-крупный план через ближнее плечо, 52 мм.', 'Очень крупно только бумага, 73 мм.',
    'Крупный парный от ключа к лицам, 58 мм.', 'Сверхкрупная деталь, 90 мм на уровне предмета.',
    'Крупный портрет, 62 мм на уровне глаз.', 'Общий план в глубину, 29 мм с высоты груди.',
    'Крупно, 64 мм с экрана планшета.',
  ]) assert.throws(()=>checkDirection(shot,{angle}), /мм/, angle)
  for(const angle of ['Крупно, зазор 20 мм.','Деталь диаметром, 12 мм.','Общий план, 11 мм над окном.'])
    assert.doesNotThrow(()=>checkDirection(shot,{angle}), angle)
})
