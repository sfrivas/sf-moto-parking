"""Create the Monitoring resources as the signed-in gcloud user. Never stores credentials."""

import os
from urllib.parse import urlencode

from cloud import gcloud, project_id, request, retry
from monitor import METRIC, LIMIT

TITLE = "MotoPark SF monthly Google Places allowance"


def policy(channel, project):
    return {
        "displayName": TITLE,
        "combiner": "OR",
        "enabled": True,
        "conditions": [
            {
                "displayName": "Monthly Places UI Kit usage reached 10,000",
                "conditionThreshold": {
                    "filter": f'resource.type="global" AND metric.type="{METRIC}"',
                    "comparison": "COMPARISON_GT",
                    "thresholdValue": LIMIT - 1,
                    "duration": "0s",
                    "aggregations": [{"alignmentPeriod": "1800s", "perSeriesAligner": "ALIGN_MAX"}],
                },
            }
        ],
        # Keep incidents open across a 13-hour fall-back interval and one missed run.
        "alertStrategy": {"notificationPrompts": ["OPENED"], "autoClose": "93600s"},
        "notificationChannels": [channel],
        "documentation": {
            "mimeType": "text/markdown",
            "subject": "MotoPark SF: ${metric.label.sku} reached 10,000 in ${metric.label.month}",
            "content": (
                f"Project **{project}** reached the monthly free allowance for "
                "**${metric.label.sku}** in **${metric.label.month}** (Pacific time). "
                "Autocomplete sessions and place queries have separate allowances. "
                "Daily limits use the remaining monthly allowance. No provider switch is made. "
                "Usage is estimated from Google quota metrics and may differ from billing. "
                f"[Review usage](https://console.cloud.google.com/apis/api/placewidgets.googleapis.com/metrics?project={project})."
            ),
        },
    }


def api(path, data=None, method=None):
    return request(
        f"https://monitoring.googleapis.com/v3/projects/{project_id()}/{path}", data, method
    )


def resources(kind):
    page = api(kind)
    yield from page.get(kind, [])
    while page.get("nextPageToken"):
        page = api(kind + "?" + urlencode({"pageToken": page["nextPageToken"]}))
        yield from page.get(kind, [])


def recipient():
    email = os.environ.get("ALERT_EMAIL") or gcloud("config", "get-value", "account")
    if "@" not in email or email.endswith(".gserviceaccount.com"):
        raise ValueError("Set ALERT_EMAIL or sign in with a Google user account")
    return email


def main(check=False):
    email = recipient()
    descriptor = api("metricDescriptors?filter=metric.type%3D%22" + METRIC + "%22")
    if not descriptor.get("metricDescriptors"):
        if check:
            raise SystemExit("Missing monthly usage metric")
        api(
            "metricDescriptors",
            {
                "type": METRIC,
                "metricKind": "GAUGE",
                "valueType": "INT64",
                "unit": "1",
                "displayName": TITLE,
                "labels": [
                    {"key": "sku", "valueType": "STRING"},
                    {"key": "month", "valueType": "STRING"},
                ],
            },
        )
    channels = resources("notificationChannels")
    channel = next(
        (
            c
            for c in channels
            if c["type"] == "email"
            and c["labels"].get("email_address") == email
            and c.get("enabled", True)
        ),
        None,
    )
    if not channel:
        if check:
            raise SystemExit("No active channel for the requested email")
        channel = api(
            "notificationChannels",
            {
                "type": "email",
                "displayName": "MotoPark SF owner",
                "labels": {"email_address": email},
                "enabled": True,
            },
        )
    if channel.get("verificationStatus") == "UNVERIFIED":
        raise RuntimeError("Verify the notification channel before proceeding")
    print("Verified email channel")
    settings = policy(channel["name"], project_id())
    existing = next((p for p in resources("alertPolicies") if p["displayName"] == TITLE), None)
    if check:
        if (
            not existing
            or not existing.get("enabled")
            or existing.get("notificationChannels") != settings["notificationChannels"]
        ):
            raise SystemExit("Missing, disabled or mismatched notification policy")
        threshold = existing["conditions"][0]["conditionThreshold"]
        expected = settings["conditions"][0]["conditionThreshold"]
        if (
            any(threshold.get(k) != v for k, v in expected.items())
            or existing.get("alertStrategy") != settings["alertStrategy"]
        ):
            raise SystemExit("Unexpected Places alert settings")
        return
    if existing:
        if existing.get("notificationChannels") != settings[
            "notificationChannels"
        ] and not os.environ.get("ALERT_EMAIL"):
            raise SystemExit("Set ALERT_EMAIL explicitly to change the existing alert recipient")
        settings["name"] = existing["name"]
        settings["conditions"][0]["name"] = existing["conditions"][0]["name"]
        result = api(existing["name"].split("/", 2)[2], settings, "PATCH")
    else:
        result = retry(lambda: api("alertPolicies", settings))
    print(result["name"])


if __name__ == "__main__":
    main()
