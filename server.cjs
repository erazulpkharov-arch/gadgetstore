'use strict';
// GadgetStore — сервер без внешних зависимостей: Node.js (http) + встроенный SQLite.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { execFile } = require('node:child_process');

const root = __dirname;
const PORT = Number(process.env.PORT || 5000);
const HOST = process.env.HOST || '127.0.0.1';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

// === БАЗА ДАННЫХ ===
const dataDir = process.env.DATA_DIR || path.join(root, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'store.sqlite'));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, payload TEXT NOT NULL, stock INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS subscribers (email TEXT PRIMARY KEY, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER, role TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, product_id TEXT NOT NULL, user_id INTEGER NOT NULL,
  author TEXT NOT NULL, rating INTEGER NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(product_id, user_id));
CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL,
  text TEXT NOT NULL, created_at TEXT NOT NULL);`);
// Миграции для баз, созданных прежней версией
const columns = table => db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
if (!columns('products').includes('price')) db.exec('ALTER TABLE products ADD COLUMN price INTEGER');
if (!columns('orders').includes('user_id')) db.exec('ALTER TABLE orders ADD COLUMN user_id INTEGER');
db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());

// Каталог из products.json: описание обновляется, остаток и цена из админки сохраняются
const seed = JSON.parse(fs.readFileSync(path.join(root, 'products.json'), 'utf8'));
const upsertProduct = db.prepare(`INSERT INTO products (id, payload, stock) VALUES (?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET payload = excluded.payload`);
for (const p of seed) upsertProduct.run(p.id, JSON.stringify(p), Number.isInteger(p.stock) ? p.stock : 20);

const reviewStats = db.prepare('SELECT product_id, COUNT(*) AS n, SUM(rating) AS s FROM reviews GROUP BY product_id');
function catalog() {
  const stats = new Map(reviewStats.all().map(r => [r.product_id, r]));
  return db.prepare('SELECT payload, stock, price FROM products ORDER BY rowid').all().map(row => {
    const p = JSON.parse(row.payload);
    const st = stats.get(p.id);
    // Базовый рейтинг весит как 5 оценок, к нему добавляются реальные отзывы
    const rating = st ? Math.round(((p.rating * 5 + st.s) / (5 + st.n)) * 10) / 10 : p.rating;
    return { ...p, price: row.price ?? p.price, stock: row.stock, rating, reviewCount: st ? st.n : 0 };
  });
}

// === БИЗНЕС-ПРАВИЛА ===
const PROMOS = {
  GADGET10: { percent: 10, min: 0 },
  WELCOME5000: { fixed: 5000, min: 50000 },
  STUDENT15: { percent: 15, min: 150000 }
};
const DELIVERY = { pickup: { cost: 0 }, courier: { cost: 1500, freeFrom: 100000 }, express: { cost: 3500 } };
const PAYMENTS = ['cash', 'card', 'kaspi'];
const STATUSES = ['new', 'confirmed', 'shipped', 'delivered', 'cancelled'];
const LEGACY_STATUS = { 'Новый': 'new' };

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const bad = (code, message) => new HttpError(400, code, message);
const money = n => n.toLocaleString('ru-RU') + ' ₸';

function applyPromo(code, subtotal) {
  const key = String(code || '').trim().toUpperCase();
  if (!key) return null;
  const promo = PROMOS[key];
  if (!promo) throw bad('promo_not_found', 'Промокод не найден');
  if (subtotal < promo.min) throw bad('promo_min', `Промокод действует при заказе от ${money(promo.min)}`);
  const discount = promo.percent ? Math.round(subtotal * promo.percent / 100) : Math.min(promo.fixed, subtotal);
  return { code: key, discount, percent: promo.percent || 0, min: promo.min };
}
function deliveryCost(method, amount) {
  const d = DELIVERY[method];
  return d.freeFrom && amount >= d.freeFrom ? 0 : d.cost;
}
const normalizeOrder = o => ({ ...o, status: LEGACY_STATUS[o.status] || o.status, number: o.number || o.id.slice(0, 8).toUpperCase() });
const digits = s => String(s || '').replace(/\D/g, '').slice(-10);

// === ВАЛИДАЦИЯ ===
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+\d\s()-]{7,25}$/;
const text = (v, max) => String(v ?? '').trim().slice(0, max + 1);
function email(v) {
  const e = text(v, 254).toLowerCase();
  if (e.length > 254 || !EMAIL_RE.test(e)) throw bad('bad_email', 'Проверьте адрес электронной почты');
  return e;
}

// === СЕССИИ И АВТОРИЗАЦИЯ ===
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const cookieName = role => (role === 'admin' ? 'gs_admin' : 'gs_session');
function addCookie(res, value) {
  const prev = res.getHeader('Set-Cookie') || [];
  res.setHeader('Set-Cookie', [...prev, value]);
}
function createSession(res, role, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, role, expires_at) VALUES (?, ?, ?, ?)').run(token, userId ?? null, role, Date.now() + SESSION_TTL_MS);
  addCookie(res, `${cookieName(role)}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}`);
}
function destroySession(req, res, role) {
  const token = parseCookies(req)[cookieName(role)];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  addCookie(res, `${cookieName(role)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}
