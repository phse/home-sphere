// DXF: 2D-Zeichnungen (Grundrisse) aus CAD-Programmen, gelesen mit dxf-parser. Linien, Polylinien (mit Bögen),
// Kreise, Bögen, Ellipsen, Splines, Flächen und Blöcke (auch verschachtelt) werden zu Linien je Layer und Farbe,
// Texte zu Beschriftungen im Plan, die mit dem Zoom wachsen. DXF-x/y wird zu three.js x/-z (Norden oben).
import * as THREE from 'three'
import DxfParser from 'dxf-parser'
import { FOREGROUND, foregroundColor } from './context.js'

const MAX_DEPTH = 8 // verschachtelte Blöcke
const ARC_SEGMENTS = 48 // je Vollkreis

export async function loadDxf(fail, settings) {
  const response = await fetch('model/__file')
  if (!response.ok) {
    fail('The file could not be read.')
    return null
  }
  const buffer = await response.arrayBuffer()
  // Alte DXF-Dateien sind meist Windows-1252, neue UTF-8
  let text = new TextDecoder('utf-8').decode(buffer)
  if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(buffer)
  if (/^\s*AutoCAD Binary DXF/.test(text.slice(0, 40))) {
    fail('Binary DXF files are not supported. Save the drawing as ASCII DXF.')
    return null
  }
  let dxf
  try {
    dxf = new DxfParser().parseSync(text)
  } catch (error) {
    fail('This DXF file could not be read: ' + (error.message || error))
    return null
  }
  if (!dxf || !dxf.entities) {
    fail('This DXF file contains no drawing in model space (perhaps only block definitions).')
    return null
  }
  return buildDrawing(dxf, settings)
}

/** Einheit der Zeichnung ($INSUNITS); fehlt sie, zeigt das Messen nur die Zahl. */
const UNITS = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm' }

