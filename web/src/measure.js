// Maße im Plan (Sweet Home 3D): Wandseiten messen mit Anschlag an Wänden, Türen/Fenstern und Möbeln, dazu Maßketten am
// Rand. Reine Rechnung im Grundriss (x, y in cm) ohne three.js, damit sie sich ohne Browser prüfen lässt.
//   wall:  {x1, y1, x2, y2, thickness, extendStart, extendEnd}
//   door:  {x, y, angle, width, depth} (Türen und Fenster)
//   piece: {x, y, angle, width, depth} (Möbel)

const EPS = 0.5 // cm
const PASSAGE = 250 // Lücke zwischen bündigen Wandstücken, die noch als Durchgang derselben Wand gilt (cm)
const TOUCH = 15 // Möbel bis zu diesem Abstand stehen „an der Wand“ (cm)
const FACING = 40 // So weit müssen sich zwei Wände gegenüberstehen, damit der Abstand am Rand steht (cm)
const EDGE_ROWS = 3 // Reihen am Rand, dazu das Gesamtmaß

function axis(wall) {
  const dx = wall.x2 - wall.x1, dy = wall.y2 - wall.y1
  const length = Math.hypot(dx, dy)
  if (length < EPS) return null
  const ux = dx / length, uy = dy / length
  return { length, ux, uy, nx: -uy, ny: ux }
}

/** Ecken des Wandgrundrisses (Rechteck um die Achse, verbundene Enden verlängert). */
export function wallCorners(wall) {
  const a = axis(wall)
  if (!a) return []
  const h = wall.thickness / 2
  const sx = wall.x1 - a.ux * (wall.extendStart || 0), sy = wall.y1 - a.uy * (wall.extendStart || 0)
  const ex = wall.x2 + a.ux * (wall.extendEnd || 0), ey = wall.y2 + a.uy * (wall.extendEnd || 0)
  return [[sx + a.nx * h, sy + a.ny * h], [ex + a.nx * h, ey + a.ny * h], [ex - a.nx * h, ey - a.ny * h], [sx - a.nx * h, sy - a.ny * h]]
}

/** Bereich [t1, t2] der Geraden o + u·t innerhalb des konvexen Wandrechtecks (Cyrus-Beck) oder null. */
function clipLine(ox, oy, ux, uy, wall) {
  const a = axis(wall)
  if (!a) return null
  const h = wall.thickness / 2
  const s = -(wall.extendStart || 0), e = a.length + (wall.extendEnd || 0)
  // Halbebenen: s ≤ (p - p1)·u_w ≤ e, |(p - p1)·n_w| ≤ h
  let t1 = -Infinity, t2 = Infinity
  for (const [mx, my, low, high] of [[a.ux, a.uy, s, e], [a.nx, a.ny, -h, h]]) {
    const base = (ox - wall.x1) * mx + (oy - wall.y1) * my
    const slope = ux * mx + uy * my
    if (Math.abs(slope) < 1e-9) {
      if (base < low + 0.1 || base > high - 0.1) return null // nur berührt
      continue
    }
    let ta = (low - base) / slope, tb = (high - base) / slope
    if (ta > tb) [ta, tb] = [tb, ta]
    t1 = Math.max(t1, ta); t2 = Math.min(t2, tb)
  }
  return t2 - t1 > 0.1 ? [t1, t2] : null
}

/**
 * Wandseite unter dem Mauszeiger: die Wand, deren Seite dem Punkt am nächsten liegt (höchstens maxGap entfernt).
 * Ergebnis {wall, side (+1/-1), t (Stelle entlang der Achse)} oder null.
 */
export function nearestFace(x, y, walls, maxGap) {
  let best = null
  for (const wall of walls) {
    const a = axis(wall)
    if (!a) continue
    const t = (x - wall.x1) * a.ux + (y - wall.y1) * a.uy
    if (t < -(wall.extendStart || 0) || t > a.length + (wall.extendEnd || 0)) continue
    const d = (x - wall.x1) * a.nx + (y - wall.y1) * a.ny
    const gap = Math.abs(d) - wall.thickness / 2
    if (gap > maxGap) continue
    if (!best || gap < best.gap) best = { wall, side: d >= 0 ? 1 : -1, t, gap }
  }
  return best
}

