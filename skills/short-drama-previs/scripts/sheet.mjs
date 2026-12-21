// Preserve the director's words separately from the mechanical timing of each cut.
const directionFields = new Map([
  ['цель', 'purpose'], ['крупность и ракурс', 'angle'], ['камера', 'move'],
  ['начало', 'begin'], ['действие', 'act'], ['конец', 'finish']
])

function readDirection(row, line) {
  const colon = line.indexOf(':')
  if (colon < 0) return
  const label = line.slice(0, colon).trim().replace(/^[-*]\s*/, '').replace(/\s+/g, ' ')
  const key = directionFields.get(label.toLowerCase())
  if (!key) return
  const value = line.slice(colon + 1).trim()
  if (!value) return
  const direction = row.direction ??= {}
  direction[key] = direction[key] ? direction[key] + '\n' + value : value
}

export function readSheet(text) {
  const rows = [], seen = new Set()
  let current, fence, start = 0
  function finish() {
    if (!current) return
    const {id, title, frames, direction} = current
    if (!Number.isSafeInteger(frames) || frames < 1) throw Error(id + ' — нужна длительность в секундах')
    const row = {id, title, frames, start, end:start + frames}
    if (direction) row.direction = direction
    rows.push(row)
    start += frames
    current = undefined
  }
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined
      continue
    }
    if (marker) { fence = marker[1]; continue }
    if (/^ {0,3}#{1,6}\s/.test(line)) {
      finish()
      const m = line.match(/^ {0,3}##\s+((?:SHOT|MOTION)-[0-9A-Za-z_-]+)(?:\s+(.+))?\s*$/)
      if (!m) continue
      const id = m[1]
      if (seen.has(id.toLowerCase())) throw Error('Повторяется план ' + id)
      seen.add(id.toLowerCase())
      current = {id, title:(m[2] ?? '').replace(/^[·—–-]\s*/, '').trim() || id}
    } else if (current) {
      const match = line.match(/^\s*(?:[-*]\s*)?Длительность:\s*(\d+(?:[.,]\d+)?)\s*(?:s|с|сек\.?)\s*$/iu)
      if (match) {
        if (current.frames !== undefined) throw Error('Две длительности в ' + current.id)
        current.frames = Math.round(Number(match[1].replace(',', '.')) * 24)
      } else if (current.id.startsWith('SHOT-')) {
        readDirection(current, line)
      }
    }
  }
  finish()
  if (!rows.length) throw Error('Не найдены разделы второго уровня SHOT или MOTION')
  return rows
}

export function matchSheet(plan, rows) {
  // Resolve exact IDs across the whole document before considering another prefix.
  const positions = new Map()
  rows.forEach(({id}, index) => {
    if (positions.has(id)) throw Error('Повторяется план ' + id)
    positions.set(id, index)
  })
  let previous = -1
  return plan.shots.map(shot => {
    let index = positions.get(shot.id)
    if (index === undefined) {
      const pair = /^(SHOT|MOTION)-(EP\d{3}-\d{3})$/.exec(shot.id)
      if (pair) index = positions.get((pair[1] === 'SHOT' ? 'MOTION-' : 'SHOT-') + pair[2])
    }
    if (index === undefined || index <= previous) throw Error(shot.id + ' — проверь ID и порядок планов в исходном документе')
    const row = rows[index]
    if (row.frames !== shot.frames) {
      throw Error(shot.id + ' — в документе ' + row.frames + ' кадров, в сцене ' + shot.frames)
    }
    previous = index
    return row
  })
}
