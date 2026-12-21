import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, sample } from "../../skills/short-drama-previs/scripts/timeline.mjs"

function scene() {
  const box = {
    id: 'parcel', kind: 'box', color: '#d8b73a', size: [.1, .2, .3], parent: 'clerk',
    keys: [{ at: 0, p: [0, .6, .5], yaw: 15 }, { at: 4, color: '#14b766' }, { at: 6, visible: false }]
  }
  const actor = {
    id: 'clerk', kind: 'actor', color: '#184d9b', size: [.4, 1.8, .3],
    keys: [
      { at: 0, p: [-1, 0, 0], height: .9, ease: 'linear' },
      { at: 8, p: [1, 0, 0], yaw: 180, height: 1.7 },
    ]
  }
  const line = {
    id: 'cord', kind: 'line', color: '#7242da', parent: 'clerk', radius: .01,
    keys: [
      { at: 0, points: [[0, .5, .2], [0, .4, .4]], ease: 'hold' },
      { at: 4, points: [[0, .5, .5], [0, .6, .5]] },
    ]
  }
  const camera = [{ at: 0, eye: [0, 1.5, 3], look: [0, 1, 0], mm: 40 }, { at: 3, mm: 50 }]
  return {
    version: 1, width: 576, height: 1024, fps: 24,
    sets: [
      { id: 'store', background: '#e6dfcc', objects: [box, actor, line] },
      { id: 'yard', background: '#a3bee4', objects: [] },
    ],
    shots: [
      { id: 'wide', set: 'store', frames: 4, camera, expect: { visible: ['parcel'], leftOf: [['clerk', 'parcel']] } },
      { id: 'close', set: 'store', frames: 6, title: 'Посылка', camera: [
        { at: 0, eye: [2, .6, 0], look: [0, .6, 0], mm: 70 },
        { at: 4, eye: [3, .7, 0], look: [0, .8, 0] },
      ], checks: [
        { from: 0, to: 2, directOnly: ['parcel'] },
        { from: 2, to: 6, hidden: ['parcel'] },
      ] },
      { id: 'exit', set: 'yard', frames: 3, camera: [camera[0]] },
    ],
  }
}

function rejects(change) {
  const input = scene()
  change(input, input.sets[0].objects, input.shots)
  assert.throws(() => compile(input), Error)
}

test('rejects jumping object keys and cameras outside local shot bounds', () => {
  rejects((s, objects) => { objects[1].keys[1].at = 0 })
  rejects((s, objects, shots) => { shots[0].camera[1].at = 4 })
  rejects((s, objects) => { objects[1].keys.push({ at: 6, p: [0, 0, 0] }) })
  rejects((s, objects, shots) => { shots[1].camera[0].at = 1 })
  rejects((s, objects) => { objects[0].keys[0].at = -1 })
  rejects((s, objects) => { objects[2].keys[1].at = 3.5 })
  rejects((s, objects) => { objects[1].keys[1].at = 13 })
  rejects((s, objects) => { objects[1].keys[1].ease = 'broken' })
})

test('keeps reference and check IDs inside the correct set', () => {
  rejects((s, objects, shots) => { shots[2].expect = { reflectionOnly: ['clerk'] } })
  rejects((s, objects, shots) => { shots[1].checks[1].to = 7 })
  rejects((s, objects, shots) => { shots[1].checks[1].from = 6 })
  rejects((s, objects, shots) => { shots[1].checks[0].directOnly = ['unknown'] })
  rejects((s, objects, shots) => { shots[0].expect.leftOf = [['parcel']] })
  rejects((s, objects, shots) => { shots[1].expect = { visible: ['mistyped'] } })
  rejects((s, objects, shots) => { shots[0].set = 'unknown' })
  rejects((s, objects) => { objects[2].parent = 'parcel' })
  rejects((s, objects) => { objects[1].parent = 'clerk' })
})

