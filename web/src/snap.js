// Einrasten beim freien Messen: Ecken, Kanten und waagrecht/senkrecht zum Startpunkt. Reine Rechnung im Grundriss ohne
// three.js. edges: [[x1, y1, x2, y2]] nahe am Zeiger.

const MAX_EDGES = 60 // so viele nahe Kanten reichen, sonst werden die Schnittpunkte teuer

/** Nächster Punkt der Strecke zu p: [x, y, Abstand]. */
function closest([x1, y1, x2, y2], x, y) {
  const dx = x2 - x1, dy = y2 - y1
  const square = dx * dx + dy * dy
  const t = square ? Math.min(Math.max(((x - x1) * dx + (y - y1) * dy) / square, 0), 1) : 0
  const px = x1 + dx * t, py = y1 + dy * t
  return [px, py, Math.hypot(px - x, py - y)]
}

/** Schnittpunkt der Strecke mit der Geraden durch p in Richtung (ux, uy) oder null (auch bei parallel). */
function cross([x1, y1, x2, y2], px, py, ux, uy) {
  const dx = x2 - x1, dy = y2 - y1
  const det = dx * uy - dy * ux
  if (Math.abs(det) <= 1e-3 * Math.hypot(dx, dy)) return null
  const t = ((px - x1) * uy - (py - y1) * ux) / det
  return t >= -1e-6 && t <= 1 + 1e-6 ? [x1 + dx * t, y1 + dy * t] : null
}

/** Endpunkt mitten in einer geraden Linie (in Stücke zerlegte Kante) ist keine Ecke. */
function isJoint(x, y, edges, eps) {
  const directions = []
  for (const [x1, y1, x2, y2] of edges) {
    const atStart = Math.hypot(x1 - x, y1 - y) < eps, atEnd = Math.hypot(x2 - x, y2 - y) < eps
    if (atStart === atEnd) continue
    const length = Math.hypot(x2 - x1, y2 - y1), sign = atStart ? 1 : -1
    directions.push([sign * (x2 - x1) / length, sign * (y2 - y1) / length])
  }
  const straight = ([ax, ay], [bx, by]) => Math.abs(ax * by - ay * bx) < 0.01
  return directions.some(a => directions.some(b => straight(a, b) && a[0] * b[0] + a[1] * b[1] < 0)) &&
    directions.every(a => straight(a, directions[0]))
}

/**
 * Punkt zum Zeiger (x, y): {x, y, kind: 'corner' | 'edge' | 'straight' | 'free'}. tolerance: Fangweite in Zeichnungseinheiten,
 * start: erster Punkt [x, y] oder null, straight: waagrecht/senkrecht erzwingen, hidden(x, y): Stelle liegt in einer Wand.
 */
export function snapPoint(x, y, edges, tolerance, { start = null, straight = false, hidden = () => false } = {}) {
  const near = edges.map(edge => ({ edge, hit: closest(edge, x, y) })).filter(({ hit }) => hit[2] <= tolerance)
    .sort((p, q) => p.hit[2] - q.hit[2]).slice(0, MAX_EDGES)
  const lines = near.map(({ edge }) => edge)
  const best = points => points.map(([px, py]) => ({ x: px, y: py, d: Math.hypot(px - x, py - y) }))
    .filter(p => p.d <= tolerance && !hidden(p.x, p.y)).sort((p, q) => p.d - q.d)[0]

  if (!straight) {
    const corners = []
    lines.forEach((a, i) => {
      for (const [px, py] of [[a[0], a[1]], [a[2], a[3]]]) {
        if (Math.hypot(px - x, py - y) <= tolerance && !isJoint(px, py, lines, tolerance * 1e-3)) corners.push([px, py])
      }
      for (const b of lines.slice(i + 1)) {
        const length = Math.hypot(b[2] - b[0], b[3] - b[1])
        const point = length && cross(a, b[0], b[1], (b[2] - b[0]) / length, (b[3] - b[1]) / length)
        if (point && closest(b, point[0], point[1])[2] < tolerance * 1e-3) corners.push(point)
      }
    })
    const corner = best(corners)
    if (corner) return { x: corner.x, y: corner.y, kind: 'corner' }
  }
  if (start) {
    const dx = Math.abs(x - start[0]), dy = Math.abs(y - start[1])
    const along = Math.max(dx, dy), off = Math.min(dx, dy)
    if (straight || along > tolerance * 2 && off <= tolerance * 0.6) {
      const [ux, uy] = dx >= dy ? [1, 0] : [0, 1]
      const point = best(lines.map(edge => cross(edge, start[0], start[1], ux, uy)).filter(Boolean))
      if (point) return { x: point.x, y: point.y, kind: 'edge' }
      return { x: ux ? x : start[0], y: ux ? start[1] : y, kind: 'straight' }
    }
  }
  const edge = near.find(({ hit }) => !hidden(hit[0], hit[1]))
  return edge ? { x: edge.hit[0], y: edge.hit[1], kind: 'edge' } : { x, y, kind: 'free' }
}

/**
 * Schnitt eines Dreiecksnetzes mit der waagrechten Ebene y = height als Strecken im Grundriss [x1, z1, x2, z2, …].
 * position: [x, y, z, …], index: Dreiecke oder null.
 */
export function sectionEdges(position, index, height) {
  const out = []
  const count = index ? index.length : position.length / 3
  for (let i = 0; i + 2 < count; i += 3) {
    const points = []
    for (let k = 0; k < 3; k++) {
      const a = 3 * (index ? index[i + k] : i + k), b = 3 * (index ? index[i + (k + 1) % 3] : i + (k + 1) % 3)
      const ya = position[a + 1] - height, yb = position[b + 1] - height
      if (ya < 0 === yb < 0) continue
      const t = ya / (ya - yb)
      points.push(position[a] + (position[b] - position[a]) * t, position[a + 2] + (position[b + 2] - position[a + 2]) * t)
    }
    if (points.length === 4 && Math.hypot(points[0] - points[2], points[1] - points[3]) > 1e-4) out.push(...points)
  }
  return out
}
