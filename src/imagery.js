import TileLayer from 'ol/layer/Tile'
import XYZ from 'ol/source/XYZ'

export function addImagery(map, streets) {
  const overview = new TileLayer({
    visible: false,
    source: new XYZ({
      url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',
      maxZoom: 16,
      attributions:
        '<a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USDA / USGS The National Map</a>',
    }),
  })
  // Keep the overview underneath the county layer for gaps along the shoreline.
  const detail = new TileLayer({
    visible: false,
    minZoom: 16,
    extent: [-13638778.970239084, 4538545.393092945, -13618617.416399552, 4557793.994711623],
    source: new XYZ({
      url: 'https://tiles.arcgis.com/tiles/tdQLEzq0fgVElWN3/arcgis/rest/services/SanFrancisco_6in/MapServer/tile/{z}/{y}/{x}',
      maxZoom: 20,
      attributions:
        '<a href="https://www.arcgis.com/home/item.html?id=74e8aab9579745919968d2dd27c71ae6">· SF aerial, Parks Conservancy 2018</a>',
    }),
  })
  map.addLayer(overview)
  map.addLayer(detail)

  const mapButton = document.querySelector('#streets')
  const satelliteButton = document.querySelector('#satellite')
  const status = document.querySelector('#imagery-status')
  function select(satellite) {
    mapButton.ariaPressed = String(!satellite)
    satelliteButton.ariaPressed = String(satellite)
    map.getTargetElement().classList.toggle('satellite', satellite)
    streets.setVisible(!satellite)
    overview.setVisible(satellite)
    detail.setVisible(satellite)
    status.hidden = true
  }
  mapButton.onclick = () => select(false)
  satelliteButton.onclick = () => select(true)

  let timer
  overview.getSource().on('tileloaderror', () => {
    if (!overview.getVisible()) return
    select(false)
    status.textContent = 'Imagery unavailable. Switched back to Map.'
    status.hidden = false
    clearTimeout(timer)
    timer = setTimeout(() => {
      status.hidden = true
    }, 5000)
  })
}