test('validates dimensions, identifiers, vectors, colors and projection', () => {
  for (const width of [0, 1, 301, 8194, null, '576', Infinity]) rejects(s => { s.width = width })
  rejects(s => { s.width = s.height = 8192 })
  rejects(s => { s.fps = 30 })
  rejects(s => { s.version = 2 })
  rejects(s => { s.sets.push(s.sets[0]) })
  rejects(s => { s.shots = [] })
  rejects((s, objects, shots) => { shots[1].frames = 0 })
  rejects((s, objects, shots) => { shots[1].id = 'WIDE' })
  for (const id of ['../door', 'LPT1', 'a'.repeat(61), 42]) rejects(s => { s.shots[0].id = id })
  rejects((s, objects) => { objects[1].id = 'parcel' })
  rejects((s, objects) => { objects[0].keys[0].p = [1, 2] })
  rejects((s, objects) => { objects[0].size[2] = 0 })
  rejects((s, objects) => { objects[0].keys[0].p[1] = NaN })
  rejects((s, objects) => { objects[1].keys[0].height = -1 })
  rejects((s, objects) => { objects[0].keys[1].color = 'blue' })
  rejects((s, objects) => { objects[0].keys[1].visibile = true })
  rejects((s, objects) => { objects[2].keys[1].points.pop() })
  rejects((s, objects) => { objects[2].keys[0].points.push([0, 1, 0]) })
  rejects((s, objects, shots) => { shots[1].camera[1].mm = 0 })
  rejects((s, objects, shots) => { shots[1].camera[0].eye = shots[1].camera[0].look })
})

test('shots cover one contiguous timeline and survive a JSON round trip', () => {
  const input = scene(), original = structuredClone(input)
  const plan = JSON.parse(JSON.stringify(compile(input)))
  assert.deepEqual(input, original)
  assert.equal(plan.frames, 13)
  assert.deepEqual(plan.shots.map(s => [s.start, s.end, s.title]), [
    [0, 4, 'wide'], [4, 10, 'Посылка'], [10, 13, 'exit']
  ])
  assert.deepEqual(plan.shots[0].expect, input.shots[0].expect)
  assert.deepEqual(plan.shots[1].checks, input.shots[1].checks)
  const ordered = Array.from({ length: 13 }, (_, f) => sample(plan, f))
  assert.deepEqual(ordered.map(f => f.local), [0,1,2,3, 0,1,2,3,4,5, 0,1,2])
  assert.deepEqual(ordered.map(f => f.index), [0,0,0,0, 1,1,1,1,1,1, 2,2,2])
  assert.equal(ordered[10].set, 'yard')
  assert.deepEqual(ordered[10].objects, [])
  assert.equal(ordered[9].objects[1].height, 1.7)
  const copy = structuredClone(plan)
  for (const f of [4, 0, 12, 4, 3, 9, 0]) {
    const current = sample(plan, f)
    assert.deepEqual(current, ordered[f])
    current.camera.eye[0] = 100
    if (current.objects.length) {
      current.objects[1].size[2] = 35
      current.objects[2].points[0][1] = -100
    }
  }
  assert.deepEqual(plan, copy)
  for (const bad of [false, null, 2.5, 13, -1, '4']) assert.throws(() => sample(plan, bad))
})

test('camera moves in local time while blocking advances across the cut', () => {
  const plan = compile(scene())
  const last = sample(plan, 3), first = sample(plan, 4)
  assert.deepEqual([last.objects[1].p[0], first.objects[1].p[0]], [-.25, 0])
  assert.equal(first.objects[1].height, 1.3)
  assert.equal(last.camera.mm, 50)
  assert.deepEqual(first.camera, { eye: [2, .6, 0], look: [0, .6, 0], mm: 70 })
  assert.equal(sample(plan, 5).camera.eye[0], 2.15625)
  assert.deepEqual(sample(plan, 8).camera, sample(plan, 9).camera)
  assert.deepEqual(sample(plan, 4, 0).camera, last.camera)
  assert.deepEqual(sample(plan, 3, 1).camera, first.camera)
  assert.deepEqual(sample(plan, 3, 1).objects, last.objects)
  for (const bad of [-1, 1.5, 2, 3, '1']) assert.throws(() => sample(plan, 1, bad))
})

test('attached shapes move with the base and yaw, independent of height and visibility', () => {
  const input = scene()
  input.sets[0].objects[1].keys[0].visible = false
  const plan = compile(input)
  const [parcel, clerk, cord] = sample(plan, 4).objects
  assert.equal(clerk.visible, false)
  assert.equal(parcel.visible, true)
  assert.equal(parcel.color, '#14b766')
  assert.equal(parcel.yaw, 105)
  const near = (a, b) => assert.ok(a.every((x, i) => Math.abs(x - b[i]) < 1e-10))
  near(parcel.p, [.5, .6, 0])
  near(cord.points[1], parcel.p)
  assert.equal(sample(plan, 3).objects[0].color, '#d8b73a')
  assert.equal(sample(plan, 6).objects[0].visible, false)
  assert.equal(sample(plan, 3).objects[2].points[1][1], .4)
  assert.equal(sample(plan, 8).objects[2].points[1][1], .6)
})

