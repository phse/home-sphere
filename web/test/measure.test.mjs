// Prüft die Maßrechnung ohne Browser: node --test test/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nearestFace, faceDimensions, edgeChains, formatLength } from '../src/measure.js'

// Raum 400 × 300 (Achsen), Wände 20 dick, Ecken verbunden
const w = (x1, y1, x2, y2) => ({ x1, y1, x2, y2, thickness: 20, extendStart: 10, extendEnd: 10 })
const top = w(0, 0, 400, 0), right = w(400, 0, 400, 300), bottom = w(400, 300, 0, 300), left = w(0, 300, 0, 0)
const walls = [top, right, bottom, left]

test('the inner side of a wall runs from corner to corner', () => {
  const hit = nearestFace(200, 40, walls, 50)
  assert.equal(hit.wall, top)
  const dims = faceDimensions(hit.wall, hit.side, hit.t, walls)
  assert.equal(Math.round(dims.end - dims.start), 380)
  assert.deepEqual(dims.chains[1].length, 2)
})

test('the outer side measures the full length', () => {
  const hit = nearestFace(200, -40, walls, 50)
  const dims = faceDimensions(hit.wall, hit.side, hit.t, walls)
  assert.equal(Math.round(dims.end - dims.start), 420)
})

test('a door splits the openings chain, furniture the last chain', () => {
  const door = { x: 100, y: 0, angle: 0, width: 90, depth: 20 }
  const cupboard = { x: 300, y: 40, angle: 0, width: 100, depth: 60 } // steht an der Wand (Rückseite bei y = 10)
  const far = { x: 200, y: 200, angle: 0, width: 50, depth: 50 }
  const hit = nearestFace(200, 40, walls, 50)
  const dims = faceDimensions(hit.wall, hit.side, hit.t, walls, [door], [cupboard, far])
  assert.deepEqual(dims.chains[1].map(Math.round), [10, 55, 145, 390])
  assert.deepEqual(dims.chains[2].map(Math.round), [10, 55, 145, 250, 350, 390])
})

const lengths = row => row.map(s => Math.round(s.b - s.a))

test('edge chains measure between wall sides and know the walls', () => {
  const chains = edgeChains(walls)
  assert.equal(chains.x.rows.length, 1)
  const [row] = chains.x.rows
  assert.deepEqual(row.map(s => [s.a, s.b]), [[-10, 10], [10, 390], [390, 410]])
  assert.deepEqual(row.map(s => s.walls), [[left], [left, right], [right]])
  assert.deepEqual(row[1].spans, [[10, 290]])
  assert.equal(chains.x.overall.b - chains.x.overall.a, 420)
  assert.equal(chains.y.overall.b - chains.y.overall.a, 320)
})

test('walls in different rooms are not measured against each other', () => {
  // Senkrechte Wand in der Mitte, links und rechts davon je eine waagrechte auf anderer Höhe
  const middle = { x1: 200, y1: 0, x2: 200, y2: 300, thickness: 10 }
  const a = { x1: 0, y1: 120, x2: 200, y2: 120, thickness: 10 }, b = { x1: 200, y1: 160, x2: 400, y2: 160, thickness: 10 }
  const chains = edgeChains([...walls, middle, a, b])
  assert.deepEqual(chains.y.rows.map(lengths), [[20, 105, 10, 165, 20], [145, 10, 125]]) // nie 30 zwischen a und b
  assert.deepEqual(chains.x.rows.map(lengths), [[20, 185, 10, 185, 20]])
})

test('doors count as closed and stubs beside them are not measured', () => {
  // Waagrechte Wand aus zwei Stücken mit einer Tür dazwischen, das rechte nur ein Stummel, kürzer als dick
  const long = { x1: 0, y1: 150, x2: 300, y2: 150, thickness: 20 }
  const stub = { x1: 385, y1: 140, x2: 385, y2: 160, thickness: 10 }
  const door = { x: 340, y: 150, angle: 0, width: 80, depth: 20 }
  const chains = edgeChains([...walls, long, stub], [door])
  assert.deepEqual(chains.x.rows.map(lengths), [[20, 380, 20]])
  assert.deepEqual(chains.y.rows.map(lengths), [[20, 130, 20, 130, 20]]) // kein 280 durch die Tür
  // Ohne Tür ist es ein offener Durchgang: Dort reicht der Raum bis zur anderen Wand
  assert.deepEqual(edgeChains([...walls, long, stub]).y.rows.map(lengths), [[20, 130, 20, 130, 20], [280]])
})

test('nothing is measured through a slanted wall', () => {
  const slanted = { x1: 100, y1: 0, x2: 300, y2: 300, thickness: 10 }
  const chains = edgeChains([...walls, slanted])
  assert.deepEqual(chains.x.rows, [])
  assert.equal(chains.x.overall.b - chains.x.overall.a, 420)
})

test('at most three rows and the overall dimension', () => {
  const steps = [60, 120, 180, 240].map((y, i) => ({ x1: 80 + i * 70, y1: y - 60, x2: 80 + i * 70, y2: y, thickness: 10 }))
  assert.equal(edgeChains([...walls, ...steps]).x.rows.length, 3)
})

