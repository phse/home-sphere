// Prüft die Wandrechnung ohne Browser: node --test test/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wallOpenings, wallProfile } from '../src/walls.js'

const wall = { x1: 0, y1: 0, x2: 400, y2: 0, thickness: 20, bottom: 0, top1: 250, top2: 250, extendStart: 0, extendEnd: 0 }

test('a door on the wall becomes an opening from the floor', () => {
  const door = { x: 100, y: 0, angle: 0, width: 90, depth: 20, bottom: 0, height: 210 }
  assert.deepEqual(wallOpenings(wall, [door]), [{ u1: 55, u2: 145, v1: 0, v2: 210 }])
})

test('pieces beside the wall or across it cut nothing', () => {
  const beside = { x: 100, y: 60, angle: 0, width: 90, depth: 20, bottom: 0, height: 210 }
  const across = { x: 100, y: 0, angle: Math.PI / 2, width: 90, depth: 20, bottom: 0, height: 210 }
  assert.deepEqual(wallOpenings(wall, [beside, across]), [])
})

test('a door turned by 180° still cuts the wall', () => {
  const door = { x: 100, y: 0, angle: Math.PI, width: 90, depth: 20, bottom: 0, height: 210 }
  assert.equal(wallOpenings(wall, [door]).length, 1)
})

test('openings are measured from the extended start of the wall', () => {
  const window = { x: 100, y: 0, angle: 0, width: 100, depth: 20, bottom: 90, height: 120 }
  assert.deepEqual(wallOpenings({ ...wall, extendStart: 10 }, [window]), [{ u1: 60, u2: 160, v1: 90, v2: 210 }])
})

test('overlapping windows are merged into one opening', () => {
  const a = { x: 100, y: 0, angle: 0, width: 100, depth: 20, bottom: 90, height: 120 }
  const b = { x: 160, y: 0, angle: 0, width: 100, depth: 20, bottom: 100, height: 100 }
  assert.deepEqual(wallOpenings(wall, [a, b]), [{ u1: 50, u2: 210, v1: 90, v2: 210 }])
})

test('openings stop below the top of the wall and inside its ends', () => {
  const tall = { x: 20, y: 0, angle: 0, width: 100, depth: 20, bottom: 0, height: 400 }
  const [opening] = wallOpenings(wall, [tall])
  assert.equal(opening.u1, 0.5)
  assert.equal(opening.v2, 249.5)
})

test('doors are notches in the outline, windows are holes', () => {
  const profile = wallProfile(400, 250, 250, [{ u1: 55, u2: 145, v1: 0, v2: 210 }, { u1: 200, u2: 300, v1: 90, v2: 210 }])
  assert.deepEqual(profile.outline, [[0, 0], [55, 0], [55, 210], [145, 210], [145, 0], [400, 0], [400, 250], [0, 250]])
  assert.deepEqual(profile.holes, [[[200, 90], [300, 90], [300, 210], [200, 210]]])
})

test('a sloped wall has different heights at its ends', () => {
  assert.deepEqual(wallProfile(300, 250, 120, []).outline, [[0, 0], [300, 0], [300, 120], [0, 250]])
})
