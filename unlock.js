/* Public GitHub Pages shell. The build supplies only an encrypted catalog and images. */
(() => {
  'use strict';
  const BASE = new URL('./', document.baseURI);
  const COOKIE = 's13_journal_remember';
  const TTL = 30 * 24 * 60 * 60;
  const ITERATIONS = 600000;
  const MIME = {jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif'};
  const fail = code => { throw new Error(code); };
  const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  function bytes(b64) {
    if (typeof b64 !== 'string' || b64.length === 0 || b64.length % 4 !== 0) fail('format');
    const raw = atob(b64), out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  let source;
  async function fetchEnvelope() {
    if (source) return source;
    const response = await fetch(new URL('payload.json', BASE), {cache: 'no-store', credentials: 'omit', redirect: 'error'});
    if (!response.ok) fail('network');
    const p = await response.json();
    if (!isRecord(p) || p.format !== 1 || p.kdf !== 'PBKDF2-SHA256' || p.iterations !== ITERATIONS) fail('format');
    const salt = bytes(p.salt), iv = bytes(p.iv), data = bytes(p.ciphertext);
    if (salt.length !== 16 || iv.length !== 12 || data.length <= 16) fail('format');
    source = {salt, iv, data, saltId: p.salt};
    return source;
  }

  async function makeKey(pin, salt) {
    const raw = new TextEncoder().encode(pin);
    let material;
    try { material = await crypto.subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveKey']); }
    finally { raw.fill(0); }
    return crypto.subtle.deriveKey({name:'PBKDF2', hash:'SHA-256', salt, iterations:ITERATIONS}, material,
      {name:'AES-GCM', length:256}, false, ['decrypt']);
  }

  function safePicture(modelId, path) {
    if (typeof path !== 'string' || !path.startsWith(`models/${modelId}/`)) return false;
    const parts = path.split('/');
    return parts.every(p => /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(p)) && /\.(?:jpe?g|png|webp|avif)$/i.test(path);
  }

  async function pictures(key, envelope) {
    let decoded;
    try { decoded = new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM', iv:envelope.iv, tagLength:128}, key, envelope.data)); }
    catch (_) { fail('pin'); }
    let data;
    try { data = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(decoded)); }
    finally { decoded.fill(0); }
    if (!isRecord(data) || data.format !== 1 || !isRecord(data.catalog) || !Array.isArray(data.catalog.models) || !isRecord(data.images)) fail('format');
    const required = new Set();
    for (const model of data.catalog.models) {
      if (!isRecord(model) || typeof model.id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/i.test(model.id) || !Array.isArray(model.images)) fail('format');
      for (const image of model.images) {
        if (!isRecord(image) || !safePicture(model.id, image.src) || !own(data.images, image.src)) fail('format');
        required.add(image.src);
      }
    }
    if (required.size !== Object.keys(data.images).length) fail('format');
    const urls = Object.create(null);
    try {
      for (const path of required) {
        const type = MIME[path.split('.').pop().toLowerCase()];
        urls[path] = URL.createObjectURL(new Blob([bytes(data.images[path])], {type}));
      }
    } catch (e) { release(urls); throw e; }
    return {catalog:data.catalog, urls};
  }
  function release(urls) { for (const url of Object.values(urls || {})) URL.revokeObjectURL(url); }

  /* Store a non-exportable decryption key, never the entered text, in browser storage.
     Scope by directory: several project Pages sites can share one origin. */
  function sessionData(operation, record) {
    return new Promise((resolve, reject) => {
      let db, done = false;
      const finish = (error, value) => {
        if (done) return; done = true; clearTimeout(timer);
        if (db) db.close();
        if (error) reject(new Error('storage')); else resolve(value);
      };
      const timer = setTimeout(() => finish(true), 2500);
      let open;
      try { open = indexedDB.open('s13-journal-access', 1); }
      catch (_) { finish(true); return; }
      open.onupgradeneeded = () => {
        if (!open.result.objectStoreNames.contains('sessions')) open.result.createObjectStore('sessions');
      };
      open.onerror = open.onblocked = () => finish(true);
      open.onsuccess = () => {
        db = open.result;
        if (done) { db.close(); return; }
        try {
          const tx = db.transaction('sessions', operation === 'get' ? 'readonly' : 'readwrite');
          const store = tx.objectStore('sessions');
          const r = operation === 'put' ? store.put(record, BASE.pathname) :
            operation === 'get' ? store.get(BASE.pathname) : store.delete(BASE.pathname);
          tx.oncomplete = () => finish(false, r.result);
          tx.onabort = tx.onerror = () => finish(true);
        } catch (_) { finish(true); }
      };
    });
  }
  function remembers() {
    try { return document.cookie.split(';').some(c => c.trim() === COOKIE + '=1'); }
    catch (_) { return false; }
  }
  function cookie(on) {
    try { document.cookie = `${COOKIE}=${on ? '1' : ''}; Path=${BASE.pathname}; Max-Age=${on ? TTL : 0}; SameSite=Strict; Secure`; }
    catch (_) { /* Private browsing may disable cookies. */ }
  }
  async function forget() {
    cookie(false);
    try { await sessionData('delete'); } catch (_) { /* The cookie is independently required for restore. */ }
  }
  async function remember(key, saltId) {
    try {
      await sessionData('put', {key, saltId, expires:Date.now() + TTL * 1000});
      cookie(true);
      if (!remembers()) await forget();
    } catch (_) { await forget(); }
  }
  function start() {
    const get = id => document.getElementById(id);
    const form = get('unlock-form'), password = get('unlock-password'), keep = get('unlock-remember');
    const screen = get('unlock-screen'), status = get('unlock-status'), shell = get('journal-shell');
    const button = get('unlock-submit'), logout = get('journal-logout');
    let busy = false;
    const working = on => { busy = on; button.disabled = on; form.setAttribute('aria-busy', String(on)); };
    const tell = message => { status.hidden = !message; status.textContent = message; };
    function close() {
      shell.hidden = true; screen.hidden = false;
      release(window.SIGNAL13_IMAGE_URLS); delete window.SIGNAL13_IMAGE_URLS; delete window.SIGNAL13_CATALOG;
    }
    async function show(result) {
      window.SIGNAL13_CATALOG = result.catalog;
      window.SIGNAL13_IMAGE_URLS = result.urls;
      password.value = ''; tell(''); screen.hidden = true; shell.hidden = false;
      try {
        await new Promise((resolve, reject) => {
          const app = document.createElement('script'); app.src = new URL('app.js', BASE).href;
          app.onload = resolve; app.onerror = () => { app.remove(); reject(new Error('app')); };
          document.head.appendChild(app);
        });
      } catch (e) { close(); throw e; }
    }
    function explanation(error) {
      if (error.message === 'pin') return 'Неверный пароль. Попробуйте ещё раз.';
      if (error.message === 'app') return 'Не удалось загрузить интерфейс журнала. Попробуйте ещё раз.';
      return 'Не удалось открыть журнал. Проверьте соединение и попробуйте ещё раз.';
    }
    logout.addEventListener('click', async () => {
      logout.disabled = true; close(); working(true);
      await forget(); location.reload();
    });
    if (!globalThis.crypto?.subtle) {
      working(true); tell('Для входа нужен современный браузер и защищённое соединение HTTPS.'); return;
    }
    form.addEventListener('submit', async e => {
      e.preventDefault(); if (busy || !password.value) return;
      working(true); tell('Открываем журнал…');
      try {
        const payload = await fetchEnvelope(), key = await makeKey(password.value, payload.salt);
        const result = await pictures(key, payload);
        if (keep.checked) await remember(key, payload.saltId); else if (remembers()) await forget();
        await show(result);
      } catch (err) { tell(explanation(err)); password.focus(); password.select(); }
      finally { working(false); }
    });
    async function restore() {
      working(true); tell('Проверяем сохранённый вход…');
      try {
        const record = await sessionData('get');
        if (!record || !Number.isFinite(record.expires) || record.expires <= Date.now() ||
            record.key?.extractable !== false || record.key.algorithm?.name !== 'AES-GCM') fail('expired');
        const payload = await fetchEnvelope();
        if (record.saltId !== payload.saltId) fail('expired');
        await show(await pictures(record.key, payload));
      } catch (err) {
        if (['pin', 'expired', 'storage'].includes(err.message)) {
          await forget(); tell('Введите пароль для входа в журнал.');
        } else { tell(explanation(err)); }
      } finally { working(false); }
    }
    if (remembers()) restore();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once:true});
  else start();
})();
