// Sweet Home 3D (.sh3d): ein ZIP mit Home.xml, Modellen und Texturen. Das Plugin liefert die Einträge unter
// model/<pfad> aus, dazu model/__entries.json mit allen Pfaden. Maße in cm; Grundriss x/y wird zu three.js x/z.
import * as THREE from 'three'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js'
import { TDSLoader } from 'three/examples/jsm/loaders/TDSLoader.js'
import { wallOpenings, wallProfile } from './walls.js'
import { encodePath, requestRender, state } from './context.js'

const render = () => requestRender()

const num = (element, name, fallback = 0) => {
  const value = element.getAttribute(name)
  return value === null || value === '' ? fallback : parseFloat(value)
}
const bool = (element, name, fallback) => {
  const value = element.getAttribute(name)
  return value === null ? fallback : value === 'true'
}
/** Farbe im Format AARRGGBB */
const color = (element, name, fallback) => {
  const value = element.getAttribute(name)
  return value ? new THREE.Color('#' + value.slice(-6)) : new THREE.Color(fallback)
}

// Texturen aus der Datei: <texture attribute='floorTexture' image='7' width='150' height='150' angle='…'/>
const textureCache = new Map()
/** Eine Kopie der Textur (eigene Wiederholung/Drehung); alle Kopien teilen sich das Bild. */
function loadTexture(image) {
  let entry = textureCache.get(image)
  if (!entry) {
    entry = { copies: [], loaded: false }
    entry.base = new THREE.TextureLoader().load('model/' + encodePath(image), () => {
      entry.loaded = true
      for (const copy of entry.copies) copy.needsUpdate = true
      render()
    })
    entry.base.colorSpace = THREE.SRGBColorSpace
    entry.base.wrapS = entry.base.wrapT = THREE.RepeatWrapping
    textureCache.set(image, entry)
  }
  const copy = entry.base.clone()
  // Erst hochladen, wenn das Bild da ist (sonst warnt three.js bei jedem Bild)
  copy.needsUpdate = entry.loaded
  if (!entry.loaded) copy.version = 0
  entry.copies.push(copy)
  return copy
}

/**
 * Textur eines Elements (attribute = null: die ohne attribute, z. B. die eines Möbels oder Materials).
 * scaled: Texturkoordinaten sind cm, die Textur wird auf ihre Breite/Höhe in cm gestreckt.
 */
function textureOf(element, attribute, scaled) {
  const texture = [...element.children].find(child => child.nodeName === 'texture' && child.getAttribute('attribute') === attribute)
  if (!texture || !texture.getAttribute('image')) return null
  const map = loadTexture(texture.getAttribute('image'))
  const scale = num(texture, 'scale', 1)
  if (scaled) map.repeat.set(1 / (num(texture, 'width', 100) * scale), 1 / (num(texture, 'height', 100) * scale))
  map.rotation = num(texture, 'angle')
  map.offset.set(num(texture, 'xOffset'), num(texture, 'yOffset'))
  return map
}

/** Material mit Farbe oder Textur (Textur ersetzt die Farbe, wie in Sweet Home 3D). */
function surface(element, colorAttribute, textureAttribute, fallback, options = {}) {
  const map = textureOf(element, textureAttribute, true)
  return new THREE.MeshLambertMaterial({ color: map ? 0xffffff : color(element, colorAttribute, fallback), map, ...options })
}


/** Liest die Datei; null, wenn sie nicht angezeigt werden kann (Meldung über fail). */
export async function loadSh3d(fail) {
  const [xmlResponse, entriesResponse] = await Promise.all([fetch('model/Home.xml'), fetch('model/__entries.json')])
  const entries = entriesResponse.ok ? await entriesResponse.json() : []
  if (!xmlResponse.ok) {
    fail(entries.includes('Home')
      ? 'This file was saved by a Sweet Home 3D version older than 5.3 and contains no Home.xml. ' +
        'Open it in a current Sweet Home 3D and save it again to see it here.'
      : 'This is not a Sweet Home 3D file (Home.xml is missing).')
    return null
  }
  const xml = new DOMParser().parseFromString(await xmlResponse.text(), 'application/xml')
  const home = xml.documentElement
  if (!home || home.nodeName !== 'home') {
    fail('Home.xml of this file could not be read.')
    return null
  }
  const model = buildHome(home, entries)
  // Schnitt im Plan: etwa Brüstungshöhe über dem Boden der Ebene
  model.cutHeight = level => level.elevation + Math.min(150, level.height * 0.6)
  return model
}

