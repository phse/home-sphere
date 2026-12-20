// IFC (Industry Foundation Classes): Geometrie und Struktur per web-ifc (WASM, liegt neben viewer.js).
// web-ifc liefert die Geometrie in Metern mit y nach oben, Öffnungen sind schon aus den Wänden geschnitten.
// Geschosse (IfcBuildingStorey) werden zu Ebenen, IfcSpace zu Raumnamen, Bauteilklassen zu ausblendbaren Kategorien.
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import * as WebIFC from 'web-ifc'

const CM = 100 // web-ifc: Meter, Viewer: cm

/** Kategorie nach IFC-Klasse; Reihenfolge = Reihenfolge in der Liste. */
const CATEGORIES = [
  ['Walls', /^IFC(WALL|CURTAINWALL)/],
  ['Slabs and roofs', /^IFC(SLAB|ROOF|COVERING)/],
  ['Doors', /^IFCDOOR/],
  ['Windows', /^IFCWINDOW/],
  ['Stairs and railings', /^IFC(STAIR|RAMP|RAILING)/],
  ['Columns and beams', /^IFC(COLUMN|BEAM|MEMBER|PLATE|FOOTING|PILE)/],
  ['Spaces', /^IFCSPACE$/],
  ['Furniture', /^IFC(FURNISHINGELEMENT|FURNITURE|SYSTEMFURNITUREELEMENT)/],
  ['Building services', /^IFC(FLOW|DISTRIBUTION|ENERGYCONVERSION|SANITARY|LIGHTFIXTURE|DUCT|PIPE|CABLE)/],
]
const OTHER = 'Other'

