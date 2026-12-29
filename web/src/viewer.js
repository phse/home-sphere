// Viewer für Gebäudemodelle: Sweet Home 3D (sh3d.js), IFC (ifc.js) und DXF (dxf.js). Das Format setzt das Plugin in
// window.homeSphere.format, die Datei liefert es unter model/… aus. Jedes Format baut ein Modell:
//   root        three.js-Gruppe, Maße in cm (DXF: Zeichnungseinheiten), Höhe = y, Grundriss = x/z
//   levels      [{ name, elevation, height, viewable, group }] - Ebenen/Geschosse, von unten nach oben
//   rooms       [{ name, level, position, furniture?, textHeight?, rotation? }] - Beschriftungen im Plan
//   furniture   ausblendbare Möbel, furnitureLoaded: Promise, wenn sie später kommen
//   ceilings    Decken (zuschaltbar), layers: [{ name, objects, visible }] - Kategorien/Layer zum Ausblenden
//   plan        {walls, doors, pieces} mit level: Grundrisse für die Maße im Plan (nur Sweet Home 3D)
//   unit        Einheit fürs Messen (sonst cm, leer: unbekannt)
//   cutHeight   (level) => Schnitthöhe im Plan oder null, planFirst: im Plan öffnen (DXF)
import './passiveWheel.js'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { loadSh3d } from './sh3d.js'
import { loadIfc } from './ifc.js'
import { loadDxf } from './dxf.js'
import { setupPlanOverlay } from './planOverlay.js'
import { planDrawing } from './planDrawing.js'
import { setupFreeMeasure } from './freeMeasure.js'
import { setRenderCallback, state, foregroundColor } from './context.js'

const settings = window.homeSphere || { dark: false, background: '#f7f8fa', format: 'sh3d' }
state.dark = !!settings.dark

const view = document.getElementById('view')
// Datei im zugehörigen Programm öffnen; die Funktion setzt das Plugin, wenn die Datei auf der Platte liegt
const openButton = document.getElementById('open')
openButton.hidden = !settings.open
openButton.addEventListener('click', () => settings.open())
const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setPixelRatio(window.devicePixelRatio)
view.appendChild(renderer.domElement)

/** Theme der IDE übernehmen; das Plugin ruft das beim Wechsel auf, ohne die Seite neu zu laden (Ansicht bleibt). */
function applyTheme(theme) {
  state.dark = !!theme.dark
  document.body.style.setProperty('--bg', theme.background)
  // Farben und Schrift der IDE, falls das Plugin sie mitschickt
  for (const [name, value] of Object.entries(theme.colors || {})) document.body.style.setProperty('--' + name, value)
  if (theme.font) document.body.style.setProperty('--font', `"${theme.font}", system-ui, sans-serif`)
  if (theme.fontSize) document.body.style.setProperty('--font-size', theme.fontSize + 'px')
  document.body.classList.toggle('dark', state.dark)
  renderer.setClearColor(theme.background)
  scene?.traverse(object => {
    for (const material of [object.material].flat()) if (material?.userData.foreground) material.color.set(foregroundColor())
  })
  render()
}
window.homeSphereTheme = applyTheme

const scene = new THREE.Scene()
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8170, 1.6))
const sun = new THREE.DirectionalLight(0xffffff, 1.6)
sun.position.set(0.5, 1, 0.3)
scene.add(sun)

const perspective = new THREE.PerspectiveCamera(45, 1, 1, 100000)
// Planansicht: senkrecht von oben, Grundriss-y zeigt auf dem Bildschirm nach unten wie in Sweet Home 3D
const orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 100000)
orthographic.up.set(0, 0, -1)
let camera = perspective
let planMode = false
const controls = new OrbitControls(camera, renderer.domElement)
controls.addEventListener('change', render)
let userMoved = false
controls.addEventListener('start', () => { userMoved = true })
// Zum Mauszeiger hin zoomen, wie in Plan-Programmen
controls.zoomToCursor = true
// Im Plan alles oberhalb der Schnitthöhe weglassen: Türen und Fenster erscheinen als Lücken in den Wänden
const cutPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0)
renderer.localClippingEnabled = false
setRenderCallback(render)

