# GadgetStore - 10-апта: релиз және rollback жоспары

## Құбыр

`push/pull request -> check -> API tests -> Trivy scan -> Docker build -> /api/health smoke test`.

`.github/workflows/ci.yml` автоматты түрде `main`-ға push және pull request кезінде орындалады. `release.yml` - қолмен ашылатын релиз қақпасы: версия мен орта таңдалады, тесттер қайталанады, контейнер жиналады және immutable manifest артефакт ретінде сақталады.

## Релиз терезесі және жауапкершілік

| Тармақ | Мән |
| --- | --- |
| Терезе | Сәрсенбі, 16:00-17:00 (Asia/Qyzylorda), оқу жобасы |
| Release owner | Зулпыхаров Ерасыл |
| Қақпа | CI жасыл; HIGH/CRITICAL Trivy findings жоқ; `/api/health` 200 |
| Нәтиже | нұсқа, commit SHA, Actions run URL және health check журналы |
| Байланыс | GitHub Issue/Project карточкасында release note |

## Release checklist

- [ ] `main` branch-те CI-дің үш job-ы сәтті аяқталды.
- [ ] `npm run check` және `npm test` сәтті.
- [ ] Trivy HIGH/CRITICAL finding бермеді немесе тәуекел қабылдау жазбасы бар.
- [ ] Docker image жиналды, `/api/health` 200 қайтарды.
- [ ] `release.yml` workflow_dispatch арқылы версия және орта көрсетіліп орындалды.
- [ ] Артефакттағы manifest-та version мен commit SHA тексерілді.

## Rollback

Триггерлер: health endpoint 5 минут бойы 200 емес, тапсырысқа 5xx қатесі, деректер тұтастығы бұзылуы, немесе қауіпсіздіктің HIGH/CRITICAL осалдығы.

1. Жаңа релизді тоқтату және GitHub Project карточкасында incident жазу.
2. Алдыңғы белгіленген image/version-ды қайта іске қосу.
3. `/api/health`, `/api/products` және бір жарамсыз `/api/orders` сұрауын тексеру.
4. SQLite volume-ды өшірмеу; backup-тан restore тек тексерілген жағдайда.
5. Себеп, басталу/қалпына келу уақыты және түзету жұмысын Issue ретінде тіркеу.

## DORA дерегі

`tools/dora_dashboard.py` GitHub Actions API-ден нақты workflow run тарихын алады. Шынайы deploy environment оқиғасы жоқ болса, төрт DORA метрикасы `N/A` болып қалады. CI failure rate және CI duration тек инженерлік прокси; олар DORA орнына берілмейді.
