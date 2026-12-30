# Restore MotoPark SF or deploy a new instance

The repository includes the app, parking and address snapshots, street tiles, Google Cloud controller and Cloudflare release workflow. You need access to a billing-enabled Google Cloud project, a Cloudflare account, and a public GitHub repository. Credentials must be obtained from those accounts. A clone alone cannot recover them.

## Choose a starting point

- **Only the Cloudflare Worker was deleted.** If its name, account, hostname and GitHub secrets are unchanged, go straight to step 4. Wrangler can recreate the Worker on deployment.
- **Only the Google automation was deleted.** Use steps 1 and 2 with the original project. An existing browser key and GitHub secrets can stay in place.
- **New Google project or new site.** Follow all steps. Use a dedicated project. The setup adjusts project-wide quotas and the runtime role has project-wide quota update permission. If two projects share a billing account, Google can pool their billable usage. Each controller sees only its own project.
- **New repository.** See the GitHub section below before deploying.

Use a trusted checkout and a shell with Bash, Python 3.11+ with timezone data, Git with SHA-256 support, Node 22, npm, Google Cloud CLI and GitHub CLI. Start at the repository root. Run `gcloud auth login` and `gh auth login` only if those CLIs are not already authenticated. Use an operator with permission to enable APIs, inspect billing, administer project IAM, manage quota overrides, build and deploy Cloud Run services, act as the service accounts, and configure Scheduler and Monitoring. The runtime accounts do not require project Owner.

## 1. Select the destination

For the current installation use the following values. For a new instance replace them before running any commands. The script requires an explicit project ID and never changes your CLI default.

```bash
export PROJECT_ID=sf-moto-parking
export REGION=us-west1
export REPO=sfrivas/sf-moto-parking
export SITE_ORIGIN=https://sf-moto-parking.stephenfrivas.workers.dev
gcloud config get-value account
gh repo view "$REPO" --json nameWithOwner,visibility
```

Create a new project only if needed. Use a globally unique ID, and select the intended billing account. Creating resources can incur charges.

```bash
gcloud projects create "$PROJECT_ID"
gcloud billing accounts list
read -r -p 'Billing account ID: ' BILLING_ACCOUNT
gcloud billing projects link "$PROJECT_ID" --billing-account="$BILLING_ACCOUNT"
```

Cloudflare assigns the hostname from the Worker name in `wrangler.jsonc` and your account's workers.dev subdomain. Enable that subdomain in Workers & Pages. For a second Worker in the same account, change `name` **in the new checkout** and commit it to the intended repo first. Use the exact HTTPS origin, without a trailing slash. Check the account and repo carefully before replacing secrets or pointing a new installation at a live site.

## 2. Provision or verify Google Cloud

The email recipient defaults to the active gcloud user. To select another address, set `ALERT_EMAIL` in your local shell. Changing an existing recipient requires this explicit setting. Run from the checkout root.

```bash
python3 -m unittest discover -s automation/places-monitor -v
bash automation/places-monitor/setup.sh --apply
bash automation/places-monitor/setup.sh --check
```

For inspection only, skip `--apply`. The default `--check` makes read-only requests and reports the first missing or mismatched prerequisite. It checks the credentials of the operator indirectly through API access. It does not create a key, run the job or change quotas.

The apply command performs these steps in order.

1. Check billing and enable the APIs listed in [bootstrap.py](automation/places-monitor/bootstrap.py). Create the builder, scheduler and monitor service accounts, the custom role and project grants. No service-account keys are generated.
2. Create missing daily quota overrides. The two dynamic Places limits start at zero until the first successful reconciliation. Maps loads start at 300. Advanced queries, 3D loads and Maps Grounding start at zero. Existing overrides are preserved during bootstrap. Unexpected higher limits or mismatched role definitions stop setup for review.
3. Configure the usage metric, email channel and alert policy. If Google requires email verification, verify the channel in Monitoring and rerun.
4. Build from the monitor directory, deploy private Cloud Run, grant Scheduler permission to invoke it, and create or update the twice-daily job. Run it once to calculate the actual limits from usage in this project. A successful run can change the two dynamic overrides.
5. Check the deployed configuration. See the [monitor guide](automation/places-monitor/README.md) for logs, timing and billing limitations.

