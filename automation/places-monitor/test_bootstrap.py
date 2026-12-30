"""Exercise provisioning without using any credentials or making cloud requests."""

import io
import os
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch, Mock

import bootstrap
import browser_key
import cloud
import configure
from monitor import SERVICE, COUNTERS

PROJECT = "example-project"
ORIGIN = "https://example.workers.dev"


@patch.dict(os.environ, {"PROJECT_ID": PROJECT, "REGION": "us-central1"})
class SetupTest(unittest.TestCase):
    def test_explicit_target(self):
        with patch.dict(os.environ, {"PROJECT_ID": ""}), self.assertRaises(SystemExit):
            cloud.project_id()
        with patch("cloud.subprocess.check_output", return_value="value") as cli:
            cloud.gcloud("services", "list")
            self.assertIn("--project=" + PROJECT, cli.call_args.args[0])

    def test_empty_project_and_rerun(self):
        accounts, roles, bindings = [], [], []

        def read(*args):
            return {
                "service-accounts": accounts,
                "roles": roles
                if args[2] == "list"
                else {"includedPermissions": list(bootstrap.PERMISSIONS), "stage": "GA"},
                "get-iam-policy": {"bindings": bindings},
            }[args[1]]

        def create(*args):
            if args[1] == "service-accounts":
                accounts.append({"email": args[3] + "@" + PROJECT + ".iam.gserviceaccount.com"})
            elif args[1] == "roles":
                roles.append({"name": "projects/" + PROJECT + "/roles/" + args[3]})
            else:
                bindings.append({"role": args[4].split("=")[1], "members": [args[3].split("=")[1]]})

        with (
            patch("bootstrap.describe", side_effect=read),
            patch("bootstrap.gcloud", side_effect=create) as cli,
        ):
            with self.assertRaises(SystemExit):
                bootstrap.identities(PROJECT, False)
            cli.assert_not_called()
            bootstrap.identities(PROJECT, True)
            self.assertEqual((len(accounts), len(roles), len(bindings)), (3, 1, 2))
            cli.reset_mock()
            bootstrap.identities(PROJECT, True)
            bootstrap.identities(PROJECT, False)
            cli.assert_not_called()

    def test_six_new_overrides_then_preserve_consumed_balance(self):
        resources = {}
        buckets = {}
        for service, defaults in bootstrap.INITIAL.items():
            resources[service] = []
            for metric in defaults:
                buckets[metric] = {}
                resources[service].append(
                    {
                        "metric": metric,
                        "consumerQuotaLimits": [
                            {
                                "unit": "1/d/{project}",
                                "name": metric,
                                "quotaBuckets": [buckets[metric]],
                            }
                        ],
                    }
                )

        def request(url, data=None):
            if data is None:
                return {"metrics": resources[url.split("/services/")[1].split("/")[0]]}
            key = url.removeprefix(bootstrap.USAGE).split("/consumerOverrides")[0]
            self.assertNotIn("consumerOverride", buckets[key])
            buckets[key]["consumerOverride"] = data
            return {"done": True}

        with patch("bootstrap.request", side_effect=request), redirect_stdout(io.StringIO()):
            bootstrap.quotas("123", True)
            self.assertEqual(len(buckets), 6)
            for key in COUNTERS:
                self.assertEqual(buckets[key]["consumerOverride"]["overrideValue"], "0")
            session = buckets[next(iter(COUNTERS))]["consumerOverride"]
            session["overrideValue"] = "8000"
            bootstrap.quotas("123", True)
            bootstrap.quotas("123", False)
            self.assertEqual(session["overrideValue"], "8000")

    def test_missing_and_unsafe_overrides_block_check(self):
        defaults = bootstrap.INITIAL[SERVICE]
        with self.assertRaises(SystemExit):
            bootstrap.daily_limits([], defaults)
        with (
            patch("bootstrap.request", return_value={"metrics": []}),
            patch(
                "bootstrap.daily_limits",
                return_value={next(iter(COUNTERS)): ("path", {"overrideValue": "10001"})},
            ),
            self.assertRaises(SystemExit),
        ):
            bootstrap.quotas("123", True)

    def test_no_credential_in_output_or_command_line(self):
        output = io.StringIO()
        with (
            patch("sys.argv", ["key", "--origin", ORIGIN, "--publish-to", "owner/repo"]),
            patch("browser_key.resolve", return_value="projects/123/locations/global/keys/id"),
            patch("browser_key.request", return_value={"keyString": "synthetic-key"}),
            patch("browser_key.subprocess.run") as run,
            redirect_stdout(output),
        ):
            browser_key.main()
        self.assertEqual(run.call_args.kwargs["input"], "synthetic-key")
        self.assertNotIn("synthetic-key", str(run.call_args.args) + output.getvalue())

    def test_restricted_creation_and_origin_mismatch(self):
        for origin in ["http://example.org", "https://*.example.org", ORIGIN + "/private"]:
            with self.assertRaises(SystemExit):
                browser_key.restrictions(origin)
        create = Mock(
            return_value={
                "done": True,
                "response": {"name": "example", "restrictions": browser_key.restrictions(ORIGIN)},
            }
        )
        with (
            patch("browser_key.describe", side_effect=[[], {"projectNumber": "123"}]),
            patch("browser_key.request", create),
        ):
            browser_key.resolve(ORIGIN, True)
        rules = create.call_args.args[1]["restrictions"]
        self.assertEqual(rules["browserKeyRestrictions"]["allowedReferrers"], [ORIGIN + "/*"])
        self.assertEqual({t["service"] for t in rules["apiTargets"]}, {SERVICE, bootstrap.MAPS})
        with (
            patch(
                "browser_key.describe",
                return_value=[{"displayName": browser_key.NAME, "restrictions": rules}],
            ),
            self.assertRaises(SystemExit),
        ):
            browser_key.resolve("https://other.example.com", True)

    def test_monitoring_uses_selected_project(self):
        text = configure.policy("channel", PROJECT)["documentation"]["content"]
        self.assertIn("?project=" + PROJECT, text)
        self.assertNotIn("sf-moto-parking", text)

    def test_wait_for_new_scheduler_attempt(self):
        with (
            patch(
                "bootstrap.describe",
                side_effect=[
                    {"lastAttemptTime": "old"},
                    {"lastAttemptTime": "old"},
                    {"lastAttemptTime": "new", "status": {}},
                ],
            ),
            patch("bootstrap.gcloud") as cli,
            patch("bootstrap.time.sleep") as sleep,
        ):
            with redirect_stdout(io.StringIO()):
                bootstrap.run_job("us-central1")
        self.assertEqual(sleep.call_count, 2)
        self.assertIn("--location=us-central1", cli.call_args.args)
