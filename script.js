'use strict';
/* GadgetStore — клиентская логика. Словари переводов находятся в i18n.js */

// === НАСТРОЙКИ И СОСТОЯНИЕ ===
const LS = {
  cart: 'gadgetStoreCart',
  fav: 'gadgetStoreFavorites',
  theme: 'gadgetStoreTheme',
  lang: 'gadgetStoreLanguage',
  promo: 'gadgetStorePromo',
  orders: 'gadgetStoreOrderRefs',
  contact: 'gadgetStoreContact'
};
const LANGS = ['ru', 'kk', 'en'];
const LOCALE = { ru: 'ru-RU', kk: 'kk-KZ', en: 'en-GB' };
const LANG = (() => {
  try { const l = localStorage.getItem(LS.lang); return LANGS.includes(l) ? l : 'ru'; } catch { return 'ru'; }
})();
const CATEGORIES = ['phones', 'laptops', 'headphones', 'tablets', 'watches', 'accessories'];
const CAT_ICON = {
  phones: 'fa-mobile-screen-button', laptops: 'fa-laptop', headphones: 'fa-headphones',
  tablets: 'fa-tablet-screen-button', watches: 'fa-clock', accessories: 'fa-plug-circle-bolt'
};
const STORES = [
  { name: 'GadgetStore Алматы', address: 'Алматы, пр. Абая, 150' },
  { name: 'GadgetStore Астана', address: 'Астана, ул. Сыганак, 18' },
  { name: 'GadgetStore Шымкент', address: 'Шымкент, пр. Республики, 7' }
];
const CITIES = ['Алматы', 'Астана', 'Шымкент', 'Караганда', 'Актобе', 'Атырау', 'Павлодар', 'Усть-Каменогорск', 'Костанай', 'Тараз'];
const DELIVERY = { courier: { cost: 1500, freeFrom: 100000, icon: 'fa-truck' }, express: { cost: 3500, icon: 'fa-truck-fast' }, pickup: { cost: 0, icon: 'fa-store' } };
const PAYMENT_ICON = { cash: 'fa-money-bill-wave', card: 'fa-credit-card', kaspi: 'fa-qrcode' };
const STATUS_ICON = { new: 'fa-receipt', confirmed: 'fa-clipboard-check', shipped: 'fa-truck-fast', delivered: 'fa-house-circle-check', cancelled: 'fa-ban' };
const PHONE_RE = /^[+\d\s()-]{7,25}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const PRODUCTS = [];
let ME = null;

// === УТИЛИТЫ ===
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const app = () => document.getElementById('app');
const byId = id => PRODUCTS.find(p => p.id === id);
const params = () => new URL(location.href).searchParams;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => Number(n || 0).toLocaleString('ru-RU') + ' ₸';
const fmtDate = iso => new Date(iso).toLocaleDateString(LOCALE[LANG], { day: 'numeric', month: 'long', year: 'numeric' });
const fmtDateTime = iso => new Date(iso).toLocaleString(LOCALE[LANG], { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const debounce = (fn, ms = 250) => { let id; return (...a) => { clearTimeout(id); id = setTimeout(() => fn(...a), ms); }; };
const readLS = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const writeLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* приватный режим */ } };
const removeLS = k => { try { localStorage.removeItem(k); } catch { /* ignore */ } };
const isDark = () => document.documentElement.classList.contains('dark');

function t(key, vars) {
  let s = (I18N[LANG] && I18N[LANG][key]) ?? I18N.ru[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split('{' + k + '}').join(v);
  return s;
}
// Склонение: "1 товар / 2 товара / 5 товаров"
function pl(n, key) {
  const forms = t(key).split('|');
  let i = 0;
  if (LANG === 'ru') i = n % 10 === 1 && n % 100 !== 11 ? 0 : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 1 : 2;
  else if (LANG === 'en') i = n === 1 ? 0 : 1;
  return n + ' ' + forms[Math.min(i, forms.length - 1)];
}

class ApiError extends Error {
  constructor(message, code, status) { super(message); this.code = code; this.status = status; }
}
async function api(url, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(url, {
      method, credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined
    });
  } catch { throw new ApiError(t('err_network'), 'network', 0); }
  let data = null;
  try { data = await res.json(); } catch { /* пустой ответ */ }
  if (!res.ok) {
    const code = data && data.code;
    const translated = code && I18N[LANG] && I18N[LANG]['err_' + code];
    const message = LANG === 'ru' && data && data.error ? data.error : translated || (data && data.error) || t('err_generic');
    throw new ApiError(message, code, res.status);
  }
  return data;
}

