// These are review cues about projected pixels. Intentional deviations are valid.
export function reviewFrame(shot, frame, stats) {
  const issues = new Map()
  const notes = (kind,id) => {
    issues.set(kind + '/' + id, {shot:shot.id,frame,kind,id})
  }
  const visible = id => (stats[id]?.pixels ?? 0) > 0
  const windows = (shot.checks ?? []).filter(c => frame >= c.from && frame < c.to)
  for (const rule of [shot.expect ?? {}, ...windows]) {
    for (const id of rule.visible ?? []) if (!visible(id)) notes('missing',id)
    for (const [id, min] of Object.entries(rule.minPixels ?? {})) {
      if (!visible(id)) notes('missing',id)
      else if (stats[id].pixels < min) notes('small',id)
    }
    for (const id of rule.hidden ?? []) if (visible(id)) notes('unexpected',id)
    for (const id of rule.reflectionOnly ?? []) {
      if (!stats[id]?.reflectedPixels || stats[id]?.directPixels) notes('reflectionOnly',id)
    }
    for (const id of rule.directOnly ?? []) {
      if (!stats[id]?.directPixels || stats[id]?.reflectedPixels) notes('directOnly',id)
    }
    for (const [left,right] of rule.leftOf ?? []) {
      if (!visible(left) || !visible(right) || stats[left].x >= stats[right].x) notes('order', left + '/' + right)
    }
  }
  return [...issues.values()]
}

export function collectRanges(issues) {
  const last = new Map(), ranges = []
  for (const {shot,frame,kind,id} of issues) {
    const key = [shot,kind,id].join(':')
    let open = last.get(key)
    if (!open || open.to !== frame) {
      open = {shot,kind,id,from:frame,to:frame}
      last.set(key,open)
      ranges.push(open)
    }
    open.to++
  }
  return ranges
}
