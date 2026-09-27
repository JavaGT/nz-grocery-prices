// Synthetic-DOM harness shared by frontend view tests — just enough of the
// element interface for utils/dom.js (el/clear) and the view/component
// modules: attributes, event listeners, classList synced with className,
// append/remove, and textContent. Zero dependencies.
//
// Deviation from real browsers (relied on by detail-dialog tests): the
// `close` event fires in a microtask (real <dialog> queues an element task).
// Both are asynchronous relative to close(), which is what the
// teardown/guard logic depends on; actual event timing is covered by the
// coordinator's Safari checks.
export class FakeNode {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    // Real CSSStyleDeclaration supports setProperty/getPropertyValue (used for
    // CSS custom properties like --brand-color); the fake keeps values as own
    // enumerable props so Object.assign(style, {...}) still works.
    const style = {
      setProperty(key, value) { style[key] = String(value); },
      getPropertyValue(key) { return style[key] ?? ''; },
    };
    this.style = style;
    this.attrs = {};
    this.listeners = new Map();
    this.open = false;
    this._classes = new Set();
    this.classList = {
      add: (...names) => { for (const n of names) this._classes.add(n); },
      remove: (...names) => { for (const n of names) this._classes.delete(n); },
      toggle: (name, force) => {
        const next = force === undefined ? !this._classes.has(name) : force;
        if (next) this._classes.add(name);
        else this._classes.delete(name);
        return next;
      },
      contains: name => this._classes.has(name),
    };
  }
  // className and classList stay in sync, like real elements.
  get className() { return [...this._classes].join(' '); }
  set className(v) { this._classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get firstChild() { return this.children[0] || null; }
  // innerHTML mirrors the real element: assigning replaces children (the fake
  // does not parse markup, so the raw string is retained for assertions — e.g.
  // "the sparkline never emitted NaN"). Modules under test use innerHTML only
  // for the svg and table header, never to build queryable structure.
  get innerHTML() { return this._innerHTML || ''; }
  set innerHTML(v) {
    this._innerHTML = String(v);
    this.children.length = 0;
  }
  get textContent() { return textOf(this); }
  set textContent(v) {
    this.children.length = 0;
    this.appendChild(document.createTextNode(String(v)));
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
    child.parentNode = null;
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k]; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (!list) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }
  dispatch(type, event = {}) {
    for (const fn of [...(this.listeners.get(type) || [])]) {
      fn({ key: type, target: this, preventDefault() {}, ...event });
    }
  }
  // Real <dialog>: close() on a closed dialog throws InvalidStateError, and
  // the close event is asynchronous relative to close().
  showModal() { this.open = true; }
  close() {
    if (!this.open) throw new Error('InvalidStateError: dialog not open');
    this.open = false;
    queueMicrotask(() => this.dispatch('close'));
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
}

export const docListeners = new Map();
export const winListeners = new Map();

export function installFakeDom() {
  globalThis.Node = FakeNode;
  globalThis.document = {
    createElement: tag => new FakeNode(tag.toUpperCase()),
    createTextNode: text => { const n = new FakeNode('#text'); n.attrs.text = text; return n; },
    body: new FakeNode('body'),
    cookie: '',
    getElementById: id => findById(document.body, id),
    // Only class selectors are needed by the modules under test (.nav-link).
    querySelectorAll: sel => {
      const m = /^\.([\w-]+)$/.exec(sel);
      const hits = [];
      if (m) walk(document.body, n => { if (n.classList?.contains(m[1])) hits.push(n); });
      return hits;
    },
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      const list = docListeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
  };
  return globalThis.document;
}

// Window stub for modules that listen for hashchange / auth:required.
// location is a plain object — tests mutate .hash directly and then dispatch
// 'hashchange' through the captured listeners (no automatic navigation).
export function installFakeWindow(initialHash = '#deals') {
  globalThis.location = { hash: initialHash };
  globalThis.window = {
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      const list = winListeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    dispatchEvent() {},
  };
  return globalThis.window;
}

export function fireWindow(type, event = {}) {
  for (const fn of [...(winListeners.get(type) || [])]) fn({ type, ...event });
}

// Per-test reset: detach everything the previous test attached.
export function resetFakeDom() {
  document.body.children.length = 0;
  docListeners.clear();
  winListeners.clear();
}

export function walk(node, fn) {
  fn(node);
  for (const c of [...node.children]) walk(c, fn);
}
export function textOf(node) {
  let out = node.tagName === '#text' ? node.attrs.text || '' : '';
  for (const c of node.children) out += textOf(c);
  return out;
}
export function findById(root, id) {
  let hit = null;
  walk(root, n => { if (!hit && n.attrs.id === id) hit = n; });
  return hit;
}
export function findByText(root, text) {
  // Innermost ELEMENT match: a container's text includes all descendant
  // labels, and the text node itself would otherwise shadow the element that
  // holds the click listener.
  let hit = null;
  walk(root, n => { if (n.tagName !== '#text' && textOf(n).includes(text)) hit = n; });
  return hit;
}

export const flush = () => new Promise(r => setImmediate(r));