function resize() {
  const { clientWidth: w, clientHeight: h } = view
  renderer.setSize(w, h)
  perspective.aspect = w / Math.max(h, 1)
  perspective.updateProjectionMatrix()
  // Plan: Höhe des Ausschnitts behalten, Breite ans Fenster anpassen (Zoom bleibt)
  const half = (orthographic.top - orthographic.bottom) / 2
  orthographic.left = -half * perspective.aspect
  orthographic.right = half * perspective.aspect
  orthographic.updateProjectionMatrix()
  render()
}
window.addEventListener('resize', resize)

let labels = []
let drawing = null, overlay = null, freeMeasure = null // Maße im Plan (planOverlay.js, freeMeasure.js)
function render() {
  renderer.render(scene, camera)
  // Raumnamen im Plan; Möbelnamen, die einen schon gezeigten Namen überdecken würden, weglassen (beim Hineinzoomen
  // erscheinen sie). Räume kommen zuerst, siehe setupLevels. Texte aus DXF wachsen mit dem Zoom.
  const { clientWidth: w, clientHeight: h } = view
  const pixelsPerUnit = h * orthographic.zoom / Math.max(orthographic.top - orthographic.bottom, 1e-9)
  const placed = []
  for (const label of labels) {
    let shown = planMode && label.level.group.visible && (!label.furniture || state.showFurniture) &&
      (!label.layer || label.layer.visible)
    let box = null
    if (shown && label.textHeight) {
      const size = label.textHeight * pixelsPerUnit
      shown = size >= 4
      if (shown) label.element.style.fontSize = size + 'px'
    }
    if (shown) {
      const p = label.position.clone().project(camera)
      const x = (p.x + 1) / 2 * w, y = (1 - p.y) / 2 * h
      if (label.textHeight) {
        label.element.style.left = x + 'px'
        label.element.style.top = y + 'px'
      } else {
        label.width ??= label.element.offsetWidth || label.name.length * 6
        box = { x1: x - label.width / 2 - 2, x2: x + label.width / 2 + 2, y1: y - 8, y2: y + 8 }
        if (label.furniture && placed.some(o => o.x1 < box.x2 && box.x1 < o.x2 && o.y1 < box.y2 && box.y1 < o.y2)) shown = false
        else {
          label.element.style.left = x + 'px'
          label.element.style.top = y + 'px'
          placed.push(box)
        }
      }
    }
    label.element.hidden = !shown
  }
  drawing?.clear()
  overlay?.draw()
  freeMeasure?.draw()
}

function showMessage(text) {
  const message = document.getElementById('message')
  message.textContent = text
  message.classList.add('shown')
  document.getElementById('toolbar').hidden = true
}

// --- Laden ---------------------------------------------------------------------------------------------------

async function main() {
  const load = { ifc: loadIfc, dxf: loadDxf }[settings.format] || loadSh3d
  const model = await load(showMessage, settings)
  if (!model) return
  scene.add(model.root)
  setupLevels(model)
  resize()
  if (model.planFirst) document.querySelector('[data-mode=plan]').click()
  document.getElementById('mode').hidden = !!model.planOnly
  fit()
  await model.furnitureLoaded
  // Möbel stehen oft über die Wände hinaus, und ein Plan nur aus Möbeln hätte vorher gar nichts gezeigt
  if (!userMoved) fit()
  render()
}

// --- Ebenen, Layer, Ansicht ----------------------------------------------------------------------------------