// === УВЕДОМЛЕНИЯ И ДИАЛОГИ ===
function toast(message, type = 'info', action) {
  const box = document.getElementById('toastContainer');
  if (!box) return;
  const icon = { success: 'fa-circle-check', error: 'fa-circle-exclamation', info: 'fa-circle-info' }[type];
  const el = document.createElement('div');
  el.className = 'toast toast-' + type;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `<i class="fa-solid ${icon}"></i><span>${esc(message)}</span>${action ? `<a href="${esc(action.href)}">${esc(action.label)}</a>` : ''}`;
  box.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, 3500);
}
function confirmDialog(message, okLabel) {
  return new Promise(resolve => {
    const o = document.createElement('div');
    o.className = 'modal-overlay';
    o.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><div class="modal-icon"><i class="fa-solid fa-circle-question"></i></div>
      <p>${esc(message)}</p><div class="modal-actions"><button type="button" class="btn btn-ghost" data-r="0">${t('cancel')}</button>
      <button type="button" class="btn btn-danger" data-r="1">${esc(okLabel || t('confirm'))}</button></div></div>`;
    document.body.appendChild(o);
    requestAnimationFrame(() => o.classList.add('show'));
    o.querySelector('[data-r="1"]').focus();
    const done = v => { o.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') done(false); };
    document.addEventListener('keydown', onKey);
    o.addEventListener('click', e => {
      if (e.target === o) return done(false);
      const b = e.target.closest('[data-r]');
      if (b) done(b.dataset.r === '1');
    });
  });
}
function setFormError(form, message) {
  const el = $('.form-error', form);
  if (!el) return message && toast(message, 'error');
  el.textContent = message || '';
  el.hidden = !message;
}
function setBusy(button, busy) {
  if (!button) return;
  button.disabled = busy;
  button.classList.toggle('loading', busy);
}

// === КОРЗИНА И ИЗБРАННОЕ ===
const getCart = () => (readLS(LS.cart, []) || []).filter(i => i && typeof i.id === 'string' && Number.isInteger(i.qty) && i.qty > 0);
function setCart(cart) { writeLS(LS.cart, cart); updateBadges(); }
const cartLines = () => getCart().map(i => ({ ...i, p: byId(i.id) })).filter(l => l.p);
const cartSubtotal = lines => lines.reduce((s, l) => s + l.p.price * l.qty, 0);
function addToCart(id, qty = 1, silent = false) {
  const p = byId(id);
  if (!p) return false;
  const cart = getCart();
  const item = cart.find(i => i.id === id);
  const current = item ? item.qty : 0;
  if (p.stock <= 0) { toast(t('toast_out_of_stock'), 'error'); return false; }
  if (current + qty > p.stock) {
    if (!silent) toast(t('toast_stock_limit', { n: p.stock }), 'error');
    return current > 0;
  }
  if (item) item.qty += qty; else cart.push({ id, qty });
  setCart(cart);
  if (!silent) toast(t('toast_added'), 'success', { label: t('go_to_cart'), href: 'cart.html' });
  const btn = $('.cart-button');
  if (btn) { btn.classList.remove('bump'); void btn.offsetWidth; btn.classList.add('bump'); }
  return true;
}
const getFavs = () => (readLS(LS.fav, []) || []).filter(id => typeof id === 'string');
function toggleFav(id) {
  const favs = getFavs();
  const i = favs.indexOf(id);
  if (i >= 0) favs.splice(i, 1); else favs.push(id);
  writeLS(LS.fav, favs);
  updateBadges();
  $$(`[data-fav="${CSS.escape(id)}"]`).forEach(b => { b.classList.toggle('active', i < 0); b.setAttribute('aria-pressed', String(i < 0)); });
  toast(i >= 0 ? t('toast_fav_removed') : t('toast_fav_added'), i >= 0 ? 'info' : 'success', i < 0 ? { label: t('open'), href: 'products.html?fav=1' } : null);
}
function updateBadges() {
  const count = getCart().reduce((s, i) => s + i.qty, 0);
  const favs = getFavs().length;
  const c = $('#cartCount');
  const f = $('#favCount');
  if (c) { c.textContent = count > 99 ? '99+' : count; c.hidden = !count; }
  if (f) { f.textContent = favs; f.hidden = !favs; }
}
// Промокод хранится в корзине и проверяется сервером
async function checkPromo(subtotal) {
  const code = readLS(LS.promo, '');
  if (!code) return null;
  try { return await api('/api/promo', { method: 'POST', body: { code, subtotal } }); }
  catch (e) { return { error: e.message, code }; }
}
function deliveryPrice(method, amount) {
  const d = DELIVERY[method];
  return d.freeFrom && amount >= d.freeFrom ? 0 : d.cost;
}

// === ОБЩИЕ ЭЛЕМЕНТЫ ===
const discountPct = p => (p.oldPrice > p.price ? Math.round((1 - p.price / p.oldPrice) * 100) : 0);
const catLabel = c => t('cat_' + c);
function stars(r) {
  let h = '';
  for (let i = 1; i <= 5; i++) h += `<i class="fa-${r >= i - 0.25 ? 'solid fa-star' : r >= i - 0.75 ? 'solid fa-star-half-stroke' : 'regular fa-star'}"></i>`;
  return `<span class="stars" aria-hidden="true">${h}</span>`;
}
function stockInfo(p) {
  if (p.stock <= 0) return { cls: 'out', text: t('stock_out') };
  if (p.stock <= 5) return { cls: 'low', text: t('stock_low', { n: p.stock }) };
  return { cls: 'in', text: t('stock_in') };
}
const productUrl = p => 'product.html?id=' + encodeURIComponent(p.id);
function badges(p) {
  const d = discountPct(p);
  return `<div class="product-badges">${p.badge ? `<span class="tag tag-${esc(p.badge)}">${t('badge_' + p.badge)}</span>` : ''}${d ? `<span class="tag tag-sale">−${d}%</span>` : ''}</div>`;
}
function productCard(p) {
  const fav = getFavs().includes(p.id);
  const d = discountPct(p);
  const s = stockInfo(p);
  return `<article class="product-card ${p.stock <= 0 ? 'is-out' : ''}">
    <a class="product-media" href="${productUrl(p)}" tabindex="-1" aria-hidden="true">
      <img src="${esc(p.image)}" alt="" loading="lazy">${badges(p)}
    </a>
    <button type="button" class="fav-btn ${fav ? 'active' : ''}" data-fav="${esc(p.id)}" aria-pressed="${fav}" aria-label="${t('favorites')}"><i class="fa-solid fa-heart"></i></button>
    <div class="product-body">
      <span class="product-cat">${esc(p.brand || '')} · ${catLabel(p.category)}</span>
      <a class="product-title" href="${productUrl(p)}">${esc(p.title)}</a>
      <div class="product-rating">${stars(p.rating)}<b>${p.rating.toFixed(1)}</b>${p.reviewCount ? `<span class="muted">(${p.reviewCount})</span>` : ''}</div>
      <div class="stock stock-${s.cls}">${s.text}</div>
      <div class="product-bottom">
        <div class="price"><span class="price-now">${money(p.price)}</span>${d ? `<s class="price-old">${money(p.oldPrice)}</s>` : ''}</div>
        <button type="button" class="btn btn-primary btn-square" data-add="${esc(p.id)}" ${p.stock <= 0 ? 'disabled' : ''} aria-label="${t('add_to_cart')}" title="${t('add_to_cart')}"><i class="fa-solid fa-cart-plus"></i></button>
      </div>
    </div>
  </article>`;
}
const grid = list => `<div class="product-grid">${list.map(productCard).join('')}</div>`;
function sectionHead(title, sub, link) {
  return `<div class="section-head"><div><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div>${link ? `<a class="link-arrow" href="${link[0]}">${link[1]} <i class="fa-solid fa-arrow-right"></i></a>` : ''}</div>`;
}
function emptyState(icon, title, text, href, label) {
  return `<div class="empty-state"><div class="empty-icon"><i class="fa-solid ${icon}"></i></div><h2>${title}</h2><p>${text}</p>${href ? `<a class="btn btn-primary" href="${href}">${label}</a>` : ''}</div>`;
}
function crumbs(items) {
  return `<nav class="breadcrumbs" aria-label="breadcrumbs"><a href="index.html">${t('nav_home')}</a>${items.map(([label, href]) =>
    `<i class="fa-solid fa-chevron-right"></i>${href ? `<a href="${href}">${label}</a>` : `<span>${label}</span>`}`).join('')}</nav>`;
}

// === ШАПКА И ПОДВАЛ ===
const langSelect = (cls, long) => `<select class="lang-select ${cls}" aria-label="${t('language')}">${LANGS.map(l => `<option value="${l}" ${l === LANG ? 'selected' : ''}>${(long ? { ru: 'Русский', kk: 'Қазақша', en: 'English' } : { ru: 'RU', kk: 'KZ', en: 'EN' })[l]}</option>`).join('')}</select>`;
function renderHeader() {
  const page = document.body.dataset.page;
  const q = params();
  const nav = [
    ['index.html', 'nav_home', page === 'index'],
    ['products.html', 'nav_catalog', page === 'catalog' && !q.has('sale') && !q.has('fav')],
    ['products.html?sale=1', 'nav_sale', page === 'catalog' && q.has('sale')],
    ['info.html#delivery', 'nav_delivery', false],
    ['info.html#about', 'nav_about', page === 'info']
  ];
  $('#siteHeader').innerHTML = `
  <div class="topbar"><div class="container topbar-inner">
    <span><i class="fa-solid fa-truck-fast"></i> ${t('topbar_delivery')}</span>
    <div class="topbar-links">
      <a href="order.html"><i class="fa-solid fa-location-dot"></i> ${t('track_order')}</a>
      <a href="tel:+77273550000"><i class="fa-solid fa-phone"></i> +7 (727) 355-00-00</a>
    </div>
  </div></div>
  <header class="site-header" id="header"><div class="container header-inner">
    <button class="icon-button burger" id="burgerBtn" type="button" aria-label="${t('menu')}" aria-expanded="false" aria-controls="mainNav"><i class="fa-solid fa-bars"></i></button>
    <a href="index.html" class="logo" aria-label="GadgetStore"><span class="logo-mark"><i class="fa-solid fa-bolt"></i></span><span class="logo-text">Gadget<b>Store</b></span></a>
    <nav class="main-nav" id="mainNav">${nav.map(([h, k, a]) => `<a href="${h}" class="${a ? 'active' : ''}">${t(k)}</a>`).join('')}${langSelect('nav-lang', true)}</nav>
    <form class="header-search" id="headerSearchForm" role="search" autocomplete="off">
      <i class="fa-solid fa-magnifying-glass"></i>
      <input type="search" id="headerSearchInput" placeholder="${t('search_placeholder')}" aria-label="${t('search_placeholder')}" value="${page === 'catalog' ? esc(q.get('q') || '') : ''}">
      <div class="search-suggest" id="searchSuggest" hidden></div>
    </form>
    <div class="header-actions">
      ${langSelect('header-lang')}
      <button class="icon-button" id="themeToggle" type="button" aria-label="${t('toggle_theme')}" title="${t('toggle_theme')}"><i class="fa-solid ${isDark() ? 'fa-sun' : 'fa-moon'}"></i></button>
      <a href="products.html?fav=1" class="icon-button hide-sm" aria-label="${t('favorites')}" title="${t('favorites')}"><i class="fa-solid fa-heart"></i><span class="badge" id="favCount" hidden></span></a>
      <a href="account.html" class="icon-button" id="accountLink" aria-label="${t('account')}" title="${t('account')}"><i class="fa-solid fa-user"></i></a>
      <a href="cart.html" class="icon-button cart-button" aria-label="${t('cart')}" title="${t('cart')}"><i class="fa-solid fa-bag-shopping"></i><span class="badge" id="cartCount" hidden></span></a>
    </div>
  </div></header>`;
}
function renderFooter() {
  const col = (title, links) => `<div class="footer-col"><h4>${title}</h4>${links.map(([h, k]) => `<a href="${h}">${t(k)}</a>`).join('')}</div>`;
  $('#siteFooter').innerHTML = `<footer class="site-footer"><div class="container">
    <div class="footer-grid">
      <div class="footer-about">
        <a href="index.html" class="logo"><span class="logo-mark"><i class="fa-solid fa-bolt"></i></span><span class="logo-text">Gadget<b>Store</b></span></a>
        <p>${t('footer_about')}</p>
        <div class="footer-contacts">
          <a href="tel:+77273550000"><i class="fa-solid fa-phone"></i> +7 (727) 355-00-00</a>
          <a href="mailto:support@gadgetstore.kz"><i class="fa-solid fa-envelope"></i> support@gadgetstore.kz</a>
          <span><i class="fa-solid fa-clock"></i> ${t('work_hours')}</span>
        </div>
      </div>
      ${col(t('footer_shop'), CATEGORIES.map(c => ['products.html?category=' + c, 'cat_' + c]))}
      ${col(t('footer_customers'), [['info.html#delivery', 'nav_delivery'], ['info.html#payment', 'info_payment'], ['info.html#warranty', 'info_warranty'], ['order.html', 'track_order'], ['account.html', 'account']])}
      ${col(t('footer_company'), [['info.html#about', 'nav_about'], ['info.html#contacts', 'info_contacts'], ['info.html#privacy', 'info_privacy'], ['info.html#terms', 'info_terms'], ['admin.html', 'admin_panel']])}
    </div>
    <div class="footer-bottom">
      <span>© ${new Date().getFullYear()} GadgetStore. ${t('rights')}</span>
      <div class="pay-icons" aria-label="${t('payment_methods')}"><i class="fa-brands fa-cc-visa"></i><i class="fa-brands fa-cc-mastercard"></i><i class="fa-brands fa-apple-pay"></i><i class="fa-brands fa-google-pay"></i></div>
    </div>
  </div></footer>`;
}
function updateAccountLink() {
  const a = $('#accountLink');
  if (!a || !ME) return;
  a.innerHTML = `<span class="avatar-sm">${esc(ME.name.trim().charAt(0).toUpperCase())}</span>`;
  a.title = ME.name;
}
function initHeader() {
  const header = $('#header');
  $('#themeToggle').addEventListener('click', () => {
    const dark = !isDark();
    document.documentElement.classList.toggle('dark', dark);
    try { localStorage.setItem(LS.theme, dark ? 'dark' : 'light'); } catch { /* ignore */ }
    $('#themeToggle i').className = 'fa-solid ' + (dark ? 'fa-sun' : 'fa-moon');
  });
  $$('.lang-select').forEach(sel => sel.addEventListener('change', e => {
    try { localStorage.setItem(LS.lang, e.target.value); } catch { /* ignore */ }
    location.reload();
  }));
  const burger = $('#burgerBtn');
  burger.addEventListener('click', () => {
    const open = !header.classList.contains('nav-open');
    header.classList.toggle('nav-open', open);
    burger.setAttribute('aria-expanded', String(open));
    burger.querySelector('i').className = 'fa-solid ' + (open ? 'fa-xmark' : 'fa-bars');
  });
  window.addEventListener('scroll', () => header.classList.toggle('scrolled', window.scrollY > 8), { passive: true });

  // Поиск с подсказками
  const form = $('#headerSearchForm');
  const input = $('#headerSearchInput');
  const box = $('#searchSuggest');
  const hide = () => { box.hidden = true; };
  input.addEventListener('input', debounce(() => {
    const q = input.value.trim().toLowerCase();
    if (q.length < 2 || !PRODUCTS.length) return hide();
    const found = PRODUCTS.filter(p => (p.title + ' ' + p.brand + ' ' + catLabel(p.category)).toLowerCase().includes(q)).slice(0, 6);
    box.innerHTML = found.length
      ? found.map(p => `<a href="${productUrl(p)}" class="suggest-item"><img src="${esc(p.image)}" alt=""><span>${esc(p.title)}<small>${catLabel(p.category)}</small></span><b>${money(p.price)}</b></a>`).join('')
        + `<button type="submit" class="suggest-all">${t('show_all_results')} <i class="fa-solid fa-arrow-right"></i></button>`
      : `<div class="suggest-empty">${t('nothing_found')}</div>`;
    box.hidden = false;
  }, 150));
  input.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
  document.addEventListener('click', e => { if (!form.contains(e.target)) hide(); });
  form.addEventListener('submit', e => {
    e.preventDefault();
    const q = input.value.trim();
    location.href = 'products.html' + (q ? '?q=' + encodeURIComponent(q) : '');
  });
}
function initGlobalHandlers() {
  document.addEventListener('click', e => {
    const add = e.target.closest('[data-add]');
    if (add) { e.preventDefault(); addToCart(add.dataset.add, 1); return; }
    const fav = e.target.closest('[data-fav]');
    if (fav) { e.preventDefault(); toggleFav(fav.dataset.fav); return; }
    const copy = e.target.closest('[data-copy]');
    if (copy) {
      navigator.clipboard?.writeText(copy.dataset.copy).then(() => toast(t('copied'), 'success'), () => toast(copy.dataset.copy));
    }
  });
  // Если картинка не загрузилась — показываем заглушку
  document.addEventListener('error', e => {
    const img = e.target;
    if (img.tagName === 'IMG' && !img.dataset.failed) { img.dataset.failed = '1'; img.src = 'placeholder.svg'; }
  }, true);
  // Подписка на рассылку (любой форме с data-newsletter)
  document.addEventListener('submit', async e => {
    const form = e.target.closest('[data-newsletter]');
    if (!form) return;
    e.preventDefault();
    const btn = $('button', form);
    setBusy(btn, true);
    try {
      await api('/api/newsletter', { method: 'POST', body: { email: form.email.value } });
      toast(t('toast_subscribed'), 'success');
      form.reset();
    } catch (err) { toast(err.message, 'error'); }
    finally { setBusy(btn, false); }
  });
}
function initReveal() {
  const els = $$('.reveal');
  if (!('IntersectionObserver' in window)) return els.forEach(el => el.classList.add('in'));
  const io = new IntersectionObserver(entries => entries.forEach(en => {
    if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
  }), { threshold: 0.08 });
  els.forEach(el => io.observe(el));
}

// === ГЛАВНАЯ ===
function pageHome() {
  const hits = PRODUCTS.filter(p => p.badge === 'hit').slice(0, 4);
  const fresh = PRODUCTS.filter(p => p.isNew).slice(0, 4);
  const sale = PRODUCTS.filter(p => discountPct(p)).sort((a, b) => discountPct(b) - discountPct(a)).slice(0, 4);
  const hero = byId('p1') || PRODUCTS[0];
  const brands = [...new Set(PRODUCTS.map(p => p.brand).filter(Boolean))];
  const features = [['fa-truck-fast', 'feat_delivery'], ['fa-shield-halved', 'feat_warranty'], ['fa-credit-card', 'feat_payment'], ['fa-rotate-left', 'feat_return']];
  const reviews = [['Айгерим', 'Алматы', 5, 'rev1'], ['Данияр', 'Астана', 5, 'rev2'], ['Екатерина', 'Караганда', 4.5, 'rev3'], ['Арман', 'Шымкент', 5, 'rev4']];
  app().innerHTML = `
  <section class="hero"><div class="container hero-inner">
    <div class="hero-content reveal">
      <span class="eyebrow"><i class="fa-solid fa-wand-magic-sparkles"></i> ${t('hero_eyebrow')}</span>
      <h1>${t('hero_title')}</h1>
      <p class="lead">${t('hero_subtitle')}</p>
      <div class="hero-actions">
        <a class="btn btn-primary btn-lg" href="products.html">${t('hero_cta_catalog')} <i class="fa-solid fa-arrow-right"></i></a>
        <a class="btn btn-ghost btn-lg" href="products.html?sale=1"><i class="fa-solid fa-percent"></i> ${t('hero_cta_sale')}</a>
      </div>
      <div class="hero-stats">
        <div><b>${PRODUCTS.length}+</b><span>${t('stat_products')}</span></div>
        <div><b>${t('stat_warranty_v')}</b><span>${t('stat_warranty')}</span></div>
        <div><b>4.9 <i class="fa-solid fa-star"></i></b><span>${t('stat_rating')}</span></div>
      </div>
    </div>
    ${hero ? `<div class="hero-media reveal">
      <a class="hero-card" href="${productUrl(hero)}">
        <img src="${esc(hero.image)}" alt="${esc(hero.title)}">
        <div class="hero-card-info"><span class="tag tag-new">${t('badge_new')}</span><h3>${esc(hero.title)}</h3><span class="price-now">${money(hero.price)}</span></div>
      </a>
      <div class="hero-chip chip-1"><i class="fa-solid fa-truck-fast"></i> ${t('chip_fast')}</div>
      <div class="hero-chip chip-2"><i class="fa-solid fa-shield-halved"></i> ${t('chip_warranty')}</div>
    </div>` : ''}
  </div></section>

  <section class="features"><div class="container features-grid">
    ${features.map(([i, k]) => `<div class="feature reveal"><span class="feature-icon"><i class="fa-solid ${i}"></i></span><div><b>${t(k)}</b><span>${t(k + '_d')}</span></div></div>`).join('')}
  </div></section>

  <section class="section"><div class="container">
    ${sectionHead(t('categories'), t('categories_sub'))}
    <div class="category-grid">${CATEGORIES.map(c => `<a class="category-card reveal" href="products.html?category=${c}">
      <span class="category-icon"><i class="fa-solid ${CAT_ICON[c]}"></i></span><h3>${catLabel(c)}</h3>
      <span class="muted">${pl(PRODUCTS.filter(p => p.category === c).length, 'n_products')}</span></a>`).join('')}</div>
  </div></section>

  <section class="section section-alt"><div class="container reveal">
    ${sectionHead(t('hits_title'), t('hits_sub'), ['products.html?hit=1', t('see_all')])}
    ${grid(hits)}
  </div></section>

  <section class="section"><div class="container">
    <div class="promo-banner reveal">
      <div><span class="eyebrow eyebrow-light"><i class="fa-solid fa-gift"></i> ${t('promo_eyebrow')}</span>
        <h2>${t('promo_title')}</h2><p>${t('promo_text')}</p></div>
      <div class="promo-code"><span>GADGET10</span><button type="button" class="btn btn-light" data-copy="GADGET10"><i class="fa-regular fa-copy"></i> ${t('copy')}</button></div>
    </div>
  </div></section>

  ${sale.length ? `<section class="section section-tight"><div class="container reveal">
    ${sectionHead(t('sale_title'), t('sale_sub'), ['products.html?sale=1', t('see_all')])}${grid(sale)}
  </div></section>` : ''}

  <section class="section"><div class="container reveal">
    ${sectionHead(t('new_title'), t('new_sub'), ['products.html?new=1', t('see_all')])}${grid(fresh)}
  </div></section>

  <section class="section section-tight"><div class="container">
    ${sectionHead(t('brands_title'), t('brands_sub'))}
    <div class="brands-strip">${brands.map(b => `<a class="brand-pill" href="products.html?brand=${encodeURIComponent(b)}">${esc(b)}</a>`).join('')}</div>
  </div></section>

  <section class="section section-alt"><div class="container">
    ${sectionHead(t('reviews_title'), t('reviews_sub'))}
    <div class="testimonial-grid">${reviews.map(([name, city, r, k]) => `<article class="testimonial reveal">
      ${stars(r)}<p>«${t(k)}»</p>
      <div class="testimonial-author"><span class="avatar">${name.charAt(0)}</span><div><b>${name}</b><span>${city}</span></div></div>
    </article>`).join('')}</div>
  </div></section>

  <section class="section"><div class="container">
    <div class="newsletter reveal">
      <div><h2>${t('newsletter_title')}</h2><p>${t('newsletter_sub')}</p></div>
      <form class="newsletter-form" data-newsletter>
        <input class="input" type="email" name="email" required placeholder="${t('newsletter_email')}" aria-label="E-mail">
        <button type="submit" class="btn btn-primary">${t('subscribe')}</button>
      </form>
    </div>
  </div></section>`;
}

// === КАТАЛОГ ===
function pageCatalog() {
  const q = params();
  const state = {
    category: CATEGORIES.includes(q.get('category')) ? q.get('category') : 'all',
    brands: (q.get('brand') || '').split(',').filter(Boolean),
    min: q.get('min') || '', max: q.get('max') || '', q: q.get('q') || '',
    sort: q.get('sort') || 'popular',
    stock: q.get('stock') === '1', hit: q.get('hit') === '1', isNew: q.get('new') === '1',
    sale: q.get('sale') === '1', fav: q.get('fav') === '1', limit: 12
  };
  const brands = [...new Set(PRODUCTS.map(p => p.brand).filter(Boolean))].sort();
  const prices = PRODUCTS.map(p => p.price);
  const sorts = ['popular', 'price_asc', 'price_desc', 'rating', 'discount', 'name'];
  const flags = [['stock', 'f_in_stock'], ['hit', 'f_hits'], ['isNew', 'f_new'], ['sale', 'f_sale'], ['fav', 'f_fav']];

  app().innerHTML = `<section class="section section-tight"><div class="container">
    ${crumbs([[t('nav_catalog'), 'products.html'], ['<span id="crumbTitle"></span>']])}
    <div class="catalog-top">
      <div><h1 id="catalogTitle"></h1><p class="muted" id="catalogCount"></p></div>
      <div class="catalog-tools">
        <button type="button" class="btn btn-ghost filters-toggle" id="filtersToggle"><i class="fa-solid fa-sliders"></i> ${t('filters')}</button>
        <label class="sort-label"><span>${t('sort')}</span>
          <select id="sortSelect" class="select">${sorts.map(s => `<option value="${s}" ${s === state.sort ? 'selected' : ''}>${t('sort_' + s)}</option>`).join('')}</select>
        </label>
      </div>
    </div>
    <div class="active-filters" id="activeFilters"></div>
    <div class="catalog-layout">
      <div class="filters-backdrop" id="filtersBackdrop"></div>
      <aside class="filters" id="filtersPanel" aria-label="${t('filters')}">
        <div class="filters-head"><h2>${t('filters')}</h2><button type="button" class="icon-button" id="filtersClose" aria-label="${t('close')}"><i class="fa-solid fa-xmark"></i></button></div>
        <div class="filter-block"><h3>${t('search')}</h3>
          <div class="input-icon"><i class="fa-solid fa-magnifying-glass"></i><input class="input" id="fSearch" type="search" value="${esc(state.q)}" placeholder="${t('search_short')}"></div></div>
        <div class="filter-block"><h3>${t('categories')}</h3><div class="filter-list" id="fCats">
          ${['all', ...CATEGORIES].map(c => `<button type="button" class="filter-option" data-cat="${c}">
            <span>${c === 'all' ? t('all') : catLabel(c)}</span><small>${c === 'all' ? PRODUCTS.length : PRODUCTS.filter(p => p.category === c).length}</small></button>`).join('')}
        </div></div>
        <div class="filter-block"><h3>${t('price')}, ₸</h3><div class="price-range">
          <input class="input" id="fMin" type="number" min="0" step="1000" inputmode="numeric" value="${esc(state.min)}" placeholder="${t('from')} ${Math.min(...prices)}">
          <span>—</span>
          <input class="input" id="fMax" type="number" min="0" step="1000" inputmode="numeric" value="${esc(state.max)}" placeholder="${t('to')} ${Math.max(...prices)}">
        </div></div>
        <div class="filter-block"><h3>${t('brand')}</h3><div class="check-list">
          ${brands.map(b => `<label class="check"><input type="checkbox" data-brand="${esc(b)}"><span>${esc(b)}</span><small>${PRODUCTS.filter(p => p.brand === b).length}</small></label>`).join('')}
        </div></div>
        <div class="filter-block"><h3>${t('more_filters')}</h3><div class="check-list">
          ${flags.map(([k, l]) => `<label class="check"><input type="checkbox" data-flag="${k}"><span>${t(l)}</span></label>`).join('')}
        </div></div>
        <div class="filters-footer">
          <button type="button" class="btn btn-ghost" id="fReset">${t('reset_filters')}</button>
          <button type="button" class="btn btn-primary filters-apply" id="filtersApply">${t('show_results')}</button>
        </div>
      </aside>
      <div class="catalog-main">
        <div class="product-grid" id="grid"></div>
        <div id="empty" hidden></div>
        <div class="center"><button type="button" class="btn btn-ghost" id="moreBtn" hidden>${t('show_more')}</button></div>
      </div>
    </div>
  </div></section>`;

  const panel = $('#filtersPanel');
  const syncControls = () => {
    $$('#fCats [data-cat]').forEach(b => b.classList.toggle('active', b.dataset.cat === state.category));
    $$('[data-brand]').forEach(c => { c.checked = state.brands.includes(c.dataset.brand); });
    $$('[data-flag]').forEach(c => { c.checked = state[c.dataset.flag]; });
    $('#fSearch').value = state.q;
    $('#fMin').value = state.min;
    $('#fMax').value = state.max;
    $('#sortSelect').value = state.sort;
  };
  const filtered = () => {
    const favs = getFavs();
    const qq = state.q.trim().toLowerCase();
    const min = Number(state.min) || 0;
    const max = Number(state.max) || Infinity;
    const list = PRODUCTS.filter(p =>
      (state.category === 'all' || p.category === state.category) &&
      (!state.brands.length || state.brands.includes(p.brand)) &&
      p.price >= min && p.price <= max &&
      (!state.stock || p.stock > 0) && (!state.hit || p.badge === 'hit') && (!state.isNew || p.isNew) &&
      (!state.sale || discountPct(p) > 0) && (!state.fav || favs.includes(p.id)) &&
      (!qq || [p.title, p.brand, p.short, catLabel(p.category), ...(p.specs || [])].join(' ').toLowerCase().includes(qq)));
    const cmp = {
      popular: (a, b) => (b.badge === 'hit') - (a.badge === 'hit') || b.rating - a.rating,
      price_asc: (a, b) => a.price - b.price,
      price_desc: (a, b) => b.price - a.price,
      rating: (a, b) => b.rating - a.rating,
      discount: (a, b) => discountPct(b) - discountPct(a),
      name: (a, b) => a.title.localeCompare(b.title)
    }[state.sort] || (() => 0);
    return list.sort((a, b) => (b.stock > 0) - (a.stock > 0) || cmp(a, b));
  };
  const title = () => state.fav ? t('favorites') : state.sale ? t('nav_sale') : state.category !== 'all' ? catLabel(state.category)
    : state.isNew ? t('new_title') : state.hit ? t('hits_title') : t('catalog_title');
  const syncUrl = () => {
    const u = new URLSearchParams();
    if (state.category !== 'all') u.set('category', state.category);
    if (state.brands.length) u.set('brand', state.brands.join(','));
    if (state.q) u.set('q', state.q);
    if (state.min) u.set('min', state.min);
    if (state.max) u.set('max', state.max);
    if (state.sort !== 'popular') u.set('sort', state.sort);
    for (const [k, key] of [['stock', 'stock'], ['hit', 'hit'], ['isNew', 'new'], ['sale', 'sale'], ['fav', 'fav']]) if (state[k]) u.set(key, '1');
    const qs = u.toString();
    history.replaceState(null, '', 'products.html' + (qs ? '?' + qs : ''));
  };
  const chips = () => {
    const list = [];
    if (state.category !== 'all') list.push([catLabel(state.category), () => { state.category = 'all'; }]);
    state.brands.forEach(b => list.push([b, () => { state.brands = state.brands.filter(x => x !== b); }]));
    if (state.q) list.push([`«${state.q}»`, () => { state.q = ''; }]);
    if (state.min || state.max) list.push([`${state.min || 0} – ${state.max || '∞'} ₸`, () => { state.min = ''; state.max = ''; }]);
    flags.forEach(([k, l]) => { if (state[k]) list.push([t(l), () => { state[k] = false; }]); });
    const box = $('#activeFilters');
    box.innerHTML = list.map(([label], i) => `<button type="button" class="chip-remove" data-i="${i}">${esc(label)} <i class="fa-solid fa-xmark"></i></button>`).join('')
      + (list.length > 1 ? `<button type="button" class="link-btn" data-clear>${t('reset_filters')}</button>` : '');
    box.onclick = e => {
      const b = e.target.closest('[data-i]');
      if (b) { list[Number(b.dataset.i)][1](); state.limit = 12; update(); }
      if (e.target.closest('[data-clear]')) reset();
    };
  };
  function update() {
    const list = filtered();
    const titleText = title();
    $('#catalogTitle').textContent = titleText;
    $('#crumbTitle').textContent = titleText;
    document.title = titleText + ' — GadgetStore';
    $('#catalogCount').textContent = pl(list.length, 'n_products');
    $('#grid').innerHTML = list.slice(0, state.limit).map(productCard).join('');
    const empty = $('#empty');
    empty.hidden = list.length > 0;
    empty.innerHTML = state.fav && !getFavs().length
      ? emptyState('fa-heart', t('fav_empty'), t('fav_empty_sub'), 'products.html', t('hero_cta_catalog'))
      : emptyState('fa-magnifying-glass', t('nothing_found'), t('nothing_found_sub')) + `<div class="center"><button type="button" class="btn btn-primary" id="emptyReset">${t('reset_filters')}</button></div>`;
    $('#emptyReset')?.addEventListener('click', reset);
    $('#moreBtn').hidden = list.length <= state.limit;
    $('#filtersApply').textContent = t('show_results') + ` (${list.length})`;
    syncControls();
    chips();
    syncUrl();
  }
  function reset() {
    Object.assign(state, { category: 'all', brands: [], min: '', max: '', q: '', stock: false, hit: false, isNew: false, sale: false, fav: false, limit: 12 });
    update();
  }
  const changed = () => { state.limit = 12; update(); };
  $('#fCats').addEventListener('click', e => {
    const b = e.target.closest('[data-cat]');
    if (b) { state.category = b.dataset.cat; changed(); }
  });
  panel.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.brand) { state.brands = el.checked ? [...state.brands, el.dataset.brand] : state.brands.filter(b => b !== el.dataset.brand); changed(); }
    if (el.dataset.flag) { state[el.dataset.flag] = el.checked; changed(); }
  });
  $('#fSearch').addEventListener('input', debounce(e => { state.q = e.target.value.trim(); changed(); }, 250));
  const priceInput = debounce(() => {
    state.min = $('#fMin').value && Number($('#fMin').value) >= 0 ? String(Math.round(Number($('#fMin').value))) : '';
    state.max = $('#fMax').value && Number($('#fMax').value) > 0 ? String(Math.round(Number($('#fMax').value))) : '';
    changed();
  }, 400);
  $('#fMin').addEventListener('input', priceInput);
  $('#fMax').addEventListener('input', priceInput);
  $('#sortSelect').addEventListener('change', e => { state.sort = e.target.value; changed(); });
  $('#fReset').addEventListener('click', reset);
  $('#moreBtn').addEventListener('click', () => { state.limit += 12; update(); });
  const openPanel = open => { document.body.classList.toggle('filters-open', open); };
  $('#filtersToggle').addEventListener('click', () => openPanel(true));
  $('#filtersClose').addEventListener('click', () => openPanel(false));
  $('#filtersApply').addEventListener('click', () => openPanel(false));
  $('#filtersBackdrop').addEventListener('click', () => openPanel(false));
  update();
}

// === СТРАНИЦА ТОВАРА ===
function pageProduct() {
  const p = byId(params().get('id'));
  if (!p) {
    app().innerHTML = `<section class="section"><div class="container">${emptyState('fa-box-open', t('product_not_found'), t('product_not_found_sub'), 'products.html', t('hero_cta_catalog'))}</div></section>`;
    return;
  }
  document.title = p.title + ' — GadgetStore';
  const d = discountPct(p);
  const s = stockInfo(p);
  const fav = getFavs().includes(p.id);
  const related = [...PRODUCTS.filter(x => x.category === p.category && x.id !== p.id),
    ...PRODUCTS.filter(x => x.category !== p.category && x.brand === p.brand)].slice(0, 4);
  const props = [[t('brand'), esc(p.brand)], [t('category'), catLabel(p.category)], [t('warranty'), t('warranty_v')], [t('sku'), 'GS-' + esc(p.id.toUpperCase())]];

  app().innerHTML = `<section class="section section-tight"><div class="container">
    ${crumbs([[t('nav_catalog'), 'products.html'], [catLabel(p.category), 'products.html?category=' + p.category], [esc(p.title)]])}
    <div class="product-layout">
      <div class="gallery"><img src="${esc(p.image)}" alt="${esc(p.title)}">${badges(p)}</div>
      <div class="product-info">
        <span class="product-cat">${esc(p.brand)} · ${catLabel(p.category)}</span>
        <h1>${esc(p.title)}</h1>
        <a href="#reviews" class="product-rating big" id="ratingLink">${stars(p.rating)}<b>${p.rating.toFixed(1)}</b><span class="muted">${pl(p.reviewCount || 0, 'n_reviews')}</span></a>
        <p class="product-short">${esc(p.short)}</p>
        <div class="buy-box card">
          <div class="price-row"><span class="price-big">${money(p.price)}</span>${d ? `<s class="price-old">${money(p.oldPrice)}</s><span class="tag tag-sale">−${d}%</span>` : ''}</div>
          <div class="stock stock-${s.cls}">${s.text}</div>
          <div class="buy-row">
            <div class="qty"><button type="button" data-step="-1" aria-label="−">−</button>
              <input type="number" id="qtyInput" value="1" min="1" max="${Math.max(1, p.stock)}" aria-label="${t('qty')}" ${p.stock <= 0 ? 'disabled' : ''}>
              <button type="button" data-step="1" aria-label="+">+</button></div>
            <button type="button" class="btn btn-primary btn-lg grow" id="addBtn" ${p.stock <= 0 ? 'disabled' : ''}><i class="fa-solid fa-cart-plus"></i> ${t('add_to_cart')}</button>
          </div>
          <div class="buy-row">
            <button type="button" class="btn btn-ghost btn-lg grow" id="buyNowBtn" ${p.stock <= 0 ? 'disabled' : ''}><i class="fa-solid fa-bolt"></i> ${t('buy_now')}</button>
            <button type="button" class="icon-button icon-lg fav-inline ${fav ? 'active' : ''}" data-fav="${esc(p.id)}" aria-pressed="${fav}" aria-label="${t('favorites')}" title="${t('favorites')}"><i class="fa-solid fa-heart"></i></button>
            <button type="button" class="icon-button icon-lg" id="shareBtn" aria-label="${t('share')}" title="${t('share')}"><i class="fa-solid fa-share-nodes"></i></button>
          </div>
          <ul class="perks">
            <li><i class="fa-solid fa-truck-fast"></i> ${t('perk_delivery')}</li>
            <li><i class="fa-solid fa-store"></i> ${t('perk_pickup')}</li>
            <li><i class="fa-solid fa-shield-halved"></i> ${t('perk_warranty')}</li>
            <li><i class="fa-solid fa-rotate-left"></i> ${t('perk_return')}</li>
          </ul>
        </div>
      </div>
    </div>

    <div class="tabs" role="tablist">
      <button type="button" class="tab active" role="tab" data-tab="specs">${t('specs')}</button>
      <button type="button" class="tab" role="tab" data-tab="reviews">${t('reviews')} <span class="tab-count">${p.reviewCount || 0}</span></button>
    </div>
    <div class="tab-panel card" data-panel="specs">
      <div class="specs-grid">
        <table class="specs-table">${props.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
        <ul class="specs-list">${(p.specs || []).map(x => `<li><i class="fa-solid fa-check"></i> ${esc(x)}</li>`).join('')}</ul>
      </div>
    </div>
    <div class="tab-panel card" data-panel="reviews" id="reviews" hidden>
      <div class="reviews-layout"><div id="reviewsList"><div class="spinner"></div></div><div id="reviewFormBox"></div></div>
    </div>

    ${related.length ? `<div class="related">${sectionHead(t('related_title'), '')}${grid(related)}</div>` : ''}
  </div></section>`;

  const qtyInput = $('#qtyInput');
  const clampQty = () => {
    let v = Math.round(Number(qtyInput.value) || 1);
    v = Math.max(1, Math.min(v, Math.max(1, p.stock)));
    qtyInput.value = v;
    return v;
  };
  $$('[data-step]').forEach(b => b.addEventListener('click', () => {
    qtyInput.value = Number(qtyInput.value) + Number(b.dataset.step);
    const v = clampQty();
    if (Number(b.dataset.step) > 0 && v === p.stock && p.stock > 0) toast(t('toast_stock_limit', { n: p.stock }), 'info');
  }));
  qtyInput.addEventListener('change', clampQty);
  $('#addBtn').addEventListener('click', () => addToCart(p.id, clampQty()));
  $('#buyNowBtn').addEventListener('click', () => {
    const inCart = getCart().some(i => i.id === p.id);
    if (inCart || addToCart(p.id, clampQty(), true)) location.href = 'checkout.html';
  });
  $('#shareBtn').addEventListener('click', async () => {
    if (navigator.share) { try { await navigator.share({ title: p.title, url: location.href }); } catch { /* отменено */ } return; }
    navigator.clipboard?.writeText(location.href).then(() => toast(t('link_copied'), 'success'));
  });

  const showTab = name => {
    $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    $$('.tab-panel').forEach(pn => { pn.hidden = pn.dataset.panel !== name; });
  };
  $$('.tab').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $('#ratingLink').addEventListener('click', e => { e.preventDefault(); showTab('reviews'); $('.tabs').scrollIntoView({ behavior: 'smooth' }); });
  if (location.hash === '#reviews') showTab('reviews');
  loadReviews(p);
}
async function loadReviews(p) {
  const list = $('#reviewsList');
  const formBox = $('#reviewFormBox');
  try {
    const reviews = await api(`/api/products/${encodeURIComponent(p.id)}/reviews`);
    list.innerHTML = reviews.length ? reviews.map(r => `<article class="review">
        <div class="review-head"><span class="avatar">${esc(r.author.charAt(0).toUpperCase())}</span><div><b>${esc(r.author)}</b><span class="muted">${fmtDate(r.createdAt)}</span></div>${stars(r.rating)}</div>
        <p>${esc(r.text)}</p></article>`).join('')
      : `<div class="muted-box"><i class="fa-regular fa-comments"></i> ${t('no_reviews')}</div>`;
    $('.tab-count').textContent = reviews.length;
  } catch (e) { list.innerHTML = `<p class="form-error">${esc(e.message)}</p>`; }

  if (!ME) {
    formBox.innerHTML = `<div class="muted-box"><p>${t('review_login')}</p><a class="btn btn-primary" href="account.html?next=${encodeURIComponent('product.html?id=' + p.id + '#reviews')}">${t('login')}</a></div>`;
    return;
  }
  formBox.innerHTML = `<form class="review-form" id="reviewForm" novalidate>
    <h3>${t('write_review')}</h3>
    <div class="star-input" role="radiogroup" aria-label="${t('rating')}">${[5, 4, 3, 2, 1].map(n => `<input type="radio" name="rating" id="star${n}" value="${n}"><label for="star${n}" title="${n}"><i class="fa-solid fa-star"></i></label>`).join('')}</div>
    <label class="field"><span>${t('review_text')}</span><textarea class="input" name="text" rows="4" maxlength="1000" required placeholder="${t('review_ph')}"></textarea></label>
    <p class="form-error" role="alert" hidden></p>
    <button type="submit" class="btn btn-primary">${t('send_review')}</button>
  </form>`;
  $('#reviewForm').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target;
    const rating = Number(new FormData(form).get('rating'));
    if (!rating) return setFormError(form, t('err_bad_rating'));
    if (form.text.value.trim().length < 3) return setFormError(form, t('err_bad_review'));
    setBusy($('button[type=submit]', form), true);
    try {
      await api(`/api/products/${encodeURIComponent(p.id)}/reviews`, { method: 'POST', body: { rating, text: form.text.value } });
      toast(t('toast_review_sent'), 'success');
      formBox.innerHTML = `<div class="muted-box success"><i class="fa-solid fa-circle-check"></i> ${t('review_thanks')}</div>`;
      loadReviewsListOnly(p);
    } catch (err) { setFormError(form, err.message); setBusy($('button[type=submit]', form), false); }
  });
}
async function loadReviewsListOnly(p) {
  const fresh = await api('/api/products/' + encodeURIComponent(p.id)).catch(() => null);
  if (fresh) Object.assign(p, fresh);
  const formHtml = $('#reviewFormBox').innerHTML;
  await loadReviews(p);
  $('#reviewFormBox').innerHTML = formHtml;
}

// === КОРЗИНА ===
async function pageCart() {
  let lines = cartLines();
  // Подгоняем количество под актуальный остаток
  let adjusted = false;
  const cart = [];
  for (const l of lines) {
    if (l.p.stock <= 0) { adjusted = true; continue; }
    if (l.qty > l.p.stock) adjusted = true;
    cart.push({ id: l.id, qty: Math.min(l.qty, l.p.stock) });
  }
  if (adjusted || cart.length !== getCart().length) { setCart(cart); if (adjusted) toast(t('toast_cart_adjusted'), 'info'); }
  lines = cartLines();

  if (!lines.length) {
    const recs = PRODUCTS.filter(p => p.badge === 'hit' && p.stock > 0).slice(0, 4);
    app().innerHTML = `<section class="section section-tight"><div class="container">
      ${emptyState('fa-bag-shopping', t('cart_empty'), t('cart_empty_sub'), 'products.html', t('hero_cta_catalog'))}
      ${recs.length ? `<div class="related">${sectionHead(t('hits_title'), '')}${grid(recs)}</div>` : ''}
    </div></section>`;
    return;
  }
  const count = lines.reduce((s, l) => s + l.qty, 0);
  const subtotal = cartSubtotal(lines);
  app().innerHTML = `<section class="section section-tight"><div class="container">
    ${crumbs([[t('cart')]])}
    <div class="page-title"><h1>${t('cart')}</h1><span class="muted">${pl(count, 'n_items')}</span></div>
    <div class="cart-layout">
      <div>
        <div class="cart-list card">${lines.map(l => `<div class="cart-item" data-id="${esc(l.id)}">
          <a href="${productUrl(l.p)}" class="cart-thumb"><img src="${esc(l.p.image)}" alt=""></a>
          <div class="cart-item-info">
            <a class="cart-item-title" href="${productUrl(l.p)}">${esc(l.p.title)}</a>
            <span class="muted">${esc(l.p.brand)} · ${catLabel(l.p.category)}</span>
            ${l.p.stock <= 5 ? `<span class="stock stock-low">${t('stock_low', { n: l.p.stock })}</span>` : ''}
          </div>
          <div class="qty qty-sm"><button type="button" data-cart-step="-1" aria-label="−" ${l.qty <= 1 ? 'disabled' : ''}>−</button><span>${l.qty}</span><button type="button" data-cart-step="1" aria-label="+" ${l.qty >= l.p.stock ? 'disabled' : ''}>+</button></div>
          <div class="cart-item-price"><b>${money(l.p.price * l.qty)}</b>${l.qty > 1 ? `<small class="muted">${money(l.p.price)} × ${l.qty}</small>` : ''}</div>
          <button type="button" class="icon-button" data-cart-remove aria-label="${t('remove')}" title="${t('remove')}"><i class="fa-regular fa-trash-can"></i></button>
        </div>`).join('')}</div>
        <div class="cart-actions">
          <a href="products.html" class="btn btn-ghost"><i class="fa-solid fa-arrow-left"></i> ${t('continue_shopping')}</a>
          <button type="button" class="btn btn-ghost btn-danger-text" id="clearCart"><i class="fa-regular fa-trash-can"></i> ${t('clear_cart')}</button>
        </div>
      </div>
      <aside class="summary card" id="summary">
        <h2>${t('summary')}</h2>
        <div class="summary-row"><span>${t('subtotal')} (${pl(count, 'n_items')})</span><b>${money(subtotal)}</b></div>
        <div id="promoBox"></div>
        <div class="summary-row"><span>${t('delivery')}</span><span class="muted">${t('delivery_at_checkout')}</span></div>
        <div class="summary-total"><span>${t('total')}</span><b id="cartTotal">${money(subtotal)}</b></div>
        <a class="btn btn-primary btn-lg full" href="checkout.html">${t('checkout')} <i class="fa-solid fa-arrow-right"></i></a>
        <p class="summary-note"><i class="fa-solid fa-truck"></i> ${t('free_delivery_note')}</p>
        <p class="summary-note"><i class="fa-solid fa-lock"></i> ${t('secure_note')}</p>
      </aside>
    </div>
  </div></section>`;

  $('.cart-list').addEventListener('click', async e => {
    const row = e.target.closest('.cart-item');
    if (!row) return;
    const id = row.dataset.id;
    const step = e.target.closest('[data-cart-step]');
    if (step) {
      const c = getCart();
      const item = c.find(i => i.id === id);
      const p = byId(id);
      const next = item.qty + Number(step.dataset.cartStep);
      if (next < 1) return;
      if (next > p.stock) return toast(t('toast_stock_limit', { n: p.stock }), 'error');
      item.qty = next;
      setCart(c);
      pageCart();
    }
    if (e.target.closest('[data-cart-remove]')) {
      setCart(getCart().filter(i => i.id !== id));
      toast(t('toast_removed'), 'info');
      pageCart();
    }
  });
  $('#clearCart').addEventListener('click', async () => {
    if (await confirmDialog(t('confirm_clear'), t('clear_cart'))) { setCart([]); removeLS(LS.promo); pageCart(); }
  });
  renderPromo(subtotal);
}
async function renderPromo(subtotal) {
  const box = $('#promoBox');
  const promo = await checkPromo(subtotal);
  if (promo && !promo.error) {
    box.innerHTML = `<div class="summary-row discount"><span><i class="fa-solid fa-tag"></i> ${t('promo')} <b>${esc(promo.code)}</b>
      <button type="button" class="link-btn" id="promoRemove">${t('remove')}</button></span><b>−${money(promo.discount)}</b></div>`;
    $('#cartTotal').textContent = money(subtotal - promo.discount);
    $('#promoRemove').addEventListener('click', () => { removeLS(LS.promo); renderPromo(subtotal); });
    return;
  }
  $('#cartTotal').textContent = money(subtotal);
  box.innerHTML = `<form class="promo-form" id="promoForm">
    <input class="input" name="code" placeholder="${t('promo_ph')}" value="${esc(promo ? promo.code : '')}" aria-label="${t('promo')}" autocomplete="off">
    <button type="submit" class="btn btn-ghost">${t('apply')}</button>
  </form><p class="form-error" ${promo && promo.error ? '' : 'hidden'}>${promo && promo.error ? esc(promo.error) : ''}</p>
  <p class="tiny muted">${t('promo_hint')}</p>`;
  $('#promoForm').addEventListener('submit', async e => {
    e.preventDefault();
    const code = e.target.code.value.trim();
    if (!code) return;
    writeLS(LS.promo, code.toUpperCase());
    const res = await checkPromo(subtotal);
    if (res && !res.error) toast(t('toast_promo_ok'), 'success');
    else removeLS(LS.promo);
    renderPromoResult(res, subtotal);
  });
}
function renderPromoResult(res, subtotal) {
  if (res && res.error) {
    renderPromo(subtotal).then(() => {
      const err = $('#promoBox .form-error');
      err.textContent = res.error;
      err.hidden = false;
      $('#promoForm').code.value = res.code;
    });
  } else renderPromo(subtotal);
}

// === ОФОРМЛЕНИЕ ЗАКАЗА ===
async function pageCheckout() {
  const lines = cartLines().filter(l => l.p.stock > 0);
  if (!lines.length) { location.replace('cart.html'); return; }
  const subtotal = cartSubtotal(lines);
  let promo = await checkPromo(subtotal);
  if (promo && promo.error) { removeLS(LS.promo); toast(promo.error, 'error'); promo = null; }
  const discount = promo ? promo.discount : 0;
  const saved = readLS(LS.contact, {}) || {};
  const profile = ME || {};
  const radio = (name, value, checked, icon, title, desc, extra = '') => `<label class="option">
    <input type="radio" name="${name}" value="${value}" ${checked ? 'checked' : ''}>
    <span class="option-body"><i class="fa-solid ${icon}"></i><span><b>${title}</b><small>${desc}</small></span>${extra}</span></label>`;

  app().innerHTML = `<section class="section section-tight"><div class="container">
    ${crumbs([[t('cart'), 'cart.html'], [t('checkout')]])}
    <div class="page-title"><h1>${t('checkout')}</h1></div>
    <ol class="steps"><li class="done"><span>1</span>${t('cart')}</li><li class="current"><span>2</span>${t('step_details')}</li><li><span>3</span>${t('step_done')}</li></ol>
    <form class="checkout-layout" id="checkoutForm" novalidate>
      <div class="checkout-main">
        <fieldset class="card form-card"><legend><span class="step-num">1</span> ${t('contact_info')}</legend>
          ${!ME ? `<p class="hint"><i class="fa-solid fa-circle-info"></i> ${t('checkout_login_hint')} <a href="account.html?next=checkout.html">${t('login')}</a></p>` : ''}
          <div class="form-grid">
            <label class="field"><span>${t('f_name')} *</span><input class="input" name="name" required maxlength="100" autocomplete="name" value="${esc(profile.name || saved.name || '')}"></label>
            <label class="field"><span>${t('f_phone')} *</span><input class="input" name="phone" type="tel" required maxlength="25" placeholder="+7 700 123 45 67" autocomplete="tel" value="${esc(profile.phone || saved.phone || '')}"></label>
            <label class="field span-2"><span>E-mail</span><input class="input" name="email" type="email" maxlength="254" autocomplete="email" placeholder="name@mail.kz" value="${esc(profile.email || saved.email || '')}"><small>${t('email_hint')}</small></label>
          </div>
        </fieldset>
        <fieldset class="card form-card"><legend><span class="step-num">2</span> ${t('delivery')}</legend>
          <div class="option-grid">
            ${['courier', 'express', 'pickup'].map(m => radio('delivery', m, m === 'courier', DELIVERY[m].icon, t('dl_' + m), t('dl_' + m + '_d'), `<em class="option-price" data-dcost="${m}"></em>`)).join('')}
          </div>
          <div class="form-grid" id="courierFields">
            <label class="field"><span>${t('f_city')} *</span><select class="select" name="city">${CITIES.map(c => `<option ${(saved.city || 'Алматы') === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
            <label class="field"><span>${t('f_address')} *</span><input class="input" name="street" maxlength="400" autocomplete="street-address" placeholder="${t('f_address_ph')}" value="${esc(profile.address || saved.street || '')}"></label>
          </div>
          <div class="option-list" id="pickupFields" hidden>
            ${STORES.map((s, i) => radio('store', i, i === 0, 'fa-location-dot', s.name, esc(s.address) + ' · ' + t('store_hours'))).join('')}
          </div>
        </fieldset>
        <fieldset class="card form-card"><legend><span class="step-num">3</span> ${t('payment')}</legend>
          <div class="option-grid">${['cash', 'card', 'kaspi'].map(m => radio('payment', m, m === 'card', PAYMENT_ICON[m], t('pay_' + m), t('pay_' + m + '_d'))).join('')}</div>
        </fieldset>
        <fieldset class="card form-card"><legend><span class="step-num">4</span> ${t('comment')}</legend>
          <label class="field"><textarea class="input" name="comment" rows="3" maxlength="500" placeholder="${t('comment_ph')}"></textarea></label>
        </fieldset>
      </div>
      <aside class="summary card">
        <h2>${t('your_order')}</h2>
        <ul class="summary-items">${lines.map(l => `<li><img src="${esc(l.p.image)}" alt=""><span>${esc(l.p.title)}<small>${l.qty} × ${money(l.p.price)}</small></span><b>${money(l.p.price * l.qty)}</b></li>`).join('')}</ul>
        <div class="summary-row"><span>${t('subtotal')}</span><b>${money(subtotal)}</b></div>
        ${promo ? `<div class="summary-row discount"><span><i class="fa-solid fa-tag"></i> ${t('promo')} ${esc(promo.code)}</span><b>−${money(discount)}</b></div>` : ''}
        <div class="summary-row"><span>${t('delivery')}</span><b id="sumDelivery"></b></div>
        <div class="summary-total"><span>${t('total')}</span><b id="sumTotal"></b></div>
        <p class="form-error" id="checkoutError" role="alert" hidden></p>
        <button type="submit" class="btn btn-primary btn-lg full" id="placeOrder"><i class="fa-solid fa-lock"></i> ${t('place_order')}</button>
        <p class="tiny muted">${t('agree_terms')} <a href="info.html#terms">${t('info_terms').toLowerCase()}</a>.</p>
        <a href="cart.html" class="link-btn"><i class="fa-solid fa-arrow-left"></i> ${t('back_to_cart')}</a>
      </aside>
    </form>
  </div></section>`;

  const form = $('#checkoutForm');
  const net = subtotal - discount;
  const updateTotals = () => {
    const method = form.delivery.value;
    const cost = deliveryPrice(method, net);
    $('#sumDelivery').textContent = cost ? money(cost) : t('free');
    $('#sumTotal').textContent = money(net + cost);
    $('#courierFields').hidden = method === 'pickup';
    $('#pickupFields').hidden = method !== 'pickup';
    $$('[data-dcost]').forEach(el => { const c = deliveryPrice(el.dataset.dcost, net); el.textContent = c ? money(c) : t('free'); });
  };
  form.addEventListener('change', updateTotals);
  updateTotals();

  const markInvalid = (el, bad) => { el.classList.toggle('invalid', bad); el.setAttribute('aria-invalid', String(bad)); };
  form.addEventListener('input', e => {
    if (e.target.classList.contains('invalid')) markInvalid(e.target, false);
    if (!$$('.invalid', form).length) setFormError(form, '');
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    const errors = [];
    const check = (name, bad, msg) => { const el = form.elements[name]; markInvalid(el, bad); if (bad) errors.push([el, msg]); };
    check('name', f.name.trim().length < 2, t('err_bad_name'));
    check('phone', !PHONE_RE.test(f.phone.trim()) || f.phone.replace(/\D/g, '').length < 10, t('err_bad_phone'));
    check('email', f.email.trim() !== '' && !EMAIL_RE.test(f.email.trim()), t('err_bad_email'));
    if (f.delivery !== 'pickup') check('street', f.street.trim().length < 3, t('err_bad_address'));
    if (errors.length) {
      setFormError(form, errors[0][1]);
      errors[0][0].focus();
      return;
    }
    setFormError(form, '');
    const address = f.delivery === 'pickup' ? `${STORES[Number(f.store)].name} — ${STORES[Number(f.store)].address}` : `${f.city}, ${f.street.trim()}`;
    const btn = $('#placeOrder');
    setBusy(btn, true);
    try {
      const order = await api('/api/orders', {
        method: 'POST',
        body: {
          name: f.name, phone: f.phone, email: f.email, address, comment: f.comment,
          delivery: f.delivery, payment: f.payment, promo: promo ? promo.code : '',
          items: lines.map(l => ({ id: l.id, qty: l.qty }))
        }
      });
      const refs = readLS(LS.orders, []) || [];
      refs.unshift({ id: order.id, number: order.number, createdAt: order.createdAt, total: order.total });
      writeLS(LS.orders, refs.slice(0, 20));
      writeLS(LS.contact, { name: f.name, phone: f.phone, email: f.email, city: f.city, street: f.street });
      setCart([]);
      removeLS(LS.promo);
      location.href = 'order.html?id=' + order.id + '&new=1';
    } catch (err) {
      setFormError(form, err.message);
      if (err.code === 'out_of_stock' || err.code === 'bad_items') {
        const fresh = await api('/api/products').catch(() => null);
        if (fresh) PRODUCTS.splice(0, PRODUCTS.length, ...fresh);
      }
      setBusy(btn, false);
    }
  });
}

// === ЗАКАЗ: СТАТУС И ОТСЛЕЖИВАНИЕ ===
async function pageOrder() {
  const id = params().get('id');
  if (!id) return renderTrack();
  try {
    const order = await api('/api/orders/' + encodeURIComponent(id));
    renderOrder(order, params().get('new') === '1');
  } catch (e) { renderTrack(e.message); }
}
function orderTotals(o) {
  return `<div class="summary-row"><span>${t('subtotal')}</span><b>${money(o.subtotal ?? o.total)}</b></div>
    ${o.discount ? `<div class="summary-row discount"><span><i class="fa-solid fa-tag"></i> ${t('promo')} ${esc(o.promo)}</span><b>−${money(o.discount)}</b></div>` : ''}
    <div class="summary-row"><span>${t('delivery')}</span><b>${o.deliveryCost ? money(o.deliveryCost) : t('free')}</b></div>
    <div class="summary-total"><span>${t('total')}</span><b>${money(o.total)}</b></div>`;
}
const statusBadge = s => `<span class="status status-${esc(s)}"><i class="fa-solid ${STATUS_ICON[s] || 'fa-circle'}"></i> ${t('st_' + s)}</span>`;
function renderOrder(o, isNew) {
  document.title = t('order') + ' #' + o.number + ' — GadgetStore';
  const steps = ['new', 'confirmed', 'shipped', 'delivered'];
  const idx = steps.indexOf(o.status);
  app().innerHTML = `<section class="section section-tight"><div class="container">
    ${isNew ? `<ol class="steps"><li class="done"><span>1</span>${t('cart')}</li><li class="done"><span>2</span>${t('step_details')}</li><li class="done current"><span>3</span>${t('step_done')}</li></ol>
      <div class="success-banner card"><div class="success-icon"><i class="fa-solid fa-check"></i></div>
      <div><h1>${t('order_thanks')}</h1><p>${t('order_thanks_sub', { number: '<b>#' + esc(o.number) + '</b>' })}</p></div></div>`
      : crumbs([[t('track_order'), 'order.html'], ['#' + esc(o.number)]])}
    <div class="order-layout">
      <div class="card order-card">
        <div class="order-head"><div><span class="muted">${t('order')}</span><h2>#${esc(o.number)}</h2><span class="muted">${fmtDateTime(o.createdAt)}</span></div>${statusBadge(o.status)}</div>
        ${o.status === 'cancelled' ? `<div class="alert alert-error"><i class="fa-solid fa-ban"></i> ${t('order_cancelled_note')}</div>`
          : `<ol class="timeline">${steps.map((s, i) => `<li class="${i <= idx ? 'done' : ''} ${i === idx ? 'current' : ''}"><span class="dot"><i class="fa-solid ${STATUS_ICON[s]}"></i></span><span>${t('st_' + s)}</span></li>`).join('')}</ol>`}
        <h3>${t('items')}</h3>
        <ul class="order-items">${o.items.map(i => {
          const p = byId(i.id);
          return `<li><img src="${esc(i.image || (p && p.image) || 'placeholder.svg')}" alt=""><a href="product.html?id=${encodeURIComponent(i.id)}">${esc(i.title)}</a><span class="muted">${i.qty} × ${money(i.price)}</span><b>${money(i.qty * i.price)}</b></li>`;
        }).join('')}</ul>
      </div>
      <aside class="card order-side">
        <h3>${t('order_details')}</h3>
        <dl class="details">
          <dt>${t('recipient')}</dt><dd>${esc(o.name)}<br><span class="muted">${esc(o.phone)}${o.email ? '<br>' + esc(o.email) : ''}</span></dd>
          <dt>${t('delivery')}</dt><dd>${o.delivery ? t('dl_' + o.delivery) + '<br>' : ''}<span class="muted">${esc(o.address)}</span></dd>
          ${o.payment ? `<dt>${t('payment')}</dt><dd>${t('pay_' + o.payment)}</dd>` : ''}
          ${o.comment ? `<dt>${t('comment')}</dt><dd>${esc(o.comment)}</dd>` : ''}
        </dl>
        ${orderTotals(o)}
        <div class="stack">
          <a href="products.html" class="btn btn-primary full">${t('continue_shopping')}</a>
          <button type="button" class="btn btn-ghost full" onclick="window.print()"><i class="fa-solid fa-print"></i> ${t('print')}</button>
          <button type="button" class="btn btn-ghost full" data-copy="${esc(location.origin + '/order.html?id=' + o.id)}"><i class="fa-regular fa-copy"></i> ${t('copy_link')}</button>
        </div>
      </aside>
    </div>
  </div></section>`;
}
function renderTrack(error) {
  const refs = readLS(LS.orders, []) || [];
  app().innerHTML = `<section class="section section-tight"><div class="container narrow">
    ${crumbs([[t('track_order')]])}
    <div class="card form-card track-card">
      <div class="track-icon"><i class="fa-solid fa-box"></i></div>
      <h1>${t('track_order')}</h1>
      <p class="muted">${t('track_sub')}</p>
      <form id="trackForm" class="form-grid" novalidate>
        <label class="field"><span>${t('order_number')}</span><input class="input" name="number" required maxlength="9" placeholder="A1B2C3D4" autocomplete="off"></label>
        <label class="field"><span>${t('f_phone')}</span><input class="input" name="phone" type="tel" required placeholder="+7 700 123 45 67" value="${esc((readLS(LS.contact, {}) || {}).phone || '')}"></label>
        <p class="form-error span-2" role="alert" ${error ? '' : 'hidden'}>${esc(error || '')}</p>
        <button type="submit" class="btn btn-primary btn-lg span-2">${t('find_order')}</button>
      </form>
    </div>
    ${refs.length ? `<div class="card"><h3>${t('recent_orders')}</h3><ul class="order-refs">${refs.map(r => `<li><a href="order.html?id=${esc(r.id)}"><b>#${esc(r.number)}</b><span class="muted">${fmtDateTime(r.createdAt)}</span><b>${money(r.total)}</b><i class="fa-solid fa-chevron-right"></i></a></li>`).join('')}</ul></div>` : ''}
  </div></section>`;
  $('#trackForm').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target;
    const btn = $('button[type=submit]', form);
    setBusy(btn, true);
    try {
      const o = await api(`/api/orders/track?number=${encodeURIComponent(form.number.value.trim())}&phone=${encodeURIComponent(form.phone.value)}`);
      location.href = 'order.html?id=' + o.id;
    } catch (err) { setFormError(form, err.message); setBusy(btn, false); }
  });
}

// === ЛИЧНЫЙ КАБИНЕТ ===
function pageAccount() {
  if (ME) return renderProfile(location.hash.slice(1) || 'orders');
  renderAuth(location.hash === '#register' ? 'register' : 'login');
}
function renderAuth(mode) {
  app().innerHTML = `<section class="section"><div class="container auth-wrap">
    <div class="auth-card card">
      <span class="logo-mark big"><i class="fa-solid fa-bolt"></i></span>
      <h1>${t(mode === 'login' ? 'login_title' : 'register_title')}</h1>
      <p class="muted">${t(mode === 'login' ? 'login_sub' : 'register_sub')}</p>
      <div class="segmented" role="tablist">
        <button type="button" data-mode="login" class="${mode === 'login' ? 'active' : ''}">${t('login')}</button>
        <button type="button" data-mode="register" class="${mode === 'register' ? 'active' : ''}">${t('register')}</button>
      </div>
      <form id="authForm" class="form-stack" novalidate>
        ${mode === 'register' ? `<label class="field"><span>${t('f_name')}</span><input class="input" name="name" required minlength="2" maxlength="60" autocomplete="name"></label>` : ''}
        <label class="field"><span>E-mail</span><input class="input" name="email" type="email" required autocomplete="email" placeholder="name@mail.kz"></label>
        <label class="field"><span>${t('f_password')}</span>
          <span class="password-wrap"><input class="input" name="password" type="password" required minlength="6" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}">
          <button type="button" class="pw-toggle" aria-label="${t('show_password')}"><i class="fa-regular fa-eye"></i></button></span>
          ${mode === 'register' ? `<small>${t('password_hint')}</small>` : ''}</label>
        <p class="form-error" role="alert" hidden></p>
        <button type="submit" class="btn btn-primary btn-lg full">${t(mode === 'login' ? 'login' : 'create_account')}</button>
      </form>
      <ul class="auth-perks">
        <li><i class="fa-solid fa-check"></i> ${t('perk_orders')}</li>
        <li><i class="fa-solid fa-check"></i> ${t('perk_fast_checkout')}</li>
        <li><i class="fa-solid fa-check"></i> ${t('perk_reviews')}</li>
      </ul>
    </div>
  </div></section>`;
  $$('[data-mode]').forEach(b => b.addEventListener('click', () => { history.replaceState(null, '', location.pathname + location.search + (b.dataset.mode === 'register' ? '#register' : '')); renderAuth(b.dataset.mode); }));
  $('.pw-toggle').addEventListener('click', e => {
    const input = $('[name=password]');
    input.type = input.type === 'password' ? 'text' : 'password';
    e.currentTarget.querySelector('i').className = 'fa-regular ' + (input.type === 'password' ? 'fa-eye' : 'fa-eye-slash');
  });
  $('#authForm').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target;
    const f = Object.fromEntries(new FormData(form));
    if (mode === 'register' && f.name.trim().length < 2) return setFormError(form, t('err_bad_name'));
    if (!EMAIL_RE.test(f.email.trim())) return setFormError(form, t('err_bad_email'));
    if (f.password.length < 6) return setFormError(form, t('err_bad_password'));
    const btn = $('button[type=submit]', form);
    setBusy(btn, true);
    try {
      ME = await api('/api/auth/' + mode, { method: 'POST', body: f });
      toast(t(mode === 'login' ? 'toast_welcome' : 'toast_registered', { name: ME.name }), 'success');
      const next = params().get('next');
      if (next && /^[\w.-]+\.html/.test(next)) { location.href = next; return; }
      updateAccountLink();
      renderProfile('orders');
    } catch (err) { setFormError(form, err.message); setBusy(btn, false); }
  });
}
async function renderProfile(tab) {
  if (!['orders', 'profile'].includes(tab)) tab = 'orders';
  history.replaceState(null, '', 'account.html#' + tab);
  app().innerHTML = `<section class="section section-tight"><div class="container">
    ${crumbs([[t('account')]])}
    <div class="account-layout">
      <aside class="card account-side">
        <div class="account-user"><span class="avatar big">${esc(ME.name.charAt(0).toUpperCase())}</span><div><b>${esc(ME.name)}</b><span class="muted">${esc(ME.email)}</span></div></div>
        <nav class="account-nav">
          <button type="button" data-tab="orders" class="${tab === 'orders' ? 'active' : ''}"><i class="fa-solid fa-box"></i> ${t('my_orders')}</button>
          <button type="button" data-tab="profile" class="${tab === 'profile' ? 'active' : ''}"><i class="fa-solid fa-user-pen"></i> ${t('profile')}</button>
          <a href="products.html?fav=1"><i class="fa-solid fa-heart"></i> ${t('favorites')} <small>${getFavs().length}</small></a>
          <a href="cart.html"><i class="fa-solid fa-bag-shopping"></i> ${t('cart')}</a>
          <button type="button" id="logoutBtn" class="danger"><i class="fa-solid fa-arrow-right-from-bracket"></i> ${t('logout')}</button>
        </nav>
        <p class="tiny muted">${t('member_since')} ${fmtDate(ME.createdAt)}</p>
      </aside>
      <div class="account-main" id="accountMain"><div class="spinner"></div></div>
    </div>
  </div></section>`;
  $$('.account-nav [data-tab]').forEach(b => b.addEventListener('click', () => renderProfile(b.dataset.tab)));
  $('#logoutBtn').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => null);
    ME = null;
    toast(t('toast_logged_out'), 'info');
    setTimeout(() => { location.href = 'account.html'; }, 400);
  });
  const main = $('#accountMain');
  if (tab === 'profile') {
    main.innerHTML = `<div class="card form-card"><h2>${t('profile')}</h2>
      <form id="profileForm" class="form-grid" novalidate>
        <label class="field"><span>${t('f_name')}</span><input class="input" name="name" required maxlength="60" value="${esc(ME.name)}"></label>
        <label class="field"><span>E-mail</span><input class="input" value="${esc(ME.email)}" disabled></label>
        <label class="field"><span>${t('f_phone')}</span><input class="input" name="phone" type="tel" maxlength="25" placeholder="+7 700 123 45 67" value="${esc(ME.phone)}"></label>
        <label class="field"><span>${t('f_address')}</span><input class="input" name="address" maxlength="500" placeholder="${t('f_address_ph')}" value="${esc(ME.address)}"></label>
        <p class="form-error span-2" role="alert" hidden></p>
        <div class="span-2"><button type="submit" class="btn btn-primary">${t('save')}</button></div>
      </form><p class="tiny muted">${t('profile_hint')}</p></div>`;
    $('#profileForm').addEventListener('submit', async e => {
      e.preventDefault();
      const form = e.target;
      const btn = $('button[type=submit]', form);
      setBusy(btn, true);
      try {
        ME = await api('/api/auth/me', { method: 'PATCH', body: Object.fromEntries(new FormData(form)) });
        toast(t('toast_saved'), 'success');
        setFormError(form, '');
        updateAccountLink();
        $('.account-user b').textContent = ME.name;
      } catch (err) { setFormError(form, err.message); }
      finally { setBusy(btn, false); }
    });
    return;
  }
  try {
    const orders = await api('/api/orders/my');
    main.innerHTML = `<h2 class="account-title">${t('my_orders')}</h2>` + (orders.length ? `<div class="orders-list">${orders.map(o => `<a class="card order-row" href="order.html?id=${esc(o.id)}">
        <div><b>#${esc(o.number)}</b><span class="muted">${fmtDateTime(o.createdAt)}</span></div>
        <div class="order-thumbs">${o.items.slice(0, 4).map(i => `<img src="${esc(i.image || (byId(i.id) || {}).image || 'placeholder.svg')}" alt="" title="${esc(i.title)}">`).join('')}${o.items.length > 4 ? `<span>+${o.items.length - 4}</span>` : ''}</div>
        ${statusBadge(o.status)}<b class="order-sum">${money(o.total)}</b><i class="fa-solid fa-chevron-right muted"></i></a>`).join('')}</div>`
      : emptyState('fa-box-open', t('no_orders'), t('no_orders_sub'), 'products.html', t('hero_cta_catalog')));
  } catch (e) { main.innerHTML = `<p class="form-error">${esc(e.message)}</p>`; }
}

