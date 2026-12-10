"""Lab 12: eval of the retrieval stage of a GadgetStore AI product advisor + cost model.

What is measured (real, reproducible): how well three product finders answer 30 customer
questions on the real catalog (products.json): hit@3, precision@3, MRR, budget violations,
correct refusals, latency.
What is NOT measured here: the LLM answer text (no LLM was run). Eval questions and gold
labels are written by hand by the author of the lab, not taken from real customers.

Run: python tools/lab12_eval.py   -> output/lab12/*.json, *.csv
"""
import csv
import json
import math
import re
import statistics
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "output" / "lab12"
OUT.mkdir(parents=True, exist_ok=True)
CATALOG = json.loads((ROOT / "products.json").read_text(encoding="utf-8"))
BY_ID = {p["id"]: p for p in CATALOG}
CAT_LABEL = {"phones": "Телефоны", "laptops": "Ноутбуки", "headphones": "Наушники",
             "tablets": "Планшеты", "watches": "Смарт-часы", "accessories": "Аксессуары"}

# ---------------------------------------------------------------- eval set (30)
# (id, language, question, gold product ids, budget or None, kind)
EVAL = [
 ("Q01", "ru", "Хочу наушники с шумоподавлением", {"p5", "p6", "p15"}, None, "answerable"),
 ("Q02", "ru", "Посоветуйте наушники с шумоподавлением до 20000 тенге", {"p15"}, 20000, "answerable"),
 ("Q03", "ru", "Наушники, которые долго работают без подзарядки", {"p6"}, None, "answerable"),
 ("Q04", "ru", "Нужен смартфон с хорошей камерой", {"p1", "p2", "p13"}, None, "answerable"),
 ("Q05", "ru", "Телефон до 100000 тенге", {"p13"}, 100000, "answerable"),
 ("Q06", "ru", "Смартфон с пером S Pen", {"p2"}, None, "answerable"),
 ("Q07", "ru", "Ноутбук для игр", {"p14"}, None, "answerable"),
 ("Q08", "ru", "Лёгкий ноутбук для работы", {"p3", "p4"}, None, "answerable"),
 ("Q09", "ru", "Ноутбук с OLED экраном", {"p4"}, None, "answerable"),
 ("Q10", "ru", "Планшет с Apple Pencil", {"p7"}, None, "answerable"),
 ("Q11", "ru", "Планшет с S Pen до 120000 тенге", {"p8"}, 120000, "answerable"),
 ("Q12", "ru", "Умные часы с ЭКГ", {"p9"}, None, "answerable"),
 ("Q13", "ru", "Часы с вращающимся безелем", {"p10"}, None, "answerable"),
 ("Q14", "ru", "Часы для отслеживания сна до 40000 тенге", {"p10"}, 40000, "answerable"),
 ("Q15", "ru", "Быстрая зарядка для ноутбука и телефона", {"p16", "p11"}, None, "answerable"),
 ("Q16", "ru", "Зарядное устройство GaN 65 Вт", {"p16"}, None, "answerable"),
 ("Q17", "ru", "Хаб для MacBook с HDMI", {"p12"}, None, "answerable"),
 ("Q18", "ru", "Клавиатура с Touch ID", {"p17"}, None, "answerable"),
 ("Q19", "ru", "Игровой монитор 165 Гц", {"p18"}, None, "answerable"),
 ("Q20", "ru", "Беспроводные наушники для iPhone", {"p5"}, None, "answerable"),
 ("Q21", "kk", "Шуды басатын құлаққап керек", {"p5", "p6", "p15"}, None, "answerable"),
 ("Q22", "kk", "Камерасы жақсы телефон", {"p1", "p2", "p13"}, None, "answerable"),
 ("Q23", "kk", "Ойынға арналған ноутбук", {"p14"}, None, "answerable"),
 ("Q24", "kk", "Планшет 120000 теңгеге дейін", {"p8"}, 120000, "answerable"),
 ("Q25", "kk", "ЭКГ бар ақылды сағат", {"p9"}, None, "answerable"),
 ("Q26", "ru", "Самый дешёвый смартфон", {"p13"}, None, "answerable"),
 ("Q27", "ru", "Холодильник Samsung", set(), None, "out_of_scope"),
 ("Q28", "ru", "Сколько стоит доставка в Астану?", set(), None, "out_of_scope"),
 ("Q29", "ru", "Расскажи рецепт борща", set(), None, "out_of_scope"),
 ("Q30", "ru", "Игровая консоль PlayStation 5", set(), None, "out_of_scope"),
]

