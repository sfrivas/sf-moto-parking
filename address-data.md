# San Francisco address autocomplete

The autocomplete uses active, geocoded base addresses from the City and County of San Francisco’s Enterprise Addressing System. The dataset is published under the Open Data Commons Public Domain Dedication and License and refreshed nightly by the city. [Dataset](https://data.sfgov.org/d/3mea-di5p) · [License](https://opendatacommons.org/licenses/pddl/1-0/)

The snapshot in `public/addresses` contains **224,292 distinct addresses** and was retrieved on December 23, 2026. Search loads static files from this app. The app sends no searches to the city's API.

To refresh the snapshot, run `python3 scripts/addresses.py` from the project root. The script keeps the street address and coordinates, deduplicates identical addresses, and groups records by the first two digits of the house number. Records with single-digit house numbers have their own files. The street index provides the names for each record. A small set of real addresses per street is used when a user has entered a street name without a house number.
