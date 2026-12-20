// Was die Formate (sh3d.js, ifc.js, dxf.js) vom Viewer brauchen, ohne ihn zu importieren.
export const state = { showFurniture: true, dark: false }

/** Strichfarbe für „Weiß/Schwarz“ (AutoCAD-Farbe 7) im aktuellen Theme. */
export const FOREGROUND = 'foreground'
export const foregroundColor = () => (state.dark ? '#dfe1e5' : '#222222')

let renderCallback = () => {}
export function setRenderCallback(callback) {
  renderCallback = callback
}
export function requestRender() {
  renderCallback()
}

export const encodePath = path => path.split('/').map(encodeURIComponent).join('/')
