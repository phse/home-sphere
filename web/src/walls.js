// Wandflächen ohne CSG: jede gerade Wand ist ein Umriss in ihrer eigenen Ebene (u entlang der Wand, v nach oben),
// Öffnungen von Türen und Fenstern sind Löcher darin bzw. Aussparungen am unteren Rand. Danach wird der Umriss um die
// Wanddicke extrudiert. Reine Rechnung ohne three.js, damit sie sich ohne Browser prüfen lässt.

const EPS = 0.5 // cm

/**
 * Öffnungen einer Wand: Türen/Fenster, deren Grundriss die Wand kreuzt und die parallel zu ihr stehen.
 * wall: {x1, y1, x2, y2, thickness, bottom, top1, top2, extendStart, extendEnd}
 * pieces: [{x, y, angle, width, depth, bottom, height}] (bottom absolut, cm)
 * Ergebnis: [{u1, u2, v1, v2}] in Wandkoordinaten (u ab dem verlängerten Wandanfang, v ab der Wandunterkante).
 */
export function wallOpenings(wall, pieces) {
  const dx = wall.x2 - wall.x1, dy = wall.y2 - wall.y1
  const length = Math.hypot(dx, dy)
  if (length < EPS) return []
  const ux = dx / length, uy = dy / length
  const total = length + wall.extendStart + wall.extendEnd
  const openings = []
  for (const piece of pieces) {
    // Breitenrichtung des Möbels im Grundriss (y zeigt nach unten, Winkel im Uhrzeigersinn)
    const px = Math.cos(piece.angle), py = Math.sin(piece.angle)
    if (Math.abs(px * uy - py * ux) > 0.2) continue // nicht parallel
    const rx = piece.x - wall.x1, ry = piece.y - wall.y1
    const distance = Math.abs(rx * uy - ry * ux)
    if (distance > wall.thickness / 2 + piece.depth / 2) continue
    const t = rx * ux + ry * uy + wall.extendStart
    const u1 = Math.max(t - piece.width / 2, EPS), u2 = Math.min(t + piece.width / 2, total - EPS)
    if (u2 - u1 < EPS) continue
    const v1 = Math.max(piece.bottom - wall.bottom, 0)
    const top = Math.min(wall.top1, wall.top2) - wall.bottom
    const v2 = Math.min(piece.bottom + piece.height - wall.bottom, top - EPS)
    if (v2 - v1 < EPS) continue
    openings.push({ u1, u2, v1, v2 })
  }
  return mergeOverlapping(openings)
}

/** Sich überschneidende Öffnungen zu einem umschließenden Rechteck zusammenfassen (Löcher dürfen sich nicht schneiden). */
function mergeOverlapping(openings) {
  const result = []
  for (const opening of openings.slice().sort((a, b) => a.u1 - b.u1)) {
    const hit = result.find(o => o.u1 < opening.u2 + EPS && opening.u1 < o.u2 + EPS && o.v1 < opening.v2 + EPS && opening.v1 < o.v2 + EPS)
    if (hit) {
      hit.u1 = Math.min(hit.u1, opening.u1); hit.u2 = Math.max(hit.u2, opening.u2)
      hit.v1 = Math.min(hit.v1, opening.v1); hit.v2 = Math.max(hit.v2, opening.v2)
    } else result.push({ ...opening })
  }
  return result
}

/**
 * Umriss der Wandfläche: {outline: [[u, v]...], holes: [[[u, v]...]...]}.
 * Öffnungen bis zum Boden (Türen) werden Aussparungen im Umriss, alle anderen Löcher.
 */
export function wallProfile(length, height1, height2, openings) {
  const notches = openings.filter(o => o.v1 < EPS).sort((a, b) => a.u1 - b.u1)
  const holes = openings.filter(o => o.v1 >= EPS)
    .map(o => [[o.u1, o.v1], [o.u2, o.v1], [o.u2, o.v2], [o.u1, o.v2]])
  const outline = [[0, 0]]
  for (const n of notches) outline.push([n.u1, 0], [n.u1, n.v2], [n.u2, n.v2], [n.u2, 0])
  outline.push([length, 0], [length, height2], [0, height1])
  return { outline, holes }
}
