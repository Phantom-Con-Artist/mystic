globalThis.Mystic = {
  frameless() {
    globalThis.frameless = true;
  },
  minimize() {
    nativeWindow("minimize");
  },
  toggleMaximize() {
    nativeWindow("maximize");
  },
  close() {
    nativeWindow("close");
  },
};
globalThis.window = globalThis;
globalThis.self = window;
globalThis.navigator = { userAgent: "Mystic" };
globalThis.console = Object.fromEntries(
  ["log", "warn", "error", "info", "debug"].map((k) => [
    k,
    (...args) => print(args.join(" ")),
  ]),
);
let cssDirty = true;
let serial = 0,
  timers = new Map(),
  dirty = true,
  boxes = [],
  focusIndex = -1;
globalThis.setTimeout = (fn, ms = 0, ...args) => {
  timers.set(++serial, { fn: () => fn(...args), due: Date.now() + ms });
  return serial;
};
globalThis.clearTimeout = (id) => timers.delete(id);
globalThis.queueMicrotask = (fn) => Promise.resolve().then(fn);
globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(Date.now()), 16);
globalThis.cancelAnimationFrame = clearTimeout;
class Target {
  events = {};
  addEventListener(name, fn, opt) {
    (this.events[name] ??= []).push([fn, opt === true || !!opt?.capture]);
  }
  removeEventListener(name, fn) {
    this.events[name] = (this.events[name] || []).filter(([f]) => f !== fn);
  }
}
Object.assign(window, new Target(), {
  addEventListener: Target.prototype.addEventListener,
  removeEventListener: Target.prototype.removeEventListener,
});
class Node extends Target {
  uid = ++serial;
  get value() {
    return (
      this._value ??
      this.attrs.value ??
      this._defaultValue ??
      (this.localName === "textarea" ? this.textContent : "")
    );
  }
  get defaultValue() {
    return this._defaultValue ?? "";
  }
  set defaultValue(v) {
    const before = this.value;
    this._defaultValue = String(v);
    if (before !== this.value) {
      this.updateCSS = true;
      dirty = true;
    }
  }
  set value(v) {
    if (this.value === String(v)) return;
    this.anchor = undefined;
    this.follow = true;
    this._value = String(v);
    this.caret = undefined;
    cssDirty = dirty = true;
  }
  select() {
    place(this, graphemes(this.value).length, 0);
  }
  get selectionStart() {
    const { chars, lo } = selection(this);
    return chars.slice(0, lo).join("").length;
  }
  get selectionEnd() {
    const { chars, hi } = selection(this);
    return chars.slice(0, hi).join("").length;
  }
  set selectionStart(v) {
    this.setSelectionRange(v, Math.max(v, this.selectionEnd));
  }
  set selectionEnd(v) {
    this.setSelectionRange(Math.min(v, this.selectionStart), v);
  }
  setSelectionRange(start, end, direction) {
    const boundary = (i) => {
      let units = 0,
        count = 0;
      for (const c of graphemes(this.value)) {
        units += c.length;
        if (units > i) break;
        count++;
      }
      return count;
    };
    const a = boundary(Math.min(start, end)),
      b = boundary(end);
    if (direction === "backward") place(this, a, b);
    else place(this, b, a);
  }
  get src() {
    return this.attrs.src || "";
  }
  set src(v) {
    this.setAttribute("src", v);
  }
  get disabled() {
    return this.attrs.disabled != null;
  }
  set disabled(v) {
    if (v) this.setAttribute("disabled", "");
    else this.removeAttribute("disabled");
  }
  get type() {
    return this.attrs.type || "text";
  }
  set type(v) {
    this.setAttribute("type", v);
  }
  get placeholder() {
    return this.attrs.placeholder || "";
  }
  set placeholder(v) {
    this.setAttribute("placeholder", v);
  }
  get scrollTop() {
    return this._offset || 0;
  }
  set scrollTop(y) {
    this._offset = Math.max(0, +y || 0);
    dirty = true;
  }
  focus() {
    focusNode(this);
  }
  blur() {
    if (this === focused) focusNode(null);
  }
  dispatchEvent(e) {
    activate(this, e.type);
    return true;
  }