// === АДМИН-ПАНЕЛЬ ===
async function pageAdmin() {
  const me = await api('/api/admin/me').catch(() => ({ admin: false }));
  if (!me.admin) return renderAdminLogin();
  renderAdmin(location.hash.slice(1) || 'dashboard');
}
function renderAdminLogin() {
  app().innerHTML = `<section class="section"><div class="container auth-wrap">
    <div class="auth-card card">
      <span class="logo-mark big dark"><i class="fa-solid fa-shield-halved"></i></span>
      <h1>${t('admin_panel')}</h1><p class="muted">${t('admin_login_sub')}</p>
      <form id="adminLogin" class="form-stack" novalidate>
        <label class="field"><span>${t('f_password')}</span><input class="input" type="password" name="password" required autocomplete="current-password"></label>
        <p class="form-error" role="alert" hidden></p>
        <button type="submit" class="btn btn-primary btn-lg full">${t('login')}</button>
      </form>
    </div>
  </div></section>`;
  $('#adminLogin').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('button[type=submit]', e.target);
    setBusy(btn, true);
    try {
      await api('/api/admin/login', { method: 'POST', body: { password: e.target.password.value } });
      renderAdmin('dashboard');
    } catch (err) { setFormError(e.target, err.message); setBusy(btn, false); }
  });
}
async function renderAdmin(tab) {
  const tabs = [['dashboard', 'fa-chart-line', 'adm_dashboard'], ['orders', 'fa-box', 'adm_orders'], ['products', 'fa-tags', 'adm_products'], ['messages', 'fa-envelope', 'adm_messages'], ['ai', 'fa-robot', 'adm_ai']];
  if (!tabs.some(x => x[0] === tab)) tab = 'dashboard';
  history.replaceState(null, '', 'admin.html#' + tab);
  app().innerHTML = `<section class="section section-tight"><div class="container wide">
    <div class="admin-layout">
      <aside class="card admin-side">
        <div class="account-user"><span class="logo-mark dark"><i class="fa-solid fa-shield-halved"></i></span><div><b>${t('admin_panel')}</b><span class="muted">GadgetStore</span></div></div>
        <nav class="account-nav">${tabs.map(([k, i, l]) => `<button type="button" data-tab="${k}" class="${k === tab ? 'active' : ''}"><i class="fa-solid ${i}"></i> ${t(l)}</button>`).join('')}
          <a href="index.html"><i class="fa-solid fa-store"></i> ${t('adm_to_store')}</a>
          <button type="button" id="adminLogout" class="danger"><i class="fa-solid fa-arrow-right-from-bracket"></i> ${t('logout')}</button>
        </nav>
      </aside>
      <div class="admin-main" id="adminMain"><div class="spinner"></div></div>
    </div>
  </div></section>`;
  $$('.admin-side [data-tab]').forEach(b => b.addEventListener('click', () => renderAdmin(b.dataset.tab)));
  $('#adminLogout').addEventListener('click', async () => {
    await api('/api/admin/logout', { method: 'POST' }).catch(() => null);
    renderAdminLogin();
  });
  const main = $('#adminMain');
  try {
    if (tab === 'dashboard') await adminDashboard(main);
    if (tab === 'orders') await adminOrders(main);
    if (tab === 'products') adminProducts(main);
    if (tab === 'messages') await adminMessages(main);
    if (tab === 'ai') adminAi(main);
  } catch (e) {
    if (e.status === 401) return renderAdminLogin();
    main.innerHTML = `<p class="form-error">${esc(e.message)}</p>`;
  }
}
async function adminDashboard(main) {
  const s = await api('/api/admin/stats');
  const maxRev = Math.max(1, ...s.days.map(d => d.revenue));
  const kpi = [['fa-sack-dollar', 'adm_revenue', money(s.revenue)], ['fa-receipt', 'adm_orders_count', s.orders], ['fa-calculator', 'adm_avg', money(s.avgCheck)],
    ['fa-users', 'adm_customers', s.customers], ['fa-envelope-open-text', 'adm_subscribers', s.subscribers], ['fa-comment-dots', 'adm_messages', s.messages]];
  main.innerHTML = `<h1 class="account-title">${t('adm_dashboard')}</h1>
    <div class="kpi-grid">${kpi.map(([i, l, v]) => `<div class="card kpi"><span class="kpi-icon"><i class="fa-solid ${i}"></i></span><span class="muted">${t(l)}</span><b>${v}</b></div>`).join('')}</div>
    <div class="admin-grid">
      <div class="card"><h3>${t('adm_revenue_7d')}</h3>
        <div class="bar-chart">${s.days.map(d => `<div class="bar-col" title="${money(d.revenue)} · ${pl(d.orders, 'n_orders')}">
          <span class="bar-value">${d.revenue ? Math.round(d.revenue / 1000) + 'k' : ''}</span>
          <div class="bar" style="height:${Math.max(2, Math.round(d.revenue / maxRev * 100))}%"></div>
          <span class="bar-label">${new Date(d.day + 'T00:00').toLocaleDateString(LOCALE[LANG], { day: 'numeric', month: 'short' })}</span></div>`).join('')}</div>
      </div>
      <div class="card"><h3>${t('adm_by_status')}</h3>
        <ul class="status-list">${Object.entries(s.byStatus).map(([k, v]) => `<li>${statusBadge(k)}<b>${v}</b></li>`).join('')}</ul>
      </div>
      <div class="card"><h3>${t('adm_top')}</h3>
        ${s.topProducts.length ? `<table class="table"><thead><tr><th>${t('adm_product')}</th><th>${t('qty')}</th><th>${t('adm_revenue')}</th></tr></thead><tbody>
          ${s.topProducts.map(p => `<tr><td>${esc(p.title)}</td><td>${p.qty}</td><td>${money(p.revenue)}</td></tr>`).join('')}</tbody></table>` : `<p class="muted">${t('adm_no_data')}</p>`}
      </div>
      <div class="card"><h3>${t('adm_low_stock')}</h3>
        ${s.lowStock.length ? `<ul class="low-list">${s.lowStock.map(p => `<li><span>${esc(p.title)}</span><span class="stock stock-${p.stock ? 'low' : 'out'}">${p.stock} ${t('pcs')}</span></li>`).join('')}</ul>` : `<p class="muted">${t('adm_stock_ok')}</p>`}
      </div>
    </div>`;
}
async function adminOrders(main) {
  const orders = await api('/api/admin/orders');
  const statuses = ['new', 'confirmed', 'shipped', 'delivered', 'cancelled'];
  main.innerHTML = `<div class="admin-toolbar"><h1 class="account-title">${t('adm_orders')} <small class="muted">${orders.length}</small></h1>
    <div class="toolbar-controls"><div class="input-icon"><i class="fa-solid fa-magnifying-glass"></i><input class="input" id="ordSearch" type="search" placeholder="${t('adm_search_orders')}"></div>
    <select class="select" id="ordStatus"><option value="">${t('adm_all_statuses')}</option>${statuses.map(s => `<option value="${s}">${t('st_' + s)}</option>`).join('')}</select></div></div>
    <div class="card table-wrap"><table class="table admin-table"><thead><tr><th>${t('order')}</th><th>${t('recipient')}</th><th>${t('items')}</th><th>${t('delivery')}</th><th>${t('total')}</th><th>${t('adm_status')}</th></tr></thead>
    <tbody id="ordBody"></tbody></table></div>`;
  const body = $('#ordBody');
  const draw = () => {
    const q = $('#ordSearch').value.trim().toLowerCase();
    const st = $('#ordStatus').value;
    const list = orders.filter(o => (!st || o.status === st) && (!q || [o.number, o.name, o.phone, o.address].join(' ').toLowerCase().includes(q)));
    body.innerHTML = list.length ? list.map(o => `<tr>
      <td><a href="order.html?id=${esc(o.id)}" target="_blank" rel="noopener"><b>#${esc(o.number)}</b></a><br><small class="muted">${fmtDateTime(o.createdAt)}</small></td>
      <td>${esc(o.name)}<br><small class="muted">${esc(o.phone)}</small></td>
      <td><details><summary>${pl(o.items.reduce((s, i) => s + i.qty, 0), 'n_items')}</summary><ul class="mini-list">${o.items.map(i => `<li>${esc(i.title)} × ${i.qty}</li>`).join('')}</ul></details></td>
      <td>${o.delivery ? t('dl_' + o.delivery) : '—'}<br><small class="muted">${esc(o.address)}</small>${o.payment ? `<br><small>${t('pay_' + o.payment)}</small>` : ''}</td>
      <td><b>${money(o.total)}</b>${o.promo ? `<br><small class="muted">${esc(o.promo)}</small>` : ''}</td>
      <td><select class="select select-sm status-select status-${o.status}" data-order="${esc(o.id)}" ${o.status === 'cancelled' ? 'disabled' : ''}>
        ${statuses.map(s => `<option value="${s}" ${s === o.status ? 'selected' : ''}>${t('st_' + s)}</option>`).join('')}</select></td>
    </tr>`).join('') : `<tr><td colspan="6" class="center muted">${t('adm_no_data')}</td></tr>`;
  };
  $('#ordSearch').addEventListener('input', debounce(draw, 200));
  $('#ordStatus').addEventListener('change', draw);
  body.addEventListener('change', async e => {
    const sel = e.target.closest('[data-order]');
    if (!sel) return;
    const order = orders.find(o => o.id === sel.dataset.order);
    const status = sel.value;
    if (status === 'cancelled' && !(await confirmDialog(t('adm_confirm_cancel'), t('st_cancelled')))) { sel.value = order.status; return; }
    try {
      const updated = await api('/api/admin/orders/' + order.id, { method: 'PATCH', body: { status } });
      Object.assign(order, updated);
      toast(t('adm_status_saved', { number: order.number }), 'success');
      if (status === 'cancelled') {
        const fresh = await api('/api/products').catch(() => null);
        if (fresh) PRODUCTS.splice(0, PRODUCTS.length, ...fresh);
      }
    } catch (err) { toast(err.message, 'error'); }
    draw();
  });
  draw();
}
function adminProducts(main) {
  main.innerHTML = `<div class="admin-toolbar"><h1 class="account-title">${t('adm_products')} <small class="muted">${PRODUCTS.length}</small></h1>
    <div class="toolbar-controls"><div class="input-icon"><i class="fa-solid fa-magnifying-glass"></i><input class="input" id="prSearch" type="search" placeholder="${t('search_short')}"></div></div></div>
    <div class="card table-wrap"><table class="table admin-table"><thead><tr><th>${t('adm_product')}</th><th>${t('category')}</th><th>${t('price')}, ₸</th><th>${t('adm_stock')}</th><th></th></tr></thead><tbody id="prBody"></tbody></table></div>`;
  const draw = () => {
    const q = $('#prSearch').value.trim().toLowerCase();
    $('#prBody').innerHTML = PRODUCTS.filter(p => !q || p.title.toLowerCase().includes(q)).map(p => `<tr data-id="${esc(p.id)}">
      <td><div class="cell-product"><img src="${esc(p.image)}" alt=""><a href="${productUrl(p)}" target="_blank" rel="noopener">${esc(p.title)}</a></div></td>
      <td>${catLabel(p.category)}</td>
      <td><input class="input input-sm" type="number" min="1" step="1" name="price" value="${p.price}" aria-label="${t('price')}"></td>
      <td><input class="input input-sm ${p.stock <= 5 ? 'warn' : ''}" type="number" min="0" step="1" name="stock" value="${p.stock}" aria-label="${t('adm_stock')}"></td>
      <td><button type="button" class="btn btn-primary btn-sm" data-save>${t('save')}</button></td></tr>`).join('');
  };
  $('#prSearch').addEventListener('input', debounce(draw, 200));
  $('#prBody').addEventListener('click', async e => {
    const btn = e.target.closest('[data-save]');
    if (!btn) return;
    const row = btn.closest('tr');
    const body = { price: Number($('[name=price]', row).value), stock: Number($('[name=stock]', row).value) };
    setBusy(btn, true);
    try {
      const updated = await api('/api/admin/products/' + row.dataset.id, { method: 'PATCH', body });
      Object.assign(byId(row.dataset.id), updated);
      toast(t('toast_saved'), 'success');
      $('[name=stock]', row).classList.toggle('warn', updated.stock <= 5);
    } catch (err) { toast(err.message, 'error'); }
    finally { setBusy(btn, false); }
  });
  draw();
}
async function adminMessages(main) {
  const { messages, subscribers } = await api('/api/admin/messages');
  main.innerHTML = `<h1 class="account-title">${t('adm_messages')}</h1>
    <div class="admin-grid">
      <div class="card span-2"><h3>${t('adm_contact_msgs')} <small class="muted">${messages.length}</small></h3>
        ${messages.length ? `<div class="messages">${messages.map(m => `<article class="message"><div class="review-head"><span class="avatar">${esc(m.name.charAt(0).toUpperCase())}</span><div><b>${esc(m.name)}</b><a class="muted" href="mailto:${esc(m.email)}">${esc(m.email)}</a></div><small class="muted">${fmtDateTime(m.createdAt)}</small></div><p>${esc(m.text)}</p></article>`).join('')}</div>` : `<p class="muted">${t('adm_no_data')}</p>`}
      </div>
      <div class="card span-2"><h3>${t('adm_subscribers')} <small class="muted">${subscribers.length}</small></h3>
        ${subscribers.length ? `<ul class="low-list">${subscribers.map(s => `<li><span>${esc(s.email)}</span><small class="muted">${fmtDate(s.createdAt)}</small></li>`).join('')}</ul>` : `<p class="muted">${t('adm_no_data')}</p>`}
      </div>
    </div>`;
}

