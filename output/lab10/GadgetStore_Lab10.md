# GadgetStore · 10-апта

Зулпыхаров Ерасыл · АЖ-43 · 05.11.2026

GadgetStore: CI/CD құбыры және DORA дашборды

| Орындаушы | Топ | Күні |
| --- | --- | --- |
| Зулпыхаров Ерасыл | АЖ-43 | 05.11.2026 |

Артефакттар: GitHub Actions CI/CD конфигурациясы, GitHub API-ден DORA жинайтын скрипт, релиз және rollback жоспары.

| Тексеру | Нәтиже | Дәлел |
| --- | --- | --- |
| Синтаксис | өтті | npm.cmd run check |
| API және persistence тесті | өтті: 1/1 | npm.cmd test |
| GitHub Actions тарихы | 0 workflow run | GitHub Actions API, соңғы 90 күн |
| DORA | N/A | нақты deploy оқиғасы әлі жоқ |

Бұл есеп нақты репозиторий дерегін ойдан шығармайды. GitHub Actions API жауап берді, алайда бақылау терезесінде workflow run болған жоқ. Сондықтан DORA-ның төрт метрикасы N/A; CI проксиі DORA орнына берілмейді.


---

## 1. CI/CD құбыры

.github/workflows/ci.yml main-ға push, pull request және қолмен іске қосу кезінде орындалады. Құбыр қысқа өзгерістерді тексеріп, ақауды production-ға дейін тоқтатуға бағытталған.

| Кезең | Не істейді | Сәтсіз болса |
| --- | --- | --- |
| Quality checks | Node 24, npm install, syntax check | Келесі job-тар басталмайды |
| API tests | Каталог, тапсырыс, валидация, SQLite persistence | Build/release тоқтайды |
| Trivy | Файлдық жүйедегі HIGH және CRITICAL осалдықтар | Контейнер smoke test-ке өтпейді |
| Container smoke | Docker build, іске қосу, /api/health 200 | Релиз қақпасы жабық |

### Неге осылай

Тесттер нақты Node API-ді уақытша SQLite базасымен іске қосады: жарамсыз тапсырысты, қорды азайтуды, қайта іске қосқаннан кейін деректердің сақталуын қарайды. Контейнер тесті Dockerfile-дағы runtime ортасын қайталайды. Trivy - тәуелділік/файлдық қауіпсіздікке арналған тәуелсіз қақпа.

release.yml тек workflow_dispatch арқылы ашылады: версия мен staging/production ортасы таңдалады, quality және test қадамдары қайталанады, контейнер жиналады, commit SHA бар manifest artifact ретінде сақталады. Репозиторийде production credential жоқ; сондықтан бұл workflow нақты серверге жасырын түрде deploy жасамайды.


---

## 2. DORA дашборды

tools/dora_dashboard.py GitHub Actions REST API-ден соңғы 90 күндегі workflow run-дарды жинайды. Қалауыңша GITHUB_TOKEN орнатылса, API лимиті жоғары болады. Нәтижелер output/lab10/dora-metrics.json және DORA_Dashboard.md файлдарына жазылады.

| DORA метрикасы | Ағымдағы мән | Есептеу қағидасы |
| --- | --- | --- |
| Deployment frequency | N/A | deploy/release workflow-дың табысты аяқталуы / апта |
| Lead time for changes | N/A | commit уақыты мен production deploy уақытының айырмасы |
| Change failure rate | N/A | сәтсіз deploy / барлық deploy |
| Time to restore | N/A | incident басталуы мен қалпына келу уақыты |

API факті: 05.11.2026 күні соңғы 90 күнде Actions workflow run саны 0 болды. Сол себепті жалған 0%, 0 сағат немесе “жоғары өнімділік” мәндерін жазу дұрыс емес. Алғашқы CI және release workflow GitHub-қа push жасалғаннан кейін скриптті қайта іске қосу қажет.

### CI проксиі

Скрипт сонымен бірге successful CI runs/week, CI failure rate және median CI duration шығара алады. Бұлар инженерлік бақылау үшін пайдалы, бірақ deploy оқиғасын алмастырмайды және DORA кестесінде бөлек сақталады.


---

## 3. Екі нақты жақсарту

| Жақсарту | Күтілетін әсер | Қалай өлшенеді |
| --- | --- | --- |
| PR-ға міндетті CI check | Ақаулы код main-ға аз өтеді; change failure risk төмендейді | GitHub branch protection: Quality, Security, Container smoke required |
| Әр релизге manifest + health gate | Қай версия тұрғаны анық; rollback тезірек | release artifact SHA, /api/health және rollback таймері |

Бірінші жақсарту үшін GitHub репозиторийінде Settings → Branches → main branch protection ашып, Quality checks, Dependency and filesystem scan, Container smoke test мәртебелерін required checks қылу керек. Бұл өзгеріс иесінің рұқсатын талап етеді, сондықтан есепте нұсқаулық ретінде қалдырылды.

### DevEx

Құбырда тек бір Node нұсқасы (24), бір старт командасы және қайта орындалатын API тесті бар. Бұл құрастыру уақытын, орта айырмашылығын және “менде жұмыс істейді” мәселесін азайтады. README-де localhost/Docker іске қосу жолы сақталады.


---

## 4. Релиз және rollback жоспары

| Элемент | Шешім |
| --- | --- |
| Релиз терезесі | Сәрсенбі, 16:00-17:00, Asia/Qyzylorda (оқу жобасы) |
| Жауапты | Зулпыхаров Ерасыл - release owner |
| Қақпа | CI жасыл; Trivy HIGH/CRITICAL жоқ; health 200; manifest тексерілді |
| Rollback trigger | 5 минут health 200 емес; order 5xx; data integrity; critical finding |
| Rollback | Алдыңғы image/version қайта іске қосылады; SQLite volume өшірілмейді; health/products/orders тексеріледі |

Rollback кезінде жаңа релиз тоқтатылады, алдыңғы контейнерлік версия қайтарылады. /api/health, /api/products және жарамсыз /api/orders сұрауымен smoke check жасалады. Деректерді өшіру - rollback қадамы емес; backup restore тек нақты тексерістен кейін ғана жасалады.

### Келесі қадам

GitHub-қа .github/workflows/ және DORA скрипті commit/push жасалғаннан кейін Actions бетінде CI-ді іске қосу керек. Содан соң release workflow-ды staging-пен қолмен ашып, Actions URL мен manifest-ті Issue/Project карточкасына тіркеу керек.


---

## 5. Тапсыру құрамы және қорғау мәтіні

| Файл | Мазмұны |
| --- | --- |
| .github/workflows/ci.yml | Автоматты тексеру, Trivy, Docker health smoke |
| .github/workflows/release.yml | Қолмен релиз қақпасы және manifest artifact |
| tools/dora_dashboard.py | GitHub API-ден нақты history жинау |
| docs/lab10-release-plan.md | Терезе, чек-парақ, rollback trigger/қадамдары |
| GadgetStore_Lab10.pdf | Осы түсіндірме есеп |

### Қорғауға арналған қысқа мәтін

«GadgetStore үшін GitHub Actions CI құбырын жасадым: syntax check, API тесті, Trivy scan, Docker build және health check. Релиз workflow-ы қолмен ашылады, commit SHA бар manifest жасайды; production credential әдейі қосылмады. DORA дашборды GitHub API-ден нақты workflow дерегін алады. Қазір соңғы 90 күнде run жоқ, сондықтан төрт DORA метрикасы N/A - сан ойдан шығарылған жоқ. Келесі қадам - CI-ді GitHub-қа push жасап, staging релизін тіркеу.»
