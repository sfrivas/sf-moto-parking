"""Check a restricted browser key or transfer it directly to a selected GitHub repo."""

import argparse
import re
import subprocess
import time

from bootstrap import MAPS
from cloud import describe, project_id, request
from monitor import SERVICE

API = "https://apikeys.googleapis.com/v2/"
NAME = "MotoPark SF Production"


def restrictions(origin):
    if not re.fullmatch(r"https://(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}", origin):
        raise SystemExit("Provide one HTTPS origin with no wildcard, port, path or trailing slash")
    return {
        "browserKeyRestrictions": {"allowedReferrers": [origin + "/*"]},
        "apiTargets": [{"service": service} for service in (MAPS, SERVICE)],
    }


def resolve(origin, create):
    expected = restrictions(origin)
    keys = [k for k in describe("services", "api-keys", "list") if k.get("displayName") == NAME]
    if not keys and create:
        number = describe("projects", "describe", project_id())["projectNumber"]
        url = f"{API}projects/{number}/locations/global/keys"
        op = request(url, {"displayName": NAME, "restrictions": expected})
        for _ in range(30):
            if op.get("done"):
                break
            time.sleep(2)
            op = request(API + op["name"])
        if not op.get("response"):
            raise SystemExit("Key creation failed or timed out. Check API Keys before retrying.")
        keys = [op["response"]]
    if len(keys) != 1:
        raise SystemExit(f"Expected exactly one key named {NAME}. Found {len(keys)}.")
    key = keys[0]
    actual = key.get("restrictions", {})
    if (
        actual.get("browserKeyRestrictions") != expected["browserKeyRestrictions"]
        or sorted(actual.get("apiTargets", []), key=lambda t: t["service"])
        != expected["apiTargets"]
    ):
        raise SystemExit(
            "Existing browser key restrictions differ. Review in Google Cloud before continuing."
        )
    return key["name"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument(
        "--publish-to",
        metavar="OWNER/REPO",
        help="Create the key if absent and replace the repository's production browser secret",
    )
    args = parser.parse_args()
    repo = args.publish_to
    if repo is not None and not re.fullmatch(r"[\w.-]+/[\w.-]+", repo):
        parser.error("Use an explicit GitHub owner/repository")
    name = resolve(args.origin, bool(repo))
    print("Browser key restrictions verified")
    if repo:
        key = request(API + name + "/keyString")["keyString"]
        subprocess.run(
            ["gh", "secret", "set", "VITE_GOOGLE_MAPS_API_KEY", "--repo", repo],
            input=key,
            text=True,
            check=True,
        )
        print("Updated production browser secret for", repo)


if __name__ == "__main__":
    main()
