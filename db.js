/* ============ تخزين محلي (IndexedDB) ============ */
const DB = (() => {
  const NAME = 'qalami', VER = 2;
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('notebooks')) db.createObjectStore('notebooks', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('pages')) {
          const s = db.createObjectStore('pages', { keyPath: 'id' });
          s.createIndex('nb', 'nb', { unique: false });
        }
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('folders')) db.createObjectStore('folders', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      let out;
      try { out = fn(s); } catch (e) { reject(e); return; }
      t.oncomplete = () => resolve(out && typeof out === 'object' && 'result' in out ? out.result : out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  const api = {
    put: (store, val) => tx(store, 'readwrite', s => s.put(val)),
    get: (store, key) => tx(store, 'readonly', s => s.get(key)),
    all: (store) => tx(store, 'readonly', s => s.getAll()),
    del: (store, key) => tx(store, 'readwrite', s => s.delete(key)),
    byIndex: (store, index, key) => tx(store, 'readonly', s => s.index(index).getAll(key)),
    clear: (store) => tx(store, 'readwrite', s => s.clear()),

    async putBlob(blob, id) {
      id = id || uid();
      await api.put('blobs', { id, blob });
      return id;
    },
    async getBlob(id) {
      const r = await api.get('blobs', id);
      return r ? r.blob : null;
    },
    async delBlob(id) { try { await api.del('blobs', id); } catch (e) {} },

    async meta(k, v) {
      if (v === undefined) {
        const r = await api.get('meta', k);
        return r ? r.v : undefined;
      }
      await api.put('meta', { k, v });
      return v;
    }
  };
  return api;
})();

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
}

function nowISO() { return new Date().toISOString(); }

function shade(hex, pct) {
  const h = String(hex || '#12786a').replace('#', '');
  const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  const num = parseInt(n, 16);
  let r = (num >> 16) & 255, g = (num >> 8) & 255, b = num & 255;
  const k = 1 + (pct / 100);
  r = Math.max(0, Math.min(255, Math.round(r * k)));
  g = Math.max(0, Math.min(255, Math.round(g * k)));
  b = Math.max(0, Math.min(255, Math.round(b * k)));
  return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
}

const AR_MONTHS = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
function fmtDate(iso) {
  const d = new Date(iso);
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  const hh = d.getHours(), mm = String(d.getMinutes()).padStart(2, '0');
  const ampm = hh < 12 ? 'ص' : 'م';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  if (same) return `اليوم ${h12}:${mm} ${ampm}`;
  return `${d.getDate()} ${AR_MONTHS[d.getMonth()]} ${h12}:${mm} ${ampm}`;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function toast(msg, ms = 2200) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), ms);
}

function loader(show, text) {
  const el = document.getElementById('loader');
  if (text) document.getElementById('loaderText').textContent = text;
  el.classList.toggle('hidden', !show);
}