test('omitted slots hold the prior pose and yaw takes the shortest arc', () => {
  const input = scene(), [box, actor, line] = input.sets[0].objects
  actor.keys = [{ at: 0, p: [0,0,0], yaw: 350 }, { at: 3, color: '#765543' },
    { at: 7, p: [2,0,0], yaw: 10 }]
  delete line.parent
  line.keys[0].ease = 'linear'
  delete box.parent
  box.kind = 'mirror'
  const plan = compile(input)
  const [, held, cord] = sample(plan, 2).objects
  assert.deepEqual(held.p, [0,0,0])
  assert.equal(held.height, actor.size[1])
  assert.equal(cord.points[0][2], .35)
  const [mirror, turning] = sample(plan, 5).objects
  assert.equal(mirror.yaw, 15)
  assert.equal(turning.yaw % 360, 0)
  assert.deepEqual(turning.p, [1,0,0])
})

test('returning to a set preserves absolute event times and accepts reflection checks', () => {
  const input = scene()
  const [wide, close, exit] = input.shots
  input.shots = [wide, exit, close]
  close.expect = { reflectionOnly: ['clerk'] }
  const plan = compile(input)
  assert.deepEqual(sample(plan, 4).objects, [])
  const returned = sample(plan, 7)
  assert.equal(returned.local, 0)
  assert.deepEqual(plan.shots[2].expect.reflectionOnly, ['clerk'])
  assert.deepEqual(returned.objects[1].p, [.75, 0, 0])
  assert.equal(returned.objects[0].visible, false)
  assert.deepEqual(sample(plan, 7, 0).camera, sample(plan, 3).camera)
})

test('camera pose is undefined if eye and target coincide between valid keys', () => {
  const input = scene()
  input.shots[0].camera = [
    { at: 0, eye: [0,1,1], look: [0,1,0], mm: 25 },
    { at: 2, eye: [0,1,-1] },
  ]
  const plan = compile(input)
  assert.throws(() => sample(plan, 1))
  assert.equal(sample(plan, 2).camera.eye[2], -1)
})

test('example prop clears the plinth while its cable stays attached', async () => {
  const {readFileSync}=await import('node:fs')
  const plan=compile(JSON.parse(readFileSync(new URL('../../skills/short-drama-previs/assets/workshop.json',import.meta.url))))
  for(let f=0;f<plan.frames;f++) {
    const objs=sample(plan,f).objects
    const get=id=>objs.find(o=>o.id===id)
    const key=get('key'), post=get('post'), cable=get('lead')
    const halfDepth=(key.size[0]*Math.abs(Math.sin(key.yaw*Math.PI/180))+key.size[2]*Math.abs(Math.cos(key.yaw*Math.PI/180)))/2
    assert.deepEqual(cable.points[0],key.p)
    assert.ok(key.p[2]-halfDepth >= post.p[2]+post.size[2]/2-1e-6 ||
              key.p[1]-key.size[1]/2 >= post.p[1]+post.size[1]/2-1e-6, 'collision at '+f)
  }
})

test('visibility thresholds reference known objects and positive integral pixel counts', () => {
  const valid=scene()
  valid.shots[0].expect.minPixels={parcel:20}
  assert.deepEqual(compile(valid).shots[0].expect.minPixels,{parcel:20})
  for(const bad of [{alien:20},{parcel:0},{parcel:1.5},{parcel:'20'},[],null]) {
    rejects(s=>{ s.shots[0].expect.minPixels=bad })
  }
})

function clothScene(rows, ...keys) {
  const input = scene()
  input.sets[0].objects.unshift({
    id: 'cape', kind: 'cloth', color: '#823354', keys: [{ at: 0, rows }, ...keys],
  })
  input.shots[0].expect.minPixels = { cape: 5 }
  return input
}

function grid(height, width) {
  return Array.from({ length: height }, (_, i) =>
    Array.from({ length: width }, (_, j) => [j, 0 - i, 0]))
}

