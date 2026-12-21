import { parseDocument } from "htmlparser2";
import { selectAll, is } from "css-select";

function* walk(nodes) {
  for (const n of nodes) {
    if (n.nodeType === 1) yield n;
    yield* walk(n.childNodes);
  }
}
const adapter = {
  isTag: (n) => n.nodeType === 1,
  getAttributeValue: (n, k) => n.getAttribute(k) ?? undefined,
  getChildren: (n) => n.childNodes,
  getName: (n) => n.localName,
  getParent: (n) => n.parentNode,
  getSiblings: (n) => n.parentNode?.childNodes || [n],
  getText: (n) => n.textContent,
  hasAttrib: (n, k) => n.hasAttribute(k),
  removeSubsets: (nodes) =>
    nodes.filter(
      (n, i) =>
        nodes.indexOf(n) === i && !nodes.some((o) => n !== o && o.contains(n)),
    ),
  findAll: (fn, nodes) => Array.from(walk(nodes)).filter(fn),
  findOne: (fn, nodes) => {
    for (const n of walk(nodes)) if (fn(n)) return n;
    return null;
  },
  existsOne: (fn, nodes) => adapter.findOne(fn, nodes) != null,
  isHovered: (n) => n._hovered,
};
export const options = {
  adapter,
  cacheResults: false,
  pseudos: {
    focus: (n) => document.activeElement === n,
    checked: (n) => n.checked,
  },
};
const proto = window.Node.prototype;
const make = (v) =>
  v instanceof window.Node ? v : document.createTextNode(String(v));
const camel = (k) => k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const attr = (k) => "data-" + k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
function convert(item) {
  if (item.type === "text") return document.createTextNode(item.data);
  if (item.type === "comment") return document.createComment(item.data);
  const n = document.createElement(item.name);
  for (const [key, value] of Object.entries(item.attribs || {}))
    n.setAttribute(key === "viewbox" ? "viewBox" : key, value);
  for (const child of item.children || []) n.appendChild(convert(child));
  return n;
}
const escapeText = (v) =>
  v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
