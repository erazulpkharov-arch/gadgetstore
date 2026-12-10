"""Lab 13: visual page for the PM assistant (local only).

Run:  py tools/pm_dashboard.py      then open http://127.0.0.1:5050
Uses the saved GitHub data (output/lab13/data.json) and the local Ollama model.
It does not write any files, so the verified lab results stay unchanged.
"""
import csv
import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pm_assistant as pm  # noqa: E402

OUT = pm.ROOT / "output" / "lab13"
MODEL = "gemma3:4b"
PORT = 5050


def load():
    data = json.loads((OUT / "data.json").read_text(encoding="utf-8"))
    with open(OUT / "verification-journal.csv", encoding="utf-8-sig", newline="") as f:
        journal = list(csv.reader(f))[1:]
    sprints = []
    for n, (name, start, end) in enumerate(pm.SPRINTS, 1):
        facts = pm.facts(data, start, end)
        sprints.append({"name": name, "title": f"Sprint {n}", "facts": facts, "template": pm.template_report(facts),
                        "errors": [r[1:] for r in journal if r[1].startswith(f"S{n}-") and r[4] == "қате факт"]})
    return {"fetched_at": data["fetched_at"], "model": MODEL, "sprints": sprints}


def generate(index, lang):
    sprint = load()["sprints"][index]
    template = pm.re.split(r"^<!-- PROMPT -->\s*$", pm.TEMPLATE.read_text(encoding="utf-8"), flags=pm.re.M)[1].strip()
    prompt = template.replace("{language}", lang).replace("{facts}", json.dumps(sprint["facts"], ensure_ascii=False, indent=1))
    text, info = pm.ask_model(prompt, MODEL)
    return {"text": text, "info": info}


