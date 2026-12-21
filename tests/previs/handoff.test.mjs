import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { prepareBindings, writeBindings } from '../../skills/short-drama-previs/scripts/handoff.mjs'

const plan = {
  width: 576, height: 1024, fps: 24,
  shots: [{ id: 'B', title: 'Вход', frames: 73 }, { id: 'A', title: 'Дверь', frames: 48 }]
}
const reverse = [
  { id: 'A', prompt: '<Video 1> <Picture 1> <Audio 1>', images: ['2/изображение.jpg'], voices: ['1/второй.wav'] },
  { id: 'B', prompt: '  <Video 1>\n<Picture 2> <Picture 1> <Audio 1> <Audio 2> <Audio 1>\n<d>[Russian] Уже здесь?</d> ',
    images: ['1/изображение.jpg', '2/изображение.jpg'], voices: ['1/второй.wav', '1/первый.WAV'] }
]

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'Проверка привязок '))
  t.after(() => rm(root, { force: true, recursive: true }))
  const file = join(root, 'bindings.json')
  const out = join(root, 'output')
  const save = rows => writeFile(file, JSON.stringify(rows))
  await save(reverse)
  for (const dir of ['1', '2', 'output/clips']) await mkdir(join(root, dir), { recursive: true })
  for (const src of [...reverse[1].images, ...reverse[1].voices]) await writeFile(join(root, src), src)
  for (const shot of plan.shots) await writeFile(join(out, 'clips', shot.id + '.mp4'), shot.id)
  return { root, file, out, save }
}

test('joins by ID, preserves text and independent ordinals, deduplicates shared sources', async t => {
  const { out, file } = await setup(t)
  const prepared = await prepareBindings(plan, file)
  assert.deepEqual(await readdir(out), ['clips'])
  await writeBindings(prepared, out)
  const manifest = JSON.parse(await readFile(join(out, 'h3.json'), 'utf8'))
  assert.deepEqual(manifest.map(shot => shot.id), ['B', 'A'])
  for (const [i, shot] of manifest.entries()) {
    const row = reverse[1 - i]
    assert.equal(shot.title, plan.shots[i].title)
    assert.equal(shot.video, 'clips/' + row.id + '.mp4')
    assert.deepEqual(shot.input, {
      duration: plan.shots[i].frames / 24, aspect_ratio: '9:16',
      ref_image_size: 'match', prompt: row.prompt
    })
    for (const kind of ['images', 'voices']) {
      const copied = shot[kind].map(f => readFile(join(out, f), 'utf8'))
      assert.deepEqual(await Promise.all(copied), row[kind])
    }
  }
  assert.equal((await readdir(join(out, 'refs'))).length, 4)
  assert.equal(manifest[0].images[1], manifest[1].images[0])
  assert.equal(manifest[0].voices[0], manifest[1].voices[0])
})

test('video-only landscape and square shots are exported without inventing media', async t => {
  for (const [width, height, ratio] of [[1024, 576, '16:9'], [512, 512, '1:1']]) {
    const { out, file, save } = await setup(t)
    await save(plan.shots.map(({ id }) => ({ id, prompt: 'Follow <Video 1>.' })))
    await writeBindings(await prepareBindings({ ...plan, width, height }, file), out)
    const [row] = JSON.parse(await readFile(join(out, 'h3.json'), 'utf8'))
    assert.deepEqual([row.images, row.voices], [[], []])
    assert.equal(row.input.aspect_ratio, ratio)
  }
})

test('rejects missing, duplicate, malformed and unbound declarations before writing', async t => {
  const { file, out, save } = await setup(t)
  const [a, b] = reverse
  for (const rows of [[a], [b, b], [a, b, { ...a, id: 'C' }], {}, [a, null]]) {
    await save(rows)
    await assert.rejects(prepareBindings(plan, file))
  }
  for (const change of [
    { prompt: '<Picture 1> <Audio 1>' }, { prompt: '<Picture 1> <Video 1>' },
    { prompt: '<Video 1> <Picture 2> <Audio 1>' }, { prompt: '<Video 2> <Picture 1> <Audio 1>' },
    { prompt: '<Video 1> <Picture 1> <Audio 01>' }, { prompt: ' ' }, { prompt: 3 },
    { voices: null }, { voices: ['1/изображение.jpg'] }, { images: [] },
    { images: ['1/второй.wav'] }, { voice: a.voices }, { voices: Array(4).fill(a.voices[0]) }
  ]) {
    await save([{ ...a, ...change }, b])
    await assert.rejects(prepareBindings(plan, file))
  }
  assert.deepEqual(await readdir(out), ['clips'])
})