function html(n) {
  if (n.nodeType === 3) return escapeText(n.nodeValue);
  if (n.nodeType === 8) return "<!--" + n.nodeValue + "-->";
  return (
    "<" +
    n.localName +
    Object.entries(n.attrs)
      .map(
        ([k, v]) =>
          " " + k + '="' + escapeText(v).replaceAll('"', "&quot;") + '"',
      )
      .join("") +
    ">" +
    n.innerHTML +
    "</" +
    n.localName +
    ">"
  );
}
function rect(n) {
  const [x = 0, y = 0, width = 0, height = 0] = n.isConnected
    ? nativeBounds(n.uid)
    : [];
  return {
    x,
    y,
    width,
    height,
    top: y,
    left: x,
    right: x + width,
    bottom: y + height,
    toJSON() {
      return { ...this };
    },
  };
}
function getStyle(n) {
  const styles =
    n.updateCSS || !n._computed
      ? computed(n, n.parentNode?._computed || {})
      : n._computed;
  const read = (k) => {
    if (k === "transform") {
      const source =
        n.style.transform || (n._visual ? n._baseTransform : styles.transform);
      if (!source || source === "none") return "none";
      return (
        "matrix(" +
        nativeMatrix(source, n.offsetWidth, n.offsetHeight).join(", ") +
        ")"
      );
    }
    if (k === "opacity" && n._visual)
      return n.style.opacity || n._baseOpacity || "1";
    return (
      styles[k] ??
      {
        transformOrigin: "50% 50%",
        opacity: "1",
        position: "static",
        visibility: "visible",
      }[k] ??
      ""
    );
  };
  return new Proxy(
    { getPropertyValue: (k) => read(camel(k)) },
    { get: (o, k) => o[k] ?? read(k) },
  );
}
function styleText(n, v) {
  for (const k of Object.keys(n.style))
    if (typeof n.style[k] !== "function") n.style[k] = "";
  for (const pair of v.split(";")) {
    const i = pair.indexOf(":");
    if (i < 1) continue;
    const k = pair.slice(0, i).trim();
    n.style[k.startsWith("--") ? k : camel(k)] = pair.slice(i + 1).trim();
  }
}
Object.assign(proto, {
  querySelectorAll(q) {
    return selectAll(q, this, options);
  },
  querySelector(q) {
    return this.querySelectorAll(q)[0] ?? null;
  },
  getElementById(id) {
    for (const n of walk(this.childNodes)) if (n.id === id) return n;
    return null;
  },
  getElementsByTagName(q) {
    return this.querySelectorAll(q);
  },
  getElementsByClassName(q) {
    return this.querySelectorAll("." + q.trim().split(/\s+/).join("."));
  },
  hasAttribute(k) {
    return this.getAttribute(k) != null;
  },
  getAttributeNames() {
    return Object.keys(this.attrs);
  },
  toggleAttribute(k, on = !this.hasAttribute(k)) {
    if (on) this.setAttribute(k, "");
    else this.removeAttribute(k);
    return on;
  },
  setAttributeNS(_, k, v) {
    this.setAttribute(k, v);
  },
  removeAttributeNS(_, k) {
    this.removeAttribute(k);
  },
  matches(q) {
    return this.nodeType === 1 && is(this, q, options);
  },
  closest(q) {
    for (let p = this; p; p = p.parentNode) if (p.matches(q)) return p;
    return null;
  },
  contains(n) {
    for (; n; n = n.parentNode) if (n === this) return true;
    return false;
  },
  append(...nodes) {
    for (const v of nodes) this.appendChild(make(v));
  },
  prepend(...nodes) {
    const first = this.firstChild;
    for (const v of nodes) this.insertBefore(make(v), first);
  },
  before(...nodes) {
    for (const n of nodes) this.parentNode?.insertBefore(make(n), this);
  },
  after(...nodes) {
    const next = this.nextSibling;
    for (const n of nodes) this.parentNode?.insertBefore(make(n), next);
  },
  replaceWith(...nodes) {
    this.before(...nodes);
    this.remove();
  },
  replaceChild(n, old) {
    if (n !== old) {
      this.insertBefore(n, old);
      this.removeChild(old);
    }
    return old;
  },
  remove() {
    this.parentNode?.removeChild(this);
  },
  replaceChildren(...nodes) {
    this.textContent = "";
    this.append(...nodes);
  },
  cloneNode(deep = false) {
    const n = new window.Node(this.localName, this.nodeType, this.nodeValue);
    for (const [k, v] of Object.entries(this.attrs)) n.setAttribute(k, v);
    Object.assign(n.style, this.style);
    if (deep) for (const c of this.childNodes) n.appendChild(c.cloneNode(true));
    return n;
  },
  getRootNode() {
    let p = this;
    while (p.parentNode) p = p.parentNode;
    return p;
  },
  getBoundingClientRect() {
    return rect(this);
  },
  getClientRects() {
    const b = rect(this);
    return b.width && b.height ? [b] : [];
  },
  scrollTo(arg, y) {
    const { top, left } = typeof arg === "object" ? arg : { left: arg, top: y };
    if (top != null) this.scrollTop = top;
    if (left != null) this.scrollLeft = left;
  },
  scrollBy(arg, y) {
    const { top, left } = typeof arg === "object" ? arg : { left: arg, top: y };
    this.scrollTo(this.scrollLeft + (+left || 0), this.scrollTop + (+top || 0));
  },
  scrollIntoView() {
    for (let p = this.parentElement; p; p = p.parentElement) {
      if (p.scrollHeight <= p.clientHeight && p.scrollWidth <= p.clientWidth)
        continue;
      const a = rect(this),
        b = rect(p);
      p.scrollLeft +=
        a.left < b.left ? a.left - b.left : Math.max(0, a.right - b.right);
      p.scrollTop +=
        a.top < b.top ? a.top - b.top : Math.max(0, a.bottom - b.bottom);
    }
  },
  click() {
    if (!this.disabled) window.activate(this);
  },
  requestSubmit(button) {
    window.submitForm(this, button);
  },
});
const properties = {
  children() {
    return this.childNodes.filter((c) => c.nodeType === 1);
  },
  childElementCount() {
    return this.children.length;
  },
  firstElementChild() {
    return this.children[0] ?? null;
  },
  lastElementChild() {
    return this.children.at(-1) ?? null;
  },
  parentElement() {
    return this.parentNode?.nodeType === 1 ? this.parentNode : null;
  },
  previousSibling() {
    const list = this.parentNode?.childNodes;
    return list?.[list.indexOf(this) - 1] ?? null;
  },
  nextElementSibling() {
    let p = this.nextSibling;
    while (p && p.nodeType !== 1) p = p.nextSibling;
    return p;
  },
  previousElementSibling() {
    let p = this.previousSibling;
    while (p && p.nodeType !== 1) p = p.previousSibling;
    return p;
  },
  isConnected() {
    return this.getRootNode() === document;
  },
  classList() {
    if (this._classes) return this._classes;
    const list = () => this.className.split(/\s+/).filter(Boolean);
    const set = (t) => (this.className = Array.from(new Set(t)).join(" "));
    return (this._classes = {
      contains: (k) => list().includes(k),
      add: (...keys) => set([...list(), ...keys]),
      remove: (...keys) => set(list().filter((k) => !keys.includes(k))),
      toggle: (k, on = !list().includes(k)) => {
        if (on) this.classList.add(k);
        else this.classList.remove(k);
        return on;
      },
      replace: (a, b) => set(list().map((k) => (k === a ? b : k))),
      [Symbol.iterator]: () => list()[Symbol.iterator](),
      get length() {
        return list().length;
      },
      toString: () => this.className,
    });
  },
  dataset() {
    const n = this;
    return (this._dataset ??= new Proxy(
      {},
      {
        get: (_, k) => n.getAttribute(attr(k)) ?? undefined,
        set: (_, k, v) => {
          n.setAttribute(attr(k), v);
          return true;
        },
        deleteProperty: (_, k) => {
          n.removeAttribute(attr(k));
          return true;
        },
        ownKeys: () =>
          Object.keys(n.attrs)
            .filter((k) => k.startsWith("data-"))
            .map((k) => camel(k.slice(5))),
        getOwnPropertyDescriptor: () => ({
          configurable: true,
          enumerable: true,
        }),
      },
    ));
  },
  offsetWidth() {
    return this.isConnected ? nativeBounds(this.uid)[6] || 0 : 0;
  },
  offsetHeight() {
    return this.isConnected ? nativeBounds(this.uid)[7] || 0 : 0;
  },
  clientWidth() {
    return this.offsetWidth;
  },
  clientHeight() {
    return this.offsetHeight;
  },
  offsetLeft() {
    return this.isConnected ? nativeBounds(this.uid)[4] || 0 : 0;
  },
  offsetTop() {
    return this.isConnected ? nativeBounds(this.uid)[5] || 0 : 0;
  },
  scrollWidth() {
    return this.clientWidth + (this._maxScrollX || 0);
  },
  scrollHeight() {
    return this.clientHeight + (this._maxScroll || 0);
  },
  outerHTML() {
    return html(this);
  },
  form() {
    return this.closest("form");
  },
  elements() {
    return this.querySelectorAll("input,textarea,select,button");
  },
  content() {
    if (this.localName === "template")
      return (this._content ??= document.createDocumentFragment());
  },
};
for (const [k, get] of Object.entries(properties))
  Object.defineProperty(proto, k, { get, configurable: true });