test('lengths are shown in whole centimetres where possible', () => {
  assert.equal(formatLength(380.04), '380')
  assert.equal(formatLength(12.25), '12.3')
})

test('a straight wall drawn in pieces is measured as one, up to a wall that meets it', () => {
  const a = { ...top, x2: 150 }, b = { ...top, x1: 150 }
  const pieces = [a, b, right, bottom, left]
  assert.equal(Math.round(measured(a, 40, pieces)), 380)
  const middle = { x1: 250, y1: 0, x2: 250, y2: 300, thickness: 10, extendStart: 0, extendEnd: 0 }
  assert.equal(Math.round(measured(a, 40, [...pieces, middle])), 235) // Innenseite bis zur Zwischenwand
  assert.equal(Math.round(measured(a, -40, [...pieces, middle])), 420) // außen stört sie nicht
})

test('furniture behind the wall is ignored, overlapping pieces count once', () => {
  const behind = { x: 100, y: -40, angle: 0, width: 80, depth: 60 }
  const counter = { x: 250, y: 40, angle: 0, width: 200, depth: 60 }
  const sink = { x: 250, y: 40, angle: 0, width: 60, depth: 50 }
  const dims = faceDimensions(top, 1, 100, walls, [], [behind, counter, sink])
  assert.deepEqual(dims.chains[2].map(Math.round), [10, 150, 350, 390])
})

test('a wall in any direction measures the same from both ends', () => {
  const back = { ...top, x1: 400, x2: 0 }
  const hit = nearestFace(200, 40, [back], 50)
  const dims = faceDimensions(back, hit.side, hit.t, [back, right, bottom, left])
  assert.equal(Math.round(dims.end - dims.start), 380)
})

test('a passage between two flush pieces of a wall counts as an opening', () => {
  const a = { ...top, x2: 150, extendEnd: 0 }, b = { ...top, x1: 240, extendStart: 0 }
  const dims = faceDimensions(a, 1, 100, [b, a, right, bottom, left])
  assert.deepEqual(dims.chains.map(c => c.map(Math.round)), [[10, 390], [10, 150, 240, 390], [10, 150, 240, 390]])
  // Eine Tür in der Lücke, etwas breiter als sie, ergibt keine zusätzlichen Zentimeter-Stücke
  const door = { x: 195, y: 0, angle: 0, width: 94, depth: 20 }
  assert.deepEqual(faceDimensions(a, 1, 100, [a, b, right, bottom, left], [door]).chains[1].map(Math.round), [10, 148, 242, 390])
  // Stoßen die Stücke aneinander, gibt es keinen Durchgang
  const c = { ...top, x1: 150 }
  assert.equal(faceDimensions(a, 1, 100, [a, c, right, bottom, left]).chains[1].length, 2)
})

test('in a corner or on a wall joint the crossing wall still stops the measure', () => {
  const size = (x, y, all) => {
    const hit = nearestFace(x, y, all, 50)
    const dims = faceDimensions(hit.wall, hit.side, hit.t, all)
    return Math.round(dims.end - dims.start)
  }
  assert.equal(size(6, 4, [top, right, bottom, left]), 380)
  assert.equal(size(394, 4, [top, right, bottom, left]), 380)
  const middle = { x1: 250, y1: 10, x2: 250, y2: 290, thickness: 10, extendStart: 0, extendEnd: 0 }
  assert.equal(size(248, 5, [...walls, middle]), 235)
  assert.equal(size(252, 5, [...walls, middle]), 135)
})

test('every measure says what it measures and appears only once', () => {
  const door = { x: 100, y: 0, angle: 0, width: 90, depth: 20, name: 'Door' }
  const sofa = { x: 300, y: 40, angle: 0, width: 100, depth: 60, name: 'Sofa' }
  const text = rows => rows.map(row => row.map(s => `${s.label} ${Math.round(s.to - s.from)}`))
  assert.deepEqual(text(faceDimensions(top, 1, 200, walls, [door], [sofa]).rows), [
    ['Wall – Door 45', 'Door 90', 'Door – Sofa 105', 'Sofa 100', 'Sofa – Wall 40'], ['Door – Wall 245'], ['Whole wall 380']])
  // Ein Fenster hinter dem Sofa zerteilt das Sofa nicht
  const window = { x: 300, y: 0, angle: 0, width: 60, depth: 20, name: 'Window' }
  assert.deepEqual(text(faceDimensions(top, 1, 200, walls, [window], [sofa]).rows), [
    ['Wall – Sofa 240', 'Sofa 100', 'Sofa – Wall 40'], ['Wall – Window 260', 'Window 60', 'Window – Wall 60'], ['Whole wall 380']])
  assert.deepEqual(text(faceDimensions(top, 1, 200, walls).rows), [['Whole wall 380']])
})

function measured(wall, y, all) {
  const hit = nearestFace(100, y, [wall], 50)
  const dims = faceDimensions(wall, hit.side, hit.t, all)
  return dims.end - dims.start
}
