const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
test('catalog, transactional orders, validation and restart persistence', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gadgetstore-test-'));
  const port = 15000 + Math.floor(Math.random() * 10000);
  let child;
  const start = async () => {
    child = spawn(process.execPath, ['server.cjs'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port), DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('error', reject); child.once('exit', code => reject(new Error('Server exited: ' + code))); });
  };
  const stop = () => new Promise(resolve => { child.once('exit', resolve); child.kill(); });
  const request = (url, data) => fetch(`http://127.0.0.1:${port}${url}`, data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {});
  try {
    await start();
    assert.equal((await request('/api/health')).status, 200);
    const products = await (await request('/api/products')).json();
    assert.ok(products.length >= 12);
    const p = products[0];
    const input = { name: 'Тест', phone: '+7 700 123 45 67', address: 'Алматы, улица Тест 1', items: [{ id: p.id, qty: 2 }], total: 1 };
    const response = await request('/api/orders', input);
    assert.equal(response.status, 201);
    assert.equal((await response.json()).total, p.price * 2);
    assert.equal((await request('/api/orders', { ...input, items: [{ id: p.id, qty: 999 }] })).status, 400);
    assert.equal((await request('/api/orders', { ...input, items: [{ id: p.id, qty: 1 }, { id: 'missing', qty: 1 }] })).status, 400);
    assert.equal((await request('/api/newsletter', { email: 'bad' })).status, 400);
    assert.equal((await request('/api/newsletter', { email: 'test@example.com' })).status, 200);
    assert.equal((await request('/server.cjs')).status, 404);
    assert.equal((await request('/data/store.sqlite')).status, 404);
    await stop(); await start();
    const updated = await (await request('/api/products')).json();
    assert.equal(updated.find(item => item.id === p.id).stock, p.stock - 2);
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(dir, 'store.sqlite'));
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM orders').get().count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM subscribers').get().count, 1);
    db.close();
  } finally { if (child && child.exitCode === null) await stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('accounts, promo codes, delivery, tracking, reviews and admin panel', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gadgetstore-test-'));
  const port = 15000 + Math.floor(Math.random() * 10000);
  const child = spawn(process.execPath, ['server.cjs'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port), DATA_DIR: dir, ADMIN_PASSWORD: 'secret-test' }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', code => reject(new Error('Server exited: ' + code))); });
  const call = async (url, { method = 'GET', body, cookie } = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const setCookie = res.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
    return { status: res.status, data: await res.json(), cookie: setCookie };
  };
  try {
    const products = (await call('/api/products')).data;
    const cheap = products.find(p => p.price < 50000 && p.stock > 2);
    const base = { name: 'Тест', phone: '+7 700 123 45 67', address: 'Алматы, Абая 1' };

    // Регистрация, вход, профиль
    assert.equal((await call('/api/auth/me')).data, null);
    const reg = await call('/api/auth/register', { method: 'POST', body: { name: 'Айгерим', email: 'A@Test.kz', password: 'secret1' } });
    assert.equal(reg.status, 201);
    assert.equal(reg.data.email, 'a@test.kz');
    assert.equal((await call('/api/auth/register', { method: 'POST', body: { name: 'X2', email: 'a@test.kz', password: 'secret1' } })).status, 409);
    assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: 'a@test.kz', password: 'wrong!!' } })).status, 401);
    const login = await call('/api/auth/login', { method: 'POST', body: { email: 'a@test.kz', password: 'secret1' } });
    assert.equal(login.status, 200);
    const user = login.cookie;
    assert.equal((await call('/api/auth/me', { cookie: user })).data.name, 'Айгерим');
    assert.equal((await call('/api/auth/me', { method: 'PATCH', cookie: user, body: { name: 'Айгерим', phone: '+7 701 000 00 00', address: 'Астана' } })).data.address, 'Астана');

    // Промокоды и доставка: сумму считает сервер
    assert.equal((await call('/api/promo', { method: 'POST', body: { code: 'nope', subtotal: 1000 } })).status, 400);
    assert.equal((await call('/api/promo', { method: 'POST', body: { code: 'welcome5000', subtotal: 1000 } })).data.code, 'promo_min');
    const order = await call('/api/orders', { method: 'POST', cookie: user, body: { ...base, delivery: 'courier', payment: 'kaspi', promo: 'gadget10', items: [{ id: cheap.id, qty: 1 }] } });
    assert.equal(order.status, 201);
    const discount = Math.round(cheap.price * 0.1);
    assert.equal(order.data.discount, discount);
    assert.equal(order.data.deliveryCost, 1500);
    assert.equal(order.data.total, cheap.price - discount + 1500);
    assert.equal(order.data.status, 'new');
    assert.equal((await call('/api/orders', { method: 'POST', body: { ...base, delivery: 'teleport', items: [{ id: cheap.id, qty: 1 }] } })).status, 400);

    // История заказов и отслеживание
    const my = await call('/api/orders/my', { cookie: user });
    assert.equal(my.data.length, 1);
    assert.equal((await call('/api/orders/my')).status, 401);
    assert.equal((await call(`/api/orders/track?number=${order.data.number}&phone=87001234567`)).data.id, order.data.id);
    assert.equal((await call(`/api/orders/track?number=${order.data.number}&phone=87770000000`)).status, 404);
    assert.equal((await call('/api/orders/' + order.data.id)).data.number, order.data.number);

    // Отзывы: только для вошедших, один на товар
    assert.equal((await call(`/api/products/${cheap.id}/reviews`, { method: 'POST', body: { rating: 5, text: 'Отлично' } })).status, 401);
    assert.equal((await call(`/api/products/${cheap.id}/reviews`, { method: 'POST', cookie: user, body: { rating: 5, text: 'Отлично' } })).status, 201);
    assert.equal((await call(`/api/products/${cheap.id}/reviews`, { method: 'POST', cookie: user, body: { rating: 4, text: 'Ещё раз' } })).status, 409);
    assert.equal((await call(`/api/products/${cheap.id}/reviews`)).data.length, 1);
    assert.equal((await call(`/api/products/${cheap.id}`)).data.reviewCount, 1);

    // Админ-панель
    assert.equal((await call('/api/admin/orders')).status, 401);
    assert.equal((await call('/api/admin/login', { method: 'POST', body: { password: 'admin123' } })).status, 401);
    const admin = (await call('/api/admin/login', { method: 'POST', body: { password: 'secret-test' } })).cookie;
    assert.equal((await call('/api/admin/me', { cookie: admin })).data.admin, true);
    assert.equal((await call('/api/admin/stats', { cookie: admin })).data.orders, 1);
    const before = (await call(`/api/products/${cheap.id}`)).data.stock;
    assert.equal((await call(`/api/admin/orders/${order.data.id}`, { method: 'PATCH', cookie: admin, body: { status: 'cancelled' } })).data.status, 'cancelled');
    assert.equal((await call(`/api/products/${cheap.id}`)).data.stock, before + 1, 'stock returns after cancel');
    assert.equal((await call(`/api/admin/orders/${order.data.id}`, { method: 'PATCH', cookie: admin, body: { status: 'new' } })).status, 400);
    const edited = await call(`/api/admin/products/${cheap.id}`, { method: 'PATCH', cookie: admin, body: { price: 12345, stock: 7 } });
    assert.equal(edited.data.price, 12345);
    assert.equal((await call(`/api/admin/products/${cheap.id}`, { method: 'PATCH', cookie: admin, body: { price: -1, stock: 7 } })).status, 400);

    // Обратная связь и выход
    assert.equal((await call('/api/contact', { method: 'POST', body: { name: 'Гость', email: 'g@test.kz', text: 'Есть ли рассрочка?' } })).status, 201);
    assert.equal((await call('/api/admin/messages', { cookie: admin })).data.messages.length, 1);
    await call('/api/auth/logout', { method: 'POST', cookie: user });
    assert.equal((await call('/api/auth/me', { cookie: user })).data, null);
  } finally {
    await new Promise(resolve => { child.once('exit', resolve); child.kill(); });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AI report: admin only, code report still works without the model', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gadgetstore-test-'));
  const port = 15000 + Math.floor(Math.random() * 10000);
  // OLLAMA_URL указывает в пустоту: тест не зависит от установленной модели
  const child = spawn(process.execPath, ['server.cjs'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port), DATA_DIR: dir, OLLAMA_URL: 'http://127.0.0.1:1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', code => reject(new Error('Server exited: ' + code))); });
  const post = (url, body, cookie) => fetch(`http://127.0.0.1:${port}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
  try {
    const params = { sprint: 'sprint2', lang: 'ru' };
    assert.equal((await post('/api/admin/ai-report', params)).status, 401);
    const cookie = (await post('/api/admin/login', { password: process.env.ADMIN_PASSWORD || 'admin123' })).headers.getSetCookie()[0].split(';')[0];
    assert.equal((await post('/api/admin/ai-report', { sprint: '../x', lang: 'ru' }, cookie)).status, 400);
    const res = await post('/api/admin/ai-report', params, cookie);
    if (res.status === 503) return t.skip('Python is not installed');
    const report = await res.json();
    assert.equal(res.status, 200);
    assert.match(report.template, /2026-10-15 - 2026-10-29/);
    assert.equal(report.ai, '');
    assert.equal(report.aiError, 'ollama');
  } finally {
    await new Promise(resolve => { child.once('exit', resolve); child.kill(); });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
