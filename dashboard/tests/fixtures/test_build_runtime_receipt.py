"""Synthetic parser adversarial tests, not runtime evidence."""
import base64
import copy
import json
import unittest

from build_runtime_receipt import DIMENSIONS, TITLES, observations


def example():
    specs = []
    for title, device in TITLES.items():
        checks = {dimension: [
            {"id": device + "." + key, "kind": kind, "target": target,
             "device": device, "outcome": "pass", "detail": "synthetic parser test"}
            for key, (kind, target) in entries.items()
        ] for dimension, entries in DIMENSIONS.items()}
        body = base64.b64encode(json.dumps(checks).encode()).decode()
        specs.append({"title": title, "file": "seeded-parity.spec.mjs", "ok": True,
                      "tests": [{"status": "expected", "results": [{"status": "passed",
                      "attachments": [{"name": "runtime-observations", "contentType": "application/json", "body": body}]}]}]})
    return {"stats": {"expected": 2, "unexpected": 0, "skipped": 0, "flaky": 0},
            "errors": [], "suites": [{"specs": specs}]}


class ReceiptTests(unittest.TestCase):
    def test_exact(self):
        receipt = observations(example())
        self.assertEqual(sum(len(s["checks"]) for s in receipt.values()), 20)

    def test_rejects_partial_and_malformed(self):
        for name, mutate in [
            ("skipped", lambda r: r["stats"].update(skipped=1)),
            ("flaky", lambda r: r["stats"].update(flaky=1)),
            ("missing test", lambda r: r["suites"][0]["specs"].pop()),
            ("duplicate test", lambda r: r["suites"][0]["specs"].append(copy.deepcopy(r["suites"][0]["specs"][0]))),
            ("missing attachment", lambda r: r["suites"][0]["specs"][0]["tests"][0]["results"][0]["attachments"].clear()),
            ("failure", lambda r: r["suites"][0]["specs"][0]["tests"][0]["results"][0].update(status="failed")),
            ("wrong spec", lambda r: r["suites"][0]["specs"][0].update(file="wrong.spec.mjs")),
            ("wrong outcome", lambda r: self.change_check(r, "outcome", "fail")),
            ("wrong device", lambda r: self.change_check(r, "device", "desktop")),
            ("wrong target", lambda r: self.change_check(r, "target", "/other")),
        ]:
            # Wrong-device mutation must target the mobile specimen.
            with self.subTest(name=name):
                report = example()
                mutate(report)
                with self.assertRaises((ValueError, KeyError)):
                    observations(report)

    @staticmethod
    def change_check(report, key, value):
        attachment = report["suites"][0]["specs"][1]["tests"][0]["results"][0]["attachments"][0]
        body = json.loads(base64.b64decode(attachment["body"]))
        body["data"][0][key] = value
        attachment["body"] = base64.b64encode(json.dumps(body).encode()).decode()


if __name__ == "__main__":
    unittest.main()
