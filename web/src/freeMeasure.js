// Freies Messen im Plan, für alle Formate: Klick auf den ersten Punkt, das Maß folgt der Maus, der zweite Klick hält es fest.
// Festgehaltene Maße bleiben, bis man sie anklickt und löscht (× oder Entf). Punkte rasten ein, siehe snap.js.
import { snapPoint, sectionEdges } from './snap.js'
import { wallCorners, pieceCorners, formatLength } from './measure.js'
import { state } from './context.js'

const SNAP = 10 // Fangweite in Pixeln
const STORAGE = 'homesphere-measures'

/** model: Modell des Formats (plan, unit, levels, cutHeight), drawing: planDrawing(view), view wie dort. */
export function setupFreeMeasure(model, drawing, view) {
  const { svg, add, lineAt, toScreen, chip, chipWidth, readable } = drawing
  const unit = model.unit ?? 'cm'
  const text = length => formatLength(length, unit === 'cm' || unit === 'mm' || unit === 'in' ? 1 : 2)
  const withUnit = length => `${text(length)}${unit && ' ' + unit}`

  let on = false
  let start = null // erster Punkt [x, y]
  let cursor = null // eingerasteter Punkt unter der Maus {x, y, kind}
  let pointer = null // letztes Mausereignis, damit Umschalt auch ohne Mausbewegung wirkt
  let hovered = null, selected = null // festgehaltene Maße
  let items = restore() // [{a: [x, y], b: [x, y], level: Nummer}]

  // --- Festgehaltene Maße überstehen das Neuladen der Seite (Datei neu gespeichert) ---

  function restore() {
    try {
      return JSON.parse(sessionStorage.getItem(STORAGE) || '[]').filter(item => item.level < model.levels.length)
    } catch {
      return []
    }
  }
  function store() {
    try {
      sessionStorage.setItem(STORAGE, JSON.stringify(items))
    } catch { /* ohne Speicher gelten die Maße bis zum Neuladen */ }
  }

  const levelIndex = () => model.levels.indexOf(view.level())
  const shown = () => items.filter(item => item.level === levelIndex())

  // --- Kanten zum Einrasten ---

  const outline = points => points.map(([x, y], i) => [x, y, ...points[(i + 1) % points.length]])
  function planEdges() {
    const here = list => list.filter(item => item.level === view.level())
    const { walls, doors, pieces } = model.plan
    return [
      ...here(walls).flatMap(wall => outline(wallCorners(wall))),
      ...[...here(doors), ...(state.showFurniture ? here(pieces).filter(p => p.elevation < 150) : [])].flatMap(piece => outline(pieceCorners(piece))),
    ]
  }
  /** Linien (DXF) und auf Schnitthöhe geschnittene Netze (IFC) der sichtbaren Teile nahe am Punkt. */
  function drawnEdges(x, y, tolerance) {
    const found = []
    const collect = (numbers, step, second) => {
      for (let i = 0; i + step <= numbers.length; i += step) {
        const x1 = numbers[i], y1 = numbers[i + second], x2 = numbers[i + step / 2], y2 = numbers[i + step / 2 + second]
        if (Math.max(x1, x2) < x - tolerance || Math.min(x1, x2) > x + tolerance) continue
        if (Math.max(y1, y2) < y - tolerance || Math.min(y1, y2) > y + tolerance) continue
        found.push([x1, y1, x2, y2])
      }
    }
    const height = model.cutHeight?.(view.level())
    view.level().group.traverseVisible(object => {
      const position = object.geometry?.attributes.position?.array
      if (!position) return
      if (object.isLineSegments) collect(position, 6, 2)
      else if (object.isMesh && height != null) {
        // Einmal je Netz schneiden und merken
        object.userData.section ??= Float32Array.from(sectionEdges(
          // IFC-Netze liegen in Metern in einer skalierten Gruppe
          object.geometry.attributes.position.clone().applyMatrix4(object.matrixWorld).array, object.geometry.index?.array, height))
        collect(object.userData.section, 4, 1)
      }
    })
    return found
  }
  /** In einer Wand liegen nur verdeckte Kanten (Stoß zweier Wände), dort nicht einrasten. */
  function insideWall(x, y) {
    return (model.plan?.walls ?? []).some(wall => {
      if (wall.level !== view.level()) return false
      const corners = wallCorners(wall)
      return corners.length > 0 && corners.every(([x1, y1], i) => {
        const [x2, y2] = corners[(i + 1) % 4]
        return ((x2 - x1) * (y - y1) - (y2 - y1) * (x - x1)) / Math.hypot(x2 - x1, y2 - y1) * turn(corners) > 0.5
      })
    })
  }
  const turn = ([[ax, ay], [bx, by], [cx, cy]]) => Math.sign((bx - ax) * (cy - by) - (by - ay) * (cx - bx))

  function snapped(event) {
    let [x, y] = drawing.toPlan(event)
    const straight = event.shiftKey && !!start
    // Mit Umschalt zählt der Fußpunkt auf der Waagrechten/Senkrechten, auch wenn die Maus weit daneben steht
    if (straight) Math.abs(x - start[0]) >= Math.abs(y - start[1]) ? y = start[1] : x = start[0]
    const tolerance = SNAP / drawing.pixelsPerUnit()
    const edges = model.plan ? planEdges() : drawnEdges(x, y, tolerance)
    return snapPoint(x, y, edges, tolerance, { start, straight, hidden: insideWall })
  }

  // --- Bedienung ---

  /** Zweiter Punkt noch auf dem ersten (Doppelklick, gerade erst angefangen). */
  const tooShort = ({ x, y }) => Math.hypot(x - start[0], y - start[1]) * drawing.pixelsPerUnit() < 3

  const at = event => {
    const rect = view.element.getBoundingClientRect()
    return [event.clientX - rect.left, event.clientY - rect.top]
  }
  /** Festgehaltenes Maß unter der Maus: Schild oder Linie, beim Messen nicht nahe den Enden (dort beginnt oft das nächste). */
  function itemAt(event) {
    const [x, y] = at(event)
    return shown().findLast(item => {
      const { a, b, label } = layout(item.a, item.b)
      const angle = readable(label.angle) * Math.PI / 180, dx = x - label.x, dy = y - label.y
      const u = dx * Math.cos(angle) + dy * Math.sin(angle), v = dy * Math.cos(angle) - dx * Math.sin(angle)
      if (Math.abs(u) <= label.width / 2 + 2 && Math.abs(v) <= 10) return true
      const length = Math.hypot(b.x - a.x, b.y - a.y)
      const along = ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / length
      const across = Math.abs((x - a.x) * (b.y - a.y) - (y - a.y) * (b.x - a.x)) / length
      const margin = on ? SNAP + 2 : 0
      return across <= 5 && along >= margin && along <= length - margin
    }) ?? null
  }

  view.element.addEventListener('pointermove', event => {
    if (!view.active() || !on && !items.length) return
    pointer = event
    const before = hovered
    hovered = start ? null : itemAt(event)
    cursor = on && !hovered ? snapped(event) : null
    if (on || hovered !== before) view.render()
  })
  view.element.addEventListener('pointerleave', () => {
    if (!cursor && !hovered) return
    cursor = hovered = pointer = null
    view.render()
  })
  drawing.onClick(event => {
    if (!view.active()) return
    const item = start ? null : itemAt(event)
    if (item || !on) {
      if (item === selected && !item) return
      selected = item === selected ? null : item
      cursor = null
    } else {
      selected = null
      cursor = snapped(event)
      if (!start) start = [cursor.x, cursor.y]
      else if (!tooShort(cursor)) {
        items.push({ a: start, b: [cursor.x, cursor.y], level: levelIndex() })
        store()
        start = null
      }
    }
    view.render()
  })
  const remove = item => {
    items = items.filter(other => other !== item)
    selected = hovered = null
    store()
    view.render()
  }
  svg.addEventListener('click', event => { if (event.target.closest?.('.remove') && selected) remove(selected) })
  window.addEventListener('keydown', event => {
    if (!view.active()) return
    if ((event.key === 'Delete' || event.key === 'Backspace') && selected) {
      remove(selected)
      event.preventDefault()
    } else if (event.key === 'Escape' && (start || selected)) {
      if (start) start = null
      else selected = null
      view.render()
    } else if (event.key === 'Shift') shift(true)
  })
  window.addEventListener('keyup', event => { if (event.key === 'Shift') shift(false) })
  function shift(pressed) {
    if (!on || !start || !pointer) return
    cursor = snapped({ clientX: pointer.clientX, clientY: pointer.clientY, shiftKey: pressed })
    view.render()
  }

  // --- Zeichnen ---

  /** Lage auf dem Bildschirm; passt das Schild nicht auf die Linie, steht es daneben. */
  function layout(from, to) {
    const [ax, ay] = toScreen(...from), [bx, by] = toScreen(...to)
    const length = Math.hypot(bx - ax, by - ay) || 1
    const ux = (bx - ax) / length, uy = (by - ay) / length
    const value = text(Math.hypot(to[0] - from[0], to[1] - from[1]))
    const width = chipWidth(value)
    const aside = length < width + 14 ? 15 : 0
    return { a: { x: ax, y: ay }, b: { x: bx, y: by }, ux, uy,
      label: { x: (ax + bx) / 2 + uy * aside, y: (ay + by) / 2 - ux * aside, angle: Math.atan2(uy, ux) * 180 / Math.PI, width, value } }
  }

  function drawItem(from, to, cls) {
    const { a, b, ux, uy, label } = layout(from, to)
    const group = add('g', { class: `free ${cls}` })
    lineAt(a, b, 'halo', group)
    lineAt(a, b, 'dim', group)
    // Endstriche quer zur Linie
    for (const p of [a, b]) lineAt({ x: p.x - uy * 5, y: p.y + ux * 5 }, { x: p.x + uy * 5, y: p.y - ux * 5 }, 'dim', group)
    const sign = chip(label.x, label.y, label.angle, label.value, cls ? 'active' : '', group)
    if (cls !== 'selected') return
    const button = add('g', { class: 'remove', transform: `translate(${label.width / 2 + 11} 0)` }, sign)
    add('circle', { r: 8 }, button)
    add('path', { d: 'M-2.8 -2.8 2.8 2.8 M2.8 -2.8 -2.8 2.8' }, button)
  }

  function draw() {
    view.element.classList.toggle('free-measuring', on && view.active() && !hovered)
    view.element.classList.toggle('over-measure', !!hovered && view.active())
    svg.classList.toggle('free-measuring', on)
    if (!view.active()) return
    for (const item of shown()) if (item !== selected) drawItem(item.a, item.b, item === hovered ? 'hovered' : '')
    if (selected && shown().includes(selected)) drawItem(selected.a, selected.b, 'selected')
    const moved = start && cursor && !tooShort(cursor)
    if (moved) drawItem(start, [cursor.x, cursor.y], 'live')
    if (cursor) {
      const [x, y] = toScreen(cursor.x, cursor.y)
      const marker = add('g', { class: `snap ${cursor.kind}` })
      if (cursor.kind === 'corner') add('rect', { x: x - 4.5, y: y - 4.5, width: 9, height: 9 }, marker)
      else add('circle', { cx: x, cy: y, r: cursor.kind === 'edge' ? 4.5 : 2 }, marker)
    }
    if (selected && shown().includes(selected)) drawing.showInfo([describe(selected.a, selected.b)], 'Delete or × to remove')
    else if (on && start) {
      drawing.showInfo(moved ? [describe(start, [cursor.x, cursor.y])] : [], 'Click the second point · Shift: straight · Esc: cancel')
    } else if (on) drawing.showInfo([], hovered ? 'Click to select' : 'Click the first point')
  }
  /** Schräge Maße zusätzlich in Breite und Tiefe. */
  function describe(a, b) {
    const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1])
    const slanted = Math.min(dx, dy) > Math.max(dx, dy) * 0.005
    return [withUnit(Math.hypot(dx, dy)), slanted ? `(${text(dx)} × ${text(dy)})` : '']
  }

  return {
    draw,
    setMeasuring(value) {
      on = value
      start = cursor = selected = hovered = null
      view.render()
    },
    /** Nach einem Ebenenwechsel gehört der angefangene Punkt nicht mehr dazu. */
    reset() { start = cursor = selected = hovered = null },
  }
}
