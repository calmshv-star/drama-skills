// A compiled plan remains plain JSON. Frame access must not depend on playback order.
const idPattern = /^[A-Za-z0-9_-]{1,60}$/
const reservedFile = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const color = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
const vector = value => Array.isArray(value) && value.length === 3 &&
  Number.isFinite(value[0]) && Number.isFinite(value[1]) && Number.isFinite(value[2])
const positive = value => Number.isFinite(value) && value > 0
const frameNumber = n => Number.isSafeInteger(n) && n >= 0

function requireValue(ok, where, reason) {
  if (!ok) throw new Error(where + ' — ' + reason)
}

function fields(data, keys, where) {
  requireValue(data && typeof data === 'object' && !Array.isArray(data), where, 'нужен объект')
  for (const key of Object.keys(data)) {
    requireValue(keys.includes(key), where, 'неизвестное поле ' + key)
  }
}

function identifiers(items, where, fileNames = false) {
  requireValue(Array.isArray(items), where, 'нужен массив')
  const ids = new Set()
  for (const [i, item] of items.entries()) {
    const id = item?.id
    const path = where + '[' + i + '].id'
    requireValue(typeof id === 'string' && idPattern.test(id), path, 'ожидается ID из 1–60 букв A–Z, цифр, _ или -')
    if (fileNames) requireValue(!reservedFile.test(id), path, 'зарезервированное имя файла')
    const key = fileNames ? id.toLowerCase() : id
    requireValue(!ids.has(key), path, 'повтор ID ' + id)
    ids.add(key)
  }
  return ids
}

const keyFields = {
  camera: ['eye', 'look', 'mm'],
  actor: ['p', 'yaw', 'height', 'visible', 'color'],
  box: ['p', 'yaw', 'visible', 'color'],
  mirror: ['p', 'yaw', 'visible', 'color'],
  line: ['points', 'visible', 'color'],
  cloth: ['rows', 'visible', 'color'],
}

function validateRows(rows, previous, path) {
  requireValue(Array.isArray(rows) && rows.length >= 2 && rows.length <= 20,
    path, 'для ткани нужны от 2 до 20 рядов')
  const width = rows[0]?.length
  requireValue(width >= 2 && width <= 32, path, 'в каждом ряду должно быть от 2 до 32 узлов')
  requireValue(!previous || (rows.length === previous.length && width === previous[0].length),
    path, 'число рядов и узлов ткани должно совпадать во всех ключах')
  for (const [i, row] of rows.entries()) {
    const rowPath = path + '[' + i + ']'
    requireValue(Array.isArray(row) && row.length === width, rowPath, 'нужна прямоугольная сетка ткани')
    for (const [j, point] of row.entries()) {
      requireValue(vector(point), rowPath + '[' + j + ']', 'нужны три конечные координаты узла')
    }
  }
}

function track(keys, kind, frames, where, defaults = {}) {
  requireValue(Array.isArray(keys) && keys.length, where, 'нужен хотя бы один ключ')
  const allowed = ['at', 'ease', ...keyFields[kind]]
  let prior = defaults
  return keys.map((raw, i) => {
    const path = where + '[' + i + ']'
    fields(raw, allowed, path)
    const key = { ...prior, ease: 'smooth', ...raw }
    requireValue(frameNumber(raw.at) && raw.at < frames && (i ? raw.at > prior.at : raw.at === 0),
      path + '.at', 'первый ключ в 0, следующие строго по возрастанию до кадра ' + (frames - 1))
    requireValue(['smooth', 'hold', 'linear'].includes(key.ease), path + '.ease', 'нужно smooth, linear или hold')
    if (kind === 'camera') {
      requireValue(vector(key.eye) && vector(key.look) && positive(key.mm), path, 'проверь eye, look и mm')
      requireValue(key.eye.some((v, k) => v !== key.look[k]), path, 'eye и look совпадают')
    } else {
      requireValue(typeof key.visible === 'boolean' && color(key.color), path, 'проверь visible и color')
      if (kind === 'line') {
        requireValue(Array.isArray(key.points) && key.points.length >= 2 && key.points.every(vector) &&
          (!i || key.points.length === prior.points.length), path + '.points',
          'нужно одинаковое число трёхмерных точек, от двух в каждом ключе')
      } else if (kind === 'cloth') {
        validateRows(key.rows, prior.rows, path + '.rows')
      } else {
        requireValue(vector(key.p) && Number.isFinite(key.yaw), path, 'проверь p и yaw')
        if (kind === 'actor') requireValue(positive(key.height), path + '.height', 'нужна положительная высота')
      }
    }
    prior = key
    return key
  })
}

