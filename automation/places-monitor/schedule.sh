#!/bin/bash
set -euo pipefail
project=${PROJECT_ID:?Set PROJECT_ID to the target Google Cloud project}
region=${REGION:-us-west1}
account=places-scheduler@$project.iam.gserviceaccount.com
job=check-places-usage
url=$(gcloud run services describe places-monitor --region="$region" --project="$project" --format='value(status.url)')
test -n "$url"
gcloud run services add-iam-policy-binding places-monitor --region="$region" --project="$project" \
  --member="serviceAccount:$account" --role=roles/run.invoker --quiet --format=none
action=create
if gcloud scheduler jobs describe "$job" --location="$region" --project="$project" &>/dev/null; then
  action=update
fi
gcloud scheduler jobs "$action" http "$job" --location="$region" --project="$project" \
  --schedule='0 0,12 * * *' --time-zone=America/Los_Angeles --uri="$url/" --http-method=POST \
  --oidc-service-account-email="$account" --oidc-token-audience="$url" \
  --attempt-deadline=150s --max-retry-attempts=2 --min-backoff=30s --max-backoff=120s --quiet
