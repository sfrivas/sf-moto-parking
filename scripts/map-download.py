#!/usr/bin/env python3
"""Refresh the local OpenFreeMap vector tiles."""

from concurrent.futures import ThreadPoolExecutor
import gzip
import json
import math
from pathlib import Path
from urllib.request import Request, urlopen

BOUNDS = (-122.65, 37.63, -122.26, 37.90)
ZOOMS = range(10, 15)
OUTPUT = Path(__file__).resolve().parents[1] / "public" / "map"
ENDPOINT = "https://tiles.openfreemap.org"
BUILDING_BOUNDS = (-122.52, 37.70, -122.36, 37.82)
OVERVIEW_LABELS = {
    "neighborhood": (
        ("Marina District", -122.43747, 37.80299),
        ("Pacific Heights", -122.43564, 37.79272),
        ("Chinatown", -122.40637, 37.79430),
        ("North Beach", -122.40970, 37.80118),
        ("South of Market", -122.40095, 37.78089),
        ("Haight-Ashbury", -122.44698, 37.77003),
        ("Castro District", -122.43496, 37.76086),
        ("Noe Valley", -122.43208, 37.75159),
        ("Bernal Heights", -122.41421, 37.74100),
        ("Potrero Hill", -122.39803, 37.75965),
        ("Mission Bay", -122.39117, 37.77077),
        ("West Portal", -122.46636, 37.74034),
        ("Glen Park", -122.43447, 37.73428),
        ("Ingleside", -122.45595, 37.72193),
        ("Excelsior", -122.43538, 37.72179),
    ),
    "park": (
        ("Golden Gate Park", -122.4834, 37.7683),
        ("Presidio", -122.4678, 37.7970),
        ("Lands End", -122.5028, 37.7835),
        ("Twin Peaks", -122.4473, 37.7549),
        ("McLaren Park", -122.4195, 37.7194),
        ("Mission Dolores Park", -122.4269, 37.7595),
    ),
}
ATTRIBUTES = {
    "landcover": {"class"},
    "landuse": {"class"},
    "park": {"class", "name", "name:en", "name_en", "rank"},
    "water": {"brunnel"},
    "waterway": {"brunnel", "class"},
    "water_name": {"class", "name", "name:en", "name_en"},
    "transportation": {"brunnel", "class", "ramp", "subclass"},
    "transportation_name": {"class", "name", "name:en", "name_en", "ref"},
    "place": {"class", "name", "name:en", "name_en", "rank"},
}


def fetch(url):
    request = Request(
        url,
        headers={"Accept-Encoding": "gzip", "User-Agent": "sf-moto-parking tile refresh"},
    )
    with urlopen(request, timeout=45) as response:
        payload = response.read()
    return gzip.decompress(payload) if payload.startswith(b"\x1f\x8b") else payload


def read_varint(data, offset):
    value = 0
    shift = 0
    while True:
        byte = data[offset]
        offset += 1
        value |= (byte & 0x7f) << shift
        if byte < 128:
            return value, offset
        shift += 7


def varint(value):
    result = bytearray()
    while value >= 128:
        result.append((value & 0x7f) | 0x80)
        value >>= 7
    result.append(value)
    return bytes(result)


def fields(data):
    """Yield protobuf field numbers, payloads, and original wire bytes."""
    offset = 0
    while offset < len(data):
        start = offset
        key, offset = read_varint(data, offset)
        wire_type = key & 7
        if wire_type == 2:
            length, offset = read_varint(data, offset)
            value = data[offset:offset + length]
            offset += length
        elif wire_type == 0:
            value, offset = read_varint(data, offset)
        else:
            raise ValueError(f"Unexpected wire type {wire_type} in vector tile")
        yield key >> 3, value, data[start:offset]


def bytes_field(number, payload):
    return varint(number << 3 | 2) + varint(len(payload)) + payload