/**
 * Maße einer Wandseite. Die Seite reicht von Anschlag zu Anschlag (andere Wände, die sie schneiden), ausgehend von der
 * Stelle t. Ergebnis {face: {x, y, ux, uy, nx, ny}, start, end, chains: [gesamt, bis Tür/Fenster, bis Möbel], rows} -
 * jede Kette ist eine sortierte Liste von Stellen entlang der Seite (Punkt = face + u·t). rows ist dasselbe zum Anzeigen,
 * feinste Kette zuerst: [[{from, to, label, shapes}]], shapes = Umrisse dessen, was das Maß misst oder begrenzt.
 */
export function faceDimensions(wall, side, t, walls, doors = [], pieces = []) {
  const a = axis(wall)
  if (!a) return null
  const nx = a.nx * side, ny = a.ny * side
  const offset = wall.thickness / 2 + 0.2
  const ox = wall.x1 + nx * offset, oy = wall.y1 + ny * offset
  let start = -(wall.extendStart || 0), end = a.length + (wall.extendEnd || 0)
  let at = Math.min(Math.max(t, start), end)
  // Oft besteht eine gerade Wand aus mehreren Stücken: Bündige Stücke gehören zur selben Seite, auch mit einem Durchgang
  // (Lücke statt Tür) dazwischen
  const run = new Set([wall])
  const ranges = [[start, end]]
  for (let grown = true; grown;) {
    grown = false
    for (const other of walls) {
      const range = run.has(other) ? null : flushRange(a, ox - nx * 0.2, oy - ny * 0.2, nx, ny, other)
      if (!range || range[0] > end + PASSAGE || range[1] < start - PASSAGE) continue
      run.add(other)
      ranges.push(range)
      start = Math.min(start, range[0]); end = Math.max(end, range[1])
      grown = true
    }
  }
  const stops = walls.filter(other => !run.has(other)).map(other => clipLine(ox, oy, a.ux, a.uy, other)).filter(Boolean)
  // Zeiger in einer Ecke oder auf einem Wandstoß: zur nächstgelegenen Kante, damit die Wand dort als Anschlag zählt
  for (let i = 0; i <= stops.length; i++) {
    const inside = stops.find(([from, to]) => from < at && at < to)
    if (!inside) break
    const edges = inside.filter(edge => edge > start + EPS && edge < end - EPS)
    if (!edges.length) break
    at = edges.sort((p, q) => Math.abs(p - at) - Math.abs(q - at))[0]
  }
  for (const [from, to] of stops) {
    if (to <= at) start = Math.max(start, to)
    else if (from >= at) end = Math.min(end, from)
  }
  const gaps = mergeRanges(ranges.map(([from, to]) => [from - EPS, to + EPS])).map(([from, to]) => [from + EPS, to - EPS])
  const spot = (u, d) => [ox + a.ux * u + nx * d, oy + a.uy * u + ny * d]
  const openings = gaps.slice(1).map((range, i) => {
    const from = gaps[i][1], to = range[0]
    return { from, to, name: 'Passage', shapes: [[spot(from, 0), spot(to, 0), spot(to, -wall.thickness), spot(from, -wall.thickness)]] }
  })
  for (const door of doors) {
    const px = Math.cos(door.angle), py = Math.sin(door.angle)
    if (Math.abs(px * a.uy - py * a.ux) > 0.2) continue // nicht parallel
    const c = (door.x - wall.x1) * a.ux + (door.y - wall.y1) * a.uy
    // Muss durch die Wand gehen, zu der die Seite gehört (auch bei anders dicken, bündigen Stücken)
    const cuts = [...run].some(w => Math.abs((door.x - w.x1) * a.nx + (door.y - w.y1) * a.ny) <= w.thickness / 2 + door.depth / 2 - EPS &&
      overlapsAlong(a, wall, w, c, door.width / 2))
    if (!cuts || c + door.width / 2 <= start || c - door.width / 2 >= end) continue
    openings.push({ from: c - door.width / 2, to: c + door.width / 2, name: door.name || 'Door', shapes: [pieceCorners(door)] })
  }
  const furniture = []
  for (const piece of pieces) {
    const corners = pieceCorners(piece)
    const distance = Math.min(...corners.map(([x, y]) => (x - ox) * nx + (y - oy) * ny))
    const ts = corners.map(([x, y]) => (x - ox) * a.ux + (y - oy) * a.uy)
    const from = Math.min(...ts), to = Math.max(...ts)
    if (distance < -wall.thickness || distance > TOUCH || to <= start + EPS || from >= end - EPS) continue
    furniture.push({ from, to, name: piece.name || 'Furniture', shapes: [corners] })
  }
  // Was sich überschneidet (Spüle auf der Theke, Stuhl unter dem Tisch), zählt als ein Möbel
  const clamp = item => ({ ...item, from: Math.max(item.from, start), to: Math.min(item.to, end) })
  const gapsInWall = mergeItems(openings).map(clamp), things = mergeItems(furniture).map(clamp)
  const inner = v => v > start + EPS && v < end - EPS
  const chain = values => unique([start, end, ...values.filter(inner)])
  const edges = items => items.flatMap(item => [item.from, item.to])
  // Fensterkanten hinter einem Möbel unterbrechen die Möbelkette nicht, sie stehen in der Kette der Öffnungen
  const visible = edges(gapsInWall).filter(v => !things.some(thing => v > thing.from + EPS && v < thing.to - EPS))
  const chains = [[start, end], chain(edges(gapsInWall)), chain([...edges(things), ...visible])]
  // Zum Anzeigen: feinste Kette zuerst, jedes Maß nur einmal
  const seen = []
  const rows = [[chains[2], [...things, ...gapsInWall]], [chains[1], gapsInWall], [chains[0], []]].map(([values, items]) =>
    values.slice(1).map((to, i) => describe(values[i], to, items, start, end)).filter(segment => {
      if (seen.some(other => same(other.from, segment.from) && same(other.to, segment.to))) return false
      seen.push(segment)
      return true
    })).filter(row => row.length)
  return { face: { x: ox, y: oy, ux: a.ux, uy: a.uy, nx, ny }, start, end, chains, rows }
}

