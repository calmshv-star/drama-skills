// These are review cues about projected pixels. Intentional deviations are valid.
export function reviewFrame(shot, frame, stats, plan) {
  const issues = new Map()
  const notes = (kind,id) => {
    issues.set(kind + '/' + id, {shot:shot.id,frame,kind,id})
  }
  const visible = id => (stats[id]?.pixels ?? 0) > 0
  // A thin slice of a box may survive as a rigid costume border in generated video.
  // Flag the composition for review without treating it as a continuity error.
  const actors = plan?.sets.find(s => s.id === shot.set)?.objects ?? []
  for (const {kind,id} of actors) {
    if (kind !== 'actor' || !visible(id)) continue
    const {x} = stats[id]
    if (Math.min(x,1-x) < .05) notes('edge',id)
  }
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
  return ranges.filter(r=>r.kind!=='edge' || r.to-r.from>=6)
}