// --- Aufbau --------------------------------------------------------------------------------------------------

function buildHome(home, entries) {
  const wallHeight = num(home, 'wallHeight', 250)
  const levels = [...home.querySelectorAll(':scope > level')].map(element => ({
    id: element.getAttribute('id'),
    name: element.getAttribute('name') || 'Level',
    elevation: num(element, 'elevation'),
    floorThickness: num(element, 'floorThickness', 12),
    height: num(element, 'height', wallHeight),
    elevationIndex: num(element, 'elevationIndex'),
    viewable: bool(element, 'viewable', true),
    group: new THREE.Group(),
  }))
  levels.sort((a, b) => a.elevation - b.elevation || a.elevationIndex - b.elevationIndex)
  const defaultLevel = { id: null, name: 'Home', elevation: 0, floorThickness: 12, height: wallHeight, viewable: true, group: new THREE.Group() }
  const levelById = new Map(levels.map(level => [level.id, level]))
  const levelOf = element => levelById.get(element.getAttribute('level')) || (levels.length ? levels[0] : defaultLevel)
  const firstElevation = levels.length ? levels[0].elevation : 0

  const root = new THREE.Group()
  for (const level of levels.length ? levels : [defaultLevel]) root.add(level.group)

  // Möbel, Türen und Fenster, auch in Gruppen (deren Teile haben absolute Koordinaten)
  const pieces = []
  const rooms = []
  const collect = (parent, inheritedLevel, visible) => {
    for (const element of parent.children) {
      const name = element.nodeName
      if (name === 'furnitureGroup') {
        collect(element, element.hasAttribute('level') ? levelOf(element) : inheritedLevel, visible && bool(element, 'visible', true))
      } else if (name === 'pieceOfFurniture' || name === 'doorOrWindow' || name === 'light') {
        if (!visible || !bool(element, 'visible', true)) continue
        const level = element.hasAttribute('level') || !inheritedLevel ? levelOf(element) : inheritedLevel
        pieces.push({ element, level, door: name === 'doorOrWindow' })
        // Namen, die Sweet Home 3D im Plan zeigt, auch hier im Plan zeigen
        if (name !== 'doorOrWindow' && bool(element, 'nameVisible', false) && element.getAttribute('name')) {
          rooms.push({ name: element.getAttribute('name'), level, furniture: true,
            position: new THREE.Vector3(num(element, 'x') + num(element, 'nameXOffset'), level.elevation, num(element, 'y') + num(element, 'nameYOffset')) })
        }
      }
    }
  }
  collect(home, null, true)

  // Räume: Boden und Decke
  const ceilings = []
  for (const element of home.querySelectorAll(':scope > room')) {
    const points = [...element.querySelectorAll(':scope > point')].map(p => new THREE.Vector2(num(p, 'x'), num(p, 'y')))
    if (points.length < 3) continue
    const level = levelOf(element)
    const shape = new THREE.Shape(points)
    if (bool(element, 'floorVisible', true)) {
      level.group.add(flat(shape, level.elevation + 0.1, surface(element, 'floorColor', 'floorTexture', 0xc9c1b1)))
    }
    const name = element.getAttribute('name')
    if (name) {
      const center = points.reduce((sum, p) => sum.add(p), new THREE.Vector2()).divideScalar(points.length)
      rooms.push({ name, level, position: new THREE.Vector3(center.x + num(element, 'nameXOffset'), level.elevation, center.y + num(element, 'nameYOffset')) })
    }
    if (bool(element, 'ceilingVisible', true)) {
      const ceiling = flat(shape, level.elevation + level.height - 0.1, surface(element, 'ceilingColor', 'ceilingTexture', 0xf2f2f2))
      ceiling.visible = false
      ceilings.push(ceiling)
      level.group.add(ceiling)
    }
  }

  // Wände mit Öffnungen
  const openingPieces = pieces.filter(p => p.door).map(({ element, level }) => ({
    x: num(element, 'x'), y: num(element, 'y'), angle: num(element, 'angle'),
    width: num(element, 'width'), depth: num(element, 'depth'), height: num(element, 'height'),
    bottom: level.elevation + num(element, 'elevation'), level, name: element.getAttribute('name'),
  }))
  // Grundrisse für die Maße im Plan (measure.js)
  const plan = { walls: [], doors: openingPieces, pieces: pieces.filter(p => !p.door).map(({ element, level }) => ({
    x: num(element, 'x'), y: num(element, 'y'), angle: num(element, 'angle'),
    width: num(element, 'width'), depth: num(element, 'depth'), height: num(element, 'height'),
    elevation: num(element, 'elevation'), level, name: element.getAttribute('name'),
  })) }
  for (const element of home.querySelectorAll(':scope > wall')) {
    const level = levelOf(element)
    const thickness = num(element, 'thickness', 10)
    const bottom = level.elevation === firstElevation ? level.elevation : level.elevation - level.floorThickness
    const height = num(element, 'height', wallHeight)
    const wall = {
      x1: num(element, 'xStart'), y1: num(element, 'yStart'), x2: num(element, 'xEnd'), y2: num(element, 'yEnd'),
      thickness, bottom,
      top1: level.elevation + height,
      top2: level.elevation + num(element, 'heightAtEnd', height),
      // Verbundene Enden um die halbe Dicke verlängern, damit die Ecken geschlossen sind
      extendStart: element.hasAttribute('wallAtStart') ? thickness / 2 : 0,
      extendEnd: element.hasAttribute('wallAtEnd') ? thickness / 2 : 0,
    }
    // Gebogene Wände haben keine gerade Seite zum Messen
    if (!num(element, 'arcExtent')) plan.walls.push({ ...wall, level })
    const left = surface(element, 'leftSideColor', 'leftSideTexture', 0xe4e1dc, { side: THREE.DoubleSide })
    const right = surface(element, 'rightSideColor', 'rightSideTexture', 0xe4e1dc, { side: THREE.DoubleSide })
    const edges = new THREE.MeshLambertMaterial({ color: 0xe4e1dc, side: THREE.DoubleSide })
    const mesh = wallMesh(wall, wallOpenings(wall, openingPieces), [left, right, edges])
    if (mesh) level.group.add(mesh)
  }

  // Möbel (ohne Türen und Fenster) lassen sich ausblenden
  const furniture = []
  const furnitureLoaded = Promise.all(pieces.map(({ element, level, door }) =>
    loadPiece(element, entries).then(object => {
      const holder = placePiece(object, element, level)
      if (!door) {
        holder.visible = state.showFurniture
        furniture.push(holder)
      }
      level.group.add(holder)
      render()
    })))

  const selected = levels.findIndex(level => level.id === home.getAttribute('selectedLevel'))
  return { root, levels: levels.length ? levels : [defaultLevel], ceilings, rooms, furniture, furnitureLoaded, hasFurniture: pieces.some(p => !p.door), selectedLevel: Math.max(selected, 0), plan }
}