const same = (p, q) => Math.abs(p - q) <= EPS

/** Was ein Maß misst: das Möbel/die Öffnung selbst oder den Platz zwischen zwei Grenzen („Sofa – Wall“). */
function describe(from, to, items, start, end) {
  if (same(from, start) && same(to, end) && !items.some(item => same(item.from, from) && same(item.to, to))) {
    return { from, to, label: 'Whole wall', shapes: [] }
  }
  const own = items.find(item => same(item.from, from) && same(item.to, to))
  if (own) return { from, to, label: own.name, shapes: own.shapes }
  const left = items.find(item => same(item.to, from)) || items.find(item => same(item.from, from))
  const right = items.find(item => same(item.from, to)) || items.find(item => same(item.to, to))
  return { from, to, label: `${left?.name ?? 'Wall'} – ${right?.name ?? 'Wall'}`, shapes: [...new Set([left, right])].flatMap(item => item?.shapes ?? []) }
}

/** Ecken eines Möbels, einer Tür oder eines Fensters im Grundriss. */
export function pieceCorners(piece) {
  const cx = Math.cos(piece.angle), cy = Math.sin(piece.angle)
  return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([sw, sd]) => [
    piece.x + cx * sw * piece.width / 2 - cy * sd * piece.depth / 2,
    piece.y + cy * sw * piece.width / 2 + cx * sd * piece.depth / 2,
  ])
}

/** Wie mergeRanges, für benannte Dinge: Der Name kommt vom breitesten, die Umrisse von allen. */
function mergeItems(items) {
  return mergeRanges(items.map(item => [item.from, item.to])).map(([from, to]) => {
    const parts = items.filter(item => item.from >= from - 1e-6 && item.to <= to + 1e-6)
    const widest = parts.reduce((best, item) => (item.name !== 'Passage' && (best.name === 'Passage' || item.to - item.from > best.to - best.from) ? item : best))
    return { from, to, name: widest.name, shapes: parts.flatMap(item => item.shapes) }
  })
}

/** Sich überschneidende Bereiche zusammenfassen, sortiert; nur aneinanderstoßende bleiben getrennt. */
function mergeRanges(ranges) {
  const merged = []
  for (const [from, to] of ranges.slice().sort((p, q) => p[0] - q[0])) {
    const last = merged[merged.length - 1]
    if (last && from < last[1] - EPS) last[1] = Math.max(last[1], to)
    else merged.push([from, to])
  }
  return merged
}