Rerunning apply reuses the named resources and redeploys the service. If a newly enabled API or IAM binding has not propagated, wait and rerun. If a service account was deleted, restore it with `gcloud iam service-accounts undelete` using its numeric ID when possible. A deleted custom role can require `gcloud iam roles undelete placesUsageMonitor --project="$PROJECT_ID"` before reuse. Check Scheduler logs if the initial run fails. Keep the browser key unpublished until that run succeeds.

## 3. Supply browser and deployment credentials

The browser-key helper creates or reuses **MotoPark SF Production** with the exact origin and only Maps JavaScript API and Places UI Kit. It refuses wider or mismatched restrictions. It sends the key directly to GitHub via stdin. To inspect an existing key without writing anything, omit `--publish-to`. When moving a site to a different origin in the same project, first review and change the existing restriction in Google Cloud, or use a separate dedicated project for simultaneous sites.

```bash
python3 automation/places-monitor/browser_key.py --origin "$SITE_ORIGIN" --publish-to "$REPO"
```

For a new Cloudflare account or missing credentials, create an [account API token](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) with **Workers Scripts Write** for just the intended Cloudflare account. This can modify all Workers in that account. Copy its account ID from the Cloudflare dashboard. Enter these values in the hidden prompts.

```bash
gh secret set CLOUDFLARE_ACCOUNT_ID --repo "$REPO"
gh secret set CLOUDFLARE_API_TOKEN --repo "$REPO"
gh secret list --repo "$REPO"
```

The list should show those two names and `VITE_GOOGLE_MAPS_API_KEY`. GitHub cannot return stored secret values. Replace lost credentials and revoke superseded tokens after verification. The Google browser key is visible in the built site, so its API and website restrictions matter. Never place private tokens in a Vite variable. Keep CLI profiles, credential exports and personal addresses outside the checkout. Do not enable shell tracing or HTTP debug logging during provisioning.

## 4. Release and verify

With the workflow on `main`, a manual run rebuilds the site using the current GitHub secrets. Updating a secret alone does not trigger a build.

```bash
gh workflow run worker.yml --repo "$REPO" --ref main
gh run list --repo "$REPO" --workflow worker.yml --limit 3
curl -fsS "$SITE_ORIGIN/" | grep '<title>'
```

Wait for the run to finish before checking the URL. Confirm the hostname matches the browser key restriction. Test DIAKADI and 290 Division St, the destination marker, nearest parking, and satellite toggle. Check the Cloud Run logs for the initial monthly counts. A new project starts with its own usage history. If moving between projects, retain the prior deployment until verified, then retire unused jobs, tokens and keys.

## Recreate the GitHub repository if needed

The workflow fetches a public SHA-256 Git repository. For a fresh remote create an empty **public SHA-256** repository in GitHub. From a trusted, complete clone, confirm `git rev-parse --show-object-format` returns `sha256`. Review the tracked files and history for secrets before publishing. Push the reviewed main branch to the new remote with `git push "https://github.com/$REPO.git" main:main`. An initial build without secrets will stop before deployment. Run steps 2–4 as appropriate.

After the first successful run, restore the main branch ruleset with repository Administration permission if the ruleset is missing. Check existing rules before creating one.

```bash
gh api "repos/$REPO/rulesets" --jq '.[].name'
gh api --method POST "repos/$REPO/rulesets" --input automation/github/protect-main.json
gh api "repos/$REPO/rules/branches/main" --jq '.[].type'
```

The rules require pull requests, an up-to-date branch, resolved conversations and the GitHub Actions `worker` status check. They block deletion and force pushes. The workflow tests the quota automation, but deploying changes to Google Cloud still requires an operator to run step 2.
