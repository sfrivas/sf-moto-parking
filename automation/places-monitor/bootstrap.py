"""Rebuild prerequisites or check the existing project without mutating it."""

import os
import subprocess
import sys
import time

import configure
from cloud import describe, gcloud, project_id, request, retry
from monitor import COUNTERS, LIMIT, SERVICE, USAGE

MAPS = "maps-backend.googleapis.com"
SERVICES = {
    MAPS,
    SERVICE,
    "apikeys.googleapis.com",
    "artifactregistry.googleapis.com",
    "cloudbuild.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "cloudscheduler.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "logging.googleapis.com",
    "monitoring.googleapis.com",
    "run.googleapis.com",
    "serviceusage.googleapis.com",
    "storage.googleapis.com",
}
ROLE = "placesUsageMonitor"
PERMISSIONS = {
    "monitoring.metricDescriptors.get",
    "monitoring.monitoredResourceDescriptors.get",
    "monitoring.timeSeries.create",
    "monitoring.timeSeries.list",
    "serviceusage.quotas.get",
    "serviceusage.quotas.update",
    "serviceusage.operations.get",
    "serviceusage.services.use",
}
# New Places overrides start closed until the first authenticated reconciliation.
INITIAL = {
    SERVICE: {**dict.fromkeys(COUNTERS, 0), SERVICE + "/PlacesUiKitAdvancedQueryRequest": 0},
    MAPS: {
        MAPS + "/billable_default": 300,
        MAPS + "/3d_billable_default": 0,
        MAPS + "/MapsGroundingWidget": 0,
    },
}


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def account(name, project):
    return f"places-{name}@{project}.iam.gserviceaccount.com"


def bound(policy, role, member):
    return any(
        b["role"] == role and not b.get("condition") and member in b["members"]
        for b in policy.get("bindings", [])
    )


def identities(project, apply):
    accounts = {a["email"]: a for a in describe("iam", "service-accounts", "list")}
    for name in ("monitor", "scheduler", "builder"):
        email = account(name, project)
        if apply and email not in accounts:
            gcloud(
                "iam",
                "service-accounts",
                "create",
                "places-" + name,
                "--display-name=MotoPark SF places-" + name,
            )
        else:
            require(
                email in accounts and not accounts[email].get("disabled"),
                f"Missing or disabled {email}",
            )

    role = f"projects/{project}/roles/{ROLE}"
    existing = {r["name"] for r in describe("iam", "roles", "list")}
    if apply and role not in existing:
        gcloud(
            "iam",
            "roles",
            "create",
            ROLE,
            "--stage=GA",
            "--title=MotoPark SF monthly usage monitor",
            "--permissions=" + ",".join(sorted(PERMISSIONS)),
        )
    else:
        require(role in existing, f"Missing {role}")
        definition = describe("iam", "roles", "describe", ROLE)
        require(
            set(definition["includedPermissions"]) == PERMISSIONS
            and definition["stage"] != "DISABLED",
            f"Review permission drift in {role} before continuing",
        )

    policy = describe("projects", "get-iam-policy", project)
    for name, grant in (("monitor", role), ("builder", "roles/run.builder")):
        member = "serviceAccount:" + account(name, project)
        if not bound(policy, grant, member):
            require(apply, f"Missing {grant} for {name}")
            retry(
                lambda member=member, grant=grant: gcloud(
                    "projects",
                    "add-iam-policy-binding",
                    project,
                    "--member=" + member,
                    "--role=" + grant,
                    "--condition=None",
                    "--format=none",
                ),
                (subprocess.CalledProcessError,),
            )


def daily_limits(metrics, defaults):
    found = {}
    for metric in metrics:
        key = metric["metric"]
        if key in defaults:
            (limit,) = [l for l in metric["consumerQuotaLimits"] if l["unit"] == "1/d/{project}"]
            (bucket,) = limit["quotaBuckets"]
            found[key] = (limit["name"], bucket.get("consumerOverride"))
    require(
        found.keys() == defaults.keys(), f"Missing daily metrics: {defaults.keys() - found.keys()}"
    )
    return found