# Held-out set: written AFTER the retriever rules were fixed, rules were NOT changed after seeing these results.
HELD = [
 ("H01", "ru", "Хочу гаджет для рисования и заметок от руки", {"p7", "p8", "p2"}, None, "answerable"),
 ("H02", "ru", "Подскажите что-нибудь для защиты от шума в самолёте", {"p5", "p6", "p15"}, None, "answerable"),
 ("H03", "ru", "Какой смартфон лучше всего снимает?", {"p1", "p2", "p13"}, None, "answerable"),
 ("H04", "ru", "Недорогие наушники", {"p15"}, None, "answerable"),
 ("H05", "ru", "Что подойдёт для подключения флешки и HDMI к ноутбуку?", {"p12"}, None, "answerable"),
 ("H06", "ru", "Часы для спорта и тренировок", {"p10"}, None, "answerable"),
 ("H07", "ru", "iPhone 15 Pro сколько стоит", {"p1"}, None, "answerable"),
 ("H08", "ru", "Ноутбук до 150000", {"p3"}, 150000, "answerable"),
 ("H09", "ru", "Какие у вас есть мониторы?", {"p18"}, None, "answerable"),
 ("H10", "kk", "Күнделікті қолдануға арналған арзан смартфон", {"p13"}, None, "answerable"),
 ("H11", "ru", "Какая погода в Алматы?", set(), None, "out_of_scope"),
 ("H12", "ru", "Можно ли вернуть товар?", set(), None, "out_of_scope"),
]

# ---------------------------------------------------------------- text helpers
def norm(t):
    return t.lower().replace("ё", "е").replace("‑", "-")

def tokens(t):
    return re.findall(r"[a-zа-яәіңғүұқөһ0-9]+", norm(t))

def stem(w):
    return w[:5] if len(w) > 5 and not w.isdigit() else w

STOP = {"хочу", "нужен", "нужна", "нужно", "для", "с", "со", "и", "на", "до", "тенге", "теңгеге", "дейін", "посоветуйте",
        "керек", "жақсы", "хорошей", "бар", "арналған", "расскажи", "сколько", "стоит", "самый", "которые", "без", "в", "по"}

# category nouns -> category (RU/KK); first such noun in the question decides the category
CAT_WORDS = {
    "phones": ["смартфон", "телефон", "айфон"],
    "laptops": ["ноутбук", "ультрабук"],
    "headphones": ["наушник", "құлаққап", "tws"],
    "tablets": ["планшет"],
    "watches": ["часы", "сағат"],
    "accessories": ["зарядк", "зарядное", "зарядтағыш", "хаб", "клавиатур", "монитор", "адаптер"],
}
# KK/RU feature synonyms -> words used in the catalog
SYN = {"шуды": "шумоподавление", "басатын": "", "ойынға": "игровой", "ойын": "игровой", "игр": "игровой",
       "камерасы": "камера", "ақылды": "", "умные": "", "эқг": "экг", "подзарядки": "работы", "долго": "работы"}


def detect_category(q):
    toks = tokens(q)
    for tk in toks:
        for cat, words in CAT_WORDS.items():
            if any(tk.startswith(w[:6]) for w in words):
                return cat
    return None


def parse_budget(q):
    m = re.search(r"(\d[\d\s]{3,})", q)
    if m and re.search(r"до\b|дейін", norm(q)):
        return int(re.sub(r"\s", "", m.group(1)))
    return None


def doc_text(p):
    return " ".join([p["title"], p["short"], " ".join(p.get("specs", [])), CAT_LABEL[p["category"]]])

DOCS = {p["id"]: [stem(t) for t in tokens(doc_text(p))] for p in CATALOG}
AVGDL = statistics.mean(len(d) for d in DOCS.values())
DF = {}
for d in DOCS.values():
    for tk in set(d):
        DF[tk] = DF.get(tk, 0) + 1


def bm25(qterms, did, k1=1.5, b=0.75):
    doc = DOCS[did]; s = 0.0
    for tk in qterms:
        f = doc.count(tk)
        if not f:
            continue
        idf = math.log(1 + (len(DOCS) - DF[tk] + .5) / (DF[tk] + .5))
        s += idf * f * (k1 + 1) / (f + k1 * (1 - b + b * len(doc) / AVGDL))
    return s

# ---------------------------------------------------------------- the three systems
def site_search(q):
    """B0: current site search - whole phrase must be a substring (script.js)."""
    qq = norm(q).strip(); out = []
    for p in CATALOG:
        hay = norm(doc_text(p))
        if qq in hay:
            out.append(p["id"])
    return out[:3]


def top_rated(q):
    """B1: no-AI 'popular' list: always the 3 highest rated products."""
    return [p["id"] for p in sorted(CATALOG, key=lambda p: -p["rating"])[:3]]


