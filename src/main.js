import '@fontsource-variable/inter'
import '@fontsource-variable/inter/wght-italic.css'
import { createIcons, Search, X, MapPin, Info, Scan, Plus, Minus, Navigation } from 'lucide'
import { createMap } from './map'
import { miles, nearest } from './geo'
import { preloadAddresses } from './addresses'
import { searchDestinations } from './destinations'
import { searchPhoton } from './photon'
import './style.css'

const $ = (selector) => document.querySelector(selector)
const input = $('#address')
const list = $('#matches')
// Mobile keyboards can shrink the visual viewport without resizing the page.
function fitSuggestions() {
  if (list.hidden || !window.visualViewport) return
  const { height, offsetTop } = window.visualViewport
  const available = height + offsetTop - list.getBoundingClientRect().top - 8
  list.style.setProperty('--visible-space', Math.max(0, available) + 'px')
}
window.visualViewport?.addEventListener('resize', fitSuggestions)
window.visualViewport?.addEventListener('scroll', fitSuggestions)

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
const usePhoton = provider === 'photon'
if (usePhoton) {
  $('#search-source').textContent =
    'Searches are sent to Photon, powered by OpenStreetMap. Parking data stays local.'
} else {
  preloadAddresses().catch(() => {}) // The next search retries and reports errors.
}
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

let results = [],
  active = -1,
  generation = 0
let searchTimer, request
function hide() {
  clearTimeout(searchTimer)
  request?.abort()
  request = null
  input.removeAttribute('aria-busy')
  generation++
  active = -1
  results = []
  list.hidden = true
  input.setAttribute('aria-expanded', 'false')
  input.removeAttribute('aria-activedescendant')
}

function clear(reset) {
  hide()
  input.value = ''
  $('#clear').hidden = true
  destination = selected = null
  render(reset)
}
$('#clear').onclick = () => {
  clear(true)
  input.focus()
}
$('#close').onclick = () => clear(!!destination)
$('#reset').onclick = () => clear(true)

function choose(item) {
  hide()
  input.value = item.name || item.address
  destination = item
  input.blur()
  render()
}
async function search(submit = false) {
  hide()
  const query = input.value.trim()
  $('#clear').hidden = !input.value
  if (!query) {
    if (destination) clear(true)
    return
  }
  const token = generation
  if (usePhoton && !submit && query.length >= 2) {
    searchTimer = setTimeout(() => getResults(query, token, false), 350)
    return
  }
  await getResults(query, token, submit)
}

async function getResults(query, token, submit) {
  let items
  try {
    if (usePhoton) {
      const controller = new AbortController()
      request = controller
      input.setAttribute('aria-busy', 'true')
      const timeout = setTimeout(() => controller.abort(), 8000)
      try {
        items = await searchPhoton(query, controller.signal)
      } finally {
        clearTimeout(timeout)
      }
    } else {
      items = await searchDestinations(query)
    }
  } catch {
    items = null
  }
  if (generation !== token) return
  input.removeAttribute('aria-busy')
  request = null
  if (submit && items?.length) return choose(items[0])
  results = items || []
  list.replaceChildren()
  if (!results.length) {
    const message = document.createElement('p')
    message.textContent = !items
      ? 'Could not load results. Try again.'
      : query.length < 2
        ? 'Keep typing to search San Francisco.'
        : 'No matching places or addresses in San Francisco.'
    list.append(message)
  }
  results.forEach((item, index) => {
    const option = document.createElement('div')
    option.id = 'option-' + index
    option.setAttribute('role', 'option')
    const city = document.createElement('small')
    option.append($('.city svg').cloneNode(true))
    if (item.name) {
      const label = document.createElement('span')
      label.className = 'place'
      city.textContent =
        [item.address, 'San Francisco, CA'].filter(Boolean).join(', ') +
        (item.zip ? ' ' + item.zip : '')
      label.append(item.name, city)
      option.append(label)
    } else {
      city.textContent = 'San Francisco, CA'
      option.append(item.address, city)
    }
    option.onclick = () => choose(item)
    list.append(option)
  })
  list.hidden = false
  fitSuggestions()
  list.scrollTop = 0
  input.setAttribute('aria-expanded', 'true')
}
input.oninput = () => search()
input.onfocus = () => search()
input.onblur = () => {
  hide()
  if (destination) input.value = destination.name || destination.address
}
list.onmousedown = (event) => event.preventDefault()
input.onkeydown = (event) => {
  if (event.key === 'Escape') {
    event.preventDefault()
    hide()
    input.blur()
  } else if (event.key === 'Enter') {
    event.preventDefault()
    if (results.length) choose(results[Math.max(0, active)])
    else search(true)
  } else if (results.length && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault()
    const n = results.length
    active = event.key === 'ArrowDown' ? (active + 1) % n : active <= 0 ? n - 1 : active - 1
    Array.from(list.children).forEach((el, i) =>
      el.setAttribute('aria-selected', String(i === active)),
    )
    const option = list.children[active]
    input.setAttribute('aria-activedescendant', option.id)
    option.scrollIntoView({ block: 'nearest' })
  }
}
document.addEventListener('keydown', (event) => {
  if (event.key === '/' && !dialog.open && document.activeElement !== input) {
    event.preventDefault()
    input.focus()
    input.select()
  }
})
