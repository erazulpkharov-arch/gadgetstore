# Жұмыс тәртібі

## Ағын

1. Тапсырма **issue** ретінде жасалады (User story немесе Ақау үлгісі).
2. Issue GitHub Projects тақтасында: **Backlog → In progress → Done**. WIP шегі: бір мезгілде 2 тапсырмадан артық емес.
3. Бөлек тармақ: `feature/US-XX-qysqa-atau` немесе `fix/...`.
4. **Pull request** ашылады, үлгідегі Definition of Done толтырылады.
5. CI жасыл болғаннан кейін ғана `main`-ге біріктіріледі.

## Тексерістер (жергілікті)

```powershell
npm run check
npm test
py -m pytest tests/test_uat.py
```

## Commit хабарламасы

Қысқа, бұйрық райында: `Add promo code validation`, `Fix cart total rounding`. Issue нөмірін көрсетуге болады: `Closes #12`.

## Басымдық

Бэклог WSJF бойынша реттеледі (`output/lab14/wsjf.csv`, дашборд: `py -m streamlit run dashboard/lab14_app.py`).