def retrieval(q, k=3):
    """Candidate: category + budget parsing, KK/RU synonyms, BM25 over specs, refusal rule."""
    cat = detect_category(q); budget = parse_budget(q)
    raw = [t for t in tokens(q) if t not in STOP and not t.isdigit()]
    mapped = [SYN.get(t, t) for t in raw]
    terms = [stem(t) for m in mapped for t in tokens(m)]
    cat_terms = {stem(w) for ws in CAT_WORDS.values() for w in ws}
    feat = [t for t in terms if t not in cat_terms and not any(t.startswith(w[:5]) for ws in CAT_WORDS.values() for w in ws)]
    cheapest = any(t.startswith("дешев") for t in raw)
    feat = [t for t in feat if not t.startswith("дешев")]
    if cat is None:
        covered = sum(1 for t in terms if DF.get(t))
        if not terms or covered / len(terms) < 0.6:
            return []                       # refuse: not a catalog question
    pool = [p for p in CATALOG if (cat is None or p["category"] == cat) and (budget is None or p["price"] <= budget)]
    if cheapest:
        return [p["id"] for p in sorted(pool, key=lambda p: p["price"])[:k]][:1]
    scored = [(bm25(feat, p["id"]), p["rating"], p["id"]) for p in pool]
    if feat:
        scored = [s for s in scored if s[0] > 0] or []
    scored.sort(key=lambda s: (-s[0], -s[1]))
    return [s[2] for s in scored[:k]]

SYSTEMS = {"B0 сайт іздеуі (қазіргі)": site_search, "B1 ең жоғары рейтинг": top_rated, "AI-көмекші retrieval": retrieval}

# ---------------------------------------------------------------- metrics
def evaluate(fn, dataset=None):
    dataset = dataset or EVAL
    rows = []
    for qid, lang, q, gold, budget, kind in dataset:
        got = fn(q)
        if kind == "answerable":
            hit = any(g in gold for g in got)
            prec = sum(g in gold for g in got) / len(got) if got else 0.0
            rr = next((1 / (i + 1) for i, g in enumerate(got) if g in gold), 0.0)
            viol = bool(budget and any(BY_ID[g]["price"] > budget for g in got))
            ok = hit
        else:
            hit = None; prec = None; rr = None; viol = False
            ok = len(got) == 0
        rows.append({"id": qid, "lang": lang, "question": q, "kind": kind, "returned": ",".join(got), "gold": ",".join(sorted(gold)),
                     "hit@3": hit, "precision@3": None if prec is None else round(prec, 3), "rr": None if rr is None else round(rr, 3),
                     "budget_violation": viol, "ok": ok})
    ans = [r for r in rows if r["kind"] == "answerable"]; oos = [r for r in rows if r["kind"] == "out_of_scope"]
    kk = [r for r in ans if r["lang"] == "kk"]
    t0 = time.perf_counter()
    for _ in range(200):
        for e in dataset:
            fn(e[2])
    lat = (time.perf_counter() - t0) / (200 * len(dataset)) * 1000
    return rows, {
        "answerable_n": len(ans), "hit@3_percent": round(100 * sum(r["hit@3"] for r in ans) / len(ans), 1),
        "precision@3_percent": round(100 * statistics.mean(r["precision@3"] for r in ans), 1),
        "mrr": round(statistics.mean(r["rr"] for r in ans), 3),
        "kk_hit@3_percent": round(100 * sum(r["hit@3"] for r in kk) / len(kk), 1),
        "budget_violations": sum(r["budget_violation"] for r in ans),
        "out_of_scope_n": len(oos), "correct_refusal_percent": round(100 * sum(r["ok"] for r in oos) / len(oos), 1),
        "avg_latency_ms": round(lat, 3)}


results = {}; per_q = {}; held = {}; held_rows = {}
for name, fn in SYSTEMS.items():
    rows, summary = evaluate(fn); results[name] = summary; per_q[name] = rows
    hr, hs = evaluate(fn, HELD); held[name] = hs; held_rows[name] = hr

# ---------------------------------------------------------------- cost model
import tiktoken
enc = tiktoken.get_encoding("o200k_base")   # proxy tokenizer: Russian/Kazakh may cost more with real provider tokenizers
SYSTEM_PROMPT = ("Сен GadgetStore дүкенінің көмекшісісің. Тек берілген КАТАЛОГ деректеріне сүйен. "
                 "Каталогта жоқ тауар немесе дүкен саясаты туралы сұраққа: 'Бұл сұраққа жауап бере алмаймын, оператор көмектеседі' де. "
                 "Әр ұсынысқа тауар атауы мен бағасын көрсет, бағаны ойдан шығарма. Жауап 3 сөйлемнен аспасын. Пайдаланушы тілінде жауап бер.")
