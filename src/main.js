import '@fontsource-variable/inter'
import '@fontsource-variable/inter/wght-italic.css'
import { createIcons, Search, X, MapPin, Info, Scan, Plus, Minus, Navigation } from 'lucide'
import { createMap } from './map'
import { miles, nearest } from './geo'
import { mountSearch } from './search'
import { mountGoogleSearch } from './google'
import './style.css'

const $ = (selector) => document.querySelector(selector)
const filters = [$('#unmetered'), $('#metered')]
const dialog = $('dialog')
createIcons({ icons: { Search, X, MapPin, Info, Scan, Plus, Minus, Navigation } })
$('#info').onclick = () => dialog.showModal()
dialog.onclick = (event) => {
  const rect = dialog.getBoundingClientRect()
  if (
    event.target === dialog &&
    (event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom)
  )
    dialog.close()
}

function warning() {
  $('#status').textContent = 'Unable to load map data. Refresh to try again.'
  $('#status').hidden = false
}

let all = [],
  destination = null,
  selected = null
const map = createMap((spot) => {
  selected = spot
  render()
}, warning)

function render(reset = false) {
  const visible = all.filter((p) => filters[Number(p.metered)].ariaPressed === 'true')
  if (destination) selected = nearest(destination, visible)
  $('#details').hidden = !selected
  const distance = destination && selected ? miles(destination, selected) : null
  const label = distance === null ? '' : (distance < 0.005 ? '< 0.01' : distance.toFixed(2)) + ' mi'
  if (selected) {
    $('#caption').textContent = destination ? 'Nearest parking · ' + label : 'Motorcycle parking'
    $('#street').textContent = selected.address
    const n = selected.spaces
    const count = n === null ? 'Space count unavailable' : n + (n === 1 ? ' space' : ' spaces')
    $('#metadata').textContent = (selected.metered ? 'Metered' : 'Unmetered') + ' · ' + count
    $('#directions').href =
      'https://www.google.com/maps/dir/?api=1&destination=' + selected.lat + ',' + selected.lng
  }
  map.show(visible, selected, selected && destination, label, reset)
}
render()
const provider = import.meta.env.VITE_SEARCH_PROVIDER || 'local'
const choose = (item) => {
  destination = item
  render()
}
function clear(reset) {
  search.clear()
  destination = selected = null
  render(reset)
}
const search =
  provider === 'google' ? mountGoogleSearch(choose, clear) : mountSearch(provider, choose, clear)
$('#close').onclick = () => clear(!!destination)
$('#reset').onclick = () => clear(true)

fetch('/parking.json')
  .then((response) => response.json())
  .then((data) => {
    all = data
    render()
  })
  .catch(warning)

filters.forEach((button, index) => {
  button.onclick = () => {
    button.ariaPressed = String(button.ariaPressed !== 'true')
    if (button.ariaPressed === 'false') filters[1 - index].ariaPressed = 'true'
    selected = null
    render()
  }
})
