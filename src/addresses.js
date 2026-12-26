const DATA_URL = `${import.meta.env?.BASE_URL ?? '/'}addresses/`
export const MAX_RESULTS = 8
const LAT_ORIGIN = 37700000
const LNG_ORIGIN = -122520000

const STREET_WORDS = [
  ['ALY', 'ALLEY'],
  ['AVE', 'AV', 'AVENUE'],
  ['BLVD', 'BOULEVARD'],
  ['CIR', 'CIRCLE'],
  ['CT', 'COURT'],
  ['DR', 'DRIVE'],
  ['HL', 'HILL'],
  ['HWY', 'HIGHWAY'],
  ['LN', 'LANE'],
  ['PL', 'PLACE'],
  ['PLZ', 'PLAZA'],
  ['PSGE', 'PASSAGE'],
  ['RD', 'ROAD'],
  ['ST', 'STREET'],
  ['STWY', 'STAIRWAY'],
  ['TER', 'TERR', 'TERRACE'],
  ['TUNL', 'TUNNEL'],
  ['XING', 'CROSSING'],
  ['N', 'NORTH'],
  ['S', 'SOUTH'],
  ['E', 'EAST'],
  ['W', 'WEST'],
]
const aliases = new Map(STREET_WORDS.flatMap((words) => words.map((word) => [word, words])))
const pendingFiles = new Map()
let streetsPromise

export function loadFile(file) {
  if (!pendingFiles.has(file)) {
    const request = fetch(DATA_URL + file)
      .then((response) => {
        if (!response.ok)
          throw new Error(`Could not load San Francisco addresses (${response.status})`)
        return response.json()
      })
      .catch((error) => {
        pendingFiles.delete(file)
        throw error
      })
    pendingFiles.set(file, request)
  }
  return pendingFiles.get(file)
}

export function normalize(text) {
  return text
    .replace(/\b1\s*\/\s*2\b/g, '½')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[.'’]/g, '')
    .replace(/[^A-Z0-9½]+/g, ' ')
    .replace(/\b0+(\d+(?:ST|ND|RD|TH))\b/g, '$1')
    .trim()
}

function streetWordAliases(word, index) {
  if (index === 0 && (word === 'ST' || word === 'SAINT')) return ['ST', 'SAINT']
  const ordinal = word.match(/^(\d+)(?:ST|ND|RD|TH)$/)
  if (ordinal) return [word, ordinal[1]]
  return aliases.get(word) ?? [word]
}

function loadStreets() {
  streetsPromise ??= loadFile('streets.json')
    .then((names) =>
      names.map((address) => ({
        address,
        words: normalize(address).split(' ').map(streetWordAliases),
      })),
    )
    .catch((error) => {
      streetsPromise = undefined
      throw error
    })
  return streetsPromise
}

export async function preloadAddresses() {
  await loadStreets()
}

function matchStreet(street, query) {
  if (query.length === 0) return 0
  if (query.length > street.words.length) return -1

  const last = query.length - 1
  if (!query.slice(0, last).every((word, index) => street.words[index].includes(word))) return -1
  const lastWordAliases = street.words[last]
  if (query.length === street.words.length && lastWordAliases.includes(query[last])) return 0
  return lastWordAliases.some((word) => word.startsWith(query[last])) ? 1 : -1
}

function formatResult(streets, [number, streetId, lat, lng, suffix]) {
  const house = suffix ? `${number} ${suffix}` : number
  return {
    address: `${house} ${streets[streetId].address}`,
    lat: (LAT_ORIGIN + lat) / 1_000_000,
    lng: (LNG_ORIGIN + lng) / 1_000_000,
  }
}

async function searchNumberedAddresses(number, suffix, query) {
  const [streets, records] = await Promise.all([
    loadStreets(),
    loadFile(`number-${number.slice(0, 2)}.json`),
  ])
  const streetScores = streets.map((street) => matchStreet(street, query))
  const matches = []
  for (const record of records) {
    const [houseNumber, streetId, , , houseSuffix] = record
    const house = String(houseNumber)
    // Once a street is present, never substitute a different house number.
    if (house !== number || (suffix && suffix !== houseSuffix)) continue

    let score = streetScores[streetId]
    if (score < 0 && houseSuffix && query[0] === houseSuffix) {
      score = matchStreet(streets[streetId], query.slice(1))
    }
    if (score < 0) continue

    const suffixScore = !suffix && houseSuffix ? 1 : 0
    matches.push({ record, score: score * 2 + suffixScore })
  }
  return matches
    .sort((a, b) => a.score - b.score)
    .slice(0, MAX_RESULTS)
    .map(({ record }) => formatResult(streets, record))
}

async function searchByStreet(query) {
  const streets = await loadStreets()
  const matches = streets
    .map((street, id) => ({ id, score: matchStreet(street, query) }))
    .filter(({ score }) => score >= 0)
    .sort((a, b) => a.score - b.score)
    .slice(0, MAX_RESULTS)
  if (matches.length === 0) return []

  const previews = await loadFile('previews.json')
  const results = []
  const bestScore = matches[0].score
  for (let index = 0; index < MAX_RESULTS; index++) {
    for (const { id, score } of matches) {
      if (score !== bestScore) continue
      const record = previews[id][index]
      if (record) results.push(formatResult(streets, record))
      if (results.length === MAX_RESULTS) return results
    }
  }
  return results
}

export async function searchAddresses(input) {
  const query = normalize(input).replace(/ SAN FRANCISCO(?: CA)?(?: \d{5}(?: \d{4})?)?$/, '')
  if (!query) return []

  const numbered = query.match(/^(\d+)([A-Z½])?(?: (.*))?$/)
  if (numbered) {
    const [, number, suffix, street] = numbered
    return searchNumberedAddresses(
      number.replace(/^0+(?=\d)/, ''),
      suffix,
      street?.split(' ') ?? [],
    )
  }

  return query.length >= 2 ? searchByStreet(query.split(' ')) : []
}
