'use strict';
/* IndexedDB 簡易封裝：所有資料存在手機本機，離線可用 */
const DB = (() => {
  let dbp = null;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open('mep-daily-inspection', 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        d.createObjectStore('sites', { keyPath: 'id' });
        const rec = d.createObjectStore('records', { keyPath: 'id' });
        rec.createIndex('siteDate', ['siteId', 'date'], { unique: true });
        rec.createIndex('siteId', 'siteId');
        const ph = d.createObjectStore('photos', { keyPath: 'id' });
        ph.createIndex('recordId', 'recordId');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const d = await open();
    return new Promise((resolve, reject) => {
      const t = d.transaction(store, mode);
      const req = fn(t.objectStore(store));
      let out;
      if (req) req.onsuccess = () => { out = req.result; };
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }
  return {
    get: (s, k) => tx(s, 'readonly', st => st.get(k)),
    all: s => tx(s, 'readonly', st => st.getAll()),
    put: (s, v) => tx(s, 'readwrite', st => st.put(v)),
    del: (s, k) => tx(s, 'readwrite', st => st.delete(k)),
    byIndex: (s, idx, key) => tx(s, 'readonly', st => st.index(idx).getAll(key)),
    oneByIndex: (s, idx, key) => tx(s, 'readonly', st => st.index(idx).get(key)),
  };
})();
