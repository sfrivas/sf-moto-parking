import unittest
from datetime import datetime, timezone
from unittest.mock import Mock
from urllib.parse import parse_qs, urlsplit

import configure
import monitor

SESSION, QUERY = monitor.COUNTERS


def local(value):
    return datetime.fromisoformat(value).replace(tzinfo=monitor.PACIFIC)


def usage(metric, count):
    return {"metric": {"labels": {"quota_metric": metric}},
            "points": [{"value": {"int64Value": str(count)}}]}


def quota(metric, name, current):
    return {"metric": metric, "consumerQuotaLimits": [
        {"unit": "1/min/{project}"},
        {"unit": "1/d/{project}", "quotaBuckets": [{"consumerOverride": {
            "name": name, **({"overrideValue": str(current)} if current else {})
        }}]},
    ]}


class UsageTest(unittest.TestCase):
    def test_day_two_independent_remaining_balances(self):
        call = Mock(return_value={"timeSeries": [usage(SESSION, 2000), usage(QUERY, 1234)]})
        now = local("2027-01-02T19:30")
        self.assertEqual(monitor.daily_caps(call, now), {"autocomplete": 8000, "place_queries": 8766})
        params = parse_qs(urlsplit(call.call_args.args[0]).query)
        self.assertEqual(params["interval.startTime"], ["2027-01-01T08:00:00Z"])
        self.assertEqual(params["interval.endTime"], ["2027-01-02T08:00:00Z"])

    def test_all_used_in_one_day_and_overage(self):
        call = Mock(return_value={"timeSeries": [usage(SESSION, 10000), usage(QUERY, 10040)]})
        self.assertEqual(monitor.daily_caps(call, local("2027-02-02T00:00")),
                         {"autocomplete": 0, "place_queries": 0})

    def test_midnight_and_noon_apply_remaining_allowance(self):
        for time in ("2027-01-02T00:00", "2027-01-02T12:00"):
            call = Mock(return_value={"timeSeries": [usage(SESSION, 2000)]})
            self.assertEqual(monitor.daily_caps(call, local(time)),
                             {"autocomplete": 8000, "place_queries": 10000})

    def test_first_day_resets_immediately(self):
        call = Mock()
        for time in ("2027-01-01T00:00", "2027-01-01T12:00"):
            self.assertEqual(monitor.daily_caps(call, local(time)),
                             {"autocomplete": 10000, "place_queries": 10000})
        call.assert_not_called()

    def test_pacific_daylight_saving(self):
        call = Mock(return_value={})
        monitor.daily_caps(call, datetime(2027, 3, 15, 9, tzinfo=timezone.utc))
        params = parse_qs(urlsplit(call.call_args.args[0]).query)
        self.assertEqual(params["interval.startTime"], ["2027-03-01T08:00:00Z"])
        self.assertEqual(params["interval.endTime"], ["2027-03-15T07:00:00Z"])

    def test_pagination_other_metrics_and_late_previous_month(self):
        call = Mock(side_effect=[
            {"timeSeries": [usage(SESSION, 9999)], "nextPageToken": "next"},
            {"timeSeries": [usage(SESSION, 1), usage("ignored", 345)]},
            {"timeSeries": [usage(QUERY, 1)]}, {},
        ])
        summary = monitor.publish(call, "test", local("2027-01-01T12:00"))
        self.assertEqual(summary["2026-12"]["autocomplete"], 10000)
        self.assertEqual(summary["2027-01"], {"autocomplete": 0, "place_queries": 1})
        self.assertIn("pageToken=next", call.call_args_list[1].args[0])
        series = call.call_args.args[1]["timeSeries"]
        self.assertEqual(len(series), 4)
        self.assertEqual(series[0]["metric"]["labels"], {"sku": "autocomplete", "month": "2026-12"})

    def test_partial_results_fail(self):
        with self.assertRaises(RuntimeError):
            monitor.daily_caps(Mock(return_value={"executionErrors": ["failed"]}),
                               local("2027-01-02T09:00"))

    def test_update_only_changed_places_daily_quota(self):
        api = Mock(side_effect=[{"metrics": [quota(SESSION, "sessions", 0),
                                            quota(QUERY, "queries", 8000),
                                            quota("unrelated", "ignore", 300)]}, {"done": True}])
        changes = monitor.reconcile(api, "test", {"autocomplete": 10000, "place_queries": 8000})
        self.assertEqual(changes, ["autocomplete"])
        self.assertEqual(api.call_args.args[1:], ({"overrideValue": "10000"}, "PATCH"))
        self.assertIn("/sessions?", api.call_args.args[0])

    def test_missing_quota_never_creates_overrides(self):
        api = Mock(return_value={"metrics": [quota(SESSION, "sessions", 100)]})
        with self.assertRaises(RuntimeError):
            monitor.reconcile(api, "test", {"autocomplete": 8000, "place_queries": 8000})
        self.assertEqual(api.call_count, 1)

    def test_alert_opens_at_exact_limit_without_repeated_email(self):
        policy = configure.policy("owner", "test-project")
        condition = policy["conditions"][0]["conditionThreshold"]
        self.assertEqual(condition["comparison"], "COMPARISON_GT")
        self.assertEqual(condition["thresholdValue"], 9999)
        self.assertEqual(policy["alertStrategy"]["notificationPrompts"], ["OPENED"])
        self.assertGreater(int(policy["alertStrategy"]["autoClose"][:-1]), 13 * 3600)
        self.assertEqual(policy["notificationChannels"], ["owner"])


if __name__ == "__main__":
    unittest.main()
