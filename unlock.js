/* Public GitHub Pages shell. The build supplies only an encrypted catalog and images. */
(() => {
  'use strict';
  const BASE = new URL('./', document.baseURI);
  const COOKIE = 's13_journal_remember';
  const TTL = 30 * 24 * 60 * 60;
  const ITERATIONS = 600000;
  const PART_BYTES = 4 * 1024 * 1024;
  const MAX_CIPHERTEXT = 128 * 1024 * 1024;
  // Old deployments may have a much larger inline JSON than new publications.
  const MAX_MANIFEST = 4 * Math.ceil(MAX_CIPHERTEXT / 3) + 1024;
  const SHARD_MANIFEST_LIMIT = 16 * 1024;
  const COMMON = ['format', 'kdf', 'iterations', 'salt', 'iv'];
  const HEX = /^[0-9a-f]{64}$/;
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const MIME = {jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif'};
  const fail = code => { throw new Error(code); };
  const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  function bytes(b64) {
    if (typeof b64 !== 'string' || b64.length === 0 || b64.length % 4 !== 0 ||
        !/^[A-Za-z0-9+/]+={0,2}$(?![\s\S])/.test(b64)) fail('format');
    // Reject noncanonical padding bits as well as whitespace or malformed base64.
    if ((b64.endsWith('==') && (B64.indexOf(b64[b64.length - 3]) & 15)) ||
        (b64.endsWith('=') && !b64.endsWith('==') && (B64.indexOf(b64[b64.length - 2]) & 3))) fail('format');
    const raw = atob(b64), out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  const exactKeys = (record, keys) => isRecord(record) &&
    Object.keys(record).length === keys.length && keys.every(k => own(record, k));
  const sizeOK = n => Number.isSafeInteger(n) && n > 16 && n <= MAX_CIPHERTEXT;
  const digestOK = d => typeof d === 'string' && d.length === 64 && HEX.test(d);
  const partName = (digest, i) => `payload-${digest}-${String(i).padStart(3, '0')}.bin`;
  async function sha256(data) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
  }

  // Bound actual streamed bytes (not only Content-Length, which may be
  // compressed or absent). Do not ever allocate based on a network header.
  async function fetchBytes(name, limit) {
    const response = await fetch(new URL(name, BASE), {cache:'no-store', credentials:'omit', redirect:'error'});
    if (!response.ok || !response.body) fail('network');
    const reader = response.body.getReader(), chunks = [];
    let total = 0;
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > limit) fail('format');
        chunks.push(value);
      }
    } catch (e) {
      try { await reader.cancel(); } catch (_) { /* Already closed or failed. */ }
      throw e;
    } finally { reader.releaseLock(); }
    const result = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
    return result;
  }

  function shardLayout(p) {
    if (!exactKeys(p, [...COMMON, 'ciphertextBytes', 'sha256', 'parts']) ||
        !sizeOK(p.ciphertextBytes) || !digestOK(p.sha256) || !Array.isArray(p.parts) ||
        p.parts.length !== Math.ceil(p.ciphertextBytes / PART_BYTES)) fail('format');
    p.parts.forEach((part, i) => {
      if (!exactKeys(part, ['name','size','sha256']) ||
          part.name !== partName(p.sha256, i) ||
          part.size !== Math.min(PART_BYTES, p.ciphertextBytes - i * PART_BYTES) ||
          !digestOK(part.sha256)) fail('format');
    });
    return p.parts;
  }

  async function sharded(p) {
    const parts = shardLayout(p);
    const data = new Uint8Array(p.ciphertextBytes);
    let offset = 0;
    // Each content-addressed file is validated before its bytes can be copied
    // into the sealed ciphertext for the single, unchanged AES-GCM operation.
    for (const part of parts) {
      const current = await fetchBytes(part.name, part.size);
      if (current.length !== part.size || await sha256(current) !== part.sha256) fail('format');
      data.set(current, offset);
      offset += current.length;
    }
    if (offset !== data.length || await sha256(data) !== p.sha256) fail('format');
    return data;
  }

  let source;
  async function fetchEnvelope() {
    if (source) return source;
    const raw = await fetchBytes('payload.json', MAX_MANIFEST);
    const json = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(raw);
    const p = JSON.parse(json);
    if (!isRecord(p) || p.kdf !== 'PBKDF2-SHA256' || p.iterations !== ITERATIONS) fail('format');
    // All supported publisher versions emit compact JSON plus an optional LF.
    // Re-serialization equality also rejects duplicate or ambiguous JSON keys,
    // extra whitespace and alternate encodings that the builder cannot emit.
    const canonical = JSON.stringify(p);
    if (json !== canonical && json !== canonical + '\n') fail('format');
    if (typeof p.salt !== 'string' || p.salt.length !== 24 ||
        typeof p.iv !== 'string' || p.iv.length !== 16) fail('format');
    const salt = bytes(p.salt), iv = bytes(p.iv);
    if (salt.length !== 16 || iv.length !== 12) fail('format');
    let data;
    if (p.format === 1) {
      if (!exactKeys(p, [...COMMON, 'ciphertext']) || typeof p.ciphertext !== 'string' ||
          p.ciphertext.length > MAX_MANIFEST) fail('format');
      data = bytes(p.ciphertext);
      if (!sizeOK(data.length)) fail('format');
    } else if (p.format === 2) {
      if (raw.length > SHARD_MANIFEST_LIMIT) fail('format');
      data = await sharded(p);
    } else fail('format');
    source = {salt, iv, data, saltId:p.salt};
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