function getSession(req, role) {
  const token = parseCookies(req)[cookieName(role)];
  if (!token) return null;
  const s = db.prepare('SELECT * FROM sessions WHERE token = ? AND role = ?').get(token, role);
  if (!s || s.expires_at < Date.now()) return null;
  return s;
}
const publicUser = u => u && { id: u.id, email: u.email, name: u.name, phone: u.phone, address: u.address, createdAt: u.created_at };
function currentUser(req) {
  const s = getSession(req, 'user');
  return s ? db.prepare('SELECT * FROM users WHERE id = ?').get(s.user_id) || null : null;
}
function requireUser(req) {
  const u = currentUser(req);
  if (!u) throw new HttpError(401, 'auth_required', 'Войдите в аккаунт');
  return u;
}
function requireAdmin(req) {
  if (!getSession(req, 'admin')) throw new HttpError(401, 'admin_required', 'Требуется вход администратора');
}
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
function verifyPassword(pw, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const a = Buffer.from(hash, 'hex');
  const b = crypto.scryptSync(pw, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const sha = s => crypto.createHash('sha256').update(String(s)).digest();

// Ограничение частоты попыток (вход, формы)
const attempts = new Map();
function rateLimit(req, key, max, windowMs = 10 * 60 * 1000) {
  const id = key + ':' + req.socket.remoteAddress;
  const now = Date.now();
  const e = attempts.get(id);
  if (!e || e.reset < now) return attempts.set(id, { count: 1, reset: now + windowMs });
  if (++e.count > max) throw new HttpError(429, 'too_many', 'Слишком много попыток. Попробуйте позже');
}

// === HTTP-ХЕЛПЕРЫ ===
function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
async function readBody(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 32768) throw new HttpError(413, 'too_large', 'Слишком большой запрос');
  }
  if (!raw.trim()) return {};
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v;
  } catch { throw bad('bad_json', 'Некорректный JSON'); }
}

// === API ===
const routes = [];
const route = (method, pattern, handler) => routes.push({ method, pattern, handler });

route('GET', /^\/api\/health$/, () => ({ status: 'ok', database: 'sqlite', products: catalog().length }));
route('GET', /^\/api\/products$/, () => catalog());
route('GET', /^\/api\/products\/([\w-]+)$/, ({ params }) => {
  const p = catalog().find(x => x.id === params[0]);
  if (!p) throw new HttpError(404, 'not_found', 'Товар не найден');
  return p;
});

