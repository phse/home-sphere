// Gemeinsames Zeichenwerkzeug für alles, was als SVG über dem Plan liegt (planOverlay.js, freeMeasure.js).
import * as THREE from 'three'

const SVG = 'http://www.w3.org/2000/svg'
const TEXT = 6.3 // ungefähre Breite einer Ziffer

/** view: {element, camera(), active(), level(), render()} */
export function planDrawing(view) {
  const svg = document.getElementById('dims')
  const info = document.getElementById('measure-info')

  const add = (tag, attributes, parent = svg) => {
    const element = document.createElementNS(SVG, tag)
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
    parent.appendChild(element)
    return element
  }
  const lineAt = (a, b, cls, parent) => add('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: cls }, parent)
  /** Winkel zum Lesen von unten oder von rechts (senkrechte Texte laufen von unten nach oben). */
  const readable = angle => (angle > 89.5 ? angle - 180 : angle < -90.5 ? angle + 180 : angle)
  const chipWidth = text => text.length * TEXT + 8

  return {
    svg, info, add, lineAt, readable, chipWidth, textWidth: text => text.length * TEXT,
    /** Grundriss (x, y) → Bildschirm */
    toScreen(x, y) {
      const { clientWidth: w, clientHeight: h } = view.element
      const p = new THREE.Vector3(x, view.level().elevation, y).project(view.camera())
      return [(p.x + 1) / 2 * w, (1 - p.y) / 2 * h]
    },
    toPlan(event) {
      const rect = view.element.getBoundingClientRect()
      const ndc = new THREE.Vector3((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1, 0)
      ndc.unproject(view.camera())
      return [ndc.x, ndc.z]
    },
    pixelsPerUnit() {
      const camera = view.camera()
      return view.element.clientHeight * camera.zoom / Math.max(camera.top - camera.bottom, 1e-9)
    },
    /** Zahl auf einem kleinen Schild, mittig auf der Maßlinie. */
    chip(x, y, angle, text, cls, parent) {
      const width = chipWidth(text)
      const group = add('g', { class: `chip ${cls}`, transform: `translate(${x} ${y}) rotate(${readable(angle)})` }, parent)
      add('rect', { x: -width / 2, y: -7.5, width, height: 15, rx: 4 }, group)
      add('text', { x: 0, y: 3.8 }, group).textContent = text
      return group
    },
    /** Schrägstrich wie in Bauplänen. */
    tick(p, ux, uy, cls, parent) {
      const dx = (ux - uy) * 3.5, dy = (uy + ux) * 3.5
      lineAt({ x: p.x - dx, y: p.y - dy }, { x: p.x + dx, y: p.y + dy }, cls, parent)
    },
    /** Zeile unten: [Wert, Erklärung]-Paare und ein Hinweis, was zu tun ist. */
    showInfo(parts, hint) {
      info.replaceChildren(...parts.map(([value, label]) => {
        const part = document.createElement('span')
        const bold = document.createElement('b')
        bold.textContent = value
        part.append(bold, ` ${label}`)
        return part
      }), ...(hint ? [Object.assign(document.createElement('span'), { className: 'hint', textContent: hint })] : []))
      info.hidden = false
    },
    /** Vor jedem Zeichnen: leere Fläche, Zeile unten aus. */
    clear() {
      svg.replaceChildren()
      info.hidden = true
    },
    /** Ruft click(event) bei einem Klick ohne Verschieben (Ziehen verschiebt den Plan). */
    onClick(click) {
      let down = null
      view.element.addEventListener('pointerdown', event => { down = event.button === 0 ? [event.clientX, event.clientY] : null })
      view.element.addEventListener('pointerup', event => {
        if (down && Math.hypot(event.clientX - down[0], event.clientY - down[1]) <= 4) click(event)
        down = null
      })
    },
  }
}
