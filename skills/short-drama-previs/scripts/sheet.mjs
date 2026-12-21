// Extract only mechanical timing from author documents. The agent reads the action.
export function readSheet(text) {
  const rows = [], seen = new Set()
  let current, fence, start = 0
  function finish() {
    if (!current) return
    const {id, title, frames} = current
    if (!Number.isSafeInteger(frames) || frames < 1) throw Error(id + ' — нужна длительность в секундах')
    rows.push({id, title, frames, start, end:start + frames})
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
      }
    }
  }
  finish()
  if (!rows.length) throw Error('Не найдены разделы второго уровня SHOT или MOTION')
  return rows
}

export function matchSheet(plan, rows) {
  let index = 0
  for (const shot of plan.shots) {
    while (index < rows.length && rows[index].id !== shot.id) index++
    if (index >= rows.length) throw Error(shot.id + ' — проверь ID и порядок планов в исходном документе')
    if (rows[index].frames !== shot.frames) {
      throw Error(shot.id + ' — в документе ' + rows[index].frames + ' кадров, в сцене ' + shot.frames)
    }
    index++
  }
}
