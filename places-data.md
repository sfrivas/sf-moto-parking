# San Francisco place names

The bundled place index uses public business names from DataSF’s registered business locations. It includes active San Francisco locations in storefront-oriented industries when the registered street address and ZIP code match the city’s Enterprise Addressing System. An address must also be on a parcel with documented retail, visitor, or cultural, institutional, or educational space and zero residential units. The index uses the city’s street-address coordinates and keeps a business’s suite number when supplied. [Registered Business Locations](https://data.sfgov.org/d/g8m3-pdis) · [Enterprise Addressing System](https://data.sfgov.org/d/3mea-di5p) · [San Francisco Land Use](https://data.sfgov.org/d/c5ge-t6pj)

The eligibility checks exclude some legitimate venues, including storefronts on mixed-use parcels and businesses with unmatched registrations. The app loads the generated index from its own static files.

Run `python3 scripts/places.py` to refresh the 36 place files in `public/addresses`. The business and address datasets use the Open Data Commons Public Domain Dedication and License. The land use dataset uses the Creative Commons CC0 public domain dedication. [PDDL](https://opendatacommons.org/licenses/pddl/1-0/) · [CC0](https://creativecommons.org/publicdomain/zero/1.0/)