PAGE = r"""<!doctype html>
<html lang="kk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PM AI-ассистенті</title>
<style>
body{font-family:Segoe UI,Arial,sans-serif;margin:0;background:#f4f4f2;color:#1c1c1c}
main{max-width:1200px;margin:0 auto;padding:20px 16px}
h1{font-size:24px;margin:0 0 4px} h2{font-size:17px;margin:0 0 10px} .muted{color:#666;font-size:13px}
button,select{font:inherit;padding:8px 16px;border:1px solid #222;background:#fff;border-radius:6px;cursor:pointer}
button.active,button.primary{background:#222;color:#fff} button:disabled{opacity:.5;cursor:wait}
.bar{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:16px}
.card,.box{background:#fff;border:1px solid #d5d5d0;border-radius:8px;padding:14px}
.card b{display:block;font-size:28px} .card.warn b{color:#b3261e}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:12px;margin-bottom:12px}
table{border-collapse:collapse;width:100%;font-size:14px;margin:6px 0} td,th{border:1px solid #bbb;padding:5px 8px;text-align:left;vertical-align:top}
.report{font-size:14px;line-height:1.5;overflow-x:auto} .report h3{font-size:15px;margin:12px 0 4px} .report p{margin:6px 0}
</style></head><body><main>
<h1>PM AI-ассистенті · GadgetStore</h1>
<div class="muted" id="meta">Жүктелуде...</div>
<div class="bar" id="tabs"></div>
<div class="cards" id="cards"></div>
<div class="bar">
  <select id="lang"><option value="қазақ">Қазақша</option><option value="орыс">Орысша</option></select>
  <button class="primary" id="go">AI есеп жазсын</button><span class="muted" id="status" style="align-self:center"></span>
</div>
<div class="cols">
  <div class="box"><h2>AI нобайы (тексерілмеген)</h2><div class="report" id="ai"></div></div>
  <div class="box"><h2>Кодпен жасалған есеп (дәл сандар)</h2><div class="report" id="tpl"></div></div>
</div>
<div class="box"><h2>Тексеру журналы: сақталған AI есептерінде табылған қате фактілер</h2><div class="report" id="errors"></div></div>
</main>
<script>
let D, cur = 0; const drafts = {};
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function md(text){
  let out = '', rows = [];
  const flush = () => { if(rows.length){ out += '<table>' + rows.map(r => '<tr>' + r.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</table>'; rows = []; } };
  for(const raw of text.split('\n')){
    const line = esc(raw.trim()).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    if(line.startsWith('|')){ if(!/^[|:\-\s]+$/.test(line)) rows.push(line.replace(/^\||\|$/g,'').split('|')); continue; }
    flush();
    if(!line) continue;
    if(line.startsWith('#')) out += '<h3>' + line.replace(/^#+\s*/,'') + '</h3>';
    else out += '<p>' + line.replace(/^[-*]\s+/,'• ') + '</p>';
  }
  flush(); return out;
}
function show(){
  const s = D.sprints[cur], f = s.facts;
  $('tabs').innerHTML = D.sprints.map((x,i) => `<button class="${i===cur?'active':''}" data-i="${i}">${x.title}: ${x.facts.period.start} – ${x.facts.period.end}</button>`).join('');
  const cards = [['Commit',f.commits_total],['Жабылған issue',f.issues_closed_in_period.length],['Ашық issue',f.issues_open_at_end],
    ['14 күннен ескі',f.open_issues_older_than_14_days.length,1],['Орындаушысыз',f.open_issues_without_assignee,1],['Қайталанған тарихша',Object.keys(f.possible_duplicate_open_stories).length,1]];
  $('cards').innerHTML = cards.map(([n,v,w]) => `<div class="card ${w&&v?'warn':''}"><b>${v}</b>${n}</div>`).join('');
  $('tpl').innerHTML = md(s.template);
  const d = drafts[cur];
  $('ai').innerHTML = d ? md(d.text) : '<p class="muted">«AI есеп жазсын» батырмасын басыңыз.</p>';
  $('status').textContent = d ? `Модель: ${d.info.model} · ${d.info.seconds} с · ${d.info.output_tokens} токен` : '';
  $('errors').innerHTML = '<table><tr><th>Есеп</th><th>Модель не жазды</th><th>Дұрысы</th></tr>' + s.errors.map(r => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`).join('') + '</table>';
}
$('tabs').onclick = e => { if(e.target.dataset.i !== undefined){ cur = +e.target.dataset.i; show(); } };
$('go').onclick = async () => {
  const i = cur; $('go').disabled = true; $('status').textContent = 'Модель жазып жатыр, күтіңіз...'; $('ai').innerHTML = '';
  try{
    const r = await fetch('/api/generate', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({sprint:i, lang:$('lang').value})});
    const j = await r.json(); if(!r.ok) throw new Error(j.error);
    drafts[i] = j; show();
  }catch(e){ show(); $('status').textContent = 'Қате: ' + e.message; }
  $('go').disabled = false;
};
fetch('/api/data').then(r => r.json()).then(d => { D = d; $('meta').textContent = `Жергілікті модель: ${d.model} (Ollama) · GitHub дерегі алынған уақыт: ${d.fetched_at}`; show(); });
</script></body></html>"""


class Handler(BaseHTTPRequestHandler):
    def send(self, status, body, kind="application/json"):
        raw = body.encode("utf-8") if isinstance(body, str) else json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path == "/":
            return self.send(200, PAGE, "text/html")
        if self.path == "/api/data":
            return self.send(200, load())
        self.send(404, {"error": "not found"})

    def do_POST(self):
        # only this page may call the model
        origin = self.headers.get("Origin")
        if self.path != "/api/generate" or (origin and origin != f"http://{self.headers.get('Host')}"):
            return self.send(403, {"error": "forbidden"})
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            index, lang = int(body["sprint"]), body["lang"]
            if index not in (0, 1) or lang not in ("қазақ", "орыс"):
                return self.send(400, {"error": "bad request"})
            self.send(200, generate(index, lang))
        except OSError:
            self.send(503, {"error": "Ollama қосылмаған. Start мәзірінен Ollama-ны ашып, қайталаңыз."})
        except (ValueError, KeyError):
            self.send(400, {"error": "bad request"})

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    print(f"PM AI-ассистенті: http://127.0.0.1:{PORT}  (тоқтату: Ctrl+C)", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
