import { preloadAddresses } from './addresses'
import { searchDestinations } from './destinations'
import { searchPhoton } from './photon'

const $ = (selector) => document.querySelector(selector)

export function mountSearch(provider, onChoose, clear) {
  let destination = null
  const usePhoton = provider === 'photon'
  if (usePhoton) {
    $('#search-source').textContent =
      'Searches are sent to Photon, powered by OpenStreetMap. Parking data stays local.'
  } else {
    preloadAddresses().catch(() => {}) // The next search retries and reports errors.
  }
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

  function clearInput() {
    hide()
    input.value = ''
    $('#clear').hidden = true
    destination = null
  }
  $('#clear').onclick = () => {
    clear(true)
    input.focus()
  }
  function choose(item) {
    hide()
    input.value = item.name || item.address
    destination = item
    input.blur()
    onChoose(item)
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
    if (event.key === '/' && !$('dialog').open && document.activeElement !== input) {
      event.preventDefault()
      input.focus()
      input.select()
    }
  })
  return { clear: clearInput }
}