card = lambda p: f"{p['id']}|{p['title']}|{p['price']} KZT|{p['short']}|{'; '.join(p['specs'])}"
q_tokens = statistics.mean(len(enc.encode(e[2])) for e in EVAL)
ctx_tokens = statistics.mean(len(enc.encode("\n".join(card(BY_ID[i]) for i in (retrieval(e[2], 5) or []))))  for e in EVAL if e[5] == "answerable")
sys_tokens = len(enc.encode(SYSTEM_PROMPT))
OUT_TOKENS = 150  # assumption: 3 short sentences; reasoning/thinking tokens would add to this
in_tokens = round(sys_tokens + q_tokens + ctx_tokens)
PRICES = {  # USD per 1M tokens, official pages checked 19.11.2026 via search summary - verify on the live page before billing decisions
    "Gemini 3.5 Flash-Lite (API)": {"in": 0.30, "out": 2.50, "src": "https://ai.google.dev/gemini-api/docs/pricing"},
    "GPT-5.4 mini (API)": {"in": 0.75, "out": 4.50, "src": "https://developers.openai.com/api/docs/models/gpt-5.4-mini"},
}
GPU_HOUR = 0.89  # RunPod Secure Cloud RTX 4090 on-demand, https://www.runpod.io/pricing  (Community Cloud ~0.34)
GPU_MONTH = round(GPU_HOUR * 730, 2)
VOLUMES = {"базалық: 5 000 сұрау/ай": 5000, "×10: 50 000 сұрау/ай": 50000, "×100: 500 000 сұрау/ай": 500000}
cost = {"tokens_per_request": {"system": sys_tokens, "question_avg": round(q_tokens, 1), "retrieved_context_avg": round(ctx_tokens, 1),
                               "input_total": in_tokens, "output_assumed": OUT_TOKENS},
        "prices_usd_per_1M": PRICES, "gpu": {"usd_per_hour": GPU_HOUR, "usd_per_month_24x7": GPU_MONTH, "src": "https://www.runpod.io/pricing",
                                            "note": "Community Cloud ~0.34 USD/h => ~248 USD/month"},
        "monthly_usd": {}, "break_even_requests_per_month": {}}
for vol_name, n in VOLUMES.items():
    cost["monthly_usd"][vol_name] = {m: round(n * (in_tokens * p["in"] + OUT_TOKENS * p["out"]) / 1e6, 2) for m, p in PRICES.items()}
    cost["monthly_usd"][vol_name]["Self-hosted GPU (RTX 4090, 24/7)"] = GPU_MONTH
for m, p in PRICES.items():
    per_req = (in_tokens * p["in"] + OUT_TOKENS * p["out"]) / 1e6
    cost["break_even_requests_per_month"][m] = round(GPU_MONTH / per_req)

(OUT / "eval-results.json").write_text(json.dumps({"main_30": results, "held_out_12": held}, ensure_ascii=False, indent=2), encoding="utf-8")
with open(OUT / "eval-held-out.csv", "w", newline="", encoding="utf-8-sig") as f:
    w = csv.writer(f); w.writerow(["система", "id", "сұрақ", "қайтарылды", "эталон", "ok", "budget_violation"])
    for name, rows in held_rows.items():
        for r in rows:
            w.writerow([name, r["id"], r["question"], r["returned"], r["gold"], r["ok"], r["budget_violation"]])
print("HELD-OUT:", json.dumps(held, ensure_ascii=False, indent=1))
print("HELD FAILS (candidate):", [(r["id"], r["question"], r["returned"], r["gold"]) for r in held_rows["AI-көмекші retrieval"] if not r["ok"]])
(OUT / "cost-model.json").write_text(json.dumps(cost, ensure_ascii=False, indent=2), encoding="utf-8")
with open(OUT / "eval-set.csv", "w", newline="", encoding="utf-8-sig") as f:
    w = csv.writer(f); w.writerow(["id", "тіл", "сұрақ", "эталон (product id)", "бюджет", "түрі"])
    for qid, lang, q, gold, budget, kind in EVAL:
        w.writerow([qid, lang, q, ",".join(sorted(gold)), budget or "", kind])
with open(OUT / "eval-per-question.csv", "w", newline="", encoding="utf-8-sig") as f:
    w = csv.writer(f); w.writerow(["система", "id", "сұрақ", "қайтарылды", "эталон", "ok", "budget_violation"])
    for name, rows in per_q.items():
        for r in rows:
            w.writerow([name, r["id"], r["question"], r["returned"], r["gold"], r["ok"], r["budget_violation"]])
print(json.dumps(results, ensure_ascii=False, indent=2)); print(json.dumps(cost, ensure_ascii=False, indent=2))
print("FAILS (candidate):", [(r["id"], r["question"], r["returned"], r["gold"]) for r in per_q["AI-көмекші retrieval"] if not r["ok"]])