test('enforces only supported Cinema timelines and portable clip names', async t => {
  const { file } = await setup(t)
  const shots = changes => [{ ...plan.shots[0], ...changes }, plan.shots[1]]
  for (const change of [
    { fps: 25 }, { width: 720 }, { shots: shots({ frames: 47 }) },
    { shots: shots({ frames: 361 }) }, { shots: shots({ frames: 72.1 }) },
    { shots: shots({ id: '../A' }) }, { shots: shots({ id: 'a' }) }
  ]) await assert.rejects(prepareBindings({ ...plan, ...change }, file))
})

test('rejects path escapes, non-files and replaced inputs between check and export', async t => {
  const { root, out, file, save } = await setup(t)
  const [a, b] = reverse
  for (const src of ['../x.wav', '1/../1/второй.wav', '1//второй.wav', '1\\второй.wav',
    'x:1/второй.wav', '1/missing.wav', join(root, a.voices[0]), '.', '', '1/второй.wav\u0000']) {
    await save([{ ...a, voices: [src] }, b])
    await assert.rejects(prepareBindings(plan, file))
  }
  await save(reverse)
  const prepared = await prepareBindings(plan, file)
  await rename(join(root, '1'), join(root, 'backup'))
  try {
    await symlink(join(root, 'backup'), join(root, '1'), 'dir')
  } catch (error) {
    if (error.code !== 'EPERM') throw error
    t.skip('Directory symlinks unavailable')
    return
  }
  await assert.rejects(prepareBindings(plan, file))
  await assert.rejects(writeBindings(prepared, out))
  assert.ok(!(await readdir(out)).includes('h3.json'))
})

test('refuses incomplete clip sets and pre-existing manifests', async t => {
  const { out, file } = await setup(t)
  const prepared = await prepareBindings(plan, file)
  const clip = join(out, 'clips', 'A.mp4')
  await rename(clip, clip + '.off')
  await assert.rejects(writeBindings(prepared, out))
  assert.deepEqual(await readdir(out), ['clips'])
  await rename(clip + '.off', clip)
  const manifest = join(out, 'h3.json')
  await writeFile(manifest, 'old')
  await assert.rejects(writeBindings(prepared, out))
  assert.equal(await readFile(manifest, 'utf8'), 'old')
  assert.deepEqual((await readdir(out)).sort(), ['clips', 'h3.json'])
})

test('a replaced source or occupied reference directory cannot publish stale bindings', async t => {
  const { root, file, out } = await setup(t)
  const prepared = await prepareBindings(plan, file)
  await writeFile(join(root, reverse[0].voices[0]), 'new')
  await assert.rejects(writeBindings(prepared, out))
  assert.ok(!(await readdir(out)).includes('h3.json'))
  const next = join(root, 'second')
  await mkdir(next)
  await rename(join(out, 'clips'), join(next, 'clips'))
  await mkdir(join(next, 'refs'))
  await assert.rejects(writeBindings(await prepareBindings(plan, file), next))
  assert.deepEqual(await readdir(join(next, 'refs')), [])
  assert.ok(!(await readdir(next)).includes('h3.json'))
})

test('links cannot substitute for the bindings, a media file or a rendered clip', async t => {
  const { root, file, out, save } = await setup(t)
  const follow = join(root, 'alias.json')
  try {
    await symlink(file, follow, 'file')
  } catch (error) {
    if (error.code !== 'EPERM') throw error
    t.skip('File symlinks unavailable')
    return
  }
  await assert.rejects(prepareBindings(plan, follow))
  await symlink(join(root, reverse[0].voices[0]), join(root, 'alias.wav'), 'file')
  await save([{ ...reverse[0], voices: ['alias.wav'] }, reverse[1]])
  await assert.rejects(prepareBindings(plan, file))
  await save(reverse)
  const clip = join(out, 'clips', 'A.mp4')
  await rename(clip, clip + '.off')
  await symlink(clip + '.off', clip, 'file')
  await assert.rejects(writeBindings(await prepareBindings(plan, file), out))
  assert.deepEqual(await readdir(out), ['clips'])
})
