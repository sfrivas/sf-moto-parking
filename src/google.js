import { importLibrary, setOptions } from '@googlemaps/js-api-loader'
import { bounds } from './geo'
import { isSanFrancisco } from './sf'

const unavailable = 'Google search is unavailable. Refresh to retry.'
const denied = 'Google denied search access. Check the browser key and API restrictions.'

export function mountGoogleSearch(onChoose, clear) {
  const host = document.querySelector('#search')
  document.querySelector('#search-source').textContent =
    'Google Places UI Kit receives your searches. The map uses OpenLayers and parking data stays local.'
  document.querySelector('#google-terms').hidden = false
  host.innerHTML = `
    <div id="google-picker"></div>
    <div id="google-selection" hidden>
      <div id="google-card"></div>
      <button type="button" aria-label="Clear destination and search again">Change</button>
    </div>
    <div role="status" id="google-status"></div>`
  const picker = host.querySelector('#google-picker')
  const selection = host.querySelector('#google-selection')
  const card = host.querySelector('#google-card')
  const status = host.querySelector('#google-status')
  const change = selection.querySelector('button')
  const key = import.meta.env.VITE_GOOGLE_MAPS_API_KEY
  let places, timer

  function reset() {
    clearTimeout(timer)
    card.replaceChildren()
    selection.hidden = true
    picker.hidden = false
    if (places) {
      status.textContent = ''
      // Basic Autocomplete has no public value setter. Reset any unfinished query.
      picker.replaceChildren(makeInput())
    }
  }

  function startOver() {
    clear(true)
    picker.firstElementChild?.focus()
  }
  change.onclick = startOver
  document.addEventListener('keydown', (event) => {
    if (
      event.key !== '/' ||
      document.querySelector('dialog').open ||
      event.composedPath().includes(picker)
    )
      return
    event.preventDefault()
    if (!selection.hidden) startOver()
    else picker.firstElementChild?.focus()
  })

  function makeInput() {
    const input = new places.BasicPlaceAutocompleteElement({
      locationRestriction: { ...bounds },
      includedRegionCodes: ['us'],
      requestedLanguage: 'en',
      placeholder: 'SF place or address',
      description: 'Find a destination in San Francisco',
    })
    input.addEventListener('gmp-error', () => {
      status.textContent = denied
    })
    input.addEventListener('gmp-select', (event) => {
      if (input.isConnected && selection.hidden) showPlace(event.place?.id)
    })
    return input
  }

  function showPlace(id) {
    if (!id) {
      status.textContent = 'Select a place with a street address.'
      return
    }
    // Keep Google's details and attribution visible while using its coordinates.
    // A separate element per selection lets us ignore late replies after reset.
    const details = document.createElement('gmp-place-details-compact')
    details.setAttribute('orientation', 'horizontal')
    details.setAttribute('truncation-preferred', '')
    details.innerHTML = `
      <gmp-place-details-place-request></gmp-place-details-place-request>
      <gmp-place-name></gmp-place-name>
      <gmp-place-attribution></gmp-place-attribution>`
    const fail = (message) => {
      if (!details.isConnected) return
      reset()
      status.textContent = message
    }
    details.addEventListener('gmp-error', () => fail(unavailable), { once: true })
    details.addEventListener(
      'gmp-load',
      () => {
        if (!details.isConnected) return
        clearTimeout(timer)
        const point = details.place?.location?.toJSON()
        if (!point) return fail('No location found. Try a street address.')
        if (!isSanFrancisco(point)) return fail('Choose a destination within San Francisco.')
        status.textContent = ''
        onChoose(point)
      },
      { once: true },
    )
    picker.hidden = true
    selection.hidden = false
    status.textContent = 'Locating destination…'
    timer = setTimeout(() => fail(unavailable), 12000)
    card.replaceChildren(details)
    details.querySelector('gmp-place-details-place-request').setAttribute('place', id)
  }

  async function load() {
    if (!key) {
      status.textContent = 'Google search needs VITE_GOOGLE_MAPS_API_KEY in .env.local.'
      return
    }
    status.textContent = 'Loading Google search…'
    window.gm_authFailure = () => {
      status.textContent = denied
    }
    const timeout = setTimeout(() => {
      status.textContent = unavailable
    }, 12000)
    try {
      setOptions({ key, v: 'weekly', language: 'en', region: 'US' })
      places = await importLibrary('places')
      picker.append(makeInput())
      if (status.textContent !== denied) status.textContent = ''
    } catch {
      places = null
      status.textContent = unavailable
    } finally {
      clearTimeout(timeout)
    }
  }
  load()
  return { clear: reset }
}