// AI-отчёт (лаба 13)
let aiState = { sprint: 'sprint2', lang: LANG === 'kk' ? 'kk' : 'ru', refresh: false, result: null };
// Мини-Markdown: текст модели сначала экранируется, потом размечается
function markdown(src) {
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const out = [];
  let list = '';
  let rows = [];
  const closeList = () => { if (list) { out.push(`</${list}>`); list = ''; } };
  const closeTable = () => {
    if (!rows.length) return;
    out.push(`<div class="md-table"><table class="table">${rows.map((r, i) => `<tr>${r.map(c => (i ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`)).join('')}</tr>`).join('')}</table></div>`);
    rows = [];
  };
  for (const raw of src.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('|')) {
      closeList();
      const cells = line.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      if (!cells.every(c => /^:?-+:?$/.test(c))) rows.push(cells);
      continue;
    }
    closeTable();
    const item = line.match(/^([-*]|\d+\.)\s+(.*)$/);
    if (item) {
      const tag = /\d/.test(item[1]) ? 'ol' : 'ul';
      if (list !== tag) { closeList(); out.push(`<${tag}>`); list = tag; }
      out.push(`<li>${inline(item[2])}</li>`);
      continue;
    }
    closeList();
    const head = line.match(/^#{1,6}\s+(.*)$/);
    if (head) out.push(`<h4>${inline(head[1])}</h4>`);
    else if (line && !/^```|^---+$/.test(line)) out.push(`<p>${inline(line)}</p>`);
  }
  closeList();
  closeTable();
  return out.join('');
}
function aiResultHtml(r) {
  if (!r) return '';
  return `${r.githubUnavailable ? `<div class="alert alert-warn"><i class="fa-solid fa-wifi"></i> ${t('ai_cached_warn')}</div>` : ''}
    <p class="muted tiny">${t('ai_data_date')}: ${r.fetchedAt ? fmtDateTime(r.fetchedAt) : '—'}${r.meta ? ` · ${esc(r.meta.model)} · ${r.meta.seconds} ${t('ai_seconds')}` : ''}</p>
    <div class="admin-grid">
      <article class="card report"><h3><i class="fa-solid fa-robot"></i> ${t('ai_draft')}</h3>
        ${r.ai ? `<div class="alert alert-warn"><i class="fa-solid fa-triangle-exclamation"></i> ${t('ai_warning')}</div>${markdown(r.ai)}` : `<div class="alert alert-error"><i class="fa-solid fa-plug-circle-xmark"></i> ${t('ai_no_ollama')}</div>`}
      </article>
      <article class="card report"><h3><i class="fa-solid fa-code"></i> ${t('ai_template')}</h3>
        <div class="alert alert-ok"><i class="fa-solid fa-circle-check"></i> ${t('ai_template_note')}</div>${markdown(r.template)}
      </article>
    </div>`;
}
function adminAi(main) {
  const option = (value, label, current) => `<option value="${value}" ${value === current ? 'selected' : ''}>${label}</option>`;
  main.innerHTML = `<h1 class="account-title">${t('adm_ai')}</h1>
    <form class="card ai-form" id="aiForm">
      <p class="muted">${t('ai_intro')}</p>
      <div class="toolbar-controls">
        <label class="field"><span>${t('ai_period')}</span><select class="select" name="sprint">
          ${option('sprint1', 'Sprint 1 (01.10–14.10.2026)', aiState.sprint)}${option('sprint2', 'Sprint 2 (15.10–29.10.2026)', aiState.sprint)}${option('latest', t('ai_latest'), aiState.sprint)}</select></label>
        <label class="field"><span>${t('ai_lang')}</span><select class="select" name="lang">${option('ru', 'Русский', aiState.lang)}${option('kk', 'Қазақша', aiState.lang)}</select></label>
      </div>
      <label class="check"><input type="checkbox" name="refresh" ${aiState.refresh ? 'checked' : ''}><span>${t('ai_refresh')}</span></label>
      <div><button type="submit" class="btn btn-primary"><i class="fa-solid fa-wand-magic-sparkles"></i> ${t('ai_generate')}</button></div>
    </form>
    <div id="aiResult">${aiResultHtml(aiState.result)}</div>`;
  $('#aiForm').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target;
    aiState = { sprint: form.elements.sprint.value, lang: form.elements.lang.value, refresh: form.elements.refresh.checked, result: null };
    const btn = $('button[type=submit]', form);
    const box = $('#aiResult');
    setBusy(btn, true);
    box.innerHTML = `<div class="card center-text"><div class="spinner"></div><p class="muted">${t('ai_wait')}</p></div>`;
    try {
      aiState.result = await api('/api/admin/ai-report', { method: 'POST', body: aiState });
      box.innerHTML = aiResultHtml(aiState.result);
    } catch (err) {
      if (err.status === 401) return renderAdminLogin();
      box.innerHTML = `<p class="form-error">${esc(err.message)}</p>`;
    } finally { setBusy(btn, false); }
  });
}

