"""Lab 13: PM assistant - weekly/sprint status report from GitHub data + local LLM (Ollama).

Facts (counts, ages, duplicates) are computed by code. The model only writes the narrative
from those facts; a human must verify it before it is sent (see docs/lab13-ai-guide.md).

Usage:
  python tools/pm_assistant.py                         # two fixed sprints of the lab
  python tools/pm_assistant.py --last-days 14          # scheduled run: last sprint
  python tools/pm_assistant.py --no-llm                # facts only
Only public repository data is read. Author names and e-mails are never sent to the model.
"""
import argparse
import datetime as dt
import json
import os
import re
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE = ROOT / "docs" / "lab13-prompt-template.md"
SPRINTS = [("sprint1", "2026-10-01", "2026-10-14"), ("sprint2", "2026-10-15", "2026-10-29")]
STALE_DAYS = 14


def get_json(url, payload=None, headers=None, timeout=900):
    h = {"User-Agent": "pm-assistant", **(headers or {})}
    data = None
    if payload is not None:
        data = json.dumps(payload).encode()
        h["Content-Type"] = "application/json"
    with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=h), timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def fetch(repo):
    """Read commits and issues; keep only the fields the report needs (no authors, no bodies)."""
    h = {"Authorization": "Bearer " + os.environ["GITHUB_TOKEN"]} if os.environ.get("GITHUB_TOKEN") else {}
    def paged(path):
        out, page = [], 1
        while True:
            sep = "&" if "?" in path else "?"
            batch = get_json(f"https://api.github.com/repos/{repo}/{path}{sep}per_page=100&page={page}", headers=h)
            out += batch
            if len(batch) < 100:
                return out
            page += 1
    commits = [{"sha": c["sha"][:7], "date": c["commit"]["author"]["date"], "message": c["commit"]["message"].split("\n")[0]}
               for c in paged("commits")]
    issues = [{"number": i["number"], "title": i["title"], "state": i["state"], "created_at": i["created_at"],
               "closed_at": i["closed_at"], "labels": [l["name"] for l in i["labels"]], "assigned": bool(i["assignees"])}
              for i in paged("issues?state=all") if "pull_request" not in i]
    return {"fetched_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "commits": commits, "issues": issues}


def day(s):
    return dt.date.fromisoformat(s[:10])


def facts(data, start, end):
    a, b = day(start), day(end)
    inside = lambda s: s is not None and a <= day(s) <= b
    commits = [c for c in data["commits"] if inside(c["date"])]
    issues = data["issues"]
    open_at_end = [i for i in issues if day(i["created_at"]) <= b and (i["closed_at"] is None or day(i["closed_at"]) > b)]
    stories = {}
    for i in open_at_end:
        m = re.match(r"(US-\d+)", i["title"])
        if m:
            stories.setdefault(m.group(1), []).append(i["number"])
    messages = {}
    for c in commits:
        messages[c["message"]] = messages.get(c["message"], 0) + 1
    return {
        "period": {"start": start, "end": end},
        "commits_total": len(commits),
        "commit_active_days": sorted({c["date"][:10] for c in commits}),
        "commit_messages_with_counts": messages,
        "issues_created_in_period": len([i for i in issues if inside(i["created_at"])]),
        "issues_closed_in_period": [{"number": i["number"], "title": i["title"]} for i in issues if inside(i["closed_at"])],
        "issues_open_at_end": len(open_at_end),
        "open_issues_older_than_14_days": [{"number": i["number"], "age_days": (b - day(i["created_at"])).days}
                                           for i in open_at_end if (b - day(i["created_at"])).days > STALE_DAYS],
        "oldest_open_issue_age_days": max([(b - day(i["created_at"])).days for i in open_at_end], default=0),
        "open_issues_without_assignee": len([i for i in open_at_end if not i["assigned"]]),
        "open_issues_without_labels": len([i for i in open_at_end if not i["labels"]]),
        "possible_duplicate_open_stories": {k: sorted(v) for k, v in sorted(stories.items()) if len(v) > 1},
        "open_issue_titles": [f"#{i['number']} {i['title']}" for i in sorted(open_at_end, key=lambda x: x["number"])],
    }


def template_report(f):
    """Deterministic report: every number and issue id comes straight from the facts (no model)."""
    p = f["period"]
    titles = {int(t.split()[0][1:]): t for t in f["open_issue_titles"]}
    closed = "; ".join(f"#{i['number']} {i['title']}" for i in f["issues_closed_in_period"]) or "жоқ"
    old = [i["number"] for i in f["open_issues_older_than_14_days"]]
    dup = f["possible_duplicate_open_stories"]
    rows = [("Commit саны", f["commits_total"]), ("Commit болған күндер", ", ".join(f["commit_active_days"]) or "жоқ"),
            ("Кезеңде ашылған issue", f["issues_created_in_period"]), ("Кезеңде жабылған issue", len(f["issues_closed_in_period"])),
            ("Кезең соңында ашық issue", f["issues_open_at_end"]), ("Ең ескі ашық issue жасы, күн", f["oldest_open_issue_age_days"]),
            ("14 күннен ескі ашық issue", len(old)), ("Орындаушысы жоқ ашық issue", f["open_issues_without_assignee"])]
    risks = []
    if dup:
        risks.append("Қайталанған болуы мүмкін ашық тарихшалар: " + "; ".join(f"{k} (#" + ", #".join(map(str, v)) + ")" for k, v in dup.items()) + ".")
    if old:
        risks.append(f"14 күннен ескі ашық issue ({len(old)}): " + ", ".join(f"#{n}" for n in sorted(old)) + ".")
    if f["open_issues_without_assignee"]:
        risks.append(f"Орындаушысы тағайындалмаған ашық issue: {f['open_issues_without_assignee']}.")
    if not f["issues_closed_in_period"]:
        risks.append("Кезең ішінде бірде-бір issue жабылмаған.")
    actions = []
    if dup:
        actions.append("Қайталанған issue-лерді қарап, әр тарихшадан біреуін қалдыру.")
    if f["open_issues_without_assignee"]:
        actions.append("Ашық issue-лерге орындаушы тағайындау.")
    if old:
        actions.append(f"Ескі issue-лерді қайта басымдау (мысалы, {titles.get(min(old), '')}).")
    return "\\n".join([f"# Статус-есеп (кодпен жасалған): {p['start']} - {p['end']}", "", "| Көрсеткіш | Мән |", "| --- | --- |",
                      *[f"| {a} | {b} |" for a, b in rows], "", f"Жабылған issue: {closed}.", "", "## Тәуекелдер мен бөгеттер",
                      *[f"- {r}" for r in risks], "", "## Келесі әрекеттер", *[f"{n}. {a}" for n, a in enumerate(actions, 1)], "",
                      "Ескерту: орындаушы мен label күйі дерек алынған сәттегі мән.", ""]).replace("\\n", "\n")


def ask_model(prompt, model):
    t = time.time()
    r = get_json(os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434") + "/api/generate",
                 {"model": model, "prompt": prompt, "stream": False,
                  "options": {"temperature": 0.2, "seed": 13, "num_ctx": 8192, "num_predict": 900}})
    return r["response"].strip(), {"seconds": round(time.time() - t, 1), "prompt_tokens": r.get("prompt_eval_count"),
                                   "output_tokens": r.get("eval_count"), "model": model}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", "erazulpkharov-arch/gadgetstore"))
    ap.add_argument("--model", default=os.environ.get("MODEL", "gemma3:4b"))
    ap.add_argument("--lang", default="орыс", help="report language written into the prompt")
    ap.add_argument("--out", default=str(ROOT / "output" / "lab13"))
    ap.add_argument("--last-days", type=int)
    ap.add_argument("--sprint", choices=[s[0] for s in SPRINTS], help="only one of the fixed sprints")
    ap.add_argument("--cached", action="store_true", help="reuse data.json instead of calling GitHub")
    ap.add_argument("--no-llm", action="store_true")
    args = ap.parse_args()
    out = Path(args.out); out.mkdir(parents=True, exist_ok=True)
    cache = out / "data.json"
    if args.cached:
        data = json.loads(cache.read_text(encoding="utf-8"))
    else:
        try:
            data = fetch(args.repo)
        except OSError as e:   # network error or GitHub rate limit (60 requests/hour without a token)
            if not cache.exists():
                raise SystemExit(f"GitHub is unavailable ({e}) and there is no saved data in {cache}")
            data = json.loads(cache.read_text(encoding="utf-8"))
            print(f"WARNING: GitHub is unavailable ({e}). Using saved data from {data['fetched_at']}.")
    cache.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    periods = [s for s in SPRINTS if not args.sprint or s[0] == args.sprint]
    if args.last_days:
        today = dt.date.today()
        periods = [("latest", str(today - dt.timedelta(days=args.last_days - 1)), str(today))]
    # the prompt is the block between marker lines (a marker mentioned inside a sentence does not count)
    template = re.split(r"^<!-- PROMPT -->\s*$", TEMPLATE.read_text(encoding="utf-8"), flags=re.M)[1].strip()
    if "{facts}" not in template or len(template) < 300:
        raise SystemExit("prompt template looks broken - check docs/lab13-prompt-template.md")
    meta = {}
    suffix = {"орыс": "ru", "қазақ": "kk"}.get(args.lang, "xx")
    for name, start, end in periods:
        f = facts(data, start, end)
        (out / f"facts-{name}.json").write_text(json.dumps(f, ensure_ascii=False, indent=2), encoding="utf-8")
        (out / f"template-report-{name}.md").write_text(template_report(f), encoding="utf-8")
        if args.no_llm:
            continue
        prompt = template.replace("{language}", args.lang).replace("{facts}", json.dumps(f, ensure_ascii=False, indent=1))
        try:
            text, info = ask_model(prompt, args.model)
        except OSError as e:
            raise SystemExit(f"Ollama is not available ({e}). Open the Ollama app from the Start menu and run again. "
                             f"Facts and template reports are already in {out}.")
        meta[name] = info
        head = (f"# Статус-есеп (AI нобайы, тексерілмеген) - {name}: {start} - {end}\n\n"
                f"Модель: {args.model}. Репозиторий: {args.repo}. Жіберер алдында фактілерді тексеріңіз.\n\n")
        (out / f"report-{name}-{suffix}.md").write_text(head + text + "\n", encoding="utf-8")
        print(name, suffix, info)
    if meta:
        (out / f"run-meta-{suffix}.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print("done:", out)


if __name__ == "__main__":
    main()
