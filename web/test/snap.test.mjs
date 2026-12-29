// Prüft das Einrasten beim freien Messen: node --test test/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { snapPoint, sectionEdges } from '../src/snap.js'

const near = (p, kind, x, y) => {
  assert.equal(p.kind, kind)
  assert.ok(Math.hypot(p.x - x, p.y - y) < 1e-6, `${p.x}, ${p.y}`)
}
const box = [[0, 0, 100, 0], [100, 0, 100, 50], [100, 50, 0, 50], [0, 50, 0, 0]]

test('corners win over edges, edges over the free point', () => {
  near(snapPoint(97, 3, box, 5), 'corner', 100, 0)
  near(snapPoint(50, 3, box, 5), 'edge', 50, 0)
  near(snapPoint(50, 25, box, 5), 'free', 50, 25)
})

test('crossing lines snap at the crossing, a straight line in pieces has no corner', () => {
  near(snapPoint(52, 2, [[0, 0, 100, 0], [50, -50, 50, 50]], 5), 'corner', 50, 0)
  near(snapPoint(52, 2, [[0, 0, 50, 0], [50, 0, 100, 0]], 5), 'edge', 52, 0)
})

test('close to horizontal or vertical the measure becomes straight and stops at an edge', () => {
  near(snapPoint(50, 23, box, 5, { start: [10, 25] }), 'straight', 50, 25)
  near(snapPoint(97, 23, box, 5, { start: [10, 25] }), 'edge', 100, 25)
  near(snapPoint(50, 35, box, 5, { start: [10, 25] }), 'free', 50, 35)
  near(snapPoint(98, 25, box, 5, { start: [10, 25], straight: true }), 'edge', 100, 25)
})

test('hidden places inside a wall are skipped', () => {
  near(snapPoint(97, 3, box, 5, { hidden: (x, y) => x > 99 && y < 1 }), 'edge', 97, 0)
})

test('a mesh cut at a height gives its outline in the plan', () => {
  // Wand von x 0 bis 10 bei z = 5, 0 bis 3 hoch, aus zwei Dreiecken
  const wall = [0, 0, 5, 10, 0, 5, 10, 3, 5, 0, 3, 5]
  const edges = sectionEdges(wall, [0, 1, 2, 0, 2, 3], 1.5)
  assert.equal(edges.length, 8)
  const xs = [edges[0], edges[2], edges[4], edges[6]]
  assert.deepEqual([Math.min(...xs), Math.max(...xs)], [0, 10])
  assert.deepEqual(sectionEdges(wall, [0, 1, 2, 0, 2, 3], 4), [])
})
