"""Private scheduled endpoint for monthly Places UI Kit usage."""
import json
import os
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

LIMIT = 10_000
USAGE = "https://serviceusage.googleapis.com/v1beta1/"
PACIFIC = ZoneInfo("America/Los_Angeles")
SERVICE = "placewidgets.googleapis.com"
COUNTERS = {
    SERVICE + "/PlacesUiKitSessionRequest": "autocomplete",
    SERVICE + "/PlacesUiKitQueryRequest": "place_queries",
}
METRIC = "custom.googleapis.com/motopark/places_monthly_usage"
FILTER = (
    'metric.type="serviceruntime.googleapis.com/quota/rate/net_usage" '
    'AND resource.type="consumer_quota" '
    f'AND resource.labels.service="{SERVICE}"'
)


def windows(now):
    local = now.astimezone(PACIFIC)
    first = local.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    # Monitoring samples each minute and can take several more minutes to publish.
    if local < first + timedelta(hours=1):
        yield (first - timedelta(days=1)).replace(day=1), first
    if local > first:
        yield first, now


def timestamp(instant):
    return instant.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def totals(call, start, end):
    params = {
        "filter": FILTER,
        "interval.startTime": timestamp(start),
        "interval.endTime": timestamp(end),
        "aggregation.alignmentPeriod": "86400s",
        "aggregation.perSeriesAligner": "ALIGN_SUM",
    }
    counts = dict.fromkeys(COUNTERS.values(), 0)
    while True:
        page = call("timeSeries?" + urlencode(params))
        if page.get("executionErrors") or page.get("unreachable"):
            raise RuntimeError("Incomplete Monitoring results")
        for series in page.get("timeSeries", []):
            name = COUNTERS.get(series["metric"]["labels"]["quota_metric"])
            if name:
                counts[name] += sum(int(p["value"]["int64Value"]) for p in series["points"])
        if not page.get("nextPageToken"):
            return counts
        params["pageToken"] = page["nextPageToken"]


def publish(call, project, now):
    summary = {}
    series = []
    for start, end in windows(now):
        month = start.strftime("%Y-%m")
        summary[month] = totals(call, start, end)
        for sku, count in summary[month].items():
            series.append({
                "metric": {"type": METRIC, "labels": {"month": month, "sku": sku}},
                "resource": {"type": "global", "labels": {"project_id": project}},
                "points": [{"interval": {"endTime": timestamp(now)},
                            "value": {"int64Value": str(count)}}],
            })
    call("timeSeries", {"timeSeries": series})
    return summary


def daily_caps(call, now):
    local = now.astimezone(PACIFIC)
    today = local.replace(hour=0, minute=0, second=0, microsecond=0)
    # Lock the daily counter across its Pacific reset until monitoring catches up.
    if (local.hour == 23 and local.minute >= 55) or (local.hour == 0 and local.minute < 5):
        return dict.fromkeys(COUNTERS.values(), 0)
    first = today.replace(day=1)
    used = totals(call, first, today) if today > first else {}
    # Google counts today's use against this cap. Subtract completed days only.
    return {sku: LIMIT - min(LIMIT, max(0, used.get(sku, 0))) for sku in COUNTERS.values()}


def reconcile(request, project, caps):
    path = f"projects/{project}/services/{SERVICE}/consumerQuotaMetrics"
    metrics = request(USAGE + path + "?view=FULL&pageSize=200")["metrics"]
    changes = {}
    for metric in metrics:
        sku = COUNTERS.get(metric["metric"])
        if not sku:
            continue
        daily, = [limit for limit in metric["consumerQuotaLimits"] if limit["unit"] == "1/d/{project}"]
        bucket, = daily["quotaBuckets"]
        # Google omits protobuf numeric fields when their value is zero.
        override = bucket["consumerOverride"]
        if int(override.get("overrideValue", 0)) != caps[sku]:
            changes[sku] = override["name"]
    if not set(COUNTERS).issubset({m["metric"] for m in metrics}):
        raise RuntimeError("Missing Places quotas")
    operations = []
    for sku, name in changes.items():
        operations.append(request(USAGE + name + "?force=true&updateMask=overrideValue",
                                  {"overrideValue": str(caps[sku])}, "PATCH"))
    for operation in operations:
        for _ in range(8):
            if operation.get("done"):
                break
            time.sleep(1)
            operation = request(USAGE + operation["name"])
        if not operation.get("done") or operation.get("error"):
            raise RuntimeError(f"Quota update failed: {operation.get('error', 'timeout')}")
    return list(changes)


def client():
    request = Request(
        "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
        headers={"Metadata-Flavor": "Google"},
    )
    with urlopen(request, timeout=5) as response:
        token = json.load(response)["access_token"]

    def call(url, payload=None, method=None):
        req = Request(
            url, method=method,
            data=json.dumps(payload).encode() if payload is not None else None,
            headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
        )
        try:
            with urlopen(req, timeout=15) as response:
                return json.load(response)
        except HTTPError as error:
            print("Google API error", error.code, error.read().decode()[:400], flush=True)
            raise
    return call


def app(environ, start_response):
    if environ["REQUEST_METHOD"] != "POST" or environ["PATH_INFO"] != "/":
        start_response("404 Not Found", [])
        return [b""]
    project = os.environ["PROJECT_ID"]
    request = client()
    now = datetime.now(timezone.utc)

    def call(path, payload=None):
        return request(f"https://monitoring.googleapis.com/v3/projects/{project}/{path}", payload)

    caps = daily_caps(call, now)
    changed = reconcile(request, project, caps)
    summary = publish(call, project, now)
    result = json.dumps({"monthly_usage": summary, "daily_caps": caps, "changed": changed})
    print(result, flush=True)
    start_response("200 OK", [("Content-Type", "application/json")])
    return [result.encode()]
