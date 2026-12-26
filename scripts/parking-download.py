#!/usr/bin/env python3
"""Refresh the local snapshot of the SFMTA Motorcycle Parking web map."""

from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from urllib.parse import urlencode
from urllib.request import urlopen


ARCGIS = "https://services.sfmta.com/arcgis/rest/services/Parking/parking/MapServer"
DATASF = "https://data.sfgov.org/resource"
SNAPSHOT = Path(__file__).resolve().parents[1] / "public" / "parking.json"
LAYERS = {
    True: (
        6,
        "ACTIVE_METER_FLAG = 'M'",
        "POST_ID,STREET_NAME,STREET_NUM,MS_PAY_STATION_ID,MS_SPACE_NUM,"
        "METER_TYPE,ON_OFFSTREET_TYPE,JURISDICTION,BLOCKFACE_ID,"
        "CAP_COLOR,ACTIVE_METER_FLAG",
    ),
    False: (5, "1=1", "STREET,SIDE,LOCATION_,Z_OF_UNMET,LEGISLATIO,DESCRIPTIO"),
}
SIDES = {
    "N": "North",
    "NS": "North",
    "E": "East",
    "ES": "East",
    "S": "South",
    "SS": "South",
    "W": "West",
    "WS": "West",
}


def read_json(endpoint, **params):
    with urlopen(f"{endpoint}?{urlencode(params)}", timeout=30) as response:
        result = json.load(response)
    if isinstance(result, dict) and "error" in result:
        raise RuntimeError(f"{endpoint}: {result['error']}")
    return result


def read_features(metered):
    layer, where, fields = LAYERS[metered]
    endpoint = f"{ARCGIS}/{layer}/query"
    count = read_json(endpoint, f="json", where=where, returnCountOnly="true")["count"]
    rows = []

    while len(rows) < count:
        result = read_json(
            endpoint,
            f="json",
            where=where,
            outFields=f"OBJECTID,{fields}",
            outSR=4326,
            orderByFields="OBJECTID ASC",
            resultOffset=len(rows),
            resultRecordCount=2000,
        )
        rows.extend(result["features"])
        if not result.get("exceededTransferLimit") or not result["features"]:
            break

    object_ids = {row["attributes"]["OBJECTID"] for row in rows}
    if not count or len(rows) != count or len(object_ids) != count:
        raise RuntimeError(f"ArcGIS layer {layer} expected {count} unique features")
    return rows


def read_neighborhoods(metered):
    dataset, key = ("8vzz-qzz9", "post_id") if metered else ("egmb-2zhs", "objectid")
    params = {"$select": f"{key},analysis_neighborhood,supervisor_district,shape", "$limit": 10000}
    if metered:
        params["$where"] = "upper(cap_color) = 'BLACK'"
    records = read_json(f"{DATASF}/{dataset}.json", **params)
    return {row[key]: row for row in records}


def cleaned(value):
    return " ".join((value or "").split())


def street_label(value):
    label = cleaned(value).rstrip(".").title()
    label = re.sub(r"\b0?(\d+)(St|Nd|Rd|Th)\b", lambda word: word[1] + word[2].lower(), label)
    return re.sub(r"(?<=\s)(And|At|Of|To)(?=\s)", lambda word: word[0].lower(), label)


def unmetered_address(street, raw_location):
    location = cleaned(raw_location)
    if not location:
        return street
    if re.match(r"^\d+\b(?!\s+(?:to|feet|ft)\b)", location, re.I):
        return street_label(location)

    match = re.fullmatch(r"([NESW])(?:\.|(?=\s))\s*(?:(SIDE\s+)?OF\s+)?(.+)", location, re.I)
    if match:
        direction = SIDES[match[1].upper()].lower()
        qualifier = "side of" if match[2] else "of"
        location = f"{direction} {qualifier} {street_label(match[3])}"
    else:
        location = street_label(location)
        location = re.sub(
            r"^(North|South|East|West|Between|From)\b",
            lambda word: word[0].lower(),
            location,
        )
    return f"{street}, {location}"