def quotas(number, apply):
    for service, defaults in INITIAL.items():
        url = f"{USAGE}projects/{number}/services/{service}/consumerQuotaMetrics?view=FULL&pageSize=200"
        metrics = retry(lambda url=url: request(url))["metrics"]
        for key, (path, override) in daily_limits(metrics, defaults).items():
            if override is not None:
                # Preserve the current balance, including an exhausted (zero) quota.
                maximum = LIMIT if key in COUNTERS else defaults[key]
                require(
                    0 <= int(override.get("overrideValue", 0)) <= maximum,
                    f"Review existing daily override for {key} (maximum {maximum})",
                )
                continue
            require(apply, "Missing daily override for " + key)
            operation = request(
                USAGE + path + "/consumerOverrides?force=true",
                {"overrideValue": str(defaults[key])},
            )
            for _ in range(30):
                if operation.get("done"):
                    break
                time.sleep(2)
                operation = request(USAGE + operation["name"])
            require(
                operation.get("done") and not operation.get("error"), f"Failed to initialize {key}"
            )
            print("Initialized", key)


def verify_service(project, region):
    args = ("places-monitor", "--region=" + region)
    service = describe("run", "services", "describe", *args)
    spec = service["spec"]["template"]["spec"]
    require(
        spec["serviceAccountName"] == account("monitor", project), "Unexpected runtime identity"
    )
    require(
        {"name": "PROJECT_ID", "value": project} in spec["containers"][0]["env"],
        "Cloud Run points to another project",
    )
    require(
        service["metadata"].get("annotations", {}).get("run.googleapis.com/invoker-iam-disabled")
        != "true",
        "Invoker check disabled",
    )
    policy = describe("run", "services", "get-iam-policy", *args)
    require(
        not any(
            m in ("allUsers", "allAuthenticatedUsers")
            for b in policy.get("bindings", [])
            for m in b["members"]
        ),
        "Public Cloud Run binding",
    )
    caller = account("scheduler", project)
    require(
        bound(policy, "roles/run.invoker", "serviceAccount:" + caller), "Missing Scheduler invoker"
    )
    job = describe("scheduler", "jobs", "describe", "check-places-usage", "--location=" + region)
    target = job["httpTarget"]
    url = service["status"]["url"]
    require(
        job["state"] == "ENABLED"
        and job["schedule"] == "0 0,12 * * *"
        and job["timeZone"] == "America/Los_Angeles"
        and target["httpMethod"] == "POST"
        and target["uri"] == url + "/"
        and target["oidcToken"]["audience"] == url
        and target["oidcToken"]["serviceAccountEmail"] == caller,
        "Unexpected scheduler settings",
    )


def run_job(region):
    args = ("check-places-usage", "--location=" + region)

    def status():
        return describe("scheduler", "jobs", "describe", *args)

    previous = status().get("lastAttemptTime")
    gcloud("scheduler", "jobs", "run", *args)
    for _ in range(36):
        time.sleep(5)
        job = status()
        if (
            job.get("lastAttemptTime")
            and job["lastAttemptTime"] != previous
            and job.get("status", {}).get("code", 0) == 0
        ):
            print("Authenticated initial quota check succeeded")
            return
    raise SystemExit(
        "Scheduler run unconfirmed. Check job status and Cloud Run logs before publishing."
    )


def main(apply):
    project = project_id()
    region = os.environ.get("REGION", "us-west1")
    print("Provisioning" if apply else "Checking", project, region, flush=True)
    configure.recipient()
    number = describe("projects", "describe", project)["projectNumber"]
    require(
        describe("billing", "projects", "describe", project).get("billingEnabled"),
        "Link the project to a billing account first",
    )
    if apply:
        gcloud("services", "enable", *sorted(SERVICES))
    else:
        enabled = set(
            gcloud("services", "list", "--enabled", "--format=value(config.name)").splitlines()
        )
        require(SERVICES <= enabled, f"Missing services: {SERVICES - enabled}")
    identities(project, apply)
    quotas(number, apply)
    if not apply:
        configure.main(check=True)
        verify_service(project, region)
    print("Prerequisites ready" if apply else "Deployment configuration verified")


if __name__ == "__main__":
    if sys.argv[1:] == ["--run"]:
        run_job(os.environ["REGION"])
    else:
        require(sys.argv[1:] in (["--check"], ["--apply"]), "Use bash setup.sh --check or --apply")
        main(sys.argv[1] == "--apply")
