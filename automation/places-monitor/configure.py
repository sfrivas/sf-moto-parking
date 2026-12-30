"""Create the Monitoring resources as the signed-in gcloud user. Never stores credentials."""
import json
import subprocess
from urllib.request import Request, urlopen

from monitor import METRIC, LIMIT

PROJECT = "sf-moto-parking"
TITLE = "MotoPark SF monthly Google Places allowance"


def policy(channel):
    return {
        "displayName": TITLE,
        "combiner": "OR",
        "enabled": True,
        "conditions": [{
            "displayName": "Monthly Places UI Kit usage reached 10,000",
            "conditionThreshold": {
                "filter": f'resource.type="global" AND metric.type="{METRIC}"',
                "comparison": "COMPARISON_GT",
                "thresholdValue": LIMIT - 1,
                "duration": "0s",
                "aggregations": [{"alignmentPeriod": "1800s", "perSeriesAligner": "ALIGN_MAX"}],
            },
        }],
        # Keep incidents open across a 13-hour fall-back interval and one missed run.
        "alertStrategy": {"notificationPrompts": ["OPENED"], "autoClose": "93600s"},
        "notificationChannels": [channel],
        "documentation": {
            "mimeType": "text/markdown",
            "subject": "MotoPark SF: ${metric.label.sku} reached 10,000 in ${metric.label.month}",
            "content": (
                "Project **sf-moto-parking** reached the monthly free allowance for "
                "**${metric.label.sku}** in **${metric.label.month}** (Pacific time). "
                "Autocomplete sessions and place queries have separate allowances. "
                "Daily limits use the remaining monthly allowance. No provider switch is made. "
                "Usage is estimated from Google quota metrics and may differ from billing. "
                "[Review usage](https://console.cloud.google.com/apis/api/placewidgets.googleapis.com/metrics?project=sf-moto-parking)."
            ),
        },
    }


def main():
    def gcloud(*args):
        return subprocess.check_output(["gcloud", *args], text=True).strip()

    email = gcloud("config", "get-value", "account")
    if "@" not in email or email.endswith(".gserviceaccount.com"):
        raise ValueError("Sign in with a Google user account first")
    token = gcloud("auth", "print-access-token")

    def api(path, data=None, method=None):
        req = Request(
            f"https://monitoring.googleapis.com/v3/projects/{PROJECT}/{path}",
            data=json.dumps(data).encode() if data else None, method=method,
            headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
        )
        with urlopen(req, timeout=30) as response:
            return json.load(response)

    descriptor = api("metricDescriptors?filter=metric.type%3D%22" + METRIC + "%22")
    if not descriptor.get("metricDescriptors"):
        api("metricDescriptors", {
            "type": METRIC, "metricKind": "GAUGE", "valueType": "INT64", "unit": "1",
            "displayName": TITLE,
            "labels": [{"key": "sku", "valueType": "STRING"}, {"key": "month", "valueType": "STRING"}],
        })
    channels = api("notificationChannels").get("notificationChannels", [])
    channel = next((c for c in channels if c["type"] == "email"
                    and c["labels"].get("email_address") == email and c.get("enabled", True)), None)
    if not channel:
        channel = api("notificationChannels", {
            "type": "email", "displayName": "MotoPark SF owner",
            "labels": {"email_address": email}, "enabled": True,
        })
    if channel.get("verificationStatus") == "UNVERIFIED":
        raise RuntimeError("Verify the notification channel before proceeding")
    print("Enabled email channel for active Google account")
    settings = policy(channel["name"])
    existing = next((p for p in api("alertPolicies").get("alertPolicies", [])
                     if p["displayName"] == TITLE), None)
    if existing:
        settings["name"] = existing["name"]
        settings["conditions"][0]["name"] = existing["conditions"][0]["name"]
        result = api(existing["name"].split("/", 2)[2],
                     settings, "PATCH")
    else:
        result = api("alertPolicies", settings)
    print(result["name"])


if __name__ == "__main__":
    main()