// === ИНФОРМАЦИЯ ===
function pageInfo() {
  const sections = [['about', 'fa-store'], ['delivery', 'fa-truck-fast'], ['payment', 'fa-credit-card'], ['warranty', 'fa-shield-halved'], ['privacy', 'fa-user-shield'], ['terms', 'fa-file-contract'], ['contacts', 'fa-headset']];
  const title = k => k === 'about' ? t('nav_about') : k === 'delivery' ? t('nav_delivery') : t('info_' + k);
  app().innerHTML = `<section class="section section-tight"><div class="container">
    ${crumbs([[t('info_title')]])}
    <div class="info-layout">
      <nav class="info-nav card">${sections.map(([k, i]) => `<a href="#${k}" data-sec="${k}"><i class="fa-solid ${i}"></i> ${title(k)}</a>`).join('')}</nav>
      <div class="info-content">
        ${sections.slice(0, -1).map(([k, i]) => `<article class="card info-card" id="${k}"><h2><i class="fa-solid ${i}"></i> ${title(k)}</h2>${t('info_' + k + '_html')}</article>`).join('')}
        <article class="card info-card" id="contacts"><h2><i class="fa-solid fa-headset"></i> ${t('info_contacts')}</h2>
          <div class="contacts-grid">
            <div>
              <ul class="contact-list">
                <li><i class="fa-solid fa-phone"></i><div><b>+7 (727) 355-00-00</b><span class="muted">${t('work_hours')}</span></div></li>
                <li><i class="fa-solid fa-envelope"></i><div><b>support@gadgetstore.kz</b><span class="muted">${t('reply_24h')}</span></div></li>
                ${STORES.map(s => `<li><i class="fa-solid fa-location-dot"></i><div><b>${esc(s.name)}</b><span class="muted">${esc(s.address)} · ${t('store_hours')}</span></div></li>`).join('')}
              </ul>
            </div>
            <form id="contactForm" class="form-stack" novalidate>
              <h3>${t('write_us')}</h3>
              <label class="field"><span>${t('f_name')}</span><input class="input" name="name" required maxlength="100" value="${esc(ME ? ME.name : '')}"></label>
              <label class="field"><span>E-mail</span><input class="input" name="email" type="email" required value="${esc(ME ? ME.email : '')}"></label>
              <label class="field"><span>${t('message')}</span><textarea class="input" name="text" rows="4" required maxlength="2000"></textarea></label>
              <p class="form-error" role="alert" hidden></p>
              <button type="submit" class="btn btn-primary">${t('send')}</button>
            </form>
          </div>
        </article>
      </div>
    </div>
  </div></section>`;
  const links = $$('.info-nav a');
  const io = new IntersectionObserver(entries => entries.forEach(en => {
    if (en.isIntersecting) links.forEach(a => a.classList.toggle('active', a.dataset.sec === en.target.id));
  }), { rootMargin: '-30% 0px -60% 0px' });
  $$('.info-card').forEach(s => io.observe(s));
  if (location.hash) setTimeout(() => document.getElementById(location.hash.slice(1))?.scrollIntoView(), 50);
  $('#contactForm').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target;
    const f = Object.fromEntries(new FormData(form));
    if (!f.name.trim()) return setFormError(form, t('err_bad_name'));
    if (!EMAIL_RE.test(f.email.trim())) return setFormError(form, t('err_bad_email'));
    if (f.text.trim().length < 5) return setFormError(form, t('err_bad_message'));
    const btn = $('button[type=submit]', form);
    setBusy(btn, true);
    try {
      await api('/api/contact', { method: 'POST', body: f });
      setFormError(form, '');
      form.text.value = '';
      toast(t('toast_message_sent'), 'success');
    } catch (err) { setFormError(form, err.message); }
    finally { setBusy(btn, false); }
  });
}