// Отзывы
route('GET', /^\/api\/products\/([\w-]+)\/reviews$/, ({ params }) =>
  db.prepare('SELECT id, author, rating, text, created_at AS createdAt FROM reviews WHERE product_id = ? ORDER BY id DESC').all(params[0]));
route('POST', /^\/api\/products\/([\w-]+)\/reviews$/, ({ req, params, input }) => {
  const user = requireUser(req);
  if (!catalog().some(p => p.id === params[0])) throw new HttpError(404, 'not_found', 'Товар не найден');
  const rating = Number(input.rating);
  const body = text(input.text, 1000);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw bad('bad_rating', 'Поставьте оценку от 1 до 5');
  if (body.length < 3 || body.length > 1000) throw bad('bad_review', 'Напишите отзыв (от 3 до 1000 символов)');
  try {
    db.prepare('INSERT INTO reviews (product_id, user_id, author, rating, text, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(params[0], user.id, user.name, rating, body, new Date().toISOString());
  } catch { throw new HttpError(409, 'review_exists', 'Вы уже оставили отзыв на этот товар'); }
  return { status: 201, body: { success: true } };
});

// Промокоды и подписка
route('POST', /^\/api\/promo$/, ({ input }) => {
  const subtotal = Number(input.subtotal) || 0;
  const promo = applyPromo(input.code, subtotal);
  if (!promo) throw bad('promo_not_found', 'Промокод не найден');
  return promo;
});
route('POST', /^\/api\/newsletter$/, ({ input }) => {
  const e = email(input.email);
  db.prepare('INSERT OR IGNORE INTO subscribers VALUES (?, ?)').run(e, new Date().toISOString());
  return { success: true };
});
route('POST', /^\/api\/contact$/, ({ req, input }) => {
  rateLimit(req, 'contact', 5);
  const name = text(input.name, 100);
  const e = email(input.email);
  const body = text(input.text, 2000);
  if (!name || name.length > 100) throw bad('bad_name', 'Укажите имя');
  if (body.length < 5 || body.length > 2000) throw bad('bad_message', 'Напишите сообщение (от 5 символов)');
  db.prepare('INSERT INTO messages (name, email, text, created_at) VALUES (?, ?, ?, ?)').run(name, e, body, new Date().toISOString());
  return { status: 201, body: { success: true } };
});

// Заказы
route('POST', /^\/api\/orders$/, ({ req, input }) => {
  const name = text(input.name, 100);
  const phone = text(input.phone, 25);
  const address = text(input.address, 500);
  const comment = text(input.comment, 500);
  const contactEmail = input.email ? email(input.email) : '';
  if (!name || name.length > 100) throw bad('bad_name', 'Укажите имя');
  if (!PHONE_RE.test(phone)) throw bad('bad_phone', 'Проверьте номер телефона');
  if (address.length < 5 || address.length > 500) throw bad('bad_address', 'Укажите адрес доставки');
  if (comment.length > 500) throw bad('bad_comment', 'Комментарий слишком длинный');
  const delivery = input.delivery || 'pickup';
  const payment = input.payment || 'cash';
  if (!DELIVERY[delivery]) throw bad('bad_delivery', 'Выберите способ доставки');
  if (!PAYMENTS.includes(payment)) throw bad('bad_payment', 'Выберите способ оплаты');
  if (!Array.isArray(input.items) || !input.items.length || input.items.length > 50) throw bad('empty_cart', 'Корзина пуста или слишком велика');
  const user = currentUser(req);

  db.exec('BEGIN IMMEDIATE');
  try {
    const products = catalog();
    const seen = new Set();
    const items = input.items.map(item => {
      const product = products.find(p => p.id === item?.id);
      if (!product || seen.has(item.id)) throw bad('bad_items', 'В корзине есть недоступный товар');
      if (!Number.isInteger(item.qty) || item.qty < 1 || item.qty > product.stock) {
        throw bad('out_of_stock', `Недостаточно на складе: ${product.title} (доступно ${product.stock} шт.)`);
      }
      seen.add(item.id);
      return { id: product.id, title: product.title, image: product.image, qty: item.qty, price: product.price };
    });
    const subtotal = items.reduce((sum, i) => sum + i.price * i.qty, 0);
    const promo = applyPromo(input.promo, subtotal);
    const discount = promo ? promo.discount : 0;
    const shipping = deliveryCost(delivery, subtotal - discount);
    const id = crypto.randomUUID();
    const order = {
      id, number: id.slice(0, 8).toUpperCase(), createdAt: new Date().toISOString(),
      name, phone, email: contactEmail, address, comment, delivery, payment,
      items, subtotal, promo: promo ? promo.code : '', discount, deliveryCost: shipping,
      total: subtotal - discount + shipping, status: 'new'
    };
    db.prepare('INSERT INTO orders (id, payload, user_id) VALUES (?, ?, ?)').run(id, JSON.stringify(order), user ? user.id : null);
    const dec = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');
    for (const item of items) dec.run(item.qty, item.id);
    db.exec('COMMIT');
    return { status: 201, body: order };
  } catch (error) { db.exec('ROLLBACK'); throw error; }
});
route('GET', /^\/api\/orders\/my$/, ({ req }) => {
  const user = requireUser(req);
  return db.prepare('SELECT payload FROM orders WHERE user_id = ?').all(user.id)
    .map(r => normalizeOrder(JSON.parse(r.payload))).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
});
route('GET', /^\/api\/orders\/track$/, ({ url }) => {
  const number = String(url.searchParams.get('number') || '').trim().replace(/^#/, '').toLowerCase();
  const phone = digits(url.searchParams.get('phone'));
  if (!/^[0-9a-f]{8}$/.test(number) || phone.length < 7) throw bad('bad_track', 'Укажите номер заказа (8 символов) и телефон');
  const found = db.prepare('SELECT payload FROM orders WHERE id LIKE ?').all(number + '%')
    .map(r => JSON.parse(r.payload)).find(o => digits(o.phone) === phone);
  if (!found) throw new HttpError(404, 'order_not_found', 'Заказ не найден. Проверьте номер и телефон');
  return normalizeOrder(found);
});
route('GET', /^\/api\/orders\/([0-9a-f-]{36})$/, ({ params }) => {
  const row = db.prepare('SELECT payload FROM orders WHERE id = ?').get(params[0]);
  if (!row) throw new HttpError(404, 'order_not_found', 'Заказ не найден');
  return normalizeOrder(JSON.parse(row.payload));
});

// Аккаунт покупателя
route('POST', /^\/api\/auth\/register$/, ({ req, res, input }) => {
  rateLimit(req, 'register', 10);
  const name = text(input.name, 60);
  const e = email(input.email);
  const password = String(input.password || '');
  if (name.length < 2 || name.length > 60) throw bad('bad_name', 'Укажите имя (от 2 символов)');
  if (password.length < 6 || password.length > 100) throw bad('bad_password', 'Пароль должен быть не короче 6 символов');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(e)) throw new HttpError(409, 'email_taken', 'Этот e-mail уже зарегистрирован');
  const info = db.prepare('INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .run(e, name, hashPassword(password), new Date().toISOString());
  createSession(res, 'user', Number(info.lastInsertRowid));
  return { status: 201, body: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid)) };
});
route('POST', /^\/api\/auth\/login$/, ({ req, res, input }) => {
  rateLimit(req, 'login', 10);
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(text(input.email, 254).toLowerCase());
  if (!user || !verifyPassword(String(input.password || ''), user.password_hash)) {
    throw new HttpError(401, 'bad_credentials', 'Неверный e-mail или пароль');
  }
  createSession(res, 'user', user.id);
  return publicUser(user);
});
route('POST', /^\/api\/auth\/logout$/, ({ req, res }) => { destroySession(req, res, 'user'); return { success: true }; });
route('GET', /^\/api\/auth\/me$/, ({ req }) => publicUser(currentUser(req)) || null);
route('PATCH', /^\/api\/auth\/me$/, ({ req, input }) => {
  const user = requireUser(req);
  const name = text(input.name, 60);
  const phone = text(input.phone, 25);
  const address = text(input.address, 500);
  if (name.length < 2 || name.length > 60) throw bad('bad_name', 'Укажите имя (от 2 символов)');
  if (phone && !PHONE_RE.test(phone)) throw bad('bad_phone', 'Проверьте номер телефона');
  if (address.length > 500) throw bad('bad_address', 'Адрес слишком длинный');
  db.prepare('UPDATE users SET name = ?, phone = ?, address = ? WHERE id = ?').run(name, phone, address, user.id);
  return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id));
});

