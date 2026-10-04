// Client basket (#231). One store at a time. Items snapshot the pay price and
// name at add time — an intent list, not a live quote. Totals are
// payCents × qty for the active store only. Unit price is not an input.

const STORAGE_KEY = 'nzgp.basket';

function createMemoryStorage() {
  const data = new Map();
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
  };
}

function defaultStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage
      && typeof window.localStorage.getItem === 'function'
      && typeof window.localStorage.setItem === 'function') {
      return window.localStorage;
    }
  } catch {
    // Storage access can throw (blocked, or a host without a window).
  }
  return createMemoryStorage();
}

function usable(storage) {
  return Boolean(storage
    && typeof storage.getItem === 'function'
    && typeof storage.setItem === 'function');
}

function validPay(cents) {
  return typeof cents === 'number' && Number.isFinite(cents) && cents >= 0;
}

function copyItem(item) {
  return {
    productId: item.productId,
    name: item.name,
    payCents: item.payCents,
    qty: item.qty,
  };
}

function sanitizeItem(item) {
  if (!item || typeof item !== 'object') return null;
  if (typeof item.productId !== 'string' || item.productId === '') return null;
  if (!validPay(item.payCents)) return null;
  const qty = Math.floor(Number(item.qty));
  if (!Number.isFinite(qty) || qty < 1) return null;
  return {
    productId: item.productId,
    name: typeof item.name === 'string' ? item.name : '',
    payCents: item.payCents,
    qty,
  };
}

function emptyState() {
  return { activeStoreId: null, stores: {} };
}

function readRaw(storage) {
  try { return storage.getItem(STORAGE_KEY); }
  catch { return null; }
}