function flat(shape, y, material) {
  const geometry = new THREE.ShapeGeometry(shape) // UV = Grundriss in cm
  geometry.rotateX(Math.PI / 2) // Grundriss (x, y) → (x, 0, y)
  material.side = THREE.DoubleSide
  const mesh = new THREE.Mesh(geometry, material)
  mesh.position.y = y
  return mesh
}

function wallMesh(wall, openings, materials) {
  const dx = wall.x2 - wall.x1, dz = wall.y2 - wall.y1
  const length = Math.hypot(dx, dz)
  if (length < 0.5) return null
  const total = length + wall.extendStart + wall.extendEnd
  const { outline, holes } = wallProfile(total, wall.top1 - wall.bottom, wall.top2 - wall.bottom, openings)
  const shape = new THREE.Shape(outline.map(([u, v]) => new THREE.Vector2(u, v)))
  for (const hole of holes) shape.holes.push(new THREE.Path(hole.map(([u, v]) => new THREE.Vector2(u, v))))
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: wall.thickness, bevelEnabled: false })
  // Gruppe 0 enthält erst die Fläche bei z = 0 (linke Wandseite), dann die bei z = Dicke (rechte); Gruppe 1 die Kanten
  const [caps, sides] = geometry.groups
  geometry.clearGroups()
  geometry.addGroup(caps.start, caps.count / 2, 0)
  geometry.addGroup(caps.start + caps.count / 2, caps.count / 2, 1)
  geometry.addGroup(sides.start, sides.count, 2)
  // Wandebene: u entlang der Wand, v nach oben, Extrusion quer dazu
  const ux = dx / length, uz = dz / length
  const basis = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(ux, 0, uz), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-uz, 0, ux))
  // Beidseitig, damit die im Plan aufgeschnittenen Wände gefüllt wirken
  const mesh = new THREE.Mesh(geometry, materials)
  mesh.applyMatrix4(basis)
  mesh.position.set(
    wall.x1 - ux * wall.extendStart + uz * wall.thickness / 2,
    wall.bottom,
    wall.y1 - uz * wall.extendStart - ux * wall.thickness / 2)
  return mesh
}

