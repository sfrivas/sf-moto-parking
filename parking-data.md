# Motorcycle parking data

`public/parking.json` is a local snapshot of the public motorcycle parking map linked by SFMTA. The snapshot was retrieved on December 23, 2026. [SFMTA motorcycle parking page](https://www.sfmta.com/motorcycle-parking) · [City web map](https://sfgov.maps.arcgis.com/apps/mapviewer/index.html?webmap=211b2c897e744219ac68a52c295a200a)

| City map layer | Map records | Published spaces |
| --- | ---: | ---: |
| Metered | 1,962 | 1,962 |
| Unmetered | 144 | 653 |
| Total | 2,106 | 2,615 |

The metered layer follows the web map's `ACTIVE_METER_FLAG = 'M'` filter. A metered feature represents a single marked space, including spaces served by a shared pay station. The snapshot includes the 19 metered features that the map layer classifies as off-street. Multiple features can share a coordinate. [Metered layer](https://services.sfmta.com/arcgis/rest/services/Parking/parking/MapServer/6) · [Web map layer configuration](https://sfgov.maps.arcgis.com/sharing/rest/content/items/211b2c897e744219ac68a52c295a200a/data?f=pjson)

Each unmetered feature has the city's published count for that location. The space count for one location on Duboce Street east of Valencia Street is unavailable and appears as `null`. These counts describe installed spaces. Street references may be approximate or relative to an intersection. [Unmetered layer](https://services.sfmta.com/arcgis/rest/services/Parking/parking/MapServer/5)

## Snapshot fields

- All records include an ID, latitude and longitude in WGS 84, a display address, street, metered status and space count. Metered addresses come from the street number and name. Unmetered addresses come from the street and city location description.
- Metered records include post ID, meter type (`SS` for single-space and `MS` for multi-space), meter status, cap color, jurisdiction and off-street classification. Blockface ID, pay station ID and space number are included where available. [Parking Meters data dictionary](https://data.sf.gov/Transportation/Parking-Meters/8vzz-qzz9)
- Unmetered records include the side of the street plus the curb description and legislation reference where supplied. [Motorcycle Parking – Unmetered data dictionary](https://data.sf.gov/Transportation/Motorcycle-Parking-Unmetered/egmb-2zhs)
- Neighborhood and supervisor district come from the corresponding DataSF records. The importer checks both identifier and point coordinates before joining those fields. [Parking Meters](https://data.sf.gov/Transportation/Parking-Meters/8vzz-qzz9) · [Motorcycle Parking – Unmetered](https://data.sf.gov/Transportation/Motorcycle-Parking-Unmetered/egmb-2zhs)

## Refresh the snapshot

```sh
python3 scripts/parking-download.py
```

The script uses Python's standard library and needs network access to SFMTA and DataSF. It checks both map layers against their server-side record counts before replacing the snapshot.