function setupLevels(model) {
  model.furniture ??= []
  model.ceilings ??= []
  model.rooms ??= []
  model.layers ??= []
  model.furnitureLoaded ??= Promise.resolve()
  const select = document.getElementById('level')
  const only = toggleButton('only')
  const ceilings = toggleButton('ceilings')
  const furnitureBox = toggleButton('furniture')
  const previous = document.getElementById('previous')
  const next = document.getElementById('next')
  const modeButtons = [...document.querySelectorAll('#mode button')]
  const multiLevel = model.levels.length >= 2
  if (!multiLevel) {
    document.getElementById('level-group').hidden = true
  }
  furnitureBox.hidden = model.furniture.length === 0 && !model.hasFurniture
  const allOption = new Option('All levels', '')
  select.add(allOption)
  model.levels.forEach((level, index) => select.add(new Option(level.name, String(index))))
  labels = model.rooms.slice().sort((a, b) => (a.furniture ? 1 : 0) - (b.furniture ? 1 : 0)).map(room => {
    const element = document.createElement('div')
    element.className = room.textHeight ? 'drawing-text' : room.furniture ? 'room-label furniture-label' : 'room-label'
    element.textContent = room.name
    if (room.textHeight) {
      if (room.color) element.style.color = room.color
      const [ax, ay] = room.anchor || [0, 100]
      element.style.transformOrigin = `${ax}% ${ay}%`
      element.style.transform = `translate(${-ax}%, ${-ay}%) rotate(${-(room.rotation || 0)}rad)`
    }
    document.getElementById('labels').appendChild(element)
    return { ...room, element }
  })
  setupLayers(model, () => update())
  // Maße im Plan: frei messen immer, Wandmaße nur wo Wände bekannt sind (Sweet Home 3D)
  let currentLevel = model.levels[0]
  const hasPlan = (model.plan?.walls.length ?? 0) > 0
  const measure = toggleButton('measure')
  const dimensions = toggleButton('dimensions')
  const distance = toggleButton('distance')
  const plan = { element: view, camera: () => camera, active: () => planMode, level: () => currentLevel, render }
  drawing = planDrawing(plan)
  freeMeasure = setupFreeMeasure(model, drawing, plan)
  // Ein Klick kann nur eins bedeuten: Die beiden Mess-Werkzeuge schalten sich gegenseitig aus
  distance.addEventListener('change', () => {
    if (distance.checked && measure.checked) measure.click()
    freeMeasure.setMeasuring(distance.checked)
  })
  if (hasPlan) {
    overlay = setupPlanOverlay(model.plan, drawing, plan)
    measure.addEventListener('change', () => {
      if (measure.checked && distance.checked) distance.click()
      overlay.setMeasuring(measure.checked)
    })
    dimensions.addEventListener('change', () => overlay.setChains(dimensions.checked))
  }

  const update = () => {
    if (planMode && select.value === '' && multiLevel) select.value = String(model.selectedLevel ?? 0)
    allOption.disabled = planMode
    const selected = select.value === '' ? -1 : Number(select.value)
    model.levels.forEach((level, index) => {
      level.group.visible = !multiLevel || (selected < 0
        ? level.viewable
        : planMode || only.checked ? index === selected : index <= selected && (level.viewable || index === selected))
    })
    for (const ceiling of model.ceilings) ceiling.visible = ceilings.checked && !planMode
    state.showFurniture = furnitureBox.checked
    for (const piece of model.furniture) piece.visible = state.showFurniture
    for (const layer of model.layers) for (const object of layer.objects) object.visible = layer.visible
    only.hidden = planMode || !multiLevel
    ceilings.hidden = planMode || model.ceilings.length === 0
    previous.hidden = next.hidden = !multiLevel
    previous.disabled = selected <= 0 && (planMode || selected === 0)
    next.disabled = selected >= model.levels.length - 1 || selected < 0 && planMode
    const level = model.levels[Math.max(selected, 0)]
    if (level !== currentLevel) freeMeasure.reset()
    currentLevel = level
    distance.hidden = !planMode
    measure.hidden = dimensions.hidden = !planMode || !hasPlan
    const cut = planMode && model.cutHeight && level ? model.cutHeight(level) : null
    renderer.localClippingEnabled = cut !== null
    if (cut !== null) cutPlane.constant = cut
    scene.traverse(object => {
      if (object.isMesh) for (const material of [object.material].flat()) material.clippingPlanes = cut !== null ? [cutPlane] : null
    })
    tidySeparators()
    render()
  }
  const step = delta => {
    if (!multiLevel) return
    const current = select.value === '' ? (delta > 0 ? -1 : model.levels.length) : Number(select.value)
    const target = Math.min(Math.max(current + delta, 0), model.levels.length - 1)
    select.value = String(target)
    update()
  }
  // Ebenenwechsel behält Zoom und Ausschnitt, „Fit“ zeigt wieder alles
  select.addEventListener('change', update)
  only.addEventListener('change', update)
  ceilings.addEventListener('change', update)
  furnitureBox.addEventListener('change', update)
  previous.addEventListener('click', () => step(-1))
  next.addEventListener('click', () => step(1))
  for (const button of modeButtons) {
    button.addEventListener('click', () => {
      planMode = button.dataset.mode === 'plan'
      modeButtons.forEach(b => b.classList.toggle('on', b === button))
      camera = planMode ? orthographic : perspective
      controls.object = camera
      controls.enableRotate = !planMode
      // Im Plan mit der linken Maustaste verschieben
      controls.mouseButtons.LEFT = planMode ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE
      controls.screenSpacePanning = true
      update(); fit()
    })
  }
  // Pfeiltasten hoch/runter blättern durch die Ebenen
  window.addEventListener('keydown', event => {
    if (event.target === select) return
    if (event.key === 'PageUp' || event.key === 'ArrowUp') { step(1); event.preventDefault() }
    if (event.key === 'PageDown' || event.key === 'ArrowDown') { step(-1); event.preventDefault() }
  })
  document.getElementById('fit').addEventListener('click', fit)
  // Später geladene Möbel bekommen ihre Schnittebene und Sichtbarkeit
  model.furnitureLoaded.then(update)
  update()
}

