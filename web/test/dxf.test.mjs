// Prüft die DXF-Rechnung ohne Browser: node --test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { anchorOf, arc, buildDrawing, mtext, polyline } from '../src/dxf.js'

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`)

test('a polyline bulge of tan(90°/4) becomes a quarter circle', () => {
  const points = polyline([{ x: 0, y: 0, bulge: Math.tan(Math.PI / 8) }, { x: 10, y: 10 }], false)
  const last = points.at(-1)
  close(last.x, 10); close(last.y, 10)
  // Alle Zwischenpunkte liegen auf dem Kreis um (10, 0) bzw. (0, 10) mit Radius 10
  const center = [[10, 0], [0, 10]].find(([cx, cy]) => points.every(p => Math.abs(Math.hypot(p.x - cx, p.y - cy) - 10) < 1e-6))
  assert.ok(center, 'points lie on a circle of radius 10')
  assert.ok(points.length > 4)
})

test('a closed polyline returns to its first point', () => {
  const points = polyline([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }], true)
  assert.deepEqual(points.at(-1), { x: 0, y: 0, z: 0 })
})

test('arcs run counterclockwise, also across 0°', () => {
  const points = arc({ x: 0, y: 0 }, 1, Math.PI * 1.5, 0)
  close(points[0].y, -1); close(points.at(-1).x, 1)
  assert.ok(points.every(p => p.x >= -1e-9), 'quarter from 270° to 360° stays right of the center')
})

test('MTEXT formatting is removed', () => {
  assert.equal(mtext('Ground floor\\P{\\H0.7x;scale 1:50}'), 'Ground floor\nscale 1:50')
  assert.equal(mtext('{\\fArial|b1;Bold} text\\~here'), 'Bold text here')
})

test('text anchors follow the attachment point and alignment', () => {
  assert.deepEqual(anchorOf({ type: 'MTEXT', attachmentPoint: 5 }), [50, 50])
  assert.deepEqual(anchorOf({ type: 'MTEXT', attachmentPoint: 1 }), [0, 0])
  assert.deepEqual(anchorOf({ type: 'TEXT' }), [0, 100])
  assert.deepEqual(anchorOf({ type: 'TEXT', halign: 1, valign: 3 }), [50, 0])
})

test('blocks are placed with position, rotation and scale; parts on layer 0 take the layer of the block', () => {
  const dxf = {
    tables: { layer: { layers: { WALLS: { name: 'WALLS', color: 0xff0000 }, OFF: { name: 'OFF', visible: false } } } },
    blocks: { B: { position: { x: 0, y: 0 }, entities: [{ type: 'LINE', layer: '0', vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }] } },
    entities: [
      { type: 'INSERT', name: 'B', layer: 'WALLS', position: { x: 10, y: 5 }, rotation: 90, xScale: 2 },
      { type: 'LINE', layer: 'OFF', vertices: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
      { type: 'TEXT', layer: 'WALLS', text: 'Hall', startPoint: { x: 3, y: 4 }, textHeight: 2 },
    ],
  }
  const drawing = buildDrawing(dxf)
  const walls = drawing.layers.find(l => l.name === 'WALLS')
  assert.equal(walls.color, '#ff0000')
  const position = walls.objects[0].geometry.attributes.position.array
  // (0,0)-(1,0) × 2, um 90° gedreht, bei (10, 5): (10,5)-(10,7); DXF y → -z
  ;[10, 0, -5, 10, 0, -7].forEach((v, i) => close(position[i], v))
  assert.equal(drawing.layers.find(l => l.name === 'OFF').visible, false)
  assert.equal(drawing.rooms[0].name, 'Hall')
  assert.equal(drawing.rooms[0].textHeight, 2)
})
