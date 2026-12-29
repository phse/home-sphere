// Maße über dem Plan (SVG): Messen-Modus mit Anschlag an Wänden, Türen/Fenstern und Möbeln, Maßketten am Rand mit
// Hervorhebung der zugehörigen Wände beim Überfahren. Die Rechnung steckt in measure.js.
import { nearestFace, faceDimensions, edgeChains, wallCorners, formatLength } from './measure.js'
import { state } from './context.js'

/**
 * plan: {walls, doors, pieces} mit level je Eintrag. drawing: planDrawing(view), view wie dort.
 * Liefert draw() für jeden Renderdurchlauf und setMeasuring/setChains für die Knöpfe.
 * Lesbarkeit vor Vollständigkeit: Was unter dem Mauszeiger liegt, ist blau mit Umriss des Gemessenen, der Rest zurückhaltend.
 */
export function setupPlanOverlay(plan, drawing, view) {
  const { add, lineAt, toScreen, toPlan, chip, tick, chipWidth, textWidth } = drawing
  let measuring = false
  let showChains = true
  let hover = null // Wandseite unter dem Mauszeiger {wall, side, t}
  let pinned = null // per Klick festgehaltene Wandseite
  let pointer = null // Mauszeiger im Grundriss [x, y]
  let edgeKey = null // überfahrenes Randmaß
  const chainsByLevel = new Map()

  const onLevel = list => list.filter(item => item.level === view.level())
  const chainsFor = level => {
    if (!chainsByLevel.has(level)) chainsByLevel.set(level, edgeChains(plan.walls.filter(w => w.level === level), plan.doors.filter(d => d.level === level)))
    return chainsByLevel.get(level)
  }

  /** In einem Durchgang steht der Zeiger an keiner Wand, gehört aber noch zur gerade gemessenen Seite. */
  let measured = null // {face, start, end} der zuletzt gezeichneten Seite
  const alongMeasured = (x, y, reach) => {
    if (!hover || pinned || !measured) return false
    const { face, start, end } = measured
    const t = (x - face.x) * face.ux + (y - face.y) * face.uy
    return t >= start && t <= end && Math.abs((x - face.x) * face.nx + (y - face.y) * face.ny) <= reach
  }

  view.element.addEventListener('pointermove', event => {
    if (!measuring || !view.active()) return
    const [x, y] = pointer = toPlan(event)
    const reach = 40 / drawing.pixelsPerUnit()
    const hit = nearestFace(x, y, onLevel(plan.walls), reach) ?? (alongMeasured(x, y, reach) ? hover : null)
    const changed = hit || hover || pinned
    hover = hit
    if (changed) view.render()
  })
  view.element.addEventListener('pointerleave', () => { if (hover) { hover = null; view.render() } })
  // Klick ohne Verschieben hält die Maße fest, ein Klick daneben löst sie wieder
  drawing.onClick(() => {
    if (!measuring || !view.active()) return
    pinned = hover ? { ...hover } : null
    view.render()
  })
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && pinned) { pinned = null; view.render() }
  })
  // Über das Dokument statt pointerleave am Element: Die Flächen werden bei jedem Zeichnen neu angelegt
  const overEdge = key => { if (key !== edgeKey) { edgeKey = key; view.render() } }
  document.addEventListener('pointermove', event => overEdge(event.target.closest?.('[data-chain]')?.dataset.chain ?? null))
  document.documentElement.addEventListener('pointerleave', () => overEdge(null))

  // --- Maßketten am Rand ---

  const EDGE_GAP = 34 // Platz zwischen innerster Reihe und Haus für quer gestellte schmale Maße
  const ROW = 22 // Abstand der Reihen

  /** Höhe aller Reihen über der innersten, das Gesamtmaß eingeschlossen. */
  const stackHeight = chain => (chain ? chain.rows.length * ROW : 0)

  function drawEdgeChains() {
    const chains = chainsFor(view.level())
    if (!chains || !Number.isFinite(chains.bounds.minX)) return
    const { minX, minY } = chains.bounds
    const [left, top] = toScreen(minX, minY)
    const toolbarBottom = document.getElementById('toolbar').getBoundingClientRect().bottom
    const { clientWidth: w, clientHeight: h } = view.element
    // Die Ketten bleiben am Rand stehen, wenn der Plan hinausragt
    const rowY = Math.min(Math.max(top - EDGE_GAP, toolbarBottom + 16 + stackHeight(chains.x)), h - 4)
    const rowX = Math.min(Math.max(left - EDGE_GAP, 16 + stackHeight(chains.y)), w - 4)
    const group = add('g', { class: 'edge' })
    if (chains.x) {
      drawEdge(chains.x, 'x', value => toScreen(value, minY)[0], value => toScreen(minX, value)[1], (along, y) => ({ x: along, y }), rowY, group)
    }
    if (chains.y) {
      drawEdge(chains.y, 'y', value => toScreen(minX, value)[1], value => toScreen(value, minY)[0], (along, x) => ({ x, y: along }), rowX, group)
    }
  }

  /**
   * position: Stelle entlang der Kette → Bildschirm, crossing: Stelle quer dazu → Bildschirm, at(entlang, quer) → Punkt.
   * base: innerste Reihe; die weiteren liegen vom Haus weg.
   */
  function drawEdge(chain, name, position, crossing, at, base, group) {
    const [ux, uy] = name === 'x' ? [1, 0] : [0, 1]
    const rows = [...chain.rows, [chain.overall]]
    const hits = []
    let active = null
    rows.forEach((segments, row) => {
      const across = base - row * ROW
      let lastNarrow = -Infinity
      segments.forEach((segment, i) => {
        const key = `${name}${row}-${i}`
        const from = position(segment.a), to = position(segment.b), middle = (from + to) / 2, room = to - from
        const text = formatLength(segment.b - segment.a)
        lineAt(at(from, across), at(to, across), 'dim', group)
        tick(at(from, across), ux, uy, 'tick', group)
        if (segments[i + 1]?.a !== segment.b) tick(at(to, across), ux, uy, 'tick', group)
        if (key === edgeKey) active = { segment, from, to, middle, across, text }
        if (key === edgeKey) // steht gleich hervorgehoben auf der Linie
          lastNarrow = middle
        else if (room >= textWidth(text) + 6) {
          const p = at(middle, across - 4)
          add('text', { transform: `translate(${p.x} ${p.y}) rotate(${name === 'x' ? 0 : -90})` }, group).textContent = text
        } else if (!row && middle - lastNarrow >= 11) {
          // Schmale Maße (Wanddicken) quer zur Kette zum Haus hin, dafür ist nur an der innersten Reihe Platz; sonst beim Überfahren
          lastNarrow = middle
          const p = at(middle, across + 7)
          add('text', { x: 0, y: 3.5, class: name === 'x' ? 'narrow end' : 'narrow start',
            transform: `translate(${p.x} ${p.y}) rotate(${name === 'x' ? -90 : 0})` }, group).textContent = text
        }
        hits.push({ key, middle, across, room, row })
      })
    })
    // Flächen zum Überfahren, schmale zuletzt und mindestens 9 px breit, damit man sie trifft
    for (const { key, middle, across, room, row } of hits.sort((p, q) => q.room - p.room)) {
      const p = at(middle, across), size = Math.max(room, 9)
      const [from, to] = row ? [-15, 5] : [-15, EDGE_GAP - 6]
      add('rect', { class: 'dim-hit', 'data-chain': key,
        ...(name === 'x' ? { x: p.x - size / 2, y: p.y + from, width: size, height: to - from } : { x: p.x + from, y: p.y - size / 2, width: to - from, height: size }) }, group)
    }
    if (!active) return
    // Überfahrenes Maß: die Wände und die Stellen im Haus hervorheben, an denen es gilt, dazu Hilfslinien bis dorthin
    const front = add('g', { class: 'edge-active' })
    const { segment, from, to, middle, across, text } = active
    drawWalls(segment.walls, front)
    const { bounds } = chainsFor(view.level())
    const spans = segment.spans.length ? segment.spans : [name === 'x' ? [bounds.minY, bounds.maxY] : [bounds.minX, bounds.maxX]]
    const places = spans.map(span => crossing((span[0] + span[1]) / 2))
    const end = segment.spans.length && !segment.thickness ? places.at(-1) : crossing(spans.at(-1)[1])
    for (const along of [from, to]) lineAt(at(along, across), at(along, end), 'guide', front)
    if (segment.spans.length && !segment.thickness) {
      for (const place of places) {
        lineAt(at(from, place), at(to, place), 'strong', front)
        for (const along of [from, to]) tick(at(along, place), ux, uy, 'strong', front)
      }
    }
    lineAt(at(from, across), at(to, across), 'strong', front)
    const p = at(middle, across)
    chip(p.x, p.y, name === 'x' ? 0 : -90, text, 'active', front)
  }

  const drawShape = (points, cls, parent) =>
    add('polygon', { points: points.map(([x, y]) => toScreen(x, y).join(',')).join(' '), class: cls }, parent)

  function drawWalls(walls, parent) {
    for (const wall of walls) drawShape(wallCorners(wall), 'wall-highlight', parent)
  }

  // --- Messen ---

  function drawMeasure(target) {
    const levelWalls = onLevel(plan.walls)
    if (!levelWalls.includes(target.wall)) return null
    // Teppiche und was über dem Schnitt hängt (Lampen), unterbricht keine Wand
    const pieces = state.showFurniture ? onLevel(plan.pieces).filter(p => p.elevation + p.height > 3 && p.elevation < 150) : []
    const dims = faceDimensions(target.wall, target.side, target.t, levelWalls, onLevel(plan.doors), pieces)
    if (!dims) return null
    const { face, rows, start, end } = measured = dims
    const point = (t, offset) => {
      const [x, y] = toScreen(face.x + face.ux * t, face.y + face.uy * t)
      // Abstand in Pixeln senkrecht zur Wandseite, in den Raum hinein
      const [nx, ny] = toScreen(face.x + face.ux * t + face.nx, face.y + face.uy * t + face.ny)
      const nl = Math.hypot(nx - x, ny - y) || 1
      return { x: x + (nx - x) / nl * offset, y: y + (ny - y) / nl * offset }
    }
    // Ragt die äußerste Kette aus dem Fenster (Außenseite am Rand), auf die andere Seite der Wandlinie legen
    const { clientWidth: w, clientHeight: h } = view.element
    const inView = p => p.x > 10 && p.x < w - 10 && p.y > 10 && p.y < h - 10
    const outermost = 18 + (rows.length - 1) * 20
    const sign = !inView(point((start + end) / 2, outermost)) && inView(point((start + end) / 2, -outermost)) ? -1 : 1
    const offset = row => sign * (18 + row * 20)

    // Der Abschnitt am Mauszeiger ist hervorgehoben, auch wenn die Maße festgehalten sind
    const t = pointer ? (pointer[0] - face.x) * face.ux + (pointer[1] - face.y) * face.uy : target.t
    const cursor = t >= start && t <= end ? t : Math.min(Math.max(target.t, start), end)
    const current = rows.map(row => row.find(segment => cursor >= segment.from && cursor <= segment.to)).filter(Boolean)
    const focus = current[0]

    const group = add('g', { class: 'measure' })
    for (const shape of focus?.shapes ?? []) drawShape(shape, 'object', group)
    lineAt(point(start, 0), point(end, 0), 'face', group)
    if (focus) lineAt(point(focus.from, 0), point(focus.to, 0), 'face strong', group)

    const p0 = point(start, 0), p1 = point(end, 0)
    const length = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1
    const ux = (p1.x - p0.x) / length, uy = (p1.y - p0.y) / length
    const angle = Math.atan2(uy, ux) * 180 / Math.PI
    const scale = length / (end - start)
    // Hilfslinien von der Wand bis zur äußersten Kette, die dort endet
    const reach = new Map()
    rows.forEach((row, i) => row.forEach(segment => { reach.set(segment.from, i); reach.set(segment.to, i) }))
    for (const [at, row] of reach) lineAt(point(at, 0), point(at, offset(row)), 'extension', group)
    // Erst alle Linien, dann die Schilder, die hervorgehobenen zuletzt
    const chips = []
    rows.forEach((row, i) => {
      let lastNarrow = -Infinity
      for (const segment of row) {
        const active = current.includes(segment)
        const a = point(segment.from, offset(i)), b = point(segment.to, offset(i))
        lineAt(a, b, 'halo', group)
        lineAt(a, b, active ? 'dim strong' : 'dim', group)
        for (const p of [a, b]) tick(p, ux, uy, 'tick', group)
        const text = formatLength(segment.to - segment.from)
        const middle = (segment.from + segment.to) / 2
        const fits = (segment.to - segment.from) * scale >= textWidth(text) + 14
        if (active || fits) chips.push({ active, ...point(middle, offset(i)), angle, text })
        else if (i === 0 && (middle - lastNarrow) * scale >= 17) {
          // Schmal: quer auf der Wand statt auf der Linie
          lastNarrow = middle
          chips.push({ ...point(middle, sign * (8 - chipWidth(text) / 2)), angle: angle + 90, text })
        }
      }
    })
    for (const c of chips.sort((p, q) => (p.active ? 1 : 0) - (q.active ? 1 : 0))) chip(c.x, c.y, c.angle, c.text, c.active ? 'active' : '', group)
    return current
  }

  function draw() {
    view.element.classList.toggle('measuring', measuring && view.active())
    if (!view.active()) return
    if (showChains) drawEdgeChains()
    if (!measuring) return
    // Zeile unten: was die blauen Maße bedeuten, sonst was zu tun ist
    const target = pinned || hover
    const current = target ? drawMeasure(target) : null
    drawing.showInfo((current ?? []).map(segment => [`${formatLength(segment.to - segment.from)} cm`, segment.label]),
      !current ? 'Point at a side of a wall' : pinned ? 'Esc to release' : 'Click to keep')
  }

  return {
    draw,
    /** Platz am Rand für die Maßketten in Pixeln (links/oben), damit „Fit“ den Plan daneben setzt. */
    margin() {
      if (!showChains) return null
      // Für alle Ebenen gleich, weil der Zoom beim Wechseln bleibt
      const highest = name => Math.max(0, ...[...new Set(plan.walls.map(wall => wall.level))].map(level => stackHeight(chainsFor(level)[name])))
      return { left: 54 + highest('y'), top: 94 + highest('x') }
    },
    setMeasuring(on) { measuring = on; hover = pinned = null; view.render() },
    setChains(on) { showChains = on; edgeKey = null; view.render() },
  }
}