def normalize(feature, metered, neighborhoods):
    fields, point = feature["attributes"], feature["geometry"]
    lng, lat = point["x"], point["y"]
    if not (-123 < lng < -122 and 37 < lat < 38):
        raise ValueError(f"Invalid parking point {fields['OBJECTID']}: {point}")

    row = {"lat": round(lat, 9), "lng": round(lng, 9), "metered": metered}
    if metered:
        street = street_label(fields["STREET_NAME"])
        meter_id = cleaned(fields["POST_ID"])
        row.update(
            id=f"meter-{meter_id}",
            street=street,
            address=f"{int(fields['STREET_NUM'])} {street}",
            spaces=1,
            meterId=meter_id,
            meterType=fields["METER_TYPE"],
            meterStatus=fields["ACTIVE_METER_FLAG"],
            capColor=fields["CAP_COLOR"],
            jurisdiction=fields["JURISDICTION"],
            offStreet=fields["ON_OFFSTREET_TYPE"] == "OFF",
        )
        if fields["BLOCKFACE_ID"] is not None:
            row["blockfaceId"] = int(fields["BLOCKFACE_ID"])
        if fields["MS_PAY_STATION_ID"] not in ("-", None):
            row["payStationId"] = fields["MS_PAY_STATION_ID"]
            row["spaceNumber"] = int(fields["MS_SPACE_NUM"])
        neighborhood_key = meter_id
    else:
        street = street_label(fields["STREET"])
        side = cleaned(fields["SIDE"])
        count = fields["Z_OF_UNMET"]
        if count is not None and (count < 1 or count != int(count)):
            raise ValueError(f"Invalid space count for feature {fields['OBJECTID']}: {count}")
        row.update(
            id=f"unmetered-{fields['OBJECTID']}",
            street=street,
            address=unmetered_address(street, fields["LOCATION_"]),
            spaces=int(count) if count is not None else None,
            side=SIDES.get(side, side),
        )
        for key, field in [("description", "DESCRIPTIO"), ("legislation", "LEGISLATIO")]:
            if value := cleaned(fields[field]):
                row[key] = value
        neighborhood_key = str(fields["OBJECTID"])

    neighborhood = neighborhoods.get(neighborhood_key, {})
    coordinates = neighborhood.get("shape", {}).get("coordinates")
    if coordinates and abs(coordinates[0] - lng) < 0.00001 and abs(coordinates[1] - lat) < 0.00001:
        if label := neighborhood.get("analysis_neighborhood"):
            row["neighborhood"] = label
        if district := neighborhood.get("supervisor_district"):
            row["supervisorDistrict"] = int(district)
    return row


def main():
    with ThreadPoolExecutor() as pool:
        features = {metered: pool.submit(read_features, metered) for metered in LAYERS}
        neighborhoods = {metered: pool.submit(read_neighborhoods, metered) for metered in LAYERS}
        rows = []
        for metered in LAYERS:
            index = neighborhoods[metered].result()
            rows.extend(normalize(feature, metered, index) for feature in features[metered].result())
    if len({row["id"] for row in rows}) != len(rows):
        raise RuntimeError("Duplicate parking identifiers in the source")

    rows.sort(key=lambda row: (row["address"].casefold(), row["id"]))
    contents = ",\n".join("  " + json.dumps(row, ensure_ascii=False, allow_nan=False) for row in rows)
    SNAPSHOT.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=SNAPSHOT.parent, delete=False) as handle:
        temporary = Path(handle.name)
        try:
            handle.write(f"[\n{contents}\n]\n")
            handle.close()
            temporary.chmod(0o644)
            temporary.replace(SNAPSHOT)
        finally:
            temporary.unlink(missing_ok=True)
    known_spaces = sum(row["spaces"] or 0 for row in rows)
    unknown_counts = sum(row["spaces"] is None for row in rows)
    print(f"{len(rows):,} records, {known_spaces:,} known spaces, {unknown_counts} unknown counts")


if __name__ == "__main__":
    main()