/** Trennstriche nur zwischen sichtbaren Knöpfen (nicht am Anfang, nicht doppelt). */
function tidySeparators() {
  const separators = [...document.querySelectorAll('#toolbar .sep')]
  separators.forEach(sep => { sep.hidden = false })
  let previousVisible = null
  const walk = node => {
    for (const child of node.children) {
      if (child.hidden) continue
      if (child.classList.contains('sep')) {
        if (!previousVisible || previousVisible.classList.contains('sep')) child.hidden = true
        else previousVisible = child
      } else if (child.classList.contains('group')) walk(child)
      else if (!child.classList.contains('popup')) previousVisible = child
    }
  }
  walk(document.getElementById('toolbar'))
  if (previousVisible?.classList.contains('sep')) previousVisible.hidden = true
}

/** Knopf zum Ein-/Ausschalten (Klasse „on“) mit checked und change-Ereignis wie eine Checkbox. */
function toggleButton(id) {
  const button = document.getElementById(id)
  Object.defineProperty(button, 'checked', { get: () => button.classList.contains('on') })
  button.addEventListener('click', () => {
    button.classList.toggle('on')
    button.dispatchEvent(new Event('change'))
  })
  return button
}

/** Layer (DXF) bzw. Kategorien (IFC) als Liste zum Ein- und Ausblenden unter einem Knopf. */
function setupLayers(model, update) {
  const button = document.getElementById('layers')
  const panel = document.getElementById('layer-panel')
  button.hidden = model.layers.length === 0
  if (model.layers.length === 0) return
  button.dataset.tip = model.layersTitle || 'Layers'
  const list = document.createElement('div')
  const actions = document.createElement('div')
  actions.className = 'layer-actions'
  for (const [text, visible] of [['All', true], ['None', false]]) {
    const action = document.createElement('button')
    action.textContent = text
    action.addEventListener('click', () => {
      model.layers.forEach((layer, index) => { layer.visible = visible; list.children[index].querySelector('input').checked = visible })
      update()
    })
    actions.appendChild(action)
  }
  for (const layer of model.layers) {
    const row = document.createElement('label')
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: layer.visible })
    box.addEventListener('change', () => { layer.visible = box.checked; update() })
    const swatch = document.createElement('span')
    swatch.className = 'swatch'
    if (layer.color === 'foreground') swatch.style.background = 'var(--fg, #222)'
    else if (layer.color) swatch.style.background = layer.color
    else swatch.hidden = true
    row.append(box, swatch, document.createTextNode(`${layer.name} (${layer.count ?? layer.objects.length})`))
    list.appendChild(row)
  }
  panel.append(actions, list)
  button.addEventListener('click', event => {
    panel.hidden = !panel.hidden
    event.stopPropagation()
  })
  document.addEventListener('click', event => {
    if (!panel.contains(event.target)) panel.hidden = true
  })
}

