#!/usr/bin/env python3
"""Create a DORA dashboard from GitHub Actions history.

Default repository: erazulpkharov-arch/gadgetstore.
Optionally set GITHUB_TOKEN to increase GitHub API limits. The script never
invents deployment data: unavailable DORA values are shown as N/A.
"""
from __future__ import annotations

import argparse
import json
import os
import statistics
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path


def iso(value: str | None):
    return datetime.fromisoformat(value.replace("Z", "+00:00")) if value else None


def api_json(url: str, token: str | None):
    headers = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "gadgetstore-dora-dashboard"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(request, timeout=20) as response:
        return json.load(response)


def median_hours(values):
    return round(statistics.median(values), 2) if values else None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", default=os.getenv("DORA_REPOSITORY", "erazulpkharov-arch/gadgetstore"))
    parser.add_argument("--days", type=int, default=90)
    parser.add_argument("--output", default="output/lab10")
    args = parser.parse_args()
    output = Path(args.output)
    output.mkdir(parents=True, exist_ok=True)
    token = os.getenv("GITHUB_TOKEN")
    since = datetime.now(timezone.utc).timestamp() - args.days * 86400
    base = f"https://api.github.com/repos/{urllib.parse.quote(args.repo, safe='/')}"

    try:
        payload = api_json(f"{base}/actions/runs?per_page=100", token)
        runs = [r for r in payload.get("workflow_runs", []) if (iso(r.get("created_at")) or datetime.min.replace(tzinfo=timezone.utc)).timestamp() >= since]
        source = "GitHub Actions API"
        error = None
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError) as exc:
        runs, source, error = [], "GitHub API unavailable", str(exc)

    completed = [r for r in runs if r.get("status") == "completed"]
    successful = [r for r in completed if r.get("conclusion") == "success"]
    failed = [r for r in completed if r.get("conclusion") in {"failure", "timed_out", "cancelled"}]
    durations = []
    for r in completed:
        start, end = iso(r.get("run_started_at")), iso(r.get("updated_at"))
        if start and end and end >= start:
            durations.append((end - start).total_seconds() / 3600)

    # Deployment-specific DORA values require real release/deployment workflow runs.
    deploy_runs = [r for r in successful if "deploy" in (r.get("name", "").lower() + " " + r.get("path", "").lower() + " " + r.get("display_title", "").lower())]
    result = {
        "repository": args.repo,
        "window_days": args.days,
        "collected_at": datetime.now(timezone.utc).isoformat(),
        "source": source,
        "api_error": error,
        "runs_observed": len(runs),
        "completed_runs": len(completed),
        "successful_runs": len(successful),
        "failed_runs": len(failed),
        "dora": {
            "deployment_frequency_per_week": round(len(deploy_runs) / max(args.days / 7, 1), 2) if runs else None,
            "lead_time_for_changes_hours": None,
            "change_failure_rate_percent": round(len([r for r in failed if "deploy" in r.get("name", "").lower()]) / len(deploy_runs) * 100, 2) if deploy_runs else None,
            "time_to_restore_hours": None,
        },
        "engineering_proxies": {
            "successful_ci_runs_per_week": round(len(successful) / max(args.days / 7, 1), 2) if runs else None,
            "ci_failure_rate_percent": round(len(failed) / len(completed) * 100, 2) if completed else None,
            "median_ci_duration_hours": median_hours(durations),
        },
        "note": "DORA deployment frequency, lead time, change failure rate and MTTR are N/A until a real deployment workflow records environment/release events. CI proxies are shown separately and are not substituted for DORA.",
    }
    (output / "dora-metrics.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    lines = [
        "# GadgetStore DORA dashboard", "", f"- Repository: `{args.repo}`", f"- Window: last {args.days} days", f"- Source: {source}",
        f"- Workflow runs observed: {len(runs)}", "", "## DORA", "",
        "| Metric | Value |", "| --- | --- |",
    ]
    labels = [("Deployment frequency / week", "deployment_frequency_per_week"), ("Lead time for changes, hours", "lead_time_for_changes_hours"), ("Change failure rate, %", "change_failure_rate_percent"), ("Time to restore, hours", "time_to_restore_hours")]
    for label, key in labels:
        val = result["dora"][key]
        lines.append(f"| {label} | {'N/A - real deployment data absent' if val is None else val} |")
    lines += ["", "## Engineering proxy", "", "| Metric | Value |", "| --- | --- |"]
    for label, key in [("Successful CI runs / week", "successful_ci_runs_per_week"), ("CI failure rate, %", "ci_failure_rate_percent"), ("Median CI duration, hours", "median_ci_duration_hours")]:
        val = result["engineering_proxies"][key]
        lines.append(f"| {label} | {'N/A' if val is None else val} |")
    lines += ["", "> " + result["note"]]
    if error:
        lines += ["", f"> API error: `{error}`. Run again with network access and optionally `GITHUB_TOKEN`."]
    (output / "DORA_Dashboard.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