// --- Möbel ---------------------------------------------------------------------------------------------------

const modelCache = new Map()

const MODEL_EXTENSIONS = ['.obj', '.dae', '.gltf', '.glb', '.3ds']

function loadPiece(element, entries) {
  let path = element.getAttribute('model') || ''
  // Sonderzeichen stehen URL-kodiert im Attribut („15/Wardrobe%20Sevilia.obj“)
  if (!entries.includes(path)) {
    try { path = decodeURIComponent(path) } catch (e) { /* so lassen */ }
  }
  // Ein Modell aus mehreren Dateien steht als Ordner im ZIP: das Modell darin nehmen
  if (!entries.includes(path)) {
    path = entries.find(e => e.startsWith(path + '/') && MODEL_EXTENSIONS.some(x => e.toLowerCase().endsWith(x))) || path
  }
  if (!entries.includes(path)) return Promise.resolve(box())
  if (!modelCache.has(path)) modelCache.set(path, loadModel(path).catch(error => {
    console.warn('Model not loaded:', path, error)
    return null
  }))
  return modelCache.get(path).then(object => object ? object.clone() : box())
}

/** Lädt ein Modell; das Format steht nicht immer im Namen (Einträge wie „1“), also am Inhalt erkennen. */
async function loadModel(path) {
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''
  const resourcePath = 'model/' + encodePath(dir)
  const response = await fetch('model/' + encodePath(path))
  if (!response.ok) throw new Error(path)
  const buffer = await response.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart()
  let object
  if (head.startsWith('glTF')) {
    object = (await new GLTFLoader().parseAsync(buffer, resourcePath)).scene
  } else if (head.startsWith('{')) {
    object = (await new GLTFLoader().parseAsync(new TextDecoder().decode(bytes), resourcePath)).scene
  } else if (head.startsWith('<') && /<COLLADA/i.test(new TextDecoder().decode(bytes.subarray(0, 4096)))) {
    object = new ColladaLoader().parse(new TextDecoder().decode(bytes), resourcePath).scene
  } else if (bytes[0] === 0x4d && bytes[1] === 0x4d) {
    const loader = new TDSLoader()
    loader.setResourcePath(resourcePath)
    object = loader.parse(buffer, resourcePath)
  } else {
    object = await parseObj(new TextDecoder().decode(bytes), dir)
  }
  object.traverse(child => {
    if (!child.isMesh) return
    // Ohne vn-Zeilen fehlen die Normalen, dann bleibt das Modell unbeleuchtet unsichtbar
    if (!child.geometry.attributes.normal) child.geometry.computeVertexNormals()
    for (const material of [child.material].flat()) material.side = THREE.DoubleSide
  })
  // Collada/glTF bringen eigene Einheiten und Drehungen mit: als Ganzes behandeln, normiert wird später
  object.updateMatrixWorld(true)
  return object
}

async function parseObj(text, dir) {
  const loader = new OBJLoader()
  const mtl = /^\s*mtllib\s+(.+?)\s*$/m.exec(text)
  if (mtl) {
    try {
      const mtlLoader = new MTLLoader()
      mtlLoader.setResourcePath('model/' + encodePath(dir))
      const materials = mtlLoader.parse(await (await fetch('model/' + encodePath(dir + mtl[1]))).text(), '')
      materials.preload()
      loader.setMaterials(materials)
    } catch (e) { /* ohne Materialien weiter */ }
  }
  return loader.parse(text)
}


function box() {
  return new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xb0b0b0 }))
}

