"""Lab 14 dashboard. Run:  py -m streamlit run dashboard/lab14_app.py"""
import sys
from pathlib import Path

import pandas as pd
import streamlit as st

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import lab14_data as d  # noqa: E402

st.set_page_config(page_title="GadgetStore: жоба дашборды", layout="wide")
st.title("GadgetStore: жоба дашборды", anchor=False)
st.caption(f"Күйі: {d.STATUS_DATE}. Оқу жобасы. «Болжам» және «симуляция» деп белгіленген сандар өлшенген факт емес.")

top_risks, high_open = d.risks()
with st.container(horizontal=True):
    st.metric("Мерзім (болжам сценарий)", "🔴 +4 апта", help="M3: 12-аптадан 16-аптаға", border=True)
    st.metric("Бюджет (нақты шығын)", "⚪ N/A", help="Нақты шығын тіркелмеген, тек 12 айлық жоспар бар", border=True)
    st.metric("Сапа (локалды)", "🟡 14/14", help="UAT локалды өтті, бірақ CI GitHub-қа жүктелмеген", border=True)
    st.metric("Жоғары тәуекел ашық", f"🔴 {high_open}", help="P×I ≥ 15", border=True)
    st.metric("Тәуелділік расталмаған", f"🔴 {len(d.DEPENDENCIES)}", help="Растау мерзімі өткен", border=True)

milestones, portfolio, flow, money, risk = st.tabs(
    ["Белестер мен тәуелділіктер", "Портфель (WSJF)", "Ағын және DORA", "Бюджет және нұсқалар", "Тәуекелдер"])

with milestones:
    ms = pd.DataFrame(d.MILESTONES, columns=["Белес", "Жоспар, апта", "Болжам, апта"])
    with st.container(border=True):
        st.subheader("Белестер: жоспар және болжам", anchor=False)
        st.echarts_chart({"legend": {}, "tooltip": {"trigger": "axis"}, "dataset": {"source": ms},
                          "xAxis": {"type": "category"}, "yAxis": {"type": "value", "name": "апта"},
                          "series": [{"type": "bar", "label": {"show": True, "position": "top"}}] * 2},
                         alt="M0-M2 жоспармен сәйкес, M3 12-аптадан 16-аптаға жылжиды")
        st.caption("Белестердің нақты орындалу күндері тіркелмеген; M3 болжамы рөлдік ойын сценарийі.")
    with st.container(border=True):
        st.subheader("Сыртқы тәуелділіктер", anchor=False)
        dep = pd.DataFrame(d.DEPENDENCIES, columns=["ID", "Шешім", "Сыртқы тарап", "Растау мерзімі"])
        dep["Күйі"] = "🔴 расталмаған, мерзімі өткен"
        st.dataframe(dep, hide_index=True, alt="Үш тәуелділіктің де растауы тіркелмеген")

with portfolio:
    pf = pd.DataFrame(d.wsjf())
    with st.container(border=True):
        st.subheader("WSJF рейтингі (бағалар болжам)", anchor=False)
        st.echarts_chart({"tooltip": {}, "dataset": {"source": pf[["id", "wsjf"]].iloc[::-1]},
                          "xAxis": {"type": "value", "name": "WSJF"}, "yAxis": {"type": "category"},
                          "series": [{"type": "bar", "encode": {"x": "wsjf", "y": "id"}, "label": {"show": True, "position": "right"}}]},
                         height=320, alt="WSJF бойынша алғашқы үштік: P01, P02, P06")
        view = pf[["rank", "id", "initiative", "value", "urgency", "risk", "cod", "size", "wsjf"]]
        view.columns = ["Орын", "ID", "Бастама", "Құндылық", "Шұғылдық", "Тәуекел азайту", "CoD", "Көлем", "WSJF"]
        st.dataframe(view, hide_index=True, alt="Он бастаманың WSJF кестесі")

