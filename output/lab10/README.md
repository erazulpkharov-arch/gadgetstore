# GadgetStore · 10-апта

- `GadgetStore_Lab10.pdf` — CI/CD және DORA туралы есеп.
- `DORA_Dashboard.md`, `dora-metrics.json` — GitHub API-ден жиналған өлшемдер.
- `../../.github/workflows/ci.yml` — automated quality, security және container smoke.
- `../../.github/workflows/release.yml` — қолмен release gate.
- `../../docs/lab10-release-plan.md` — релиз және rollback жоспары.

DORA-ны қайта есептеу: `python tools/dora_dashboard.py --output output/lab10`.
Қажет болса GitHub API лимиті үшін `GITHUB_TOKEN` орнатуға болады. Нақты deploy event болмаса төрт DORA метрикасы N/A болады; CI proxy DORA-ның орнына қолданылмайды.