export function buildDrawing(dxf, settings = {}) {
  // Farbe 7 (weiß/schwarz) folgt dem Theme; die Linien werden beim Theme-Wechsel umgefärbt
  const foreground = FOREGROUND
  const layerTable = dxf.tables?.layer?.layers || {}
  const level = { name: 'Drawing', elevation: 0, height: 0, viewable: true, group: new THREE.Group() }
  const root = new THREE.Group()
  root.add(level.group)

  // Layer: Linien je Farbe sammeln (ein LineSegments je Layer und Farbe), Texte als Beschriftungen
  const layers = new Map()
  const layerOf = name => {
    name = name || '0'
    if (!layers.has(name)) {
      const table = layerTable[name] || {}
      layers.set(name, {
        name, visible: table.visible !== false && !table.frozen, objects: [], count: 0,
        color: table.color !== undefined ? css(table.color, foreground) : foreground,
        segments: new Map(), // Farbe → Zahlen (x1, y1, z1, x2, y2, z2 …)
      })
    }
    return layers.get(name)
  }
  const rooms = []

  // Farbe einer Entität: eigene, sonst die des Blocks (BYBLOCK = 0), sonst die des Layers (BYLAYER = 256)
  const colorOf = (entity, layer, blockColor) => {
    if (entity.colorIndex === 0 && blockColor) return blockColor
    if (entity.color !== undefined && entity.colorIndex !== 256) return css(entity.color, foreground)
    return layer.color
  }

  const draw = (entities, matrix, inheritedLayer, blockColor, depth) => {
    for (const entity of entities || []) {
      if (entity.visible === false || entity.inPaperSpace) continue
      // Teile eines Blocks auf Layer 0 erben den Layer des Blocks
      const layer = layerOf(entity.layer === '0' && inheritedLayer ? inheritedLayer : entity.layer)
      const color = colorOf(entity, layer, blockColor)
      const line = points => addPolyline(layer, color, points.map(p => apply(matrix, p)))
      switch (entity.type) {
        case 'LINE':
          line(entity.vertices)
          break
        case 'LWPOLYLINE':
        case 'POLYLINE':
          if (entity.isPolyfaceMesh || entity.is3dPolygonMesh) { faces(entity, layer, color, matrix); break }
          line(polyline(entity.vertices, entity.shape, entity.elevation))
          break
        case 'CIRCLE':
          line(arc(entity.center, entity.radius, 0, Math.PI * 2))
          break
        case 'ARC':
          line(arc(entity.center, entity.radius, entity.startAngle, entity.endAngle))
          break
        case 'ELLIPSE':
          line(ellipse(entity))
          break
        case 'SPLINE':
          line(spline(entity))
          break
        case '3DFACE':
        case 'SOLID': {
          const corners = (entity.vertices || entity.points || []).filter(Boolean)
          // SOLID: 3. und 4. Punkt sind vertauscht (Zickzack)
          if (entity.type === 'SOLID' && corners.length === 4) [corners[2], corners[3]] = [corners[3], corners[2]]
          line([...corners, corners[0]])
          break
        }
        case 'POINT':
          break
        case 'TEXT':
        case 'MTEXT':
        case 'ATTDEF': {
          if (entity.type === 'ATTDEF') break
          const position = entity.type === 'TEXT' ? (entity.halign || entity.valign) && entity.endPoint ? entity.endPoint : entity.startPoint : entity.position
          const content = entity.type === 'MTEXT' ? mtext(entity.text) : entity.text
          if (!position || !content) break
          const height = (entity.type === 'TEXT' ? entity.textHeight : entity.height) || 1
          const scale = matrixScale(matrix)
          const p = apply(matrix, position)
          rooms.push({
            name: content, level, layer, color: color === FOREGROUND ? null : color,
            position: new THREE.Vector3(p.x, p.z, -p.y),
            textHeight: height * scale.y,
            rotation: THREE.MathUtils.degToRad(entity.rotation || 0) + scale.angle,
            anchor: anchorOf(entity),
          })
          layer.count++
          break
        }
        case 'INSERT':
        case 'DIMENSION': {
          const block = dxf.blocks?.[entity.type === 'INSERT' ? entity.name : entity.block]
          if (!block || depth >= MAX_DEPTH) break
          const base = block.position || { x: 0, y: 0, z: 0 }
          const columns = Math.max(entity.columnCount || 1, 1), rows = Math.max(entity.rowCount || 1, 1)
          for (let c = 0; c < columns; c++) {
            for (let r = 0; r < rows; r++) {
              const local = new THREE.Matrix4()
              if (entity.type === 'INSERT') {
                const position = entity.position || { x: 0, y: 0, z: 0 }
                const angle = THREE.MathUtils.degToRad(entity.rotation || 0)
                local.makeTranslation(position.x, position.y, position.z || 0)
                  .multiply(new THREE.Matrix4().makeRotationZ(angle))
                  .multiply(new THREE.Matrix4().makeTranslation(c * (entity.columnSpacing || 0), r * (entity.rowSpacing || 0), 0))
                  .multiply(new THREE.Matrix4().makeScale(entity.xScale ?? 1, entity.yScale ?? 1, entity.zScale ?? 1))
                  .multiply(new THREE.Matrix4().makeTranslation(-base.x, -base.y, -(base.z || 0)))
              }
              draw(block.entities, matrix.clone().multiply(local), entity.layer === '0' ? inheritedLayer : entity.layer, color, depth + 1)
            }
          }
          layer.count++
          continue
        }
        default:
          continue
      }
      if (entity.type !== 'TEXT' && entity.type !== 'MTEXT') layer.count++
    }
  }

  const addPolyline = (layer, color, points) => {
    if (!layer.segments.has(color)) layer.segments.set(color, [])
    const out = layer.segments.get(color)
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i]
      if (!Number.isFinite(a.x + a.y + b.x + b.y)) continue
      // DXF (x, y, z) → three.js (x, z, -y)
      out.push(a.x, a.z || 0, -a.y, b.x, b.z || 0, -b.y)
    }
  }

  const faces = (entity, layer, color, matrix) => {
    const vertices = entity.vertices.filter(v => !v.faceA)
    for (const face of entity.vertices.filter(v => v.faceA)) {
      const corners = [face.faceA, face.faceB, face.faceC, face.faceD].filter(i => i).map(i => vertices[Math.abs(i) - 1]).filter(Boolean)
      if (corners.length >= 3) addPolyline(layer, color, [...corners, corners[0]].map(p => apply(matrix, p)))
    }
  }

  draw(dxf.entities, new THREE.Matrix4(), null, null, 0)

  for (const layer of layers.values()) {
    for (const [color, numbers] of layer.segments) {
      if (!numbers.length) continue
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(numbers, 3))
      const material = new THREE.LineBasicMaterial({ color: color === FOREGROUND ? foregroundColor() : color })
      material.userData.foreground = color === FOREGROUND
      const lines = new THREE.LineSegments(geometry, material)
      level.group.add(lines)
      layer.objects.push(lines)
    }
    delete layer.segments
  }
  const layerList = [...layers.values()].filter(layer => layer.count > 0).sort((a, b) => a.name.localeCompare(b.name))
  // Eine flache Zeichnung hat keine sinnvolle 3D-Ansicht
  const bounds = new THREE.Box3().setFromObject(root)
  const flat = bounds.isEmpty() || bounds.max.y - bounds.min.y < 1e-6
  return { root, levels: [level], rooms, layers: layerList, layersTitle: 'Layers', planFirst: true, planOnly: flat, cutHeight: null,
    unit: UNITS[dxf.header?.$INSUNITS] ?? '' }
}