  set id(v) {
    this.setAttribute("id", v);
  }
  get id() {
    return this.attrs.id || "";
  }
  childNodes = [];
  parentNode = null;
  attrs = {};
  style = new Proxy(
    {
      removeProperty(k) {
        this[k] = "";
      },
      setProperty(k, v) {
        this[k] = v;
      },
    },
    {
      set(o, k, v) {
        if (o[k] === v) return true;
        cssDirty = dirty = true;
        o[k] = v;
        return true;
      },
    },
  );
  constructor(name, type = 1, value = "") {
    super();
    this.tagName = this.nodeName = name.toUpperCase();
    this.localName = name;
    this.nodeType = type;
    this.ownerDocument = window.document;
    this.namespaceURI = "http://www.w3.org/1999/xhtml";
    this.valueText = value;
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes.at(-1) ?? null;
  }
  get nextSibling() {
    let a = this.parentNode?.childNodes;
    return a?.[a.indexOf(this) + 1] ?? null;
  }
  get nodeValue() {
    return this.valueText;
  }
  set nodeValue(v) {
    if (this.valueText === String(v)) return;
    if (!this.valueText !== !String(v)) cssDirty = true;
    this.valueText = String(v);
    dirty = true;
  }
  get textContent() {
    return this.nodeType === 3
      ? this.nodeValue
      : this.childNodes.map((n) => n.textContent).join("");
  }
  set textContent(v) {
    if (this.nodeType === 3) {
      this.nodeValue = v;
      return;
    }
    while (this.firstChild) this.removeChild(this.firstChild);
    if (v != null && v !== "") this.appendChild(document.createTextNode(v));
  }
  appendChild(n) {
    return this.insertBefore(n, null);
  }
  insertBefore(n, before) {
    if (n === before) return n;
    n.parentNode?.removeChild(n);
    let i =
      before == null ? this.childNodes.length : this.childNodes.indexOf(before);
    if (i < 0) throw Error("Missing anchor");
    this.childNodes.splice(i, 0, n);
    n.parentNode = this;
    cssDirty = dirty = true;
    return n;
  }
  removeChild(n) {
    let i = this.childNodes.indexOf(n);
    if (i < 0) throw Error("Missing child");
    this.childNodes.splice(i, 1);
    n.parentNode = null;
    cssDirty = dirty = true;
    return n;
  }
  setAttribute(k, v) {
    if (this.attrs[k] === String(v)) return;
    this.attrs[k] = String(v);
    cssDirty = dirty = true;
  }
  getAttribute(k) {
    return this.attrs[k] ?? null;
  }
  removeAttribute(k) {
    if (!(k in this.attrs)) return;
    delete this.attrs[k];
    cssDirty = dirty = true;
  }
  set className(v) {
    this.setAttribute("class", v);
  }
  get className() {
    return this.attrs.class || "";
  }
}
Object.assign(window, {
  Node,
  Element: Node,
  HTMLElement: Node,
  HTMLIFrameElement: class {},
  SVGElement: class {},
  MathMLElement: class {},
  document: new Node("#document", 9),
});
Object.assign(document, {
  oninput: null,
  createElement: (name) => new Node(name),
  createElementNS: (_, name) => new Node(name),
  createTextNode: (v) => new Node("#text", 3, String(v)),
  createComment: () => new Node("#comment", 8),
  defaultView: window,
  documentElement: new Node("html"),
  body: new Node("body"),
  activeElement: null,
  getElementById: (id) => (id === "app" ? root : null),
  querySelector: (q) => (q === "#app" ? root : null),
});
document.appendChild(document.documentElement).appendChild(document.body);
const root = document.body.appendChild(new Node("div"));
root.setAttribute("id", "app");
function activate(n, type = "click") {
  if (!n) return;
  let path = [];
  for (let p = n; p; p = p.parentNode) path.push(p);
  let e = {
    type,
    target: n,
    button: 0,
    timeStamp: Date.now(),
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.cancelBubble = true;
    },
  };
  for (let cap of [true, false])
    for (let p of cap ? [...path].reverse() : path) {
      e.currentTarget = p;
      for (let [fn, c] of p.events[type] || []) if (c === cap) fn.call(p, e);
      if (e.cancelBubble) return;
    }
}
let dragRegions = [];
let retained = new Map(),
  scrolls = [];
