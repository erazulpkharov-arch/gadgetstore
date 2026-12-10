"""Lab 11: UAT scenarios for GadgetStore (pytest + requests).

Each test is one UAT scenario (UAT-01 ... UAT-08) written as a business
expectation of the customer, not as a unit test. The server is started on a
random port with a temporary SQLite folder, so the real data/ is not touched.
Run: python -m pytest tests/test_uat.py -v
"""
import os
import subprocess
import tempfile
import time
import random
import shutil
import pathlib

import pytest
import requests

ROOT = pathlib.Path(__file__).resolve().parent.parent


@pytest.fixture(scope="module")
def base():
    data_dir = tempfile.mkdtemp(prefix="gs-uat-")
    port = random.randint(20000, 30000)
    env = {**os.environ, "PORT": str(port), "DATA_DIR": data_dir}
    proc = subprocess.Popen(["node", "server.cjs"], cwd=ROOT, env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    url = f"http://127.0.0.1:{port}"
    for _ in range(50):
        try:
            if requests.get(url + "/api/health", timeout=1).status_code == 200:
                break
        except requests.RequestException:
            time.sleep(0.2)
    else:
        proc.kill()
        pytest.fail("server did not start")
    yield url
    proc.kill()
    proc.wait()
    shutil.rmtree(data_dir, ignore_errors=True)


ORDER = {"name": "UAT Customer", "phone": "+7 700 123 45 67",
         "address": "Алматы, улица Абая 10"}


def products(base):
    return requests.get(base + "/api/products").json()


def test_uat01_home_page_and_catalog_visible(base):
    """Покупатель ашады: басты бет пен каталог көрінеді."""
    assert requests.get(base + "/").status_code == 200
    assert requests.get(base + "/products.html").status_code == 200
    assert len(products(base)) >= 12


def test_uat02_product_has_price_and_stock(base):
    """Әр тауарда атау, баға және қалдық бар."""
    for p in products(base):
        assert p["title"] and p["price"] > 0 and p["stock"] >= 0


def test_uat03_order_total_is_calculated_by_server(base):
    """Тапсырыс сәтті қабылданады; соманы клиент емес, сервер есептейді."""
    p = products(base)[0]
    r = requests.post(base + "/api/orders", json={**ORDER, "items": [{"id": p["id"], "qty": 2}], "total": 1})
    assert r.status_code == 201
    assert r.json()["total"] == p["price"] * 2


def test_uat04_stock_decreases_after_order(base):
    """Тапсырыстан кейін қойма қалдығы кемиді."""
    p = products(base)[1]
    requests.post(base + "/api/orders", json={**ORDER, "items": [{"id": p["id"], "qty": 3}]})
    after = next(x for x in products(base) if x["id"] == p["id"])
    assert after["stock"] == p["stock"] - 3


@pytest.mark.parametrize("patch", [{"phone": "abc"}, {"name": ""}, {"address": "x"}, {"items": []}])
def test_uat05_invalid_order_is_rejected(base, patch):
    """Қате пішін (телефон, аты, мекенжай, бос себет) қабылданбайды."""
    p = products(base)[2]
    body = {**ORDER, "items": [{"id": p["id"], "qty": 1}], **patch}
    assert requests.post(base + "/api/orders", json=body).status_code == 400


@pytest.mark.parametrize("phone", ["+7 700 123 45 67", "+7 (700) 123-45-67", "87001234567"])
def test_uat05b_common_phone_formats_are_accepted(base, phone):
    """Жарамды телефон форматтары қабылданады (postmortem әрекеті №1)."""
    p = products(base)[4]
    r = requests.post(base + "/api/orders", json={**ORDER, "phone": phone, "items": [{"id": p["id"], "qty": 1}]})
    assert r.status_code == 201


def test_uat06_cannot_order_more_than_in_stock(base):
    """Қордан артық тапсырыс беру мүмкін емес (oversell жоқ)."""
    p = products(base)[3]
    r = requests.post(base + "/api/orders", json={**ORDER, "items": [{"id": p["id"], "qty": p["stock"] + 1}]})
    assert r.status_code == 400
    assert next(x for x in products(base) if x["id"] == p["id"])["stock"] == p["stock"]


def test_uat07_newsletter_signup(base):
    """Жазылу: дұрыс email қабылданады, қате email қайтарылады."""
    assert requests.post(base + "/api/newsletter", json={"email": "uat@example.com"}).status_code == 200
    assert requests.post(base + "/api/newsletter", json={"email": "not-an-email"}).status_code == 400


def test_uat08_internal_files_are_not_exposed(base):
    """Серверлік код пен база сыртқа берілмейді."""
    for path in ["/server.cjs", "/data/store.sqlite", "/init.sql", "/package.json"]:
        assert requests.get(base + path).status_code == 404, path
