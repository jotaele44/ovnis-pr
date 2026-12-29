"""Translate only complete Playwright assertion receipts to the federation schema.

No expected-value substitute is permitted. Observations originate in the real
browser spec after its assertions. Reject missing, skipped, flaky, duplicate,
failed or unexpected results. This is an isolated seeded-runtime receipt, not
source authenticity, live-corpus, or native-device certification.
"""
from __future__ import annotations

import base64
import json
import os
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[3]
DASHBOARD = ROOT / "dashboard"
REPORT = DASHBOARD / "test-results/seeded-parity/results.json"
OUTPUT = REPORT.with_name("runtime-receipt.json")
REPO = "jotaele44/ovnis-pr"
SPEC = "dashboard/tests/seeded-parity.spec.mjs"
BOUND = sorted([
    ".github/workflows/gui-capability-parity.yml",
    ".federation/gui-capabilities.json",
    "dashboard/package.json",
    "dashboard/package-lock.json",
    "dashboard/seeded-parity.playwright.config.mjs",
    "dashboard/public/geo",
    SPEC,
    "dashboard/tests/fixtures/seeded_backend.py",
    "dashboard/tests/fixtures/build_runtime_receipt.py",
    "dashboard/tests/fixtures/test_build_runtime_receipt.py",
    "scripts/check_runtime_receipt.py",
])
DIMENSIONS = {
    "data": {
        "case-health-list": ("route_backend_data", "/"),
        "provenance-availability": ("route_backend_data", "/"),
        "statistics": ("route_backend_data", "/"),
        "candidate-exclusion": ("route_backend_data", "/"),
        "not-found-recovery": ("route_backend_data", "*"),
    },
    "identity": {"case-selection": ("identity_round_trip", "/")},
    "geometry": {
        "map-pin": ("geometry_round_trip", "/"),
        "unmapped-excluded": ("geometry_round_trip", "/"),
    },
    "device": {
        "application-route": ("device_route", "/"),
        "not-found-route": ("device_route", "*"),
    },
}
TITLES = {
    "seeded real backend case identity, source admission and device 1440": "desktop",
    "seeded real backend case identity, source admission and device 390": "mobile_web",
}


def require(condition: Any, message: str) -> None:
    if not condition:
        raise ValueError(message)


def specs(suites):
    for suite in suites:
        yield from suite.get("specs", [])
        yield from specs(suite.get("suites", []))


def observations(report):
    stats = report.get("stats", {})
    require(stats.get("expected") == 2 and all(stats.get(key) == 0 for key in
            ("unexpected", "skipped", "flaky")), "expected exactly two clean passed tests")
    require(not report.get("errors"), "Playwright reported errors")
    seen = set()
    result = {name: {"result": "PASS", "checks": []} for name in DIMENSIONS}
    for spec in specs(report.get("suites", [])):
        title = spec.get("title")
        require(title in TITLES and title not in seen, "unexpected/duplicate test")
        require(spec.get("file") == "seeded-parity.spec.mjs" and spec.get("ok") is True, "wrong spec or failed test")
        seen.add(title)
        device = TITLES[title]
        tests = spec.get("tests", [])
        require(len(tests) == 1 and tests[0].get("status") == "expected", "unexpected project result")
        runs = tests[0].get("results", [])
        require(len(runs) == 1 and runs[0].get("status") == "passed", "failed, skipped or retried test")
        attachments = [a for a in runs[0].get("attachments", []) if a.get("name") == "runtime-observations"]
        require(len(attachments) == 1 and attachments[0].get("contentType") == "application/json", "missing or ambiguous browser observations")
        record = json.loads(base64.b64decode(attachments[0]["body"], validate=True))
        require(set(record) == set(DIMENSIONS), "incomplete dimensions")
        for dimension, expected in DIMENSIONS.items():
            checks = record[dimension]
            require(isinstance(checks, list) and len(checks) == len(expected), "missing/extra checks")
            by_id = {check["id"]: check for check in checks}
            require(set(by_id) == {device + "." + key for key in expected}, "unexpected/duplicate check ids")
            for suffix, (kind, target) in expected.items():
                check = by_id[device + "." + suffix]
                require(check.get("kind") == kind and check.get("target") == target and
                        check.get("device") == device and check.get("outcome") == "pass", "check contract or outcome mismatch")
                require(isinstance(check.get("detail"), str) and check["detail"], "missing check description")
                require(set(check) == {"id", "kind", "target", "device", "outcome", "detail"}, "unexpected check fields")
                result[dimension]["checks"].append(check)
    require(seen == set(TITLES), "missing browser test")
    for section in result.values():
        section["checks"].sort(key=lambda check: check["id"])
    return result


def main():
    OUTPUT.unlink(missing_ok=True)
    report = json.loads(REPORT.read_text(encoding="utf-8"))
    result = observations(report)
    subject = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    ci = os.getenv("GITHUB_ACTIONS") == "true"
    if ci:
        require(os.getenv("GITHUB_SHA") == subject and os.getenv("GITHUB_REPOSITORY", "").lower() == REPO,
                "CI subject/repository does not match checkout")
    version = json.loads((DASHBOARD / "node_modules/@playwright/test/package.json").read_text())["version"]
    receipt = {
        "schema_version": "federation.gui-runtime-receipt/1.0",
        "repository": REPO,
        "subject_commit": subject,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "generator": {"tool": "playwright", "version": version, "spec": SPEC, "projects": ["desktop", "mobile_web"]},
        "run": {"kind": "ci" if ci else "local", **({"url": f"https://github.com/{REPO}/actions/runs/{os.environ['GITHUB_RUN_ID']}"} if ci else {})},
        "bound_paths": BOUND,
        "dimensions": result,
    }
    OUTPUT.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    print(f"runtime receipt: {sum(len(s['checks']) for s in result.values())} actual browser observations at {subject}")
    committed = ROOT / ".federation/runtime-receipt.json"
    if committed.is_file():
        subprocess.run(["python3", str(ROOT / "scripts/check_runtime_receipt.py"), "--committed",
                        str(committed), "--fresh", str(OUTPUT)], check=True, cwd=ROOT)
    else:
        contract = json.loads((ROOT / ".federation/gui_backend_contract.json").read_text())
        require(all(contract["runtime_evidence"][name]["state"] == "OPEN" for name in DIMENSIONS),
                "missing committed receipt while runtime PASS is claimed")
        print("runtime receipt: bootstrap; all contract runtime dimensions remain OPEN")


if __name__ == "__main__":
    main()