// Админ-панель
route('POST', /^\/api\/admin\/login$/, ({ req, res, input }) => {
  rateLimit(req, 'admin', 10);
  if (!crypto.timingSafeEqual(sha(input.password || ''), sha(ADMIN_PASSWORD))) {
    throw new HttpError(401, 'bad_credentials', 'Неверный пароль');
  }
  createSession(res, 'admin', null);
  return { success: true };
});
route('POST', /^\/api\/admin\/logout$/, ({ req, res }) => { destroySession(req, res, 'admin'); return { success: true }; });
route('GET', /^\/api\/admin\/me$/, ({ req }) => ({ admin: Boolean(getSession(req, 'admin')) }));
const allOrders = () => db.prepare('SELECT payload FROM orders').all()
  .map(r => normalizeOrder(JSON.parse(r.payload))).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
route('GET', /^\/api\/admin\/stats$/, ({ req }) => {
  requireAdmin(req);
  const orders = allOrders();
  const active = orders.filter(o => o.status !== 'cancelled');
  const revenue = active.reduce((s, o) => s + o.total, 0);
  const byStatus = Object.fromEntries(STATUSES.map(s => [s, orders.filter(o => o.status === s).length]));
  const sold = new Map();
  for (const o of active) for (const i of o.items) {
    const e = sold.get(i.id) || { id: i.id, title: i.title, qty: 0, revenue: 0 };
    e.qty += i.qty; e.revenue += i.qty * i.price; sold.set(i.id, e);
  }
  const days = [];
  for (let d = 6; d >= 0; d--) {
    const day = new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
    const list = active.filter(o => o.createdAt.slice(0, 10) === day);
    days.push({ day, orders: list.length, revenue: list.reduce((s, o) => s + o.total, 0) });
  }
  const products = catalog();
  return {
    revenue, orders: orders.length, avgCheck: active.length ? Math.round(revenue / active.length) : 0,
    customers: db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
    subscribers: db.prepare('SELECT COUNT(*) AS n FROM subscribers').get().n,
    messages: db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,
    products: products.length, byStatus, days,
    topProducts: [...sold.values()].sort((a, b) => b.qty - a.qty).slice(0, 5),
    lowStock: products.filter(p => p.stock <= 5).map(p => ({ id: p.id, title: p.title, stock: p.stock }))
  };
});
route('GET', /^\/api\/admin\/orders$/, ({ req }) => { requireAdmin(req); return allOrders(); });
route('PATCH', /^\/api\/admin\/orders\/([0-9a-f-]{36})$/, ({ req, params, input }) => {
  requireAdmin(req);
  if (!STATUSES.includes(input.status)) throw bad('bad_status', 'Неизвестный статус');
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare('SELECT payload FROM orders WHERE id = ?').get(params[0]);
    if (!row) throw new HttpError(404, 'order_not_found', 'Заказ не найден');
    const order = normalizeOrder(JSON.parse(row.payload));
    if (order.status === 'cancelled' && input.status !== 'cancelled') throw bad('order_cancelled', 'Отменённый заказ нельзя вернуть в работу');
    if (input.status === 'cancelled' && order.status !== 'cancelled') {
      const inc = db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?');
      for (const item of order.items) inc.run(item.qty, item.id); // товар возвращается на склад
    }
    order.status = input.status;
    order.updatedAt = new Date().toISOString();
    db.prepare('UPDATE orders SET payload = ? WHERE id = ?').run(JSON.stringify(order), order.id);
    db.exec('COMMIT');
    return order;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
});
route('PATCH', /^\/api\/admin\/products\/([\w-]+)$/, ({ req, params, input }) => {
  requireAdmin(req);
  const price = Number(input.price);
  const stock = Number(input.stock);
  if (!Number.isInteger(price) || price < 1 || price > 100000000) throw bad('bad_price', 'Некорректная цена');
  if (!Number.isInteger(stock) || stock < 0 || stock > 100000) throw bad('bad_stock', 'Некорректный остаток');
  const r = db.prepare('UPDATE products SET price = ?, stock = ? WHERE id = ?').run(price, stock, params[0]);
  if (!r.changes) throw new HttpError(404, 'not_found', 'Товар не найден');
  return catalog().find(p => p.id === params[0]);
});
route('GET', /^\/api\/admin\/messages$/, ({ req }) => {
  requireAdmin(req);
  return {
    messages: db.prepare('SELECT id, name, email, text, created_at AS createdAt FROM messages ORDER BY id DESC').all(),
    subscribers: db.prepare('SELECT email, created_at AS createdAt FROM subscribers ORDER BY created_at DESC').all()
  };
});