/**
 * Farbe, Textur und geänderte Materialien eines Möbels wie in Sweet Home 3D: Farbe des ganzen Möbels, sonst seine
 * Textur, sonst je Material (<material name='front' color='…'> bzw. mit <texture>).
 */
function applyPieceLook(object, element, modelSize, pieceSize) {
  const materials = new Map([...element.children].filter(c => c.nodeName === 'material').map(m => [m.getAttribute('name'), m]))
  const pieceTexture = element.hasAttribute('color') ? null : [...element.children].find(c => c.nodeName === 'texture')
  if (!element.hasAttribute('color') && !pieceTexture && materials.size === 0) return
  object.traverse(child => {
    if (!child.isMesh) return
    const change = material => {
      let source = null
      if (element.hasAttribute('color')) source = { color: color(element, 'color') }
      else if (pieceTexture) source = { texture: element }
      else {
        const override = materials.get(material.name)
        if (override && override.hasAttribute('color')) source = { color: color(override, 'color') }
        else if (override && [...override.children].some(c => c.nodeName === 'texture')) source = { texture: override }
      }
      if (!source) return material
      const copy = material.clone()
      if (source.color) Object.assign(copy, { color: source.color, map: null })
      else {
        // Mit eigenen Texturkoordinaten bleibt die Textur ungestreckt, sonst wie Sweet Home 3D in cm erzeugen
        const hasUv = !!child.geometry.attributes.uv
        if (!hasUv) generateUv(child, modelSize, pieceSize)
        Object.assign(copy, { color: new THREE.Color(0xffffff), map: textureOf(source.texture, null, !hasUv) })
      }
      return copy
    }
    // Ein Array nur behalten, wenn es eins war: ohne Gruppen in der Geometrie zeichnet ein Array nichts
    child.material = Array.isArray(child.material) ? child.material.map(change) : change(child.material)
  })
}

/** Texturkoordinaten in cm: u entlang der Breite, v entlang Höhe und Tiefe (TexCoordGeneration OBJECT_LINEAR). */
function generateUv(mesh, modelSize, pieceSize) {
  const position = mesh.geometry.attributes.position
  const sx = pieceSize.x / (modelSize.x || 1), sy = pieceSize.y / (modelSize.y || 1), sz = pieceSize.z / (modelSize.z || 1)
  const uv = new Float32Array(position.count * 2)
  for (let i = 0; i < position.count; i++) {
    uv[i * 2] = position.getX(i) * sx
    uv[i * 2 + 1] = position.getY(i) * sy - position.getZ(i) * sz
  }
  mesh.geometry = mesh.geometry.clone()
  mesh.geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
}

/** Wie Sweet Home 3D: Modell drehen (modelRotation), auf einen Würfel der Kantenlänge 1 normieren, dann skalieren, drehen und setzen. */
function placePiece(object, element, level) {
  const rotation = (element.getAttribute('modelRotation') || '').trim().split(/\s+/).map(parseFloat)
  const inner = new THREE.Group()
  inner.add(object)
  if (rotation.length === 9 && rotation.every(Number.isFinite)) {
    const [a, b, c, d, e, f, g, h, i] = rotation
    object.applyMatrix4(new THREE.Matrix4().set(a, b, c, 0, d, e, f, 0, g, h, i, 0, 0, 0, 0, 1))
  }
  const bounds = new THREE.Box3().setFromObject(inner)
  const size = bounds.getSize(new THREE.Vector3())
  const center = bounds.getCenter(new THREE.Vector3())
  object.position.sub(center)
  inner.scale.set(1 / (size.x || 1), 1 / (size.y || 1), 1 / (size.z || 1))

  const width = num(element, 'width', 1) * (bool(element, 'modelMirrored', false) ? -1 : 1)
  const height = num(element, 'height', 1)
  const outer = new THREE.Group()
  outer.add(inner)
  outer.scale.set(width, height, num(element, 'depth', 1))
  outer.rotation.y = -num(element, 'angle')
  outer.position.set(num(element, 'x'), level.elevation + num(element, 'elevation') + height / 2, num(element, 'y'))

  applyPieceLook(object, element, { x: size.x, y: size.y, z: size.z }, { x: num(element, 'width', 1), y: height, z: num(element, 'depth', 1) })
  const holder = new THREE.Group()
  holder.add(outer)
  return holder
}

