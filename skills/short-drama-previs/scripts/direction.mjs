// Only complete, unqualified instructions can block a shot. Leave free prose for review.
const normalize = (s = '') => s.trim().replace(/\s+/gu, ' ')

function lockedCamera(move) {
  const cue = normalize(move).replace(/(?: весь план)?[.!]?$/iu, '')
  return /^(?:камера )?(?:закреплена|зафиксирована|статична|неподвижна|не движется|не двигается)$/iu.test(cue) ||
    /^(?:статичная|неподвижная|фиксированная)(?: камера)?$/iu.test(cue) ||
    /^(?:статика|статично|неподвижно|без движения(?: камеры)?)$/iu.test(cue)
}

// A dimension inside a prop description is not necessarily a focal length.
// Recognize the camera cue immediately before the number, including "объектив — …".
function lensPosition(prefix) {
  if (!prefix) return true
  const cue = prefix.replace(/ ?[,:;—–(-]$/u, '').split(/[,;.!?]/u).at(-1).trim()
  // The lens can follow a shot size qualified by a viewpoint, depth or a subject.
  if (/[,;(:]$/u.test(prefix) &&
      /^(?:(?:сверхкрупная )?деталь(?: с уровня .+)?|(?:тесный |крупный )парный(?: план| от .+)?|(?:очень )?крупно только .+|(?:средне-)?крупный (?:портрет|план через .+)|общий план в глубину)$/iu.test(cue))
    return true
  return /^(?:объектив|оптика|фокусное(?: расстояние)?|план|деталь|ракурс|панорама|крупно)$/iu.test(cue) ||
    /^(?:средний|(?:полу)?общий|дальний|(?:сверх)?крупный)(?: план)?$/iu.test(cue) ||
    /^(?:(?:вид )?(?:сбоку|сверху|снизу)|через (?:плечо|отражение))$/iu.test(cue)
}

function explicitLens(angle) {
  const text = normalize(angle)
  const [number, other] = text.matchAll(/\d+(?:[.,]\d+)?/gu)
  if (!number || other || !lensPosition(text.slice(0, number.index).trim())) return
  const suffix = text.slice(number.index + number[0].length).trim()
  if (!/^(?:мм|mm)/iu.test(suffix)) return
  const after = suffix.slice(2)
  if (after && !/^[.,;)]/u.test(after) &&
    !/^ (?:чуть |слегка |немного )?(?:с (?:высоты|уровня|экрана)|вполоборота|на уровне|под углом|через|сбоку|сверху|снизу|справа|слева|по оси)(?:[ .,]|$)/iu.test(after)) return
  const mm = Number(number[0].replace(',', '.'))
  if (Number.isFinite(mm) && mm > 0) return mm
}

function forward({eye, look}) {
  const vector = look.map((v, i) => v - eye[i])
  const length = Math.hypot(...vector)
  return vector.map(v => v / length)
}

export function checkDirection(shot, direction = {}) {
  const expected = explicitLens(direction.angle)
  const first = shot.camera[0], axis = forward(first)
  const height = [first.eye[1], first.eye[1]], mm = [first.mm, first.mm]
  let distance = 0, turned = false, previous = first
  // Smooth and linear keys both follow a straight segment. A hold jumps at its next key.
  for (const key of shot.camera) {
    if (expected !== undefined && key.mm !== expected) {
      throw Error(shot.id + ' — в раскадровке ' + expected + ' мм, в сцене ' + key.mm + ' мм на кадре ' + key.at)
    }
    height[0] = Math.min(height[0], key.eye[1])
    height[1] = Math.max(height[1], key.eye[1])
    mm[0] = Math.min(mm[0], key.mm)
    mm[1] = Math.max(mm[1], key.mm)
    distance += Math.hypot(...key.eye.map((v, i) => v - previous.eye[i]))
    // Targets at different distances can define the same ray, up to rounding.
    turned ||= forward(key).some((v, i) => Math.abs(v - axis[i]) > 1e-10)
    previous = key
  }
  const move = distance > 0 || turned || mm[0] !== mm[1]
  if (move && lockedCamera(direction.move)) {
    const change = distance > 0 ? 'положение' : turned ? 'направление' : 'фокусное расстояние'
    throw Error(shot.id + ' — в раскадровке камера неподвижна, в сцене меняется ' + change + ' камеры')
  }
  return {height, mm, distance, move}
}