// === AI-ОТЧЁТ (лаба 13) ===
// Сайт запускает тот же скрипт tools/pm_assistant.py: факты считает код, текст пишет локальная модель (Ollama).
// Модели передаются только данные GitHub; заказы и данные покупателей не передаются.
const aiDir = path.join(dataDir, 'ai-report');
const AI_SPRINTS = { sprint1: ['--sprint', 'sprint1'], sprint2: ['--sprint', 'sprint2'], latest: ['--last-days', '14'] };
const AI_LANGS = { ru: 'орыс', kk: 'қазақ' };
let aiBusy = false;

function runPython(args) {
  const commands = [process.env.PYTHON, 'py', 'python', 'python3'].filter(Boolean);
  return new Promise((resolve, reject) => {
    const attempt = i => execFile(commands[i], args, { cwd: root, timeout: 5 * 60 * 1000, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
      (error, stdout, stderr) => {
        if (error && error.code === 'ENOENT') {
          return i + 1 < commands.length ? attempt(i + 1) : reject(new HttpError(503, 'ai_python', 'Не найден Python. Установите Python 3 и перезапустите сервер'));
        }
        resolve({ ok: !error, stdout, stderr });
      });
    attempt(0);
  });
}
const readIfExists = file => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');

route('POST', /^\/api\/admin\/ai-report$/, async ({ req, input }) => {
  requireAdmin(req);
  const sprint = String(input.sprint);
  const lang = String(input.lang);
  if (!Object.hasOwn(AI_SPRINTS, sprint) || !Object.hasOwn(AI_LANGS, lang)) throw bad('bad_ai_params', 'Выберите период и язык отчёта');
  if (aiBusy) throw new HttpError(409, 'ai_busy', 'Отчёт уже формируется, подождите');
  aiBusy = true;
  try {
    fs.mkdirSync(aiDir, { recursive: true });
    const cache = path.join(aiDir, 'data.json');
    const saved = path.join(root, 'output', 'lab13', 'data.json');
    if (!fs.existsSync(cache) && fs.existsSync(saved)) fs.copyFileSync(saved, cache);
    const files = {
      ai: path.join(aiDir, `report-${sprint}-${lang}.md`),
      template: path.join(aiDir, `template-report-${sprint}.md`),
      meta: path.join(aiDir, `run-meta-${lang}.json`)
    };
    for (const f of Object.values(files)) fs.rmSync(f, { force: true }); // чтобы не показать прошлый результат
    const args = [path.join('tools', 'pm_assistant.py'), '--out', aiDir, '--lang', AI_LANGS[lang], ...AI_SPRINTS[sprint]];
    if (!input.refresh && fs.existsSync(cache)) args.push('--cached');
    const run = await runPython(args);
    const template = readIfExists(files.template);
    if (!template) {
      console.error(run.stderr);
      throw new HttpError(500, 'ai_failed', 'Не удалось сформировать отчёт. Подробности в терминале сервера');
    }
    const meta = JSON.parse(readIfExists(files.meta) || '{}')[sprint] || null;
    const data = JSON.parse(readIfExists(cache) || '{}');
    return {
      ai: readIfExists(files.ai), template, meta, fetchedAt: data.fetched_at || null,
      githubUnavailable: run.stdout.includes('GitHub is unavailable'),
      aiError: run.ok ? '' : 'ollama'
    };
  } finally { aiBusy = false; }
});

// === СТАТИКА ===
const PAGES = ['index', 'products', 'product', 'cart', 'checkout', 'order', 'account', 'admin', 'info', '404'];
const files = new Set([...PAGES.map(p => p + '.html'), 'script.js', 'i18n.js', 'style.css', 'favicon.svg', 'placeholder.svg', '803909.jpg', 'umnye-chasy.jpg']);
// Фото товаров и локальная копия Font Awesome (сайт работает без интернета)
const ASSET_RE = /^(img\/[\w-]+\.(jpg|png|webp|svg)|vendor\/fontawesome\/(css\/all\.min\.css|webfonts\/[\w.-]+\.(woff2|ttf)))$/;
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf'
};
const isAsset = file => ASSET_RE.test(file) && fs.existsSync(path.join(root, file));