/** Bezugspunkt des Texts in % der Textbox (x von links, y von oben). */
export function anchorOf(entity) {
  if (entity.type === 'MTEXT') {
    const point = (entity.attachmentPoint || 1) - 1 // 1 = oben links … 9 = unten rechts
    return [[0, 50, 100][point % 3], [0, 50, 100][Math.floor(point / 3)]]
  }
  // TEXT: halign 0 links, 1 Mitte, 2 rechts, 4 Mitte (auch senkrecht); valign 0 Grundlinie, 1 unten, 2 Mitte, 3 oben
  const x = { 1: 50, 2: 100, 4: 50 }[entity.halign] ?? 0
  const y = entity.halign === 4 ? 50 : { 2: 50, 3: 0 }[entity.valign] ?? 100
  return [x, y]
}

/** AutoCAD-Farbe (24 Bit) als CSS; Weiß/Schwarz (Farbe 7) folgt dem Hintergrund. */
function css(value, foreground) {
  if (value === 0xffffff || value === 0) return foreground
  return '#' + value.toString(16).padStart(6, '0')
}

function apply(matrix, p) {
  const v = new THREE.Vector3(p.x || 0, p.y || 0, p.z || 0).applyMatrix4(matrix)
  return { x: v.x, y: v.y, z: v.z }
}

/** Maßstab und Drehung einer Blocktransformation (für Texthöhe und -richtung). */
function matrixScale(matrix) {
  const e = matrix.elements
  return { y: Math.hypot(e[4], e[5]) || 1, angle: Math.atan2(e[1], e[0]) }
}

/** Polylinie mit Bögen (bulge = tan(Winkel/4)) als Punktfolge. */
export function polyline(vertices, closed, elevation = 0) {
  const points = []
  const list = closed ? [...vertices, vertices[0]] : vertices
  for (let i = 0; i < list.length; i++) {
    const v = list[i]
    const z = v.z ?? elevation ?? 0
    points.push({ x: v.x, y: v.y, z })
    const next = list[i + 1]
    if (!next || !v.bulge) continue
    const angle = 4 * Math.atan(v.bulge)
    const chord = Math.hypot(next.x - v.x, next.y - v.y)
    if (chord === 0) continue
    const radius = chord / (2 * Math.sin(angle / 2))
    const mx = (v.x + next.x) / 2, my = (v.y + next.y) / 2
    const h = radius * Math.cos(angle / 2)
    const nx = -(next.y - v.y) / chord, ny = (next.x - v.x) / chord
    const cx = mx + nx * h, cy = my + ny * h
    const start = Math.atan2(v.y - cy, v.x - cx)
    const steps = Math.max(2, Math.ceil(Math.abs(angle) / (2 * Math.PI) * ARC_SEGMENTS))
    for (let s = 1; s < steps; s++) {
      const a = start + angle * s / steps
      points.push({ x: cx + Math.abs(radius) * Math.cos(a), y: cy + Math.abs(radius) * Math.sin(a), z })
    }
  }
  return points
}