def compact_layer(layer, attributes):
    layer_fields = list(fields(layer))
    keys = [data.decode() for number, data, _ in layer_fields if number == 3]
    values = [raw for number, _, raw in layer_fields if number == 4]
    retained_keys = [index for index, key in enumerate(keys) if key in attributes]
    key_index = {original: compact for compact, original in enumerate(retained_keys)}
    value_index = {}
    result = bytearray()

    for number, payload, raw in layer_fields:
        if number == 2:
            feature = bytearray()
            for feature_number, feature_data, feature_raw in fields(payload):
                if feature_number != 2:
                    feature.extend(feature_raw)
                    continue
                tags = bytearray()
                offset = 0
                while offset < len(feature_data):
                    key, offset = read_varint(feature_data, offset)
                    value, offset = read_varint(feature_data, offset)
                    if key in key_index:
                        tags.extend(varint(key_index[key]))
                        tags.extend(varint(value_index.setdefault(value, len(value_index))))
                if tags:
                    feature.extend(bytes_field(2, tags))
            result.extend(bytes_field(2, feature))
        elif number not in (3, 4):
            result.extend(raw)

    for index in key_index:
        result.extend(bytes_field(3, keys[index].encode()))
    for index in value_index:
        result.extend(values[index])
    return result


def compact_tile(data, buildings):
    result = bytearray()
    for number, payload, _ in fields(data):
        if number != 3:
            continue
        name = next(value.decode() for field, value, _ in fields(payload) if field == 1)
        if name in ATTRIBUTES:
            result.extend(bytes_field(3, compact_layer(payload, ATTRIBUTES[name])))
        elif name == "building" and buildings:
            result.extend(bytes_field(3, compact_layer(payload, set())))
    return result


def tile_position(lon, lat, zoom):
    scale = 2 ** zoom
    return (
        (lon + 180) / 360 * scale,
        (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * scale,
    )


def tile_coordinates(lon, lat, zoom):
    return tuple(math.floor(value) for value in tile_position(lon, lat, zoom))


def value_field(number, value):
    return varint(number << 3) + varint(value)


def overview_layer(zoom, x, y):
    extent = 4096
    features = bytearray()
    values = bytearray()
    value_index = 0
    for category, labels in OVERVIEW_LABELS.items():
        for name, lon, lat in labels:
            px, py = tile_position(lon, lat, zoom)
            if int(px) != x or int(py) != y:
                continue
            # MoveTo once, with two zigzag-encoded offsets from the tile origin.
            geometry = (
                varint(9)
                + varint(round((px - x) * extent) * 2)
                + varint(round((py - y) * extent) * 2)
            )
            tags = b"".join(varint(value) for value in (0, value_index, 1, value_index + 1))
            feature = bytes_field(2, tags) + value_field(3, 1) + bytes_field(4, geometry)
            features.extend(bytes_field(2, feature))
            values.extend(bytes_field(4, bytes_field(1, name.encode())))
            values.extend(bytes_field(4, bytes_field(1, category.encode())))
            value_index += 2
    if not features:
        return b""
    layer = (
        bytes_field(1, b"overview")
        + features
        + bytes_field(3, b"name")
        + bytes_field(3, b"class")
        + values
        + value_field(5, extent)
        + value_field(15, 2)
    )
    return bytes_field(3, layer)


def building_tile(zoom, x, y):
    if zoom != max(ZOOMS):
        return False
    west, south, east, north = BUILDING_BOUNDS
    left, top = tile_coordinates(west, north, zoom)
    right, bottom = tile_coordinates(east, south, zoom)
    return left <= x <= right and top <= y <= bottom


def targets(template):
    west, south, east, north = BOUNDS
    for zoom in ZOOMS:
        left, top = tile_coordinates(west, north, zoom)
        right, bottom = tile_coordinates(east, south, zoom)
        for x in range(left, right + 1):
            for y in range(top, bottom + 1):
                yield zoom, x, y, template.format(z=zoom, x=x, y=y)


def download(target):
    zoom, x, y, url = target
    payload = compact_tile(fetch(url), building_tile(zoom, x, y))
    if zoom >= 12:
        payload.extend(overview_layer(zoom, x, y))
    destination = OUTPUT / f"tiles/{zoom}/{x}/{y}.pbf"
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(payload)
    return len(payload)


def main():
    template = json.loads(fetch(f"{ENDPOINT}/planet"))["tiles"][0]
    jobs = list(targets(template))
    print(f"Downloading {len(jobs)} assets from {template}", flush=True)
    with ThreadPoolExecutor(max_workers=12) as pool:
        size = sum(pool.map(download, jobs))
    print(f"Wrote {size / 1024**2:.1f} MiB of vector tiles")


if __name__ == "__main__":
    main()