function serveFile(req, res, file, status = 200) {
  const cache = ASSET_RE.test(file) ? 'public, max-age=86400' : 'no-cache';
  res.writeHead(status, { 'Content-Type': types[path.extname(file)], 'Cache-Control': cache });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(path.join(root, file)).pipe(res);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      const method = req.method === 'HEAD' ? 'GET' : req.method;
      if (method !== 'GET' && req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) {
        return json(res, 403, { error: 'Недопустимый источник запроса', code: 'bad_origin' });
      }
      const candidates = routes.filter(r => r.pattern.test(url.pathname));
      const match = candidates.find(r => r.method === method);
      if (!match) {
        return candidates.length ? json(res, 405, { error: 'Метод не поддерживается', code: 'method' })
          : json(res, 404, { error: 'Не найдено', code: 'not_found' });
      }
      const input = method === 'GET' ? {} : await readBody(req);
      const params = url.pathname.match(match.pattern).slice(1);
      const result = await match.handler({ req, res, url, input, params });
      if (result && result.status && result.body !== undefined) return json(res, result.status, result.body);
      return json(res, 200, result);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Метод не поддерживается' });
    let file = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    if (file === 'favicon.ico') file = 'favicon.svg';
    if (!files.has(file) && files.has(file + '.html')) file += '.html';
    if (files.has(file) || isAsset(file)) return serveFile(req, res, file);
    if (String(req.headers.accept || '').includes('text/html')) return serveFile(req, res, '404.html', 404);
    return json(res, 404, { error: 'Страница не найдена' });
  } catch (error) {
    if (error instanceof HttpError) return json(res, error.status, { error: error.message, code: error.code });
    if (error instanceof URIError) return json(res, 400, { error: 'Некорректный адрес', code: 'bad_url' });
    console.error(error);
    json(res, 500, { error: 'Внутренняя ошибка сервера', code: 'server' });
  }
});
server.listen(PORT, HOST, () => console.log(`GadgetStore: http://localhost:${PORT}`));