with flow:
    left, right = st.columns(2)
    sim = pd.DataFrame([{"sprint": k, **v} for k, v in d.FLOW_SIM.items()])
    with left, st.container(border=True):
        st.subheader("Ағын метрикалары (9-апта, симуляция)", anchor=False)
        st.echarts_chart({"legend": {}, "tooltip": {}, "dataset": {"source": sim}, "xAxis": {"type": "category"}, "yAxis": {},
                          "series": [{"type": "bar", "name": "Throughput", "encode": {"y": "throughput"}},
                                     {"type": "bar", "name": "Cycle time, күн", "encode": {"y": "cycle"}},
                                     {"type": "bar", "name": "P85, күн", "encode": {"y": "p85"}}]},
                         alt="Симуляцияда throughput 4-тен 5-ке өсті, cycle time 3-тен 1.8 күнге қысқарды")
    gh = pd.DataFrame(d.github_flow())
    with right, st.container(border=True):
        st.subheader("GitHub (нақты дерек)", anchor=False)
        st.echarts_chart({"legend": {}, "tooltip": {}, "dataset": {"source": gh}, "xAxis": {"type": "category"}, "yAxis": {},
                          "series": [{"type": "bar", "name": "Commit", "encode": {"y": "commits"}},
                                     {"type": "bar", "name": "Жабылған issue", "encode": {"y": "closed"}},
                                     {"type": "bar", "name": "Ашық issue", "encode": {"y": "open"}}]},
                         alt="17 issue ашық қалып отыр, 2-спринтте бірде-бірі жабылмаған")
    st.subheader("DORA", anchor=False)
    info = d.dora()
    with st.container(horizontal=True):
        for name in ["Deployment frequency", "Lead time for changes", "Change failure rate", "Time to restore"]:
            st.metric(name, "N/A", border=True)
    st.caption(f"{info['collected']} күні GitHub Actions run саны: {info['runs']}. Deploy оқиғасы болмағандықтан есептелмейді.")

with money:
    left, right = st.columns(2)
    with left, st.container(border=True):
        st.subheader("12 айлық жоспарлық шығын", anchor=False)
        cost = pd.DataFrame(d.BUDGET["items"], columns=["бап", "KZT"]).iloc[::-1]
        st.echarts_chart({"tooltip": {"valueFormatter": "%,d KZT"}, "dataset": {"source": cost},
                          "grid": {"containLabel": True},
                          "xAxis": {"type": "value", "axisLabel": {"formatter": "compact"}}, "yAxis": {"type": "category"},
                          "series": [{"type": "bar", "encode": {"x": "KZT", "y": "бап"}}]},
                         alt="Шығынның ең үлкен бөлігі - тауардың өзіндік құны")
    with right, st.container(border=True):
        st.subheader("Жоспар (8-апта)", anchor=False)
        st.metric("Түсім", f"{d.BUDGET['revenue']:,} KZT".replace(",", " "))
        st.metric("Шығын", f"{d.BUDGET['cost']:,} KZT".replace(",", " "))
        st.metric("Нәтиже", f"{d.BUDGET['revenue'] - d.BUDGET['cost']:,} KZT".replace(",", " "))
        st.caption("Нақты шығын жоқ, сондықтан EV, CPI, SPI есептелмейді.")
    with st.container(border=True):
        st.subheader("Мерзім бұзылғандағы үш нұсқа (болжам)", anchor=False)
        pick = st.segmented_control("Нұсқа", ["A", "B", "C"], default="C", required=True)
        o = next(x for x in d.options() if x["code"] == pick)
        st.markdown(f"**{o['code']}. {o['name']}**")
        with st.container(horizontal=True):
            st.metric("Аяқталу", f"{o['week']}-апта", border=True)
            st.metric("Орындалатын жұмыс", f"{o['hours']} сағ", help=f"Қуат: {o['capacity']} сағ", border=True)
            st.metric("Кейінге қалатын", f"{o['cut_hours']} сағ", border=True)
            st.metric("Қосымша шығын мен жоғалған пайда", f"{o['total']:,} KZT".replace(",", " "), border=True)
        names = {c: n for c, n, _, _ in d.WORK}
        st.write("Кейінге шегеріледі: " + (", ".join(names[c] for c in o["cut"]) or "ештеңе"))

with risk:
    with st.container(border=True):
        st.subheader("Топ тәуекелдер (7-апта RAID)", anchor=False)
        rk = pd.DataFrame(top_risks)[["id", "title", "p", "i", "score", "status"]]
        rk.columns = ["ID", "Тәуекел", "Ықтималдық", "Әсер", "Балл", "Күйі"]
        st.dataframe(rk, hide_index=True, alt="Ең жоғары тәуекел - карта деректерінің браузерде сақталуы",
                     column_config={"Балл": st.column_config.ProgressColumn("Балл", min_value=0, max_value=25, format="%d")})