function compileSet(set, frames) {
  const path = 'sets.' + set.id
  fields(set, ['id', 'background', 'objects'], path)
  requireValue(color(set.background), path + '.background', 'нужен цвет #rrggbb')
  identifiers(set.objects, path + '.objects')
  requireValue(set.objects.length <= 65534, path, 'лимит маски видимости составляет 65534 объекта')
  const actors = new Set(set.objects.filter(o => o.kind === 'actor').map(o => o.id))
  for (const obj of set.objects) {
    const { kind } = obj
    const name = path + '.objects.' + obj.id
    requireValue(['actor', 'box', 'line', 'mirror', 'cloth'].includes(kind), name, 'неизвестный тип объекта')
    const allowed = ['id', 'kind', 'keys', 'color']
    if (kind !== 'cloth') allowed.push(kind === 'line' ? 'radius' : 'size')
    if (kind === 'box' || kind === 'line' || kind === 'cloth') allowed.push('parent')
    fields(obj, allowed, name)
    requireValue(color(obj.color), name + '.color', 'нужен цвет #rrggbb')
    if ('parent' in obj) requireValue(actors.has(obj.parent), name + '.parent', 'укажи ID актёра на этой площадке')
    const defaults = { visible: true, color: obj.color }
    if (kind === 'line') {
      requireValue(positive(obj.radius), name + '.radius', 'нужен положительный радиус')
    } else if (kind !== 'cloth') {
      requireValue(vector(obj.size) && obj.size.every(positive), name + '.size', 'нужны три положительных размера')
      defaults.yaw = 0
      if (kind === 'actor') defaults.height = obj.size[1]
    }
    obj.keys = track(obj.keys, kind, frames, name + '.keys', defaults)
  }
}

function expectations(data, ids, path, frames) {
  const single = ['visible', 'hidden', 'directOnly', 'reflectionOnly']
  fields(data, [...single, 'leftOf', 'minPixels', ...(frames ? ['from', 'to'] : [])], path)
  if (frames) {
    requireValue(frameNumber(data.from) && frameNumber(data.to) && data.from < data.to && data.to <= frames,
      path, 'проверь локальный интервал кадров [from, to)')
  }
  for (const key of single) {
    if (key in data) requireValue(Array.isArray(data[key]) && data[key].every(id => ids.has(id)),
      path + '.' + key, 'нужен массив ID объектов этой площадки')
  }
  if ('minPixels' in data) {
    const limits = data.minPixels
    requireValue(limits && typeof limits === 'object' && !Array.isArray(limits) &&
      Object.entries(limits).every(([id, n]) => ids.has(id) && Number.isSafeInteger(n) && n > 0),
    path + '.minPixels', 'задай положительное целое число пикселей для каждого известного ID')
  }
  if ('leftOf' in data) {
    requireValue(Array.isArray(data.leftOf) && data.leftOf.every(pair =>
      Array.isArray(pair) && pair.length === 2 && pair.every(id => ids.has(id))),
    path + '.leftOf', 'нужен массив пар ID объектов этой площадки')
  }
}

export function compile(stage) {
  fields(stage, ['version', 'width', 'height', 'fps', 'sets', 'shots'], 'stage')
  requireValue(stage.version === 1 && stage.fps === 24, 'stage', 'нужны version 1 и fps 24')
  const { width, height, fps, sets, shots } = structuredClone(stage)
  requireValue([width, height].every(v => Number.isInteger(v) && v >= 2 && v <= 8192 && v % 2 === 0) &&
    width * height <= 16777216, 'stage', 'чётные размеры от 2 до 8192, максимум 16777216 пикселей')
  identifiers(sets, 'sets')
  identifiers(shots, 'shots', true)
  requireValue(shots.length > 0, 'shots', 'нет планов')
  let frames = 0
  for (const shot of shots) {
    const path = 'shots.' + shot.id
    fields(shot, ['id', 'set', 'frames', 'title', 'camera', 'expect', 'checks'], path)
    requireValue(Number.isSafeInteger(shot.frames) && shot.frames > 0 && Number.isSafeInteger(frames + shot.frames),
      path + '.frames', 'нужно положительное целое число кадров')
    if (!('title' in shot)) shot.title = shot.id
    requireValue(typeof shot.title === 'string', path + '.title', 'нужна строка')
    shot.start = frames
    frames += shot.frames
    shot.end = frames
    shot.camera = track(shot.camera, 'camera', shot.frames, path + '.camera')
    prepareRoll(shot.camera)
  }

  const bySet = new Map()
  for (const set of sets) {
    compileSet(set, frames)
    bySet.set(set.id, new Set(set.objects.map(o => o.id)))
  }
  for (const shot of shots) {
    const path = 'shots.' + shot.id
    const ids = bySet.get(shot.set)
    requireValue(ids, path + '.set', 'неизвестная площадка')
    if ('expect' in shot) expectations(shot.expect, ids, path + '.expect')
    if ('checks' in shot) {
      requireValue(Array.isArray(shot.checks), path + '.checks', 'нужен массив')
      shot.checks.forEach((v, i) => expectations(v, ids, path + '.checks[' + i + ']', shot.frames))
    }
  }
  return { width, height, fps, frames, sets, shots }
}

// Both tracks and shots cover frame zero. Find the last entry starting at or before f.
function active(items, f, key) {
  let lo = 0, hi = items.length
  while (hi - lo > 1) {
    const m = Math.floor((hi + lo) / 2)
    if (items[m][key] <= f) lo = m
    else hi = m
  }
  return lo
}