test('cloth interpolates corresponding nodes across a cut and seeks without mutating keys', () => {
  const start = grid(2, 3)
  const end = [[[0,0,0], [1,0,1], [2,0,2]], [[-1,-1,0], [1,-2,1], [3,0,1]]]
  const input = clothScene(start, { at: 8, rows: end, color: '#ffddee' }, { at: 9, visible: false })
  input.sets[0].objects[0].keys[0].ease = 'linear'
  const original = structuredClone(input)
  const plan = JSON.parse(JSON.stringify(compile(input)))
  const frame = f => sample(plan, f).objects[0]
  const middle = {
    id: 'cape', kind: 'cloth', visible: true, color: '#823354',
    rows: [[[0,0,0], [1,0,.5], [2,0,1]], [[-.5,-1,0], [1,-1.5,.5], [2.5,-.5,.5]]],
  }
  assert.deepEqual(frame(4), middle)
  assert.deepEqual(sample(plan, 4, 0).objects[0], middle)
  assert.equal(frame(2).rows[1][1][2], .25)
  assert.deepEqual(frame(9), { ...middle, rows: end, color: '#ffddee', visible: false })
  frame(9).rows[0][0][0] = 999
  frame(0).rows[1].pop()
  assert.deepEqual(frame(8), { ...middle, rows: end, color: '#ffddee' })
  assert.deepEqual(frame(4), middle)
  assert.deepEqual(input, original)
})

test('cloth holds a pose, inherits rows on a color key and then eases smoothly', () => {
  const start = grid(2, 2), folded = grid(2, 2)
  folded[1][1] = [1, -.5, 1]
  const input = clothScene(start, { at: 3, rows: folded }, { at: 4, color: '#ffffff' }, { at: 8, rows: start })
  input.sets[0].objects[0].keys[0].ease = 'hold'
  const plan = compile(input)
  const corner = f => sample(plan, f).objects[0].rows[1][1]
  assert.deepEqual(corner(2), [1, -1, 0])
  assert.deepEqual(corner(3), corner(4))
  assert.deepEqual(corner(5), [1, -.578125, .84375])
})

test('attached cloth deforms in local space before applying the actor base and yaw', () => {
  const start = grid(2, 2), end = grid(2, 2)
  end[1][1][2] = 2
  const input = clothScene(start, { at: 8, rows: end })
  const [cape, , actor] = input.sets[0].objects
  cape.parent = actor.id
  actor.keys[0].visible = false
  actor.keys[0].p = [1, 1, 2]
  actor.keys[1].p = [3, 3, 4]
  const plan = compile(input)
  const cloth = sample(plan, 4).objects[0]
  assert.equal(cloth.visible, true)
  assert.deepEqual(cloth.rows, [[[2,2,3], [2,2,2]], [[2,1,3], [3,1,2]]])
  assert.deepEqual(sample(plan, 0).objects[0].rows[1][1], [2, 0, 2])
})

test('cloth accepts both grid limits and rejects malformed nodes and changing topology', () => {
  for (const rows of [grid(2, 2), grid(20, 32)]) {
    const plan = compile(clothScene(rows))
    assert.deepEqual(sample(plan, 0).objects[0].rows, rows)
  }
  for (const rows of [undefined, null, [], grid(1, 2), grid(21, 2), grid(2, 1), grid(2, 33),
    [null, []], Array(2), [Array(2), Array(2)], [grid(1, 2)[0], grid(1, 3)[0]]]) {
    assert.throws(() => compile(clothScene(rows)), /cape.*rows/)
  }
  for (const p of [null, Array(3), [0, 1], [0, 1, 2, 3], [0, NaN, 0], [0, 0, Infinity], ['0', 0, 0]]) {
    const bad = grid(2, 2)
    bad[1][1] = p
    assert.throws(() => compile(clothScene(bad)), /cape.*rows/)
  }
  for (const rows of [grid(3, 2), grid(2, 3), null]) {
    assert.throws(() => compile(clothScene(grid(2, 2), { at: 1 }, { at: 2, rows })), /cape.*rows/)
  }
})

test('cloth rejects foreign shape properties and non-actor parents', () => {
  const add = patch => {
    const input = clothScene(grid(2, 2))
    Object.assign(input.sets[0].objects[0], patch)
    return input
  }
  for (const patch of [{ size: [1,1,1] }, { radius: .1 }, { p: [0,0,0] }, { rows: grid(2,2) },
    { parent: 'parcel' }, { parent: 'missing' }, { parent: 'cape' }]) {
    assert.throws(() => compile(add(patch)), /cape/)
  }
  for (const patch of [{ points: grid(2, 2)[0] }, { p: [0,0,0] }, { yaw: 10 }, { visible: 1 },
    { color: 'red' }, { ease: 'step' }, { row: grid(2, 2) }]) {
    assert.throws(() => compile(clothScene(grid(2, 2), { at: 2, ...patch })), /cape/)
  }
})