/** Bereich entlang der Achse a, wenn eine Seite der Wand bündig auf der Geraden durch (fx, fy) liegt (gleiche Richtung n). */
function flushRange(a, fx, fy, nx, ny, other) {
  const b = axis(other)
  if (!b || Math.abs(a.ux * b.uy - a.uy * b.ux) > 0.01) return null
  const distance = (other.x1 - fx) * nx + (other.y1 - fy) * ny + other.thickness / 2
  if (Math.abs(distance) > EPS) return null
  return along(a, fx, fy, other)
}

function along(a, fx, fy, wall) {
  const ts = wallCorners(wall).map(([x, y]) => (x - fx) * a.ux + (y - fy) * a.uy)
  return [Math.min(...ts), Math.max(...ts)]
}

function overlapsAlong(a, origin, wall, center, half) {
  const [from, to] = along(a, origin.x1, origin.y1, wall)
  return center + half > from && center - half < to
}

function unique(values) {
  const sorted = values.slice().sort((p, q) => p - q)
  return sorted.filter((v, i) => i === 0 || v - sorted[i - 1] > EPS)
}

/**
 * Maßketten am Rand: oben (entlang x) und links (entlang y). Gemessen wird wie in Bauplänen entlang gedachter Schnitte
 * durch das Haus: nur lichte Maße zwischen Wänden, die sich wirklich gegenüberstehen, und die Wanddicken dazwischen.
 * Türen gelten als geschlossen. Ergebnis {x: chain, y: chain, bounds}; chain = {rows: [[segment]], overall: segment},
 * innerste Reihe zuerst, jedes Maß nur einmal. segment = {a, b, walls, thickness?, spans}: walls begrenzen das Maß (bei einer
 * Dicke die Wand selbst), spans sind die Bereiche quer dazu, in denen es gilt (beim Gesamtmaß leer).
 */
export function edgeChains(walls, doors = []) {
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const wall of walls) {
    for (const [x, y] of wallCorners(wall)) {
      bounds.minX = Math.min(bounds.minX, x); bounds.maxX = Math.max(bounds.maxX, x)
      bounds.minY = Math.min(bounds.minY, y); bounds.maxY = Math.max(bounds.maxY, y)
    }
  }
  const solids = [...walls.map(wall => ({ shape: wall, wall })), ...doors.map(door => closedDoor(door, walls)).filter(Boolean)]
  return { x: chainAlong(solids, 'x'), y: chainAlong(solids, 'y'), bounds }
}

/** Die Tür als Wandstück so dick wie ihre Wand (offene Türflügel zählen nicht); auch in einer Lücke zwischen zwei Stücken. */
function closedDoor(door, walls) {
  const px = Math.cos(door.angle), py = Math.sin(door.angle)
  for (const wall of walls) {
    const a = axis(wall)
    if (!a || Math.abs(px * a.uy - py * a.ux) > 0.05) continue
    const dx = door.x - wall.x1, dy = door.y - wall.y1
    if (Math.abs(dx * a.nx + dy * a.ny) > wall.thickness / 2 + door.depth / 2 - EPS) continue
    const c = dx * a.ux + dy * a.uy, half = door.width / 2
    if (c + half < -(wall.extendStart || 0) - TOUCH || c - half > a.length + (wall.extendEnd || 0) + TOUCH) continue
    const at = t => [wall.x1 + a.ux * t, wall.y1 + a.uy * t]
    const [x1, y1] = at(c - half), [x2, y2] = at(c + half)
    return { shape: { x1, y1, x2, y2, thickness: wall.thickness }, wall }
  }
  return null
}