function span(keys, frame) {
  const i = active(keys, frame, 'at')
  const a = keys[i], b = keys[i + 1]
  if (!b || a.ease === 'hold') return [a, a, 0]
  const u = (frame - a.at) / (b.at - a.at)
  return [a, b, a.ease === 'linear' ? u : u * u * (3 - 2 * u)]
}

const mix = (a, b, u) => a + (b - a) * u
const mix3 = (a, b, u) => a.map((v, i) => mix(v, b[i], u))

// When the lens passes straight above/below its target, world Y cannot
// define screen up. Transport one frame of reference along the camera keys.
// Storing it on the keys makes out-of-order frame requests deterministic.
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2]
const unit = a => a.map(x => x / Math.hypot(...a))
const direction = key => key.look.map((x, i) => x - key.eye[i])
function level(d) {
  const up = Math.hypot(d[0], d[2]) < 1e-8 ? [0, 0, Math.sign(d[1])] : [0, 1, 0]
  const k = dot(up, d)
  return unit(up.map((x, i) => x - k*d[i]))
}
function transport(up, from, to) {
  const denom = 1 + dot(from, to)
  if (denom < 1e-9) return level(to)
  const k = dot(up, to) / denom
  return unit(up.map((x, i) => x - k*(from[i] + to[i])))
}
function prepareRoll(keys) {
  const dirs = keys.map(direction)
  const polar = dirs.some((b, i) => {
    const a = i && keys[i-1].ease !== 'hold' ? dirs[i-1] : b
    const x = b[0] - a[0], z = b[2] - a[2]
    const t = Math.max(0, Math.min(1, -(a[0]*x + a[2]*z) / (x*x + z*z || 1)))
    const v = mix3(a, b, t)
    return Math.hypot(v[0], v[2]) < .02 * Math.abs(v[1])
  })
  if (!polar) return
  const forward = dirs.map(unit)
  keys.forEach((key, i) => {
    const prev = keys[i-1]
    key.up = !prev || prev.ease === 'hold' ? level(forward[i]) :
      transport(prev.up, forward[i-1], forward[i])
  })
}

function pose(obj, frame) {
  const [a, b, u] = span(obj.keys, frame)
  const result = { id: obj.id, kind: obj.kind, color: a.color, visible: a.visible }
  if (obj.kind === 'line') {
    result.points = a.points.map((p, i) => mix3(p, b.points[i], u))
    result.radius = obj.radius
  } else if (obj.kind === 'cloth') {
    result.rows = a.rows.map((row, i) => row.map((p, j) => mix3(p, b.rows[i][j], u)))
  } else {
    result.p = mix3(a.p, b.p, u)
    result.size = obj.size.slice()
    const turn = (b.yaw - a.yaw) % 360
    result.yaw = a.yaw + (Math.abs(turn) > 180 ? turn - Math.sign(turn) * 360 : turn) * u
    if (obj.kind === 'actor') result.height = mix(a.height, b.height, u)
  }
  return result
}

function attach(child, base) {
  const theta = base.yaw * Math.PI / 180
  const c = Math.cos(theta), s = Math.sin(theta)
  const [dx, dy, dz] = base.p
  const world = ([x, y, z]) => [dx + c*x + s*z, dy + y, dz + c*z - s*x]
  if (child.kind === 'line') child.points = child.points.map(world)
  else if (child.kind === 'cloth') child.rows = child.rows.map(row => row.map(world))
  else {
    child.p = world(child.p)
    child.yaw += base.yaw
  }
}

export function sample(plan, frame, cameraIndex) {
  requireValue(frameNumber(frame) && frame < plan.frames, 'frame', 'кадр вне шкалы')
  const index = active(plan.shots, frame, 'start')
  const shot = plan.shots[index]
  const set = plan.sets.find(s => s.id === shot.set)
  const selected = cameraIndex === undefined ? index : cameraIndex
  requireValue(frameNumber(selected) && plan.shots[selected]?.set === shot.set,
    'cameraIndex', 'выбери ракурс на текущей площадке')
  const mount = plan.shots[selected]
  const cameraFrame = Math.max(0, Math.min(frame - mount.start, mount.frames - 1))
  const [a, b, u] = span(mount.camera, cameraFrame)
  const camera = { eye: mix3(a.eye, b.eye, u), look: mix3(a.look, b.look, u), mm: mix(a.mm, b.mm, u) }
  requireValue(camera.eye.some((v, k) => v !== camera.look[k]), mount.id + ' ' + cameraFrame,
    'при движении совпали eye и look')
  if (a.up) camera.up = transport(a.up, unit(direction(a)), unit(direction(camera)))
  const objects = set.objects.map(o => pose(o, frame))
  const actors = new Map(objects.filter(o => o.kind === 'actor').map(o => [o.id, o]))
  set.objects.forEach((o, i) => {
    if (o.parent) attach(objects[i], actors.get(o.parent))
  })
  return { frame, index, local: frame - shot.start, set: set.id, background: set.background, camera, objects }
}
