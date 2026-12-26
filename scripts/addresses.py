"""Build the autocomplete index from San Francisco's base address dataset."""

import argparse
import csv
import io
import json
import re
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen


SOURCE = "https://data.sfgov.org/resource/3mea-di5p.csv"
FIELDS = "address,address_number,street_full_street_name,latitude,longitude"
LIMIT = 500_000
LAT_ORIGIN = 37_700_000
LNG_ORIGIN = -122_520_000
OUTPUT = Path(__file__).resolve().parents[1] / "public" / "addresses"


def load_rows(csv_path):
    if csv_path:
        with csv_path.open(encoding="utf-8", newline="") as source:
            yield from csv.DictReader(source)
        return

    query = urlencode({
        "$select": FIELDS,
        "$where": (
            "address is not null and address_number is not null and "
            "latitude is not null and longitude is not null and "
            "street_full_street_name is not null"
        ),
        "$order": "eas_address_id",
        "$limit": LIMIT,
    })
    with urlopen(f"{SOURCE}?{query}", timeout=120) as response:
        yield from csv.DictReader(io.TextIOWrapper(response, encoding="utf-8", newline=""))


def display_street(street):
    name = street.title()
    return re.sub(r"\b0*(\d+)(St|Nd|Rd|Th)\b", lambda match: match[1] + match[2].lower(), name)


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def build_index(rows):
    if not rows or len(rows) >= LIMIT:
        raise ValueError("The address export is empty or reached the download limit")

    streets = sorted({row["street_full_street_name"] for row in rows})
    street_ids = {street: index for index, street in enumerate(streets)}
    shards = {str(index): [] for index in range(100)}
    previews = [[] for street in streets]
    seen = set()

    for row in rows:
        address = row["address"]
        if address in seen:
            continue

        street = row["street_full_street_name"]
        street_id = street_ids[street]
        house_number = row["address_number"]
        if not address.startswith(house_number + " ") or not address.endswith(" " + street):
            raise ValueError(f"Unexpected address format: {address}")
        suffix = address[len(house_number):-len(street)].strip()
        lat = round(float(row["latitude"]) * 1_000_000) - LAT_ORIGIN
        lng = round(float(row["longitude"]) * 1_000_000) - LNG_ORIGIN
        record = [int(house_number), street_id, lat, lng]
        if suffix:
            record.append(suffix)

        seen.add(address)
        shards[str(record[0])[:2]].append(record)
        previews[street_id].append(record)

    OUTPUT.mkdir(parents=True, exist_ok=True)
    write_json(OUTPUT / "streets.json", [display_street(street) for street in streets])
    for number, records in shards.items():
        records.sort()
        write_json(OUTPUT / f"number-{number}.json", records)
    for records in previews:
        records.sort()
    write_json(OUTPUT / "previews.json", [records[:8] for records in previews])
    print(f"Indexed {len(seen):,} addresses on {len(streets):,} streets.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", type=Path, help="Use a previously downloaded city export")
    arguments = parser.parse_args()
    build_index(list(load_rows(arguments.csv)))
