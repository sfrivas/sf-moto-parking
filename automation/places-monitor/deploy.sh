#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
project=${PROJECT_ID:?Set PROJECT_ID to the target Google Cloud project}
region=${REGION:-us-west1}
gcloud run deploy places-monitor --source=. --project="$project" --region="$region" \
  --service-account=places-monitor@$project.iam.gserviceaccount.com \
  --build-service-account=projects/$project/serviceAccounts/places-builder@$project.iam.gserviceaccount.com \
  --set-env-vars=PROJECT_ID=$project --no-allow-unauthenticated --max-instances=1 \
  --min-instances=0 --concurrency=1 --timeout=120 --memory=256Mi --quiet
