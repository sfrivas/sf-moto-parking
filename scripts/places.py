"""Build the local San Francisco place index from DataSF."""

import csv
import io
import json
import re
import string
import unicodedata
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

from addresses import display_street


BASE = "https://data.sfgov.org/resource/"
LIMIT = 350_000
OUTPUT = Path(__file__).resolve().parents[1] / "public" / "addresses"
SHARDS = string.ascii_lowercase + string.digits
STOREFRONT_NAICS = (
    "4411", "4412", "442", "443", "444", "445", "446", "447", "448", "449",
    "451", "452", "453", "455", "456", "457", "458", "459",
    "51213", "71311", "71394", "71395", "712", "72111", "7224", "7225", "81211",
)
STREET_ENDINGS = {
    "ALLEY": "ALY", "AVENUE": "AVE", "BOULEVARD": "BLVD", "CIRCLE": "CIR",
    "COURT": "CT", "DRIVE": "DR", "HIGHWAY": "HWY", "LANE": "LN",
    "PLACE": "PL", "PLAZA": "PLZ", "ROAD": "RD", "STREET": "ST",
    "TERRACE": "TER", "TUNNEL": "TUNL",
}
UNIT = re.compile(r"\s*(?:#\s*|\b(?:STE|SUITE|UNIT)\s+)([\w-]+)$", re.IGNORECASE)


def rows(dataset, fields, where, order):
    query = urlencode({"$select": fields, "$where": where, "$order": order, "$limit": LIMIT})
    with urlopen(f"{BASE}{dataset}.csv?{query}", timeout=120) as response:
        records = list(csv.DictReader(io.TextIOWrapper(response, encoding="utf-8", newline="")))
    if not records or len(records) >= LIMIT:
        raise ValueError(f"Dataset {dataset} is empty or reached the download limit")
    return records


def normalize(text):
    text = re.sub(r"\b1\s*/\s*2\b", "½", text)
    text = "".join(char for char in unicodedata.normalize("NFD", text) if char not in ".'’"
                   and not unicodedata.category(char).startswith("M"))
    text = re.sub(r"[^A-Z0-9½]+", " ", text.upper()).strip()
    return re.sub(r"\b0+(\d+(?:ST|ND|RD|TH))\b", r"\1", text)


def address_key(address):
    parts = normalize(address).split()
    if len(parts) < 2:
        return ""
    parts[-1] = STREET_ENDINGS.get(parts[-1], parts[-1])
    return " ".join(parts)


def build_index(parcel_rows, address_rows, business_rows):
    public_parcels = {
        parcel
        for row in parcel_rows
        if row["resunits"] and float(row["resunits"]) == 0
        for parcel in re.findall(r"[A-Z0-9]+", row["mapblklot"])
    }
    city_addresses = {
        address_key(row["address"]): row
        for row in address_rows
        if row["parcel_number"] in public_parcels and re.fullmatch(r"941\d{2}", row["zip_code"])
    }
    shards = {key: [] for key in SHARDS}
    seen = set()

    for business in business_rows:
        if not business["self_reported_naics_code"].startswith(STOREFRONT_NAICS):
            continue

        name = " ".join(business["dba_name"].split())
        normalized_name = normalize(name)
        if not normalized_name or normalized_name[0].lower() not in SHARDS:
            continue

        street = business["full_business_address"].strip()
        unit = UNIT.search(street)
        base_address = street[:unit.start()].strip() if unit else street
        address = city_addresses.get(address_key(base_address))
        if not address or address["zip_code"] != business["business_zip"]:
            continue

        label = display_street(address["address"])
        if unit:
            label += f" #{unit[1].upper()}"
        key = (normalized_name, label)
        if key in seen:
            continue
        seen.add(key)
        shards[normalized_name[0].lower()].append([
            name,
            label,
            address["zip_code"],
            round(float(address["latitude"]), 6),
            round(float(address["longitude"]), 6),
        ])

    return shards


def main():
    parcels = rows("c5ge-t6pj", "mapblklot,resunits",
                   "mapblklot is not null and resunits = 0 and (retail > 0 or visitor > 0 or cie > 0)",
                   "mapblklot")
    addresses = rows("3mea-di5p", "address,parcel_number,zip_code,latitude,longitude",
                     "parcel_number is not null and latitude is not null and longitude is not null",
                     "eas_address_id")
    businesses = rows(
        "g8m3-pdis",
        "dba_name,full_business_address,business_zip,self_reported_naics_code",
        "city = 'San Francisco' and state = 'CA' and location_end_date is null and "
        "dba_end_date is null and administratively_closed is null and full_business_address is not null and "
        "self_reported_naics_code is not null and dba_name is not null and business_zip like '941%'",
        "uniqueid",
    )
    shards = build_index(parcels, addresses, businesses)
    if not any(shards.values()):
        raise ValueError("The DataSF exports produced no eligible places")

    OUTPUT.mkdir(parents=True, exist_ok=True)
    for key, places in shards.items():
        places.sort(key=lambda place: (normalize(place[0]), place[1]))
        (OUTPUT / f"places-{key}.json").write_text(
            json.dumps(places, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8"
        )
    print(f"Indexed {sum(map(len, shards.values())):,} San Francisco places.")


if __name__ == "__main__":
    main()