export async function loadIfc(fail) {
  const response = await fetch('model/__file')
  if (!response.ok) {
    fail('The file could not be read.')
    return null
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  const api = new WebIFC.IfcAPI()
  // web-ifc.wasm liegt neben der Seite; ein Thread reicht (Worker brauchen SharedArrayBuffer)
  api.SetWasmPath('./', false)
  await api.Init(undefined, true)
  let modelID
  try {
    modelID = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: true })
  } catch (error) {
    fail('This IFC file could not be read: ' + error.message)
    return null
  }

  const typeName = new Map()
  const nameOfType = type => {
    if (!typeName.has(type)) typeName.set(type, (api.GetNameFromTypeCode(type) || '').toUpperCase())
    return typeName.get(type)
  }
  const category = type => {
    const name = nameOfType(type)
    return (CATEGORIES.find(([, pattern]) => pattern.test(name)) || [OTHER])[0]
  }
  const text = value => (value && typeof value === 'object' ? value.value : value) || ''

  // Geschosse und welches Bauteil zu welchem gehört (enthalten oder Teil eines enthaltenen Bauteils)
  const storeyIds = [...vector(api.GetLineIDsWithType(modelID, WebIFC.IFCBUILDINGSTOREY))]
  const storeyOf = new Map()
  for (const id of vector(api.GetLineIDsWithType(modelID, WebIFC.IFCRELCONTAINEDINSPATIALSTRUCTURE))) {
    const rel = api.GetLine(modelID, id)
    const storey = rel.RelatingStructure?.value
    if (!storeyIds.includes(storey)) continue
    for (const element of rel.RelatedElements || []) storeyOf.set(element.value, storey)
  }
  const children = new Map()
  for (const id of vector(api.GetLineIDsWithType(modelID, WebIFC.IFCRELAGGREGATES))) {
    const rel = api.GetLine(modelID, id)
    children.set(rel.RelatingObject?.value, (rel.RelatedObjects || []).map(o => o.value))
  }
  const inherit = (parent, storey) => {
    for (const child of children.get(parent) || []) {
      if (storeyIds.includes(child) || storeyOf.has(child)) continue
      storeyOf.set(child, storey)
      inherit(child, storey)
    }
  }
  for (const storey of storeyIds) inherit(storey, storey)
  for (const [element, storey] of [...storeyOf]) inherit(element, storey)

  // Geometrie je Geschoss, Kategorie und Farbe sammeln und zusammenfassen (schneller als ein Mesh je Bauteil)
  const buckets = new Map()
  const spaceBounds = new Map() // IfcSpace → Box3 (für den Raumnamen)
  const wallBottoms = new Map() // Geschoss → Unterkanten der Wände (für die Höhe des Geschosses)
  const matrix = new THREE.Matrix4()
  const collectMesh = mesh => {
    const type = api.GetLineType(modelID, mesh.expressID)
    const cat = category(type)
    const storey = storeyOf.get(mesh.expressID) ?? null
    const placed = mesh.geometries
    for (let i = 0; i < placed.size(); i++) {
      const part = placed.get(i)
      if (part.geomType !== undefined && part.geomType !== 0) continue
      const geometry = toGeometry(api, modelID, part.geometryExpressID)
      if (!geometry) continue
      geometry.applyMatrix4(matrix.fromArray(part.flatTransformation))
      geometry.computeBoundingBox()
      if (cat === 'Spaces') {
        const box = spaceBounds.get(mesh.expressID) || new THREE.Box3()
        spaceBounds.set(mesh.expressID, box.union(geometry.boundingBox))
      }
      if (cat === 'Walls' && storey !== null) {
        if (!wallBottoms.has(storey)) wallBottoms.set(storey, [])
        wallBottoms.get(storey).push(geometry.boundingBox.min.y)
      }
      const { x: r, y: g, z: b, w: a } = part.color
      const key = `${storey}|${cat}|${r.toFixed(3)},${g.toFixed(3)},${b.toFixed(3)},${a.toFixed(3)}`
      if (!buckets.has(key)) buckets.set(key, { storey, cat, color: new THREE.Color(r, g, b), alpha: a, geometries: [] })
      buckets.get(key).geometries.push(geometry)
    }
  }
  api.StreamAllMeshes(modelID, collectMesh)
  // Räume liefert StreamAllMeshes nicht mit
  api.StreamAllMeshesWithTypes(modelID, [WebIFC.IFCSPACE], collectMesh)

  // Ebenen: Geschosse nach Höhe sortiert; Höhe = Median der Wand-Unterkanten, sonst Elevation aus der Datei
  const root = new THREE.Group()
  root.scale.setScalar(CM)
  const levels = storeyIds.map(id => {
    const line = api.GetLine(modelID, id)
    const bottoms = (wallBottoms.get(id) || []).sort((a, b) => a - b)
    const elevation = bottoms.length ? bottoms[Math.floor(bottoms.length / 2)] * CM : Number(text(line.Elevation)) || 0
    return { id, name: text(line.Name) || text(line.LongName) || 'Storey', elevation, viewable: true, group: new THREE.Group() }
  }).sort((a, b) => a.elevation - b.elevation)
  levels.forEach((level, index) => {
    level.height = index + 1 < levels.length ? levels[index + 1].elevation - level.elevation : 300
    root.add(level.group)
  })
  const levelById = new Map(levels.map(level => [level.id, level]))
  const unassigned = new THREE.Group() // Bauteile ohne Geschoss (Gelände, Gebäude selbst) bleiben immer sichtbar
  root.add(unassigned)

  const layers = new Map()
  const furniture = []
  for (const bucket of buckets.values()) {
    const geometry = mergeGeometries(bucket.geometries, false)
    if (!geometry) continue
    const transparent = bucket.alpha < 0.99 || bucket.cat === 'Spaces'
    const material = new THREE.MeshLambertMaterial({
      color: bucket.color, side: THREE.DoubleSide, transparent,
      opacity: bucket.cat === 'Spaces' ? Math.min(bucket.alpha, 0.25) : bucket.alpha,
      depthWrite: !transparent,
    })
    const mesh = new THREE.Mesh(geometry, material)
    const level = levelById.get(bucket.storey)
    ;(level ? level.group : unassigned).add(mesh)
    if (bucket.cat === 'Furniture') furniture.push(mesh)
    else {
      if (!layers.has(bucket.cat)) layers.set(bucket.cat, { name: bucket.cat, objects: [], visible: bucket.cat !== 'Spaces' })
      layers.get(bucket.cat).objects.push(mesh)
    }
  }
  const order = [...CATEGORIES.map(([name]) => name), OTHER]
  const layerList = [...layers.values()].sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name))
  // Anzahl der Bauteile statt der zusammengefassten Meshes zeigen
  const counts = new Map()
  for (const id of storeyOf.keys()) {
    const cat = category(api.GetLineType(modelID, id))
    counts.set(cat, (counts.get(cat) || 0) + 1)
  }
  for (const layer of layerList) layer.count = counts.get(layer.name) ?? layer.objects.length

  // Raumnamen in die Mitte des Raums, auf den Boden des Geschosses
  const rooms = []
  for (const [id, box] of spaceBounds) {
    const line = api.GetLine(modelID, id)
    const name = [text(line.Name), text(line.LongName)].filter(Boolean).join(' ')
    const level = levelById.get(storeyOf.get(id))
    if (!name || !level) continue
    const center = box.getCenter(new THREE.Vector3()).multiplyScalar(CM)
    rooms.push({ name, level, position: new THREE.Vector3(center.x, box.min.y * CM, center.z) })
  }
  api.CloseModel(modelID)

  return {
    root, levels, rooms, furniture, hasFurniture: furniture.length > 0, layers: layerList, layersTitle: 'Categories',
    selectedLevel: Math.max(0, levels.findIndex(level => level.elevation >= -1)),
    // Schnitt im Plan 1,5 m über dem Geschossboden (wie in Grundrissen üblich: Fenster und Türen geschnitten)
    cutHeight: level => level.elevation + Math.min(150, level.height * 0.6),
  }
}

function* vector(v) {
  for (let i = 0; i < v.size(); i++) yield v.get(i)
}

/** Dreiecke eines IfcGeometry-Eintrags (Punkte und Normalen verschränkt) als BufferGeometry. */
function toGeometry(api, modelID, geometryID) {
  const source = api.GetGeometry(modelID, geometryID)
  const data = api.GetVertexArray(source.GetVertexData(), source.GetVertexDataSize())
  const index = api.GetIndexArray(source.GetIndexData(), source.GetIndexDataSize())
  if (!data.length || !index.length) return null
  const count = data.length / 6
  const position = new Float32Array(count * 3)
  const normal = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    position.set(data.subarray(i * 6, i * 6 + 3), i * 3)
    normal.set(data.subarray(i * 6 + 3, i * 6 + 6), i * 3)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3))
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1))
  return geometry
}
