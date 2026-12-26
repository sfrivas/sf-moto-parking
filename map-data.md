# San Francisco basemap

The app serves 425 local vector tiles from `public/map/tiles`. The tile extract covers the San Francisco area from `[-122.65, 37.63]` to `[-122.26, 37.90]` at zoom levels 10 through 14. OpenLayers reuses the zoom-14 geometry at closer scales. The detailed building layer covers San Francisco proper and its immediate surroundings.

The extract uses the `20261220_080001_pt` OpenFreeMap snapshot and retains the OpenMapTiles geometry and properties the map style uses. It includes a curated set of San Francisco neighborhood and park label anchors for the overview. The tiles occupy about 11 MiB. Labels use the Inter Variable font bundled with the app under the SIL Open Font License. [Font license](public/map/inter-license.txt)

Map data © OpenStreetMap contributors, available under the Open Data Commons Open Database License. Tile data uses the OpenMapTiles schema and comes from OpenFreeMap. [OpenStreetMap attribution](https://www.openstreetmap.org/copyright) · [ODbL](https://opendatacommons.org/licenses/odbl/1-0/) · [OpenMapTiles](https://openmaptiles.org/) · [OpenFreeMap](https://openfreemap.org/)

To recreate the extract from the current OpenFreeMap snapshot, run `python3 scripts/map-download.py` from the project directory.

## Optional Satellite view

OpenLayers requests aerial tiles only when Satellite is selected. The overview uses [USDA and USGS National Map orthoimagery](https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer). Above zoom 16, [San Francisco County imagery hosted by the Golden Gate National Parks Conservancy](https://www.arcgis.com/home/item.html?id=74e8aab9579745919968d2dd27c71ae6) provides six-inch photography captured in June 2018. Coverage and image dates vary. The imagery is historical and does not show current parking occupancy.