function focusNode(n) {
  if (n === focused) return;
  const prev = focused;
  focused = n || null;
  if (n) n.reveal = true;
  document.activeElement = focused || document.body;
  cssDirty = dirty = true;
  if (prev) {
    activate(prev, "focusout");
    activate(prev, "blur");
    if (prev.changed) {
      prev.changed = false;
      activate(prev, "change");
    }
  }
  if (n) {
    activate(n, "focusin");
    activate(n, "focus");
  }
}
function handle(key, x, y) {
  if (key === "maximized" || key === "restored") {
    Mystic.onMaximize?.(key === "maximized");
    return;
  }
  if (pointer(key, x, y)) return;
  const contains = (b) =>
    x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;
  if (key.startsWith("wheel:") || key === "pageup" || key === "pagedown") {
    let amount = key.startsWith("wheel:")
      ? +key.slice(6)
      : innerHeight * 0.8 * (key === "pageup" ? -1 : 1);
    for (const b of [...scrolls].reverse()) {
      if (x >= 0 && !contains(b)) continue;
      const next = Math.max(0, Math.min(b.max, b.n.scrollTop + amount));
      if (next !== b.n.scrollTop) {
        b.n.scrollTop = next;
        activate(b.n, "scroll");
        break;
      }
    }
    return;
  }
  if (key.startsWith("action:")) {
    const [, id, action] = key.split(":");
    const n = boxes.find((b) => b.n.uid === +id)?.n;
    if (n) {
      focusNode(n);
      if (action === "click") activate(n);
    }
    return;
  }
  if ((key === "tab" || key === "backtab") && boxes.length) {
    const i =
      key === "tab"
        ? focusIndex + 1
        : focusIndex < 0
          ? boxes.length - 1
          : focusIndex - 1;
    focusNode(boxes[(i + boxes.length) % boxes.length].n);
  }
  if (key === "escape") focusNode(null);
  if (isField(focused)) {
    if (key === "enter" && focused.localName === "input") {
      activate(focused, "change");
      focused.changed = false;
    } else edit(focused, key === "space" ? "text: " : key);
  } else if (key === "enter" || key === "space") activate(focused);
  if (x >= 0 || key === "move") {
    const hit = boxes.findLast(contains) || dragRegions.findLast(contains);
    if (key === "move") {
      if (hovered !== hit?.n) {
        if (hovered) hovered.updateCSS = true;
        hovered = hit?.n;
        if (hovered) hovered.updateCSS = true;
        if (globalThis.hoverSiblings) cssDirty = true;
        dirty = true;
      }
    } else {
      if (hit?.n.attrs["data-drag"] != null) {
        nativeWindow("drag");
        return;
      }
      focusNode(hit?.n);
      if (isField(hit?.n)) {
        const n = hit.n;
        const i = fieldHit(n.uid, x, y, "point", 0);
        const anchor = key === "extend" ? selection(n).anchor : i;
        place(n, i, anchor);
        drag = { kind: "select", n, anchor };
      }
      activate(hit?.n);
    }
  }
}