function fit() {
  // Nur sichtbare Teile (Box3.setFromObject zählt auch ausgeblendete mit)
  const bounds = new THREE.Box3()
  scene.updateMatrixWorld(true)
  scene.traverseVisible(object => {
    if (object.isMesh || object.isLine || object.isLineSegments || object.isPoints) bounds.union(new THREE.Box3().setFromObject(object))
  })
  // Texte (DXF) gehören zur Zeichnung, auch wenn kein Strich bis zu ihnen reicht
  for (const label of labels) if (label.textHeight && label.level.group.visible && (!label.layer || label.layer.visible)) bounds.expandByPoint(label.position)
  if (bounds.isEmpty()) return
  const center = bounds.getCenter(new THREE.Vector3())
  const size = bounds.getSize(new THREE.Vector3())
  const extent = Math.max(size.x, size.y, size.z, 1e-6)
  if (planMode) {
    const { clientWidth: w, clientHeight: h } = view
    const aspect = w / Math.max(h, 1)
    // Links und oben Platz für die Maßketten lassen (Pixel), aber nie mehr als ein Drittel des Fensters
    const margin = overlay?.margin() ?? { left: 0, top: 0 }
    const mx = Math.min(margin.left / w, 0.33), my = Math.min(margin.top / Math.max(h, 1), 0.33)
    const half = Math.max(size.z / 2 / (1 - my), size.x / 2 / aspect / (1 - mx), extent * 0.01) * (margin.left ? 1.04 : 1.1)
    center.x -= half * aspect * mx
    center.z -= half * my
    Object.assign(orthographic, { left: -half * aspect, right: half * aspect, top: half, bottom: -half, zoom: 1 })
    orthographic.position.set(center.x, bounds.max.y + extent, center.z)
    orthographic.near = extent * 0.01
    orthographic.far = size.y + extent * 3
    orthographic.updateProjectionMatrix()
    controls.target.set(center.x, center.y, center.z)
    controls.update()
    render()
    return
  }
  const radius = size.length() / 2
  const distance = radius / Math.sin(THREE.MathUtils.degToRad(perspective.fov / 2))
  // Von schräg vorne oben, Blick wie in der 3D-Ansicht von Sweet Home 3D
  perspective.position.copy(center).add(new THREE.Vector3(0.45, 0.6, 0.65).normalize().multiplyScalar(distance))
  perspective.near = Math.max(distance / 1000, 1e-3)
  perspective.far = distance * 10
  perspective.updateProjectionMatrix()
  controls.target.copy(center)
  controls.update()
  render()
}

// --- Tooltips: Der eingebettete Browser der IDE zeigt `title` nicht an, deshalb eigene (data-tip, wie SCAD Sphere) ---

for (const element of document.querySelectorAll('[title]')) {
  element.dataset.tip = element.title
  element.removeAttribute('title')
}
const tooltip = Object.assign(document.createElement('div'), { className: 'tooltip', hidden: true })
document.body.appendChild(tooltip)
let tipTimer = null
let tipTarget = null

document.addEventListener('pointerover', event => {
  const target = event.target.closest?.('[data-tip]')
  if (target === tipTarget) return
  hideTip()
  if (!target) return
  tipTarget = target
  // Kurz warten wie bei IDE-Tooltips; ist schon einer zu sehen, sofort wechseln
  tipTimer = setTimeout(() => showTip(target), tooltip.dataset.recent ? 0 : 450)
})
document.addEventListener('pointerdown', hideTip, true)

function showTip(target) {
  // Über einem offenen Popup (Layer-Liste) stört der Tooltip
  if (!target.isConnected || !target.dataset.tip || !document.getElementById('layer-panel').hidden && target.id === 'layers') return
  tooltip.textContent = target.dataset.tip
  tooltip.hidden = false
  const rect = target.getBoundingClientRect()
  const width = tooltip.offsetWidth
  tooltip.style.left = `${Math.max(4, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 4))}px`
  tooltip.style.top = `${rect.bottom + 6}px`
  tooltip.dataset.recent = '1'
}

function hideTip() {
  clearTimeout(tipTimer)
  tipTarget = null
  if (!tooltip.hidden) {
    tooltip.hidden = true
    setTimeout(() => { if (tooltip.hidden) delete tooltip.dataset.recent }, 400)
  }
}

applyTheme(settings)
main().catch(error => showMessage('The file could not be shown: ' + error.message))