function loadState(storage) {
  const raw = readRaw(storage);
  if (!raw) return emptyState();
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { return emptyState(); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyState();
  const active = typeof parsed.activeStoreId === 'string' && parsed.activeStoreId
    ? parsed.activeStoreId
    : null;
  const source = parsed.stores && typeof parsed.stores === 'object' && !Array.isArray(parsed.stores)
    ? parsed.stores
    : {};
  const stores = {};
  for (const [id, bucket] of Object.entries(source)) {
    if (!id || !bucket || typeof bucket !== 'object') continue;
    const items = Array.isArray(bucket.items)
      ? bucket.items.map(sanitizeItem).filter(Boolean)
      : [];
    const label = typeof bucket.label === 'string' && bucket.label ? bucket.label : id;
    if (items.length === 0 && id !== active) continue;
    stores[id] = { label, items };
  }
  return { activeStoreId: active, stores };
}

function sum(items) {
  let total = 0;
  for (const item of items) total += item.payCents * item.qty;
  return total;
}

export function createBasketStore({ storage } = {}) {
  const store = usable(storage) ? storage : defaultStorage();
  const state = loadState(store);

  function persist() {
    const stores = {};
    for (const [id, bucket] of Object.entries(state.stores)) {
      if (bucket.items.length === 0 && id !== state.activeStoreId) continue;
      stores[id] = {
        label: bucket.label,
        items: bucket.items.map(copyItem),
      };
    }
    try {
      store.setItem(STORAGE_KEY, JSON.stringify({
        activeStoreId: state.activeStoreId,
        stores,
      }));
    } catch {
      // Quota or a blocked store: the in-memory basket still stands.
    }
  }

  function bucket(storeId) {
    return state.stores[storeId] || null;
  }

  function itemsOf(storeId) {
    return bucket(storeId)?.items || [];
  }

  function busy() {
    return Boolean(state.activeStoreId) && itemsOf(state.activeStoreId).length > 0;
  }

  function ensureBucket(storeId, label) {
    if (!state.stores[storeId]) {
      state.stores[storeId] = { label: label || storeId, items: [] };
    } else if (label && (!state.stores[storeId].label || state.stores[storeId].label === storeId)) {
      state.stores[storeId].label = label;
    }
    return state.stores[storeId];
  }

  function resolveId(storeId) {
    return storeId === undefined ? state.activeStoreId : storeId;
  }

  function setQty(productId, qty) {
    const dest = bucket(state.activeStoreId);
    if (!dest) return { ok: false, reason: 'missing' };
    const index = dest.items.findIndex(item => item.productId === productId);
    if (index < 0) return { ok: false, reason: 'missing' };
    const next = Math.floor(Number(qty));
    if (!Number.isFinite(next)) return { ok: false, reason: 'qty' };
    if (next < 1) dest.items.splice(index, 1);
    else dest.items[index].qty = next;
    persist();
    return { ok: true };
  }

  return {
    add(item) {
      if (!item || typeof item.storeId !== 'string' || item.storeId === '') {
        return { ok: false, reason: 'no-store' };
      }
      if (typeof item.productId !== 'string' || item.productId === '') {
        return { ok: false, reason: 'no-product' };
      }
      if (!validPay(item.payCents)) return { ok: false, reason: 'no-pay' };
      if (state.activeStoreId && state.activeStoreId !== item.storeId && busy()) {
        return { ok: false, reason: 'other-store', activeStoreId: state.activeStoreId, storeId: item.storeId };
      }
      state.activeStoreId = item.storeId;
      const dest = ensureBucket(item.storeId, typeof item.label === 'string' ? item.label : '');
      const existing = dest.items.find(line => line.productId === item.productId);
      if (existing) {
        existing.qty += 1;
      } else {
        dest.items.push({
          productId: item.productId,
          name: typeof item.name === 'string' ? item.name : '',
          payCents: item.payCents,
          qty: 1,
        });
      }
      persist();
      return { ok: true };
    },

    inc(productId) {
      const line = itemsOf(state.activeStoreId).find(item => item.productId === productId);
      if (!line) return { ok: false, reason: 'missing' };
      return setQty(productId, line.qty + 1);
    },

    dec(productId) {
      const line = itemsOf(state.activeStoreId).find(item => item.productId === productId);
      if (!line) return { ok: false, reason: 'missing' };
      return setQty(productId, line.qty - 1);
    },

    setQty,

    remove(productId) {
      const dest = bucket(state.activeStoreId);
      if (!dest) return { ok: true };
      const index = dest.items.findIndex(item => item.productId === productId);
      if (index >= 0) {
        dest.items.splice(index, 1);
        persist();
      }
      return { ok: true };
    },

    clearStore(storeId) {
      const id = storeId || state.activeStoreId;
      const dest = id ? bucket(id) : null;
      if (dest && dest.items.length > 0) {
        dest.items = [];
        persist();
      }
      return { ok: true };
    },

    switchStore(storeId, { confirm = false, label } = {}) {
      if (typeof storeId !== 'string' || storeId === '') return { ok: false, reason: 'no-store' };
      if (storeId === state.activeStoreId) return { ok: true };
      if (busy() && !confirm) {
        return { ok: false, reason: 'confirm', activeStoreId: state.activeStoreId };
      }
      state.activeStoreId = storeId;
      ensureBucket(storeId, label);
      persist();
      return { ok: true };
    },

    activeStoreId() { return state.activeStoreId; },

    label(storeId) {
      const id = resolveId(storeId);
      if (!id) return '';
      return bucket(id)?.label || '';
    },

    items(storeId) {
      return itemsOf(resolveId(storeId)).map(copyItem);
    },

    totalCents(storeId) {
      return sum(itemsOf(resolveId(storeId)));
    },

    hasItems(storeId) {
      return itemsOf(resolveId(storeId)).length > 0;
    },

    stores() {
      return Object.entries(state.stores).map(([id, dest]) => ({
        id,
        label: dest.label,
        itemCount: dest.items.length,
        totalCents: sum(dest.items),
      }));
    },
  };
}
