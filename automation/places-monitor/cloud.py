"""Operator-only helpers. Auth comes from the active Google Cloud CLI account."""

import json
import os
import re
import subprocess
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def project_id():
    project = os.environ.get("PROJECT_ID", "")
    if not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", project):
        raise SystemExit("Set PROJECT_ID to a valid Google Cloud project ID.")
    return project


def gcloud(*args):
    return subprocess.check_output(
        ["gcloud", *args, "--project=" + project_id(), "--quiet"], text=True
    ).strip()


def describe(*args):
    return json.loads(gcloud(*args, "--format=json"))


def request(url, data=None, method=None):
    token = gcloud("auth", "print-access-token")
    req = Request(
        url,
        method=method,
        data=json.dumps(data).encode() if data is not None else None,
        headers={
            "Authorization": "Bearer " + token,
            "Content-Type": "application/json",
            "x-goog-user-project": project_id(),
        },
    )
    with urlopen(req, timeout=45) as response:
        return json.load(response)


def retry(operation, exceptions=(HTTPError,), attempts=6):
    """Allow for API and IAM propagation. Only retry safe, repeatable operations."""
    for attempt in range(attempts):
        try:
            return operation()
        except exceptions:
            if attempt == attempts - 1:
                raise
            time.sleep(min(2**attempt, 15))
