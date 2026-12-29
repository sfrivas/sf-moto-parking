import 'ol/ol.css'
import { createElement, DollarSign, LockOpen } from 'lucide'
import Map from 'ol/Map'
import View from 'ol/View'
import { Attribution } from 'ol/control'
import { defaults } from 'ol/interaction'
import VectorTileLayer from 'ol/layer/VectorTile'
import { fromLonLat, transformExtent } from 'ol/proj'
import { boundingExtent } from 'ol/extent'
import { applyStyle } from 'ol-mapbox-style'
import style from './style'
import { addImagery } from './imagery'

const project = ({ lng, lat }) => fromLonLat([lng, lat])
const home = () => ({
  center: fromLonLat([window.innerWidth < 640 ? -122.415 : -122.428, 37.7805]),
  zoom: window.innerWidth < 640 ? 13.25 : 13.6,
})
const automaticMaxZoom = 19
const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 420

export function createMap(onSelect, onError) {
  const layer = new VectorTileLayer({ declutter: true })
  applyStyle(layer, style).catch(onError)
  const view = new View({
    ...home(),
    minZoom: 12,
    maxZoom: 21,
    enableRotation: false,
    extent: transformExtent(style.sources.openmaptiles.bounds, 'EPSG:4326', 'EPSG:3857'),
  })
  const map = new Map({
    target: 'map',
    layers: [layer],
    view,
    interactions: defaults({ altShiftDragRotate: false, pinchRotate: false }),
    controls: [new Attribution({ collapsible: false })],
  })

  addImagery(map, layer)

  const meteredIcon = createElement(DollarSign)
  const unmeteredIcon = createElement(LockOpen)
  document.querySelector('#metered .symbol').append(meteredIcon)
  document.querySelector('#unmetered .symbol').append(unmeteredIcon)

  const overlay = document.createElement('div')
  overlay.className = 'overlay'
  map.getViewport().append(overlay)
  const line = document.createElement('div')
  line.className = 'line'
  overlay.append(line)
  const pin = document.createElement('div')
  pin.className = 'pin'
  pin.setAttribute('role', 'img')
  const badge = document.createElement('div')
  badge.className = 'distance'
  overlay.append(pin, badge)

  let candidates = [],
    markers = [],
    destination,
    selected
  function marker(item) {
    const el = document.createElement('button')
    el.className = 'symbol spot' + (item.metered ? '' : ' free')
    if (selected) el.classList.add('selected')
    el.append(
      (item.metered ? meteredIcon : unmeteredIcon).cloneNode(true),
      String(item.spaces ?? '–'),
    )
    const capacity =
      item.spaces == null
        ? 'Space count unavailable'
        : item.spaces + (item.spaces === 1 ? ' space' : ' spaces')
    el.title = (item.metered ? 'Metered' : 'Unmetered') + ' · ' + item.address + ' · ' + capacity
    el.setAttribute('aria-label', el.title)
    if (!selected) el.addEventListener('click', () => onSelect(item))
    else el.tabIndex = -1
    overlay.append(el)
    return el
  }
  function place(element, [x, y]) {
    element.style.left = x + 'px'
    element.style.top = y + 'px'
  }
  function position() {
    for (const { el, coord } of markers) place(el, map.getPixelFromCoordinate(coord))
    if (!destination) return
    const a = map.getPixelFromCoordinate(project(destination))
    const b = map.getPixelFromCoordinate(project(selected))
    // Flip the pin away from a nearby marker, keeping its tip at the destination.
    const below = Math.abs(a[0] - b[0]) < 66 && b[1] < a[1] && a[1] - b[1] < 80
    pin.classList.toggle('below', below)
    const clearance = Math.max(0, 26 - Math.abs(a[1] - b[1]))
    const offset = Math.abs(a[0] - b[0]) < 42 ? clearance : 0
    place(pin, [a[0], a[1] + (below ? offset : -offset)])
    place(line, a)
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    line.style.width = length + 'px'
    line.style.transform = 'rotate(' + Math.atan2(b[1] - a[1], b[0] - a[0]) + 'rad)'
    // Leave the midpoint clear when the badge would cover either end of a short line.
    const x = (a[0] + b[0]) / 2
    const y = (a[1] + b[1]) / 2
    const dx = Math.abs(a[0] - b[0])
    const dy = Math.abs(a[1] - b[1])
    if (dx < 176 && dy < (a[1] > b[1] ? 150 : 95)) {
      if (dx < 95) {
        const side = x > map.getSize()[0] / 2 ? -1 : 1
        place(badge, [x + side * (88 + dx / 2), y])
      } else {
        place(badge, [x, Math.min(a[1] - 76, b[1] - 52)])
      }
    } else {
      place(badge, [x, y])
    }
  }
  // Retain a geographically accurate sample at each scale. Searches always
  // consider the complete dataset, including points hidden by this spacing.
  function draw() {
    if (!map.getPixelFromCoordinate(view.getCenter())) return
    for (const { el } of markers) el.remove()
    markers = []
    const [w, h] = map.getSize()
    // Reserve space for two-digit pills and a 44px-high touch target.
    const gap = Math.max(0, 78 - (view.getZoom() - 13) * 10)
    // Do not show a clipped count or obscure map controls when the view settles.
    const viewport = map.getTargetElement().getBoundingClientRect()
    const controls = [...document.querySelectorAll('#legend, #controls, #basemap')].map((el) =>
      el.getBoundingClientRect(),
    )
    const taken = []
    for (const item of selected ? [selected] : candidates) {
      const coord = project(item)
      const [x, y] = map.getPixelFromCoordinate(coord)
      if (
        !selected &&
        (x < 33 ||
          y < 23 ||
          x > w - 33 ||
          y > h - 37 ||
          controls.some(
            (rect) =>
              x + viewport.left > rect.left - 35 &&
              x + viewport.left < rect.right + 35 &&
              y + viewport.top > rect.top - 24 &&
              y + viewport.top < rect.bottom + 24,
          ) ||
          taken.some(
            ([i, j]) =>
              (Math.abs(x - i) < 68 && Math.abs(y - j) < 46) ||
              (x - i) ** 2 + (y - j) ** 2 < gap ** 2,
          ))
      )
        continue
      taken.push([x, y])
      const el = marker(item)
      if (x < 0 || y < 0 || x > w || y > h) el.tabIndex = -1
      markers.push({ el, coord })
    }
    position()
  }
  function fitSelection(time) {
    const coords = [project(selected)]
    if (destination) coords.push(project(destination))
    const [width, height] = map.getSize()
    const details = document.querySelector('#details').getBoundingClientRect()
    const viewport = map.getTargetElement().getBoundingClientRect()
    const compact = details.width > width * 0.65
    const bottom = viewport.bottom - details.top + 42
    const left = details.right - viewport.left + 48
    view.fit(boundingExtent(coords), {
      duration: time,
      maxZoom: destination ? automaticMaxZoom : Math.max(automaticMaxZoom, view.getZoom()),
      padding: compact
        ? [Math.max(55, Math.min(120, height - bottom - 48)), 55, bottom, 55]
        : [
            Math.min(height * 0.44, 124),
            Math.max(94, Math.min(width * 0.13, 140)),
            Math.min(height * 0.18, 110),
            left,
          ],
    })
  }
  map.on('postrender', position)
  map.on('moveend', draw)
  map.on('change:size', () => {
    if (selected) fitSelection(0)
    map.once('postrender', draw)
  })
  map.once('postrender', draw)
  document.querySelector('#plus').onclick = () =>
    view.animate({ zoom: view.getZoom() + 1, duration: 220 })
  document.querySelector('#minus').onclick = () =>
    view.animate({ zoom: view.getZoom() - 1, duration: 220 })
  return {
    show(items, parking, target, label, reset) {
      // Prefer the higher-capacity location when labels collide. Never combine counts.
      candidates = [...items].sort((a, b) => (b.spaces ?? 0) - (a.spaces ?? 0))
      selected = parking
      destination = target
      pin.hidden = line.hidden = badge.hidden = !target
      if (target) {
        const destinationLabel = [target.name, target.address].filter(Boolean).join(', ')
        pin.setAttribute(
          'aria-label',
          destinationLabel ? 'Destination at ' + destinationLabel : 'Selected destination',
        )
        badge.textContent = label
      }
      draw()
      view.cancelAnimations()
      if (parking) {
        fitSelection(duration)
      } else if (reset) view.animate({ ...home(), duration })
    },
  }
}
