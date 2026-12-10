"""Lab 14: one data source for the dashboard and the reports.

Facts are read from earlier lab files (RAID, flow, DORA, GitHub data). The portfolio scores,
the hourly rate and the 4-week slip scenario are ASSUMPTIONS and are labelled as such.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "output"
STATUS_DATE = "03.12.2026"


def _json(path):
    return json.loads((OUT / path).read_text(encoding="utf-8-sig"))


# ------------------------------------------------------------ portfolio (assumed scores)
# id, initiative, source, business value, time criticality, risk reduction, job size
PORTFOLIO = [
    ("P01", "Қайталанған issue-лерді реттеу, орындаушы тағайындау", "13-апта: GitHub дерегі", 3, 8, 5, 1),
    ("P02", "Карта деректерін браузерде сақтауды тоқтату", "7-апта: R03", 8, 13, 20, 3),
    ("P03", "SQLite backup және restore тексерісі", "7-апта: R10", 8, 8, 13, 3),
    ("P04", "CI мен UAT-ті GitHub-қа жүктеп, міндетті қақпа ету", "10-11-апта", 8, 8, 8, 3),
    ("P05", "Тапсырыс API-іне сұрау лимиті", "7-апта: R06", 5, 8, 13, 3),
    ("P06", "Профильдегі DOM XSS осалдығын жою", "7-апта: R02", 5, 8, 13, 2),
    ("P07", "Іздеуді жақсарту: синонимдер мен сүзгілер", "12-апта", 8, 3, 2, 5),
    ("P08", "AI-көмекші pilot", "12-апта: ADR-002", 8, 2, 2, 13),
    ("P09", "Мониторинг (Uptime Kuma) және алерт", "11-апта", 5, 5, 8, 2),
    ("P10", "Онлайн төлем интеграциясы", "8-апта: SoW-дан тыс", 20, 5, 3, 13),
]


def wsjf():
    rows = [{"id": i, "initiative": n, "source": s, "value": v, "urgency": u, "risk": r, "size": z,
             "cod": v + u + r, "wsjf": round((v + u + r) / z, 2)} for i, n, s, v, u, r, z in PORTFOLIO]
    rows.sort(key=lambda x: (-x["wsjf"], -x["cod"]))
    for k, row in enumerate(rows, 1):
        row["rank"] = k
    return rows


# ------------------------------------------------------------ project facts
def risks(top=6):
    data = _json("lab7/RAID.json")["risks"]
    data.sort(key=lambda r: -r["score"])
    return [{"id": r["id"], "title": r["title"], "score": r["score"], "p": r["probability"], "i": r["impact"],
             "status": r["status"]} for r in data[:top]], sum(r["score"] >= 15 and r["status"] == "Open" for r in data)


DEPENDENCIES = [  # 5-week register; no confirmation was recorded in it
    ("D1", "Must-have шекарасы және бағалау критерийлері", "Оқытушы / куратор", "12.10.2026"),
    ("D2", "Тауар деректері мен суреттерді қолдану шарты", "Дерек иесі", "14.10.2026"),
    ("D3", "Көрсетілім ортасы және қабылдау уақыты", "Оқытушы", "16.10.2026"),
]
MILESTONES = [  # name, planned week (5-week plan), forecast week in the slip scenario
    ("M0 Шекара бекітілген", 1, 1), ("M1 Тауар таңдау", 4, 4), ("M2 Тапсырыс", 8, 8), ("M3 Жоба қабылданған", 12, 16),
]
FLOW_SIM = {"Sprint 1": {"throughput": 4, "cycle": 3.0, "p85": 5}, "Sprint 2": {"throughput": 5, "cycle": 1.8, "p85": 2}}
BUDGET = {"revenue": 17_595_000, "cost": 19_354_500, "items": [
    ("Тауардың өзіндік құны", 13_294_000), ("Тұрақты шығын", 2_640_000), ("CAC", 977_500), ("Қаптама/жеткізу", 782_000),
    ("Іске қосу", 600_000), ("Маркетинг", 570_000), ("Резерв", 391_000), ("Қауіпсіздік", 100_000)]}


def github_flow():
    out = []
    for n in (1, 2):
        f = _json(f"lab13/facts-sprint{n}.json")
        out.append({"sprint": f"Sprint {n}", "commits": f["commits_total"], "closed": len(f["issues_closed_in_period"]),
                    "open": f["issues_open_at_end"]})
    return out


def dora():
    d = _json("lab10/dora-metrics.json")
    return {"runs": d["runs_observed"], "collected": d["collected_at"][:10]}


# ------------------------------------------------------------ 4-week slip scenario (assumption)
RATE = 5_000              # KZT per hour, assumed
WEEK_CAPACITY = 10.2      # lab 5: 12 h x 0.85; 3 effective weeks left in I3 = 30.6 h
BASE_REMAINING = 24       # hours of increment I3 in the plan
CONTRIBUTION_MONTH12 = 65 * 6_500   # lab 8: orders in month 12 x contribution margin
WORK = [  # code, item, hours, kind
    ("S1", "Карта деректерін сақтауды алып тастау", 8, "жоспардан тыс"), ("S2", "DOM XSS жою", 6, "жоспардан тыс"),
    ("S3", "Тапсырыс API лимиті", 8, "жоспардан тыс"), ("S4", "Қалған қайта өңдеу", 18, "жоспардан тыс"),
    ("I1", "Қабылдау сценарийлері", 8, "I3"), ("I2", "Restore дәлелі", 8, "I3"), ("I3", "Құжат және тапсыру", 8, "I3"),
]
OPTIONS = [  # code, name, final week, delivered work codes
    ("A", "Мерзімді 4 аптаға жылжыту, толық көлем", 16, ["S1", "S2", "S3", "S4", "I1", "I2", "I3"]),
    ("B", "Мерзімді сақтау, көлемді қысқарту", 12, ["S1", "S2", "I1", "I2"]),
    ("C", "2 апта жылжыту және ішінара қысқарту", 14, ["S1", "S2", "S3", "I1", "I2", "I3"]),
]


def options():
    hours = {c: h for c, _, h, _ in WORK}
    total = sum(hours.values())
    out = []
    for code, name, week, done in OPTIONS:
        h = sum(hours[c] for c in done)
        extra_weeks = week - 12
        capacity = round(3 * WEEK_CAPACITY + extra_weeks * WEEK_CAPACITY, 1)
        work_cost = (h - BASE_REMAINING) * RATE
        overhead = int(extra_weeks * 12 * 0.15 * RATE)
        lost = int(CONTRIBUTION_MONTH12 * extra_weeks / 4)
        out.append({"code": code, "name": name, "week": week, "hours": h, "capacity": capacity,
                    "cut": [c for c in hours if c not in done], "cut_hours": total - h,
                    "work_cost": work_cost, "overhead": overhead, "lost": lost, "total": work_cost + overhead + lost,
                    "deferred_cost": (total - h) * RATE, "fits": h <= capacity})
    return out