function page404() {
  app().innerHTML = `<section class="section"><div class="container">
    <div class="empty-state big-404"><div class="code-404">404</div><h1>${t('nf_title')}</h1><p>${t('nf_sub')}</p>
    <div class="hero-actions center"><a href="index.html" class="btn btn-primary">${t('nav_home')}</a><a href="products.html" class="btn btn-ghost">${t('nav_catalog')}</a></div></div>
  </div></section>`;
}

// === ЗАПУСК ===
const PAGES = {
  index: pageHome, catalog: pageCatalog, product: pageProduct, cart: pageCart, checkout: pageCheckout,
  order: pageOrder, account: pageAccount, admin: pageAdmin, info: pageInfo, notfound: page404
};
document.addEventListener('DOMContentLoaded', async () => {
  document.documentElement.lang = LANG;
  renderHeader();
  renderFooter();
  initHeader();
  initGlobalHandlers();
  updateBadges();
  try {
    const [products, me] = await Promise.all([api('/api/products'), api('/api/auth/me').catch(() => null)]);
    PRODUCTS.push(...products);
    ME = me;
  } catch {
    app().innerHTML = `<section class="section"><div class="container">${emptyState('fa-plug-circle-xmark', t('server_down'), t('server_down_sub'))}
      <div class="center"><button type="button" class="btn btn-primary" onclick="location.reload()">${t('retry')}</button></div></div></section>`;
    return;
  }
  setCart(getCart().filter(i => byId(i.id)));
  updateAccountLink();
  const page = document.body.dataset.page;
  try {
    await (PAGES[page] || page404)();
  } catch (e) {
    console.error(e);
    toast(t('err_generic'), 'error');
  }
  initReveal();
});
