# Runbook: GadgetStore тапсырыстары қабылданбайды / /api/health 200 емес

**Қолданылу:** SLO бұзылу алертінде (health 5 минут 200 емес немесе /api/orders 5xx/400 үлесі > 5%).
**Иесі:** release owner / on-call (Зулпыхаров Ерасыл). **Severity:** SEV2 (тапсырыс жасау мүмкін емес), SEV3 (жеке функция).

## 1. Белгілер
- Uptime Kuma: `/api/health` қызыл; немесе Contact формасынан тапсырыс 400/5xx қайтарады.
- Қолданушы шағымы: «Оформить заказ» батырмасы қате береді.

## 2. Диагностика (≤ 5 минут)
```bash
curl -i http://localhost:5000/api/health
curl -s http://localhost:5000/api/products | head -c 300
docker compose ps
docker compose logs --tail 100 web
docker compose exec web ls -l /app/data
```
Тексеру: контейнер жұмыс істей ме; health `status: ok` па; `/app/data/store.sqlite` бар ма; соңғы релиз нұсқасы қайсы.

## 3. Жеңілдету (mitigation)
| Жағдай | Әрекет |
| --- | --- |
| Контейнер құлаған | `docker compose restart web`, health тексеру |
| Жаңа релизден кейін басталған | **Rollback:** алдыңғы image/тегті қайта іске қосу (`docker compose up -d` алдыңғы тегпен); SQLite volume өшірілмейді |
| База файлы бұзылған | Тапсырыс қабылдауды тоқтату, `gadgetstore_backup.tar.gz` көшірмесін ТЕК тексерілген көшірмеден қалпына келтіру |
| Диск толған | Орын босату, контейнерді қайта қосу |

## 4. Тексеру (verification)
1. `GET /api/health` → 200.
2. `GET /api/products` → ≥ 12 тауар.
3. Жарамсыз `POST /api/orders` → 400; жарамды тест тапсырыс → 201.
4. Uptime Kuma 10 минут жасыл.

## 5. Коммуникация
- Бастау: GitHub Issue/Project картасына «Incident SEV2 ашылды», уақыты, белгісі.
- Әр 30 минут сайын статус; қалпына келгенде жабу хабары.
- 1 жұмыс күні ішінде postmortem (`docs/lab11-postmortem.md` үлгісімен).

## 6. Эскалация
Егер 30 минутта қалпына келмесе — оқытушыға/команда жетекшісіне хабарлау; деректер тұтастығы күмән туса — тапсырыс қабылдауды тоқтату.
