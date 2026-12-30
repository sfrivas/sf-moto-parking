# Monthly Google Places allowances

Cloud Scheduler job `check-places-usage` sends an authenticated POST at midnight and noon Pacific time (`0 0,12 * * *` in `America/Los_Angeles`) to the private Cloud Run service `places-monitor` in `us-west1`, project `sf-moto-parking`. The website runs separately on Cloudflare. The service reads no credentials from GitHub and stores no searches.

## Daily limits

Each Places UI Kit SKU gets its own allowance of 10,000 per calendar month. The two controlled metrics are `PlacesUiKitSessionRequest` (autocomplete) and `PlacesUiKitQueryRequest` (place queries). For each, the daily quota equals 10,000 minus the sum of Google’s reported usage for completed Pacific days this month, with a minimum of zero. Google enforces today's consumption against that daily quota. For example, after 2,000 sessions on day one and 500 on day two, the daily caps for days two and three are 8,000 and 7,500.

The midnight run applies the new daily allowance immediately, including the full reset on the first of the month. The noon run corrects for late reports from the previous day. The controller writes only changed overrides. It does not change other quotas or switch providers.

This is a best-effort usage limit. Monitoring delays, service outages, policy propagation, other projects sharing a billing account, and differences between billing and quota units can allow charges. See [Google's cost guidance](https://developers.google.com/maps/billing-and-pricing/manage-costs) and [pricing](https://developers.google.com/maps/billing-and-pricing/pricing). Recheck free allowances when pricing changes.

## Email

Each run publishes a Cloud Monitoring gauge labeled by calendar month and SKU. The first day’s noon run rechecks the previous month for delayed usage. Alerts can take until the next run plus monitoring delays. The alert policy opens at 10,000 per SKU and emails the configured account on incident opening. No repeat or closure emails are configured. A 26-hour monitoring gap can close an incident and cause a new notification if the threshold is still exceeded when monitoring resumes.

## Operations

For a new project, a rebuild, or credentials, follow the [recovery guide](../../RESTORE.md). The commands below target the existing installation.

Run from this directory with Python 3.11+ and an authenticated Google Cloud CLI. The GitHub workflow runs the Python tests. Cloud Run deployment is separate.

```sh
export PROJECT_ID=sf-moto-parking REGION=us-west1
bash setup.sh --check
python3 -m unittest -v
bash deploy.sh
bash schedule.sh
gcloud scheduler jobs run check-places-usage --location="$REGION" --project="$PROJECT_ID"
gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="places-monitor" AND jsonPayload.monthly_usage:*' --project="$PROJECT_ID" --limit=3 --format='table(timestamp,jsonPayload)'
```

Run `python3 configure.py` only to create or update the metric and policy. It selects the currently signed-in Google user as recipient unless you set ALERT_EMAIL. Confirm the account first. No address is committed to the repository.

The project has separate service accounts for build (`places-builder`, Run Builder), job invocation (`places-scheduler`, Run Invoker on this service), and runtime (`places-monitor`, project custom role `placesUsageMonitor`). The runtime role can read and publish Monitoring data and update project quotas. The code updates only the two existing daily Places overrides. Check Cloud Scheduler and Cloud Run logs if a run fails. Pausing the job leaves the last daily limits in place, including zero if the allowance was exhausted. Before taking the service offline, set conservative fixed daily limits in Google Cloud.