Object.defineProperties(proto, {
  innerHTML: {
    get() {
      return (this.content || this).childNodes.map(html).join("");
    },
    set(v) {
      const root = this.content || this;
      root.replaceChildren(
        ...parseDocument(String(v))
          .children.filter((n) => n.type !== "directive")
          .map(convert),
      );
    },
  },
  innerText: {
    get() {
      return this.textContent;
    },
    set(v) {
      this.textContent = v;
    },
  },
  data: {
    get() {
      return this.nodeValue;
    },
    set(v) {
      this.nodeValue = v;
    },
  },
  name: {
    get() {
      return this.attrs.name || "";
    },
    set(v) {
      this.setAttribute("name", v);
    },
  },
  href: {
    get() {
      return this.attrs.href == null
        ? ""
        : new URL(this.attrs.href, location.href).href;
    },
    set(v) {
      this.setAttribute("href", v);
    },
  },
  checked: {
    get() {
      return this._checked ?? this.hasAttribute("checked");
    },
    set(v) {
      if (this.checked === !!v) return;
      this._checked = !!v;
      window.invalidateControl(this);
    },
  },
  defaultChecked: {
    get() {
      return this.hasAttribute("checked");
    },
    set(v) {
      this.toggleAttribute("checked", v);
    },
  },
  required: {
    get() {
      return this.hasAttribute("required");
    },
    set(v) {
      this.toggleAttribute("required", v);
    },
  },
  readOnly: {
    get() {
      return this.hasAttribute("readonly");
    },
    set(v) {
      this.toggleAttribute("readonly", v);
    },
  },
});
document.body.firstChild.id = appConfig.root;
delete document.getElementById;
delete document.querySelector;
document.head = document.documentElement.insertBefore(
  document.createElement("head"),
  document.body,
);
document.createDocumentFragment = () =>
  new window.Node("#document-fragment", 11);