/** Bogen gegen den Uhrzeigersinn von start nach end (Bogenmaß). */
export function arc(center, radius, start, end) {
  let sweep = end - start
  while (sweep <= 0) sweep += Math.PI * 2
  const steps = Math.max(2, Math.ceil(sweep / (2 * Math.PI) * ARC_SEGMENTS))
  const points = []
  for (let s = 0; s <= steps; s++) {
    const a = start + sweep * s / steps
    points.push({ x: center.x + radius * Math.cos(a), y: center.y + radius * Math.sin(a), z: center.z || 0 })
  }
  return points
}

function ellipse(entity) {
  const { center, majorAxisEndPoint: major, axisRatio = 1 } = entity
  const a = Math.hypot(major.x, major.y), rotation = Math.atan2(major.y, major.x)
  let start = entity.startAngle ?? 0, end = entity.endAngle ?? Math.PI * 2
  let sweep = end - start
  while (sweep <= 0) sweep += Math.PI * 2
  const steps = Math.max(8, Math.ceil(sweep / (2 * Math.PI) * ARC_SEGMENTS))
  const points = []
  for (let s = 0; s <= steps; s++) {
    const t = start + sweep * s / steps
    const x = a * Math.cos(t), y = a * axisRatio * Math.sin(t)
    points.push({ x: center.x + x * Math.cos(rotation) - y * Math.sin(rotation), y: center.y + x * Math.sin(rotation) + y * Math.cos(rotation), z: center.z || 0 })
  }
  return points
}

/** Spline: durch die Stützpunkte, sonst B-Spline über die Kontrollpunkte (gleichmäßig, Grad aus der Datei). */
function spline(entity) {
  if (entity.fitPoints?.length >= 2) return new THREE.CatmullRomCurve3(entity.fitPoints.map(p => new THREE.Vector3(p.x, p.y, p.z || 0))).getPoints(entity.fitPoints.length * 8)
  const control = entity.controlPoints || []
  if (control.length < 2) return control
  const degree = Math.min(entity.degreeOfSplineCurve || 3, control.length - 1)
  const knots = entity.knotValues?.length === control.length + degree + 1
    ? entity.knotValues
    : [...Array(degree + 1).fill(0), ...Array.from({ length: control.length - degree - 1 }, (_, i) => i + 1), ...Array(degree + 1).fill(control.length - degree)]
  const points = []
  const t0 = knots[degree], t1 = knots[control.length]
  const steps = control.length * 8
  for (let s = 0; s <= steps; s++) points.push(deBoor(degree, control, knots, t0 + (t1 - t0) * s / steps))
  return points
}

function deBoor(degree, control, knots, t) {
  let k = degree
  while (k < control.length - 1 && t >= knots[k + 1]) k++
  const d = []
  for (let j = 0; j <= degree; j++) {
    const p = control[k - degree + j]
    d.push({ x: p.x, y: p.y, z: p.z || 0 })
  }
  for (let r = 1; r <= degree; r++) {
    for (let j = degree; j >= r; j--) {
      const i = k - degree + j
      const denominator = knots[i + degree - r + 1] - knots[i]
      const alpha = denominator === 0 ? 0 : (t - knots[i]) / denominator
      d[j] = { x: (1 - alpha) * d[j - 1].x + alpha * d[j].x, y: (1 - alpha) * d[j - 1].y + alpha * d[j].y, z: (1 - alpha) * d[j - 1].z + alpha * d[j].z }
    }
  }
  return d[degree]
}

/** MTEXT-Formatierung entfernen: \P = Zeilenumbruch, {\f…;}, \H…; usw. */
export function mtext(text) {
  return text
    .replace(/\\P/g, '\n')
    .replace(/\\[ACcFfHhQqTtWw][^;]*;/g, '')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/\\S([^;]*?)[\^/#]([^;]*?);/g, '$1/$2')
    .replace(/\\~/g, ' ')
    .replace(/[{}]/g, '')
    .replace(/\\\\/g, '\\')
}