function chainAlong(solids, coordinate) {
  const alongX = coordinate === 'x'
  const across = solids.filter(({ shape }) => {
    const a = axis(shape)
    return a && Math.abs(alongX ? a.ux : a.uy) < 0.02
  })
  if (!across.length) return null
  const perpendicular = new Set(across)
  const cornersOf = ({ shape }, i) => wallCorners(shape).map(corner => corner[i])
  const cuts = unique(solids.flatMap(solid => cornersOf(solid, alongX ? 1 : 0)))

  // Streifen zwischen zwei Wandkanten: Darin steht überall dasselbe, ein Schnitt in der Mitte genügt
  const measures = new Map()
  const strips = cuts.slice(1).map((end, i) => {
    const start = cuts[i], middle = (start + end) / 2
    const runs = []
    const hits = solids.map(solid => ({ solid, range: alongX ? clipLine(0, middle, 1, 0, solid.shape) : clipLine(middle, 0, 0, 1, solid.shape) }))
    for (const { solid, range } of hits.filter(hit => hit.range).sort((p, q) => p.range[0] - q.range[0])) {
      const last = runs[runs.length - 1]
      const run = last && range[0] < last.b + EPS ? last : { a: range[0], b: range[1], solids: [] }
      if (run !== last) runs.push(run)
      run.b = Math.max(run.b, range[1])
      run.solids.push(solid)
    }
    // Der Schnitt läuft hier in einer Wand entlang oder trifft sie schräg: kein Maß bis dorthin
    const clean = run => run.solids.every(solid => perpendicular.has(solid))
    const found = []
    const add = (a, b, thickness, bounding) => {
      const key = `${Math.round(a)} ${Math.round(b)}`
      const measure = measures.get(key) ?? { a, b, thickness, walls: new Set(), spans: [] }
      measures.set(key, measure)
      for (const { wall } of bounding) measure.walls.add(wall)
      const last = measure.spans[measure.spans.length - 1]
      if (last && last[1] === start) last[1] = end
      else measure.spans.push([start, end])
      found.push(measure)
    }
    runs.forEach((run, j) => {
      if (!clean(run)) return
      add(run.a, run.b, true, run.solids)
      const next = runs[j + 1]
      if (next && clean(next)) add(run.b, next.a, false, [...run.solids, ...next.solids])
    })
    return found
  })

  // Was sich nur auf einem kurzen Stück gegenübersteht (Durchgang in einer Wand, Wandstummel neben einer Tür), ist kein Raummaß
  for (const measure of measures.values()) {
    measure.spans = measure.spans.filter(([from, to]) => to - from >= FACING)
    measure.facing = measure.spans.reduce((sum, [from, to]) => sum + to - from, 0)
  }
  // Jede Reihe ist ein Schnitt durch das Haus: zuerst der mit den meisten Maßen, dann die, die am meisten Neues zeigen
  const shown = new Set()
  const rows = []
  while (rows.length < EDGE_ROWS) {
    let best = null
    for (const strip of strips) {
      const fresh = strip.filter(measure => measure.spans.length && !shown.has(measure))
      const gaps = fresh.filter(measure => !measure.thickness)
      const facing = gaps.reduce((sum, measure) => sum + measure.facing, 0)
      if (gaps.length && (!best || gaps.length > best.count || (gaps.length === best.count && facing > best.facing))) best = { fresh, count: gaps.length, facing }
    }
    if (!best) break
    best.fresh.forEach(measure => shown.add(measure))
    rows.push(best.fresh.map(({ a, b, thickness, walls, spans }) => ({ a, b, walls: [...walls], spans, ...(thickness && { thickness }) })))
  }

  // Kurze Maße nach innen, lange nach außen
  const gapsIn = row => row.filter(segment => !segment.thickness)
  const total = row => gapsIn(row).reduce((sum, { a, b }) => sum + b - a, 0)
  rows.sort((p, q) => gapsIn(q).length - gapsIn(p).length || total(p) - total(q))

  const values = across.map(solid => ({ solid, from: Math.min(...cornersOf(solid, alongX ? 0 : 1)), to: Math.max(...cornersOf(solid, alongX ? 0 : 1)) }))
  const a = Math.min(...values.map(v => v.from)), b = Math.max(...values.map(v => v.to))
  const outer = values.filter(v => same(v.from, a) || same(v.to, b)).map(v => v.solid.wall)
  return { rows, overall: { a, b, walls: [...new Set(outer)], spans: [] } }
}

/** Länge für die Anzeige: ganze Zahl, sonst mit höchstens so vielen Nachkommastellen (cm: eine). */
export function formatLength(length, decimals = 1) {
  const rounded = Math.round(length * 10 ** decimals) / 10 ** decimals
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(decimals)
}