function frame(w, h, x, y, key) {
  dispatchInput(w, h, x, y, key);
  return flushFrame(w, h);
}
function dispatchInput(w, h, x, y, key) {
  for (let [id, t] of [...timers])
    if (t.due <= Date.now() && timers.delete(id)) t.fn();
  if (w !== window.innerWidth || h !== window.innerHeight) {
    Object.assign(window, { innerWidth: w, innerHeight: h });
    cssDirty = dirty = true;
  }
  handle(key, x, y);
}
function flushFrame(w, h) {
  const refresh = cssDirty;
  cssDirty = false;
  const motionOnly = !dirty && globalThis.motionReady;
  if (!dirty && !motionOnly) return false;
  globalThis.motionReady = false;
  dirty = false;
  const next = new Map(),
    buttons = new Map();
  function visit(
    n,
    parent,
    row = false,
    hidden = false,
    inheritChanged = false,
  ) {
    if (n.nodeType === 8 || (n.nodeType === 3 && !n.nodeValue)) return;
    const refreshSelf =
      refresh ||
      inheritChanged ||
      n.updateCSS ||
      n.moving ||
      n.wasMoving ||
      !n.staticStyle;
    const style =
      n.nodeType === 3
        ? {
            fontSize: parent.fontSize,
            color: parent.color,
            textAlign: parent.textAlign || "left",
          }
        : refreshSelf
          ? computed(n, parent)
          : { ...n.staticStyle };
    if (n.nodeType === 1 && refreshSelf) n.staticStyle = { ...style };
    const changed = !!refreshSelf;
    n.wasMoving = n.moving;
    n.updateCSS = false;
    if (style.display === "none" && n !== root) return;
    hidden = hidden || n.attrs["aria-hidden"] === "true";
    if (["auto", "scroll"].includes(parent.overflowY || parent.overflow))
      style.flexShrink ??= "0";
    if (n === root) {
      style.viewport = String(h);
      style.overflowY ??= "auto";
    }
    if (["auto", "scroll"].includes(style.overflowY || style.overflow)) {
      style.offset = String(n.scrollTop);
      buttons.set(n.uid, n);
    }
    if (n.localName === "img") {
      const dims = globalThis.imageSizes?.[n.src.split(":")[1]];
      if (dims && n.src.startsWith("asset:")) {
        style.image = n.src;
        style.intrinsicWidth = String(dims[0]);
        style.intrinsicHeight = String(dims[1]);
        style.width ??= n.attrs.width || String(dims[0]);
        style.height ??= n.attrs.height || String(dims[1]);
      }
    }
    if (isField(n)) {
      if (n.cacheValue !== n.value) {
        n.cacheValue = n.value;
        n.charCount = graphemes(n.value).length;
      }
      if (n.localName === "textarea") {
        style.multi = "1";
        style.height ??= String(
          16 + Number(n.attrs.rows || 4) * parseFloat(style.fontSize) * 1.5,
        );
        style.editorOffset = String(n.scrollTop);
        delete style.offset;
        buttons.set(n.uid, n);
      }
      if (n.follow) {
        style.follow = "1";
        n.follow = false;
      }
      style.anchor = String(n.anchor ?? n.caret ?? n.charCount);
      style.height ??= "40px";
      if (focused === n) {
        style.borderWidth ??= "2px";
        style.borderColor ??= "#23735a";
      }
      style.backgroundColor ??= "white";
      style.field = n.type === "password" ? "•".repeat(n.charCount) : n.value;
      style.hint = n.placeholder;
      style.caret = String(n.caret ?? n.charCount);
    }
    if (
      !hidden &&
      ["button", "input", "textarea", "img"].includes(n.localName)
    ) {
      style.role = n.localName;
      style.label =
        n.attrs["aria-label"] ||
        n.attrs.alt ||
        n.placeholder ||
        (isField(n) ? "" : n.textContent);
      if (n.disabled) style.disabled = "1";
    } else if (!hidden && n.nodeType === 3) {
      style.role = "label";
      style.label = n.nodeValue;
    }
    const children = [];
    const horizontal =
      style.display !== "grid" &&
      (style.flexDirection === "row-reverse" ||
        style.flexDirection === "row" ||
        (style.display === "flex" && !style.flexDirection));
    for (const child of isField(n) ? [] : n.childNodes) {
      const id = visit(
        child,
        style,
        horizontal,
        hidden || n.localName === "button",
        changed,
      );
      if (id) children.push(id);
    }
    const text = n.nodeType === 3 ? n.nodeValue : "";
    if (["button", "input", "textarea"].includes(n.localName) && !n.disabled) {
      buttons.set(n.uid, n);
      style.button = "1";
      if (n === focused) style.focused = "1";
    }
    if (n.attrs["data-drag"] != null) {
      buttons.set(n.uid, n);
      style.button = "1";
    }
    if (row) style.rowChild = "1";
    const last = retained.get(n.uid);
    if (
      !last ||
      last.text !== text ||
      children.length !== last.children.length ||
      children.some((id, i) => id !== last.children[i]) ||
      Object.keys(style).length !== Object.keys(last.style).length ||
      Object.keys(style).some((k) => last.style[k] !== style[k])
    ) {
      nativeNode(n.uid, style, text, children);
    }
    next.set(n.uid, { style, text, children });
    return n.uid;
  }
  if (
    refresh ||
    !document.baseStyle ||
    document.body.moving ||
    document.documentElement.moving
  )
    document.baseStyle = computed(
      document.body,
      computed(document.documentElement),
    );
  visit(root, document.baseStyle);
  const stale = [];
  for (const id of retained.keys()) if (!next.has(id)) stale.push(id);
  retained = next;
  const rects = nativeCommit(root.uid, w, stale);
  boxes = [];
  scrolls = [];
  for (let i = 0; i < rects.length; i += 9) {
    const n = buttons.get(rects[i]);
    if (rects[i + 5] >= 0) n._offset = rects[i + 6];
    (rects[i + 5] >= 0 ? scrolls : boxes).push({
      rawY: rects[i + 7],
      rawHeight: rects[i + 8],
      max: rects[i + 5],
      n,
      x: rects[i + 1],
      y: rects[i + 2],
      w: rects[i + 3],
      h: rects[i + 4],
    });
  }
  dragRegions = boxes.filter((b) => b.n.attrs["data-drag"] != null);
  boxes = boxes.filter((b) => b.n.attrs["data-drag"] == null);
  if (focused && !boxes.some((b) => b.n === focused)) focusNode(null);
  focusIndex = boxes.findIndex((b) => b.n === focused);
  if (focused?.reveal && focusIndex >= 0) {
    const b = boxes[focusIndex];
    focused.reveal = false;
    for (let el = focused.parentNode; el; el = el.parentNode) {
      const sc = scrolls.find((v) => v.n === el);
      if (!sc || !sc.max) continue;
      const delta =
        b.rawY < sc.y
          ? b.rawY - sc.y
          : Math.max(0, b.rawY + b.rawHeight - sc.y - sc.h);
      if (delta) {
        el.scrollTop = Math.min(sc.max, el.scrollTop + delta);
        break;
      }
    }
  }

  return true;
}
function nextWake() {
  if (dirty || globalThis.motionReady) return 0;
  let ms = 2147483647;
  for (const t of timers.values()) ms = Math.min(ms, t.due - Date.now());
  return Math.max(0, Math.ceil(ms));
}