document.importNode = (n, deep) => n.cloneNode(deep);
document.readyState = "loading";
document.visibilityState = "visible";
document.hasFocus = () => true;
document.title = globalThis.appConfig.title;
document.activeElement = document.body;
window.getComputedStyle = getStyle;
window.parseStyle = styleText;
window.innerWidth = appConfig.width || 660;
window.innerHeight = appConfig.height || 440;
window.devicePixelRatio = appConfig.scale || 1;
window.finishStartup = () => {
  document.readyState = "interactive";
  document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
  document.readyState = "complete";
  window.dispatchEvent(new Event("load"));
};
const mutations = new Set(),
  resizes = new Set();
class MutationObserver {
  constructor(fn) {
    this.fn = fn;
    this.entries = [];
    this.targets = new Map();
  }
  observe(n, opts) {
    this.targets.set(n, opts);
    mutations.add(this);
  }
  disconnect() {
    this.targets.clear();
    mutations.delete(this);
    this.entries = [];
  }
  takeRecords() {
    return this.entries.splice(0);
  }
}
window.reportMutation = (target, type, info) => {
  window.sheetMutation?.(target, type, info);
  for (const obs of mutations) {
    for (const [n, options] of obs.targets) {
      if (n !== target && (!options.subtree || !n.contains(target))) continue;
      if (
        !options[type] ||
        (options.attributeFilter &&
          type === "attributes" &&
          !options.attributeFilter.includes(info.attributeName))
      )
        continue;
      if (!obs.entries.length)
        queueMicrotask(() => {
          const entries = obs.takeRecords();
          if (entries.length) obs.fn(entries, obs);
        });
      obs.entries.push({
        type,
        target,
        addedNodes: [],
        removedNodes: [],
        ...info,
      });
      break;
    }
  }
};
class ResizeObserver {
  constructor(fn) {
    this.fn = fn;
    this.targets = new Map();
  }
  observe(n) {
    this.targets.set(n, null);
    resizes.add(this);
    invalidateDOM();
  }
  unobserve(n) {
    this.targets.delete(n);
  }
  disconnect() {
    resizes.delete(this);
    this.targets.clear();
  }
}
window.reportLayout = () => {
  for (const obs of resizes) {
    const changed = [];
    for (const [target, prev] of obs.targets) {
      const contentRect = rect(target);
      if (
        !prev ||
        prev.width !== contentRect.width ||
        prev.height !== contentRect.height
      ) {
        obs.targets.set(target, contentRect);
        changed.push({ target, contentRect });
      }
    }
    if (changed.length) queueMicrotask(() => obs.fn(changed, obs));
  }
};
Object.assign(window, { MutationObserver, ResizeObserver });
class FormData {
  constructor(form, submitter) {
    this.items = [];
    if (form)
      for (const field of form.elements) {
        if (
          !field.name ||
          field.disabled ||
          ((field.localName === "button" ||
            ["submit", "reset", "button"].includes(field.type)) &&
            field !== submitter) ||
          (["radio", "checkbox"].includes(field.type) && !field.checked)
        )
          continue;
        if (field.localName === "select") {
          for (const o of field.selectedOptions)
            if (!o.disabled) this.append(field.name, o.value);
          continue;
        }
        this.append(
          field.name,
          field.value ||
            (["checkbox", "radio"].includes(field.type) ? "on" : ""),
        );
      }
  }
  append(k, v) {
    this.items.push([String(k), String(v)]);
  }
  delete(k) {
    this.items = this.items.filter(([name]) => name !== String(k));
  }
  set(k, v) {
    this.delete(k);
    this.append(k, v);
  }
  has(k) {
    return this.get(k) != null;
  }
  get(k) {
    return this.getAll(k)[0] ?? null;
  }
  getAll(k) {
    return this.items.filter(([name]) => name === String(k)).map(([, v]) => v);
  }
  [Symbol.iterator]() {
    return this.items[Symbol.iterator]();
  }
  entries() {
    return this[Symbol.iterator]();
  }
  forEach(fn) {
    for (const [k, v] of this) fn(v, k, this);
  }
}
window.FormData = FormData;
