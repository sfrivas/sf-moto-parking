# MotoPark SF

Find the nearest motorcycle parking to a place or street address in San Francisco. This is a static Vite app using OpenLayers and local data. Local and Photon search need no API key. Google search requires a restricted browser key. Local search works without external services. The optional directions link opens Google Maps with the parking coordinates.

[Restore a deployment or provision a new project](RESTORE.md)

## Run locally

Use Node.js 20.19+ and npm. Run `npm ci` and `npm run dev`. Vite serves the app on port 5173 by default. For production, run `npm run build` and serve `dist/` from the root of any static HTTP server.

## Choose the search provider

Run one of these commands from the project root. Restart the server to switch providers. Local is the default.

```sh
VITE_SEARCH_PROVIDER=local npm run dev -- --port 5173 --strictPort
VITE_SEARCH_PROVIDER=photon npm run dev -- --port 5173 --strictPort
VITE_SEARCH_PROVIDER=google npm run dev -- --port 5173 --strictPort
```

For a static deployment, set the same environment variable when running `npm run build`. The choice is compiled into the build.

Photon sends the query to [Komoot’s public Photon service](https://github.com/komoot/photon) after a 350 ms pause, starting at two characters. Searches use OpenStreetMap data and a longitude-first bounding box of `-122.533607,37.706742,-122.347527,37.812056`. Results must be inside those bounds and have San Francisco as the city. This excludes locations without city metadata. Photon may show different names, postal codes, coordinates or rankings than the local index. Service outages and rate limits show a search error. There is no automatic switch to local search.

All three modes use the same bundled parking data, street map tiles, and distance calculation. The optional Satellite view loads aerial imagery over the internet. The About panel identifies the active search source.

### Google Places UI Kit

1. In a billing-enabled Google Cloud project, enable [Places UI Kit](https://developers.google.com/maps/documentation/javascript/places-ui-kit/get-started) and Maps JavaScript API. Restrict a browser key to these APIs and the website `http://localhost:5173/*`. Set quotas and billing alerts as appropriate. A browser key is visible to visitors.
2. Add `VITE_GOOGLE_MAPS_API_KEY=your_browser_key` to the ignored file `.env.local`. Run the Google command above and visit http://localhost:5173. Use a separate restricted key for each deployed environment.
3. Try DIAKADI, 290 Division St and SPIN. Verify the destination card, dotted line, mileage and nearest parking. Tap **Change** to start over.

The [Basic Autocomplete element](https://developers.google.com/maps/documentation/javascript/places-ui-kit/basic-autocomplete) sends searches to Google and limits predictions to the same rectangle as Photon. Google controls the suggestions, including any that fall just outside the city inside this rectangle. The visible compact Place Details component uses the selected ID. The app validates its coordinates against the rectangle and San Francisco County before mapping. Google controls both widgets and their attribution. No standard Places API requests or Google map instances are used. See [sections 15 and 16 of the service terms](https://cloud.google.com/maps-platform/terms/maps-service-terms) and [pricing](https://developers.google.com/maps/billing-and-pricing/pricing). A failed request never forwards the query to a different service.

The county polygon in `src/data/sf-county.json` comes from the [US Census Bureau TIGERweb county layer](https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/1/query?where=GEOID%3D%2706075%27&outFields=NAME&outSR=4326&geometryPrecision=6&f=geojson), GEOID 06075, WGS84. It is bundled with the Google build. No runtime Census request is needed.

Run `npm run test:google` for Chromium and WebKit integration tests using a temporary Vite server and simulated Google responses. These tests need no key or billable requests. Real search coverage, credentials, attribution and mobile keyboard behavior require a live check.

## Data and matching

- [City parking map and refresh script](parking-data.md)
- [San Francisco address index and refresh script](address-data.md)
- [Local business names and refresh script](places-data.md)
- [Local map tiles and attribution](map-data.md)

Local autocomplete combines the city address index with local business names and selected landmarks. Type at least two characters for place suggestions. For example, “Sp” shows SPIN San Francisco at 690 Folsom St #100. Place names use prefix matching, with aliases for selected venues. The directory is a snapshot and may omit new businesses or include outdated listings. If a place is missing, search by its street address.

The picker uses an accessible combobox and listbox. Use the arrow keys and Enter or tap a suggestion. Press Escape to dismiss results. In local mode, search text stays in the browser. The app loads static data files by the initial character of a name or the first digits of a house number.

The overview spaces out nearby pins for readability. Choosing a destination compares all matching parking records using the haversine formula, including records hidden by overlapping pins. Both parking types are included by default. Selecting either legend item toggles that type, always keeping at least one active.

A metered record describes one marked space. The unmetered count comes from the city's location record. Counts describe capacity and do not indicate vacancy. Straight-line miles are rounded to hundredths.

## Verify

Run `npm test` for snapshot, address and distance checks. With the app running in local mode, use `npm run test:browser` for desktop and mobile interaction tests. Set `CHROMIUM_PATH` to the browser executable if it differs from `/usr/bin/chromium`, and `APP_URL` if using another URL. Refresh the snapshot expectations when the city changes its records.

## Smartphone checks

With Photon mode running, use `npm run test:mobile`. The suite uses Playwright Core with Chromium and WebKit. Install WebKit with `npx playwright-core install --with-deps webkit`. Set `CHROMIUM_PATH` if Chromium is outside `/usr/bin/chromium`. Set `APP_URL` to test another running Photon build.

The checks emulate Galaxy S24, Pixel 9, iPhone 16e, and iPhone 17 Pro in both orientations. They use fixed Photon and imagery responses for repeatable results. They simulate a keyboard by reducing the visual viewport, check that the suggestions scroll, and exercise touch selection, parking filters, the directions URL, the map toggle, and rotation. Native keyboards and device-specific browser controls still need physical-device verification.

Automatic search framing fits both coordinates up to zoom 19. Manual zoom goes to 21. Tapping a parking marker directly preserves an already closer view.

## Google Places usage

[Monthly Places quota controller](automation/places-monitor/README.md) documents the separate Google Cloud service, daily rollover, and email alerts.

## Update the existing Cloudflare Worker

The [live Worker](https://sf-moto-parking.stephenfrivas.workers.dev/) serves static files. The GitHub Actions workflow in `.github/workflows/worker.yml` tests pull requests with a placeholder key and runs a Wrangler dry run. Pushes to `main` build with Google search and deploy to the existing Worker. You can also run the workflow manually from `main`. The workflow fetches the exact SHA-256 revision and verifies the release ZIP checksum.

The repository secrets are `VITE_GOOGLE_MAPS_API_KEY` (a browser key restricted to the live site and the two Google APIs), `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (Workers Scripts Write for the Cloudflare account). Only the deploy step receives the Cloudflare credentials. Never put the deployment token in a Vite variable.

Check the Actions run, then test a place and a street address on the live site. To roll back, open the Worker’s **Deployments** tab, select the previous working version and choose **Rollback**. Revert the faulty change in Git before the next deployment.

## Alternative deployment on Cloudflare Pages Free

This repository uses SHA-256 Git objects. [Cloudflare Pages currently supports only SHA-1 repositories for its built-in Git integration](https://developers.cloudflare.com/pages/platform/known-issues/#git-configuration). Use [Pages Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) to publish the built site independently of Git.

### Build a release

Use Node 22, npm and Python 3.9+ from the project root.

```sh
npm ci
npm run package:pages
```

This runs the tests, builds with Photon via `.env.pages`, and creates `sf-moto-parking-pages.zip` with a SHA-256 checksum file. On macOS, verify the archive with `shasum -a 256 -c sf-moto-parking-pages.zip.sha256`. For local search, use `VITE_SEARCH_PROVIDER=local npm run package:pages`. Build-time settings are compiled into the site. Keep secrets out of Vite variables.

### Publish

1. Open [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages), choose **Create application**, and select **Get started** or **Continue to Pages** in the Pages section.
2. Choose **Drag and drop your files**, enter `sf-moto-parking` if available, and upload `sf-moto-parking-pages.zip`. The file contains only the public site.
3. Select **Deploy site** and open the assigned HTTPS address. Check autocomplete, parking filters, and satellite imagery.

The workflow above targets Workers only. For updates, build a new archive and use **Create a new deployment** in the same Pages project. Direct Upload also supports [external CI using Wrangler](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/). To roll back, open **Deployments**, find a known good production deployment and select **Rollback to this deployment**.
