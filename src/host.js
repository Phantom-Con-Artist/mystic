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
let cssDirty = true,
  focusOrder;
const movingNodes = new Set();
// A mutation marks its path to the root. An unchanged sibling reuses its
// retained children, style and native node. The sheet compiler flags rules
// which can reach outside a changed subtree.
function invalidateNode(n, cascade = true) {
  if (!n) return;
  if (cascade) n.updateCSS = true;
  dirty = true;
  n._own = n._branch = true;
  for (let child = n, p = n.parentNode; p; child = p, p = p.parentNode) {
    p._branch = true;
    if (p.childNodes.length >= 12)
      (p._changedChildren ??= new Set()).add(child);
  }
}
function stateChanged(n) {
  if (!n) return;
  if (
    globalThis.externalSelectors ||
    n === document.documentElement ||
    n === document.body
  )
    cssDirty = dirty = true;
  invalidateNode(n);
}
function childrenChanged(p) {
  p._elementChildren = undefined;
  focusOrder = undefined;
  if (
    globalThis.externalSelectors ||
    p === document.body ||
    p === document.documentElement
  )
    cssDirty = dirty = true;
  // Position-dependent selectors and inline text can change for every child.
  invalidateNode(p, !!globalThis.structuralSelectors);
}
let serial = 0,
  timers = new Map(),
  dirty = true,
  boxes = [],
  focusIndex = -1;
const clockNow = globalThis.nativeNow ?? (() => Date.now());
const frameQueue = new Map();
const frameInterval = 1000 / 60;
let frameDue = Infinity;
function scheduleTimer(repeat, fn, ms, args) {
  if (typeof fn !== "function")
    throw new TypeError("Timer requires a function");
  const delay = Math.min(2147483647, Math.max(repeat ? 1 : 0, Number(ms) || 0));
  timers.set(++serial, {
    fn: () => fn(...args),
    due: clockNow() + delay,
    interval: repeat ? delay : 0,
  });
  return serial;
}
globalThis.setTimeout = (fn, ms, ...args) => scheduleTimer(false, fn, ms, args);
globalThis.setInterval = (fn, ms, ...args) => scheduleTimer(true, fn, ms, args);
globalThis.clearTimeout = globalThis.clearInterval = (id) => {
  timers.delete(id);
};
globalThis.queueMicrotask = (fn) => Promise.resolve().then(fn);
globalThis.requestAnimationFrame = (fn) => {
  if (typeof fn !== "function")
    throw new TypeError("Animation frame requires a callback");
  if (frameDue === Infinity) frameDue = clockNow() + frameInterval;
  frameQueue.set(++serial, fn);
  return serial;
};
globalThis.cancelAnimationFrame = (id) => {
  frameQueue.delete(id);
  if (!frameQueue.size) frameDue = Infinity;
};
function runTimers() {
  const now = clockNow();
  if (timers.size)
    for (const [id, t] of [...timers]) {
      if (t.due > now || !timers.has(id)) continue;
      if (t.interval) t.due = now + t.interval;
      else timers.delete(id);
      t.fn();
    }
  if (frameQueue.size && !document.hidden && now >= frameDue) {
    // All callbacks for a frame receive the same monotonic timestamp.
    // A callback added by another callback runs on the next frame.
    frameDue += frameInterval;
    if (frameDue <= now) frameDue = now + frameInterval;
    for (const [id, fn] of [...frameQueue]) if (frameQueue.delete(id)) fn(now);
    if (!frameQueue.size) frameDue = Infinity;
  }
}

class UIEventBase {
  constructor(type, init = {}) {
    Object.assign(
      this,
      {
        bubbles: false,
        cancelable: false,
        defaultPrevented: false,
        cancelBubble: false,
        timeStamp: clockNow(),
      },
      init,
    );
    this.type = type;
  }
  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }
  stopPropagation() {
    this.cancelBubble = true;
  }
  stopImmediatePropagation() {
    this.stopped = true;
    this.cancelBubble = true;
  }
  composedPath() {
    return this.path?.slice() || [];
  }
}
class Target {
  events = Object.create(null);
  addEventListener(name, fn, opt) {
    if (!fn || opt?.signal?.aborted) return;
    const cap = opt === true || !!opt?.capture;
    const list = (this.events[name] ??= []);
    if (list.some(([f, c]) => f === fn && c === cap)) return;
    list.push([fn, cap, !!opt?.once]);
    opt?.signal?.addEventListener(
      "abort",
      () => this.removeEventListener(name, fn, cap),
      { once: true },
    );
    if (name === "click" && this.nodeType === 1) invalidateNode(this, false);
  }
  removeEventListener(name, fn, opt) {
    const cap = opt === true || !!opt?.capture;
    if (name === "click" && this.nodeType === 1) invalidateNode(this, false);
    this.events[name] = (this.events[name] || []).filter(
      ([f, c]) => f !== fn || c !== cap,
    );
  }
  dispatchEvent(e) {
    const path = [];
    for (let p = this; p; p = p.parentNode) path.push(p);
    if (path.at(-1) === document) path.push(window);
    e.target = this;
    e.path = path;
    try {
      for (const capture of [true, false]) {
        for (const p of capture ? [...path].reverse() : path) {
          if (p !== this && !capture && !e.bubbles) break;
          e.currentTarget = p;
          e.eventPhase = p === this ? 2 : capture ? 1 : 3;
          for (const [fn, cap, once] of [...(p.events[e.type] || [])]) {
            if (cap !== capture) continue;
            if (once) p.removeEventListener(e.type, fn, cap);
            if (typeof fn === "function") fn.call(p, e);
            else fn.handleEvent(e);
            if (e.stopped) break;
          }
          if (
            !capture &&
            !e.stopped &&
            typeof p["on" + e.type] === "function" &&
            p["on" + e.type](e) === false
          )
            e.preventDefault();
          if (e.cancelBubble && !(capture && p === this && !e.stopped))
            return !e.defaultPrevented;
        }
      }
      return !e.defaultPrevented;
    } finally {
      e.currentTarget = null;
      e.eventPhase = 0;
    }
  }
}
Object.assign(window, new Target(), {
  EventTarget: Target,
  Event: UIEventBase,
  CustomEvent: UIEventBase,
  MouseEvent: UIEventBase,
  PointerEvent: UIEventBase,
  CompositionEvent: UIEventBase,
  FocusEvent: UIEventBase,
  KeyboardEvent: UIEventBase,
  PopStateEvent: UIEventBase,
  InputEvent: UIEventBase,
  addEventListener: Target.prototype.addEventListener.bind(window),
  removeEventListener: Target.prototype.removeEventListener.bind(window),
  dispatchEvent: Target.prototype.dispatchEvent.bind(window),
  invalidateCanvas: (n) => invalidateNode(n, false),
  invalidateControl: stateChanged,
  invalidateDOM: () => {
    cssDirty = dirty = true;
  },
});
const visualUpdates = new Set();
let retainedButtons = new Map();
const supportedCSS = new Set(
  "transform transformOrigin width height minHeight maxHeight background backgroundColor color opacity visibility position display fontSize letterSpacing lineHeight left right top bottom borderRadius borderWidth borderColor margin marginTop marginLeft marginRight marginBottom padding paddingTop paddingLeft paddingRight paddingBottom zIndex overflow boxShadow".split(
    " ",
  ),
);
class Node extends Target {
  uid = ++serial;
  _styled = false;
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
      stateChanged(this);
    }
  }
  set value(v) {
    if (this.value === String(v)) return;
    this.anchor = undefined;
    this.follow = true;
    this._value = String(v);
    this.caret = undefined;
    stateChanged(this);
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
    return this.attrs.type || (this.localName === "button" ? "submit" : "text");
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
  get scrollLeft() {
    return this._offsetX || 0;
  }
  set scrollLeft(x) {
    const value = Math.max(0, +x || 0);
    if (this.scrollLeft === value) return;
    this._offsetX = value;
    if (this._computed?.offsetX != null && retained.has(this.uid))
      visualUpdates.add(this);
    else invalidateNode(this, false);
  }
  get scrollTop() {
    return this._offset || 0;
  }
  set scrollTop(y) {
    const value = Math.max(0, +y || 0);
    if (this.scrollTop === value) return;
    this._offset = value;
    if (this._computed?.offset != null && retained.has(this.uid))
      visualUpdates.add(this);
    else invalidateNode(this, false);
  }
  focus() {
    focusNode(this);
  }
  blur() {
    if (this === focused) focusNode(null);
  }

  set id(v) {
    this.setAttribute("id", v);
  }
  get id() {
    return this.attrs.id || "";
  }
  childNodes = [];
  parentNode = null;
  attrs = Object.create(null);
  style = new Proxy(
    {
      getPropertyValue(k) {
        return this[k] || "";
      },
      removeProperty(k) {
        this[k] = "";
      },
      setProperty(k, v) {
        this[k] = v;
      },
    },
    {
      has(o, k) {
        return k in o || supportedCSS.has(k);
      },
      get(o, k) {
        return o[k] ?? (supportedCSS.has(k) ? "" : undefined);
      },
      set(o, k, v) {
        if (k === "cssText" && window.parseStyle) {
          window.parseStyle(o._owner, String(v));
          return true;
        }
        if (typeof v === "number") v = String(v);
        if (o[k] === v || (v === "" && o[k] == null)) return true;
        const node = o._owner;
        node._styled = true;
        if (
          (k === "transform" || k === "opacity") &&
          v != null &&
          node._computed &&
          !node._cssMotion &&
          !node.moving &&
          retained.has(node.uid)
        ) {
          visualUpdates.add(node);
          node._visual = true;
        } else {
          invalidateNode(node);
        }
        o[k] = v;
        return true;
      },
    },
  );
  constructor(name, type = 1, value = "") {
    super();
    Object.defineProperty(this.style, "_owner", { value: this });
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
    if (!this.valueText !== !String(v)) stateChanged(this.parentNode);
    window.reportMutation?.(this, "characterData", {
      oldValue: this.valueText,
    });
    this.valueText = String(v);
    invalidateNode(this, false);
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
    if (n === this || n.contains?.(this))
      throw new Error("Invalid cyclic insertion");
    if (n.nodeType === 11) {
      for (const c of [...n.childNodes]) this.insertBefore(c, before);
      return n;
    }

    if (before != null && before.parentNode !== this)
      throw Error("Missing anchor");
    n.parentNode?.removeChild(n);
    let i =
      before == null ? this.childNodes.length : this.childNodes.indexOf(before);
    if (i < 0) throw Error("Missing anchor");
    this.childNodes.splice(i, 0, n);
    n.parentNode = this;
    n.updateCSS = true;
    window.reportMutation?.(this, "childList", { addedNodes: [n] });
    childrenChanged(this);
    return n;
  }
  removeChild(n) {
    let i = this.childNodes.indexOf(n);
    if (i < 0) throw Error("Missing child");
    this.childNodes.splice(i, 1);
    n.parentNode = null;
    window.reportMutation?.(this, "childList", { removedNodes: [n] });
    childrenChanged(this);
    return n;
  }
  setAttribute(k, v) {
    if (this.attrs[k] === String(v) && this.localName !== "canvas") return;
    window.reportMutation?.(this, "attributes", {
      attributeName: k,
      oldValue: this.getAttribute(k),
    });
    this.attrs[k] = String(v);
    if (this.localName === "canvas" && (k === "width" || k === "height"))
      this._ctx?.reset();
    if (k === "tabindex") focusOrder = undefined;
    if (k === "style") window.parseStyle?.(this, String(v));
    stateChanged(this);
  }
  getAttribute(k) {
    return this.attrs[k] ?? null;
  }
  removeAttribute(k) {
    if (!(k in this.attrs)) return;
    window.reportMutation?.(this, "attributes", {
      attributeName: k,
      oldValue: this.getAttribute(k),
    });
    delete this.attrs[k];
    if (this.localName === "canvas" && (k === "width" || k === "height"))
      this._ctx?.reset();
    if (k === "tabindex") focusOrder = undefined;
    if (k === "style") window.parseStyle?.(this, "");
    stateChanged(this);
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
  createElementNS: (namespaceURI, name) =>
    Object.assign(new Node(name), { namespaceURI }),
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

const isToggle = (n) =>
  n?.localName === "input" && ["checkbox", "radio"].includes(n.type);
function submitForm(form, submitter) {
  if (!form) return;
  if (
    !form.noValidate &&
    !submitter?.formNoValidate &&
    form.reportValidity &&
    !form.reportValidity()
  )
    return;
  activate(form, "submit", { submitter });
}
function activate(n, type = "click", options = {}, target = n) {
  if (!n || (type === "click" && n.disabled)) return false;
  const toggle = type === "click" && isToggle(n);
  const prev = n.checked;
  if (toggle) {
    n._checked = n.type === "radio" || !prev;
    stateChanged(n);
  }
  const e = new UIEventBase(type, {
    button: 0,
    bubbles: ![
      "focus",
      "blur",
      "invalid",
      "mouseenter",
      "mouseleave",
      "pointerenter",
      "pointerleave",
      "scroll",
    ].includes(type),
    cancelable: true,
    ...options,
  });
  if (!target.dispatchEvent(e)) {
    if (toggle) n.checked = prev;
    return false;
  }
  if (toggle) {
    if (n.type === "radio" && n.name)
      for (const radio of (n.form || document).querySelectorAll("input"))
        if (radio !== n && radio.type === "radio" && radio.name === n.name)
          radio.checked = false;
    activate(n, "input");
    activate(n, "change");
  }
  if (type === "click") {
    window.formClick?.(n);
    if (n.localName === "button" && n.type === "submit") submitForm(n.form, n);
    if (n.localName === "a" && n.href) {
      if (new URL(n.href).origin === location.origin) location.assign(n.href);
      else console.warn("External navigation disabled");
    }
  }
  return true;
}
Object.assign(window, { activate, submitForm });
let dragRegions = [];
let retained = new Map(),
  scrolls = [];
function focusNode(n) {
  if (n === focused) return;
  const prev = focused;
  if (prev?._preedit) completeComposition(prev, "");
  focused = n || null;
  if (n) n.reveal = true;
  document.activeElement = focused || document.body;
  stateChanged(prev);
  stateChanged(n);
  if (globalThis.focusWithin) cssDirty = dirty = true;
  if (prev) {
    if (prev.localName === "select" && n?.localName !== "option")
      prev._expanded = false;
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
  if (key && window.lifecycleInput?.(key)) return;
  if (
    key === "release" ||
    key === "cancel" ||
    key === "move" ||
    (x >= 0 && !key.startsWith("wheel:"))
  ) {
    return pointerInput(key, x, y);
  }
  if (key && !key.startsWith("wheel:") && !key.startsWith("action:")) {
    if (!window.keyboardMode && focused) stateChanged(focused);
    window.keyboardMode = true;
  }
  if (key === "maximized" || key === "restored") {
    Mystic.onMaximize?.(key === "maximized");
    return;
  }
  if (
    key &&
    x < 0 &&
    !["release", "move"].includes(key) &&
    !key.startsWith("action:") &&
    !key.startsWith("wheel:")
  ) {
    const k = key.replace(/^shift:/, "");
    const name = k.startsWith("text:")
      ? k.slice(5)
      : {
          enter: "Enter",
          space: " ",
          escape: "Escape",
          tab: "Tab",
          backtab: "Tab",
          left: "ArrowLeft",
          right: "ArrowRight",
          up: "ArrowUp",
          down: "ArrowDown",
          backspace: "Backspace",
          delete: "Delete",
          home: "Home",
          end: "End",
          pageup: "PageUp",
          pagedown: "PageDown",
          all: "a",
          copy: "c",
          cut: "x",
          paste: "v",
          undo: "z",
          redo: "y",
        }[k] || k;
    if (
      !activate(focused || document.body, "keydown", {
        key: name,
        isComposing: !!focused?._preedit,
        ctrlKey: ["all", "copy", "cut", "paste", "undo", "redo"].includes(k),
        shiftKey: key === "backtab" || key.startsWith("shift:"),
      })
    )
      return;
  }
  const contains = (b) =>
    x >= b.x &&
    x < b.x + b.w &&
    y >= b.y &&
    y < b.y + b.h &&
    (!b.mapped || nativeContains(b.n.uid, x, y));
  if (key.startsWith("wheel:") || key === "pageup" || key === "pagedown") {
    const [dy, dx = 0] = key.slice(6).split(",").map(Number);
    let amount = key.startsWith("wheel:")
      ? dy
      : innerHeight * 0.8 * (key === "pageup" ? -1 : 1);
    if (key.startsWith("wheel:")) {
      const target =
        document.elementFromPoint(x, y) ||
        boxes.findLast(contains)?.n ||
        scrolls.findLast(contains)?.n ||
        root;
      if (
        !activate(target, "wheel", {
          clientX: x,
          clientY: y,
          deltaX: dx,
          deltaY: amount,
          deltaMode: 0,
        })
      )
        return;
    }
    for (const b of [...scrolls].reverse()) {
      if (x >= 0 && !contains(b)) continue;
      const next = Math.max(0, Math.min(b.max, b.n.scrollTop + amount));
      const left = Math.max(0, Math.min(b.maxX, b.n.scrollLeft + dx));
      if (next !== b.n.scrollTop || left !== b.n.scrollLeft) {
        b.n.scrollTop = next;
        b.n.scrollLeft = left;
        notifyScroll(b.n);
        break;
      }
    }
    return;
  }
  if (key.startsWith("action:")) {
    const [, id, action] = key.split(":");
    const n = retainedButtons.get(+id);
    if (n) {
      focusNode(n);
      if (action === "click") activate(n);
    }
    return;
  }
  if (key === "tab" || key === "backtab") {
    // Keep DOM tab order independent of paint order and viewport culling.
    if (!focusOrder) {
      const pending = [document.body],
        targets = [];
      while (pending.length) {
        const n = pending.pop();
        if (n.nodeType !== 1) continue;
        if (
          retained.get(n.uid)?.style.button &&
          n.attrs["data-drag"] == null &&
          !(Number(n.attrs.tabindex) < 0)
        )
          targets.push(n);
        for (let i = n.childNodes.length - 1; i >= 0; i--)
          pending.push(n.childNodes[i]);
      }
      const priority = (n) =>
        +n.attrs.tabindex > 0 ? +n.attrs.tabindex : Infinity;
      focusOrder = targets.sort((a, b) => priority(a) - priority(b));
    }
    if (focusOrder.length) {
      const i = focusOrder.indexOf(focused);
      const step =
        key === "tab" ? i + 1 : i < 0 ? focusOrder.length - 1 : i - 1;
      focusNode(focusOrder[(step + focusOrder.length) % focusOrder.length]);
    }
  }
  if (focused?._preedit && key) {
    if (key === "escape") completeComposition(focused, "");
    return;
  }
  if (key && window.formKey?.(focused, key)) return;
  if (key === "escape") focusNode(null);
  if (isField(focused)) {
    if (key === "enter" && focused.localName === "input") {
      activate(focused, "change");
      focused.changed = false;
      submitForm(
        focused.form,
        focused.form?.querySelector("button:not([type=button])"),
      );
    } else edit(focused, key === "space" ? "text: " : key);
  } else if (key === "enter" || key === "space") activate(focused);
}

function frame(w, h, x, y, key) {
  dispatchInput(w, h, x, y, key);
  return flushFrame(w, h);
}
function dispatchInput(w, h, x, y, key, scale = 1) {
  runTimers();
  if (
    w !== window.innerWidth ||
    h !== window.innerHeight ||
    scale !== window.devicePixelRatio
  ) {
    Object.assign(window, {
      innerWidth: w,
      innerHeight: h,
      devicePixelRatio: scale,
    });
    window.dispatchEvent(new Event("resize"));
    cssDirty = dirty = true;
  }
  handle(key, x, y);
}
// Keep DOM identity intact while shaping adjacent inline runs as one paragraph.
function caseText(t, s) {
  switch (s.textTransform) {
    case "uppercase":
      return t.toUpperCase();
    case "lowercase":
      return t.toLowerCase();
    case "capitalize":
      return t.replace(/(^|\s)\S/g, (c) => c.toUpperCase());
    default:
      return t;
  }
}
function normalizeText(value, whiteSpace) {
  if (
    whiteSpace === "pre" ||
    whiteSpace === "pre-wrap" ||
    whiteSpace === "break-spaces"
  )
    return value;
  if (whiteSpace === "pre-line")
    return value
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+/g, " ")
      .replace(/ *\n */g, "\n");
  return value.replace(/[ \r\n\t]+/g, " ");
}
function flowChildren(n, style) {
  const nodes = n.childNodes;
  if (nodes.length < 2 && nodes[0]?.localName !== "br") return nodes;
  if (["flex", "grid"].includes(style.display))
    return nodes.filter(
      (c) => c.nodeType !== 3 || !/^[ \n\t\r]+$/.test(c.nodeValue),
    );
  if (
    !nodes.some((c) => c.nodeType === 3 || c.localName === "br") &&
    n.localName !== "p"
  )
    return nodes;
  const runs = {};
  let count = 0,
    text = "";
  function append(content, s) {
    if (!content) return;
    content = caseText(content, s);
    runs["weight" + count] = s.fontWeight;
    runs["slant" + count] = s.fontStyle;
    runs["run" + count] = content;
    runs["size" + count] = s.fontSize;
    runs["ink" + count] = s.color;
    text += content;
    count++;
  }
  function collect(c, s) {
    if (c.nodeType === 8) return true;
    if (c.nodeType === 3) {
      let value = normalizeText(c.nodeValue, s.whiteSpace);
      if (!["pre", "pre-wrap", "break-spaces"].includes(s.whiteSpace)) {
        if (!text || /[ \n]$/.test(text)) value = value.replace(/^ /, "");
      }
      append(value, s);
      return true;
    }
    if (c.localName === "br") {
      append("\n", s);
      return true;
    }
    if (
      !["span", "strong", "b", "em", "i", "small", "code", "time"].includes(
        c.localName,
      ) ||
      c.onclick ||
      c.events.click?.length ||
      c.attrs.tabindex != null
    )
      return false;
    const current = computed(c, s);
    if (current.display === "none" || c.attrs.hidden != null) return true;
    if (
      (current.display && current.display !== "inline") ||
      current.position ||
      current.backgroundColor ||
      current.width ||
      current.paddingLeft
    )
      return false;
    c._computed = current;
    return c.childNodes.every((child) => collect(child, current));
  }
  if (!nodes.every((c) => collect(c, style))) return nodes;
  const leaf = (n._paragraph ??= document.createTextNode(""));
  leaf._branch = true;
  leaf.valueText = text;
  leaf.runs = runs;
  return [leaf];
}

function flushFrame(w, h) {
  // Compositor-only writes retain the layout tree and existing hit targets.
  if (
    !dirty &&
    !globalThis.motionReady &&
    visualUpdates.size &&
    document.body.childNodes.length === 1 &&
    document.body.firstChild === root
  ) {
    for (const n of visualUpdates) {
      const entry = retained.get(n.uid);
      if (!entry) continue;
      const s = entry.style;
      if (n._visual) {
        n._visual = false;
        const opacity = n.style.opacity || n._baseOpacity;
        const transform = n.style.transform || n._baseTransform;
        if (opacity) s.opacity = n.staticStyle.opacity = opacity;
        else {
          delete s.opacity;
          delete n.staticStyle.opacity;
        }
        if (transform) s.transform = n.staticStyle.transform = transform;
        else {
          delete s.transform;
          delete n.staticStyle.transform;
        }
      }
      if (s.offset != null) s.offset = String(n.scrollTop);
      if (s.offsetX != null) s.offsetX = String(n.scrollLeft);
      nativeVisual(
        n.uid,
        s.transform || "",
        +(s.opacity ?? 1),
        +s.offset || 0,
        +s.offsetX || 0,
      );
    }
    visualUpdates.clear();
    return commitFrame(root.uid, w, retainedButtons);
  }
  if (visualUpdates.size) {
    dirty = true;
    for (const n of visualUpdates) {
      invalidateNode(n, n._visual === true);
      n._visual = false;
    }
  }
  visualUpdates.clear();
  const container =
    document.body.childNodes.length === 1 && document.body.firstChild === root
      ? root
      : document.body;
  const refresh = cssDirty || !retained.has(container.uid);
  cssDirty = false;
  const motionOnly = !dirty && globalThis.motionReady;
  if (!dirty && !motionOnly) return false;
  for (const node of movingNodes) invalidateNode(node);
  globalThis.motionReady = false;
  dirty = false;
  beginStyles();
  const started = window.traceLayout ? nativeNow() : 0;
  const next = refresh ? new Map() : retained,
    buttons = refresh ? new Map() : retainedButtons,
    detached = [],
    touched = new Set();
  if (refresh) {
    movingNodes.clear();
    focusOrder = undefined;
  }
  const elementTemplates = new WeakMap(),
    textTemplates = new WeakMap();
  const buildOrder = refresh ? [] : null;
  function instantiate(n, parent, style, text, children) {
    if (
      typeof nativeInstance !== "function" ||
      n.runs ||
      style.image ||
      style.field != null ||
      style.offset != null
    )
      return false;
    const textNode = n.nodeType === 3,
      lookup = textNode ? textTemplates : elementTemplates;
    const template = stylePass.tokens.get(textNode ? parent : style);
    if (!template) return false;
    const original = lookup.get(template);
    if (!original) {
      lookup.set(template, { id: n.uid, style });
      return false;
    }
    // Generated roles, a button's focus and inherited flex box flags may
    // differ even if selector matching reused the same style template.
    const base = original.style;
    if (Object.keys(style).length !== Object.keys(base).length) return false;
    for (const k in style)
      if (k !== "label" && base[k] !== style[k]) return false;
    return nativeInstance(
      n.uid,
      original.id,
      style.label || "",
      text,
      children,
    );
  }
  function visit(
    n,
    parent,
    row = false,
    hidden = false,
    inheritChanged = false,
  ) {
    if (
      n.nodeType === 8 ||
      (n.nodeType === 3 &&
        (!n.nodeValue ||
          (!n.runs &&
            /^(normal|nowrap)$/.test(parent.whiteSpace || "normal") &&
            /^[ \t\r\n]+$/.test(n.nodeValue))))
    )
      return;
    const last = retained.get(n.uid);
    if (!refresh && last && !inheritChanged && !n._branch && !n.updateCSS)
      return n.uid;
    const changedChildren = n._changedChildren;
    n._changedChildren = undefined;
    // A large list with stable membership needs only its changed rows. If a
    // row's visibility or CSS order changes, reconcile the complete child list.
    if (
      !refresh &&
      !inheritChanged &&
      !n._own &&
      !n.updateCSS &&
      last?.indexed &&
      changedChildren?.size
    ) {
      let stable = true;
      for (const child of changedChildren) {
        const old = retained.get(child.uid);
        if (!old) {
          stable = false;
          break;
        }
        const order = old.style.order;
        const id = visit(
          child,
          last.style,
          last.horizontal,
          last.hidden,
          false,
        );
        if (!id || next.get(id).style.order !== order) {
          if (!id) child._branch = true;
          stable = false;
          break;
        }
      }
      if (stable) {
        n._branch = false;
        return n.uid;
      }
    }
    n._branch = n._own = false;
    buttons.delete(n.uid);
    movingNodes.delete(n);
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
            fontWeight: parent.fontWeight,
            fontStyle: parent.fontStyle,
            letterSpacing: parent.letterSpacing,
            textDecoration: parent.textDecoration,
            wordBreak: parent.wordBreak,
            textOverflow: parent.textOverflow || "clip",
            color: parent.color,
            textAlign: parent.textAlign || "left",
            lineHeight: parent.lineHeight || "normal",
            whiteSpace: parent.whiteSpace || "normal",
            ...n.runs,
          }
        : refreshSelf
          ? computed(n, parent)
          : { ...n.staticStyle };
    if (n.nodeType === 1 && refreshSelf) n.staticStyle = { ...style };
    const changed = !!refreshSelf;
    n.wasMoving = n.moving;
    n.updateCSS = false;
    if (
      (style.display === "none" ||
        n.attrs.hidden != null ||
        n.type === "hidden" ||
        ["style", "script", "template", "head"].includes(n.localName)) &&
      n !== root
    )
      return;
    if (n.moving) movingNodes.add(n);
    if (style.visibility === "hidden") style.opacity = "0";
    n._computed = style;
    if (buildOrder && n.nodeType === 1) buildOrder.push(n);
    if (
      style.display === "grid" &&
      style.gridTemplateColumns?.startsWith("repeat(auto-") &&
      !row &&
      parent.display !== "grid" &&
      !style.width &&
      !style.maxWidth &&
      (!parent.alignItems || parent.alignItems === "stretch")
    )
      style.maxWidth = "100%";
    if (
      n.localName === "select" ||
      n.localName === "option" ||
      n.localName === "input"
    )
      window.formStyle?.(n, style);
    if (isToggle(n)) {
      style.width ??= "20px";
      style.height ??= "20px";
      style.borderRadius ??= n.type === "radio" ? "10" : "4";
      style.backgroundColor ??= n.checked ? "#175742" : "#ffffff";
      style.borderWidth ??= "1";
      style.borderColor ??= "#71867a";
      style.toggle = n.checked ? "on" : "off";
    }
    if (n.localName === "a") {
      style.color = style.color === parent.color ? "#21589c" : style.color;
    }

    hidden = hidden || n.attrs["aria-hidden"] === "true";
    if (
      ["auto", "scroll"].includes(
        (row ? parent.overflowX : parent.overflowY) || parent.overflow,
      )
    )
      style.flexShrink ??= "0";
    if (n === root) {
      style.viewport = String(h);
      style.overflowY ??= style.overflow || "auto";
    }
    if (
      ["auto", "scroll"].includes(style.overflowX || style.overflow) &&
      n.localName !== "textarea"
    ) {
      style.offsetX = String(n.scrollLeft);
      buttons.set(n.uid, n);
    }
    if (["auto", "scroll"].includes(style.overflowY || style.overflow)) {
      style.offset = String(n.scrollTop);
      buttons.set(n.uid, n);
    }
    if (n.localName === "canvas") {
      style.width ??= String(n.width);
      style.height ??= String(n.height);
      if (n._ctx?.png && n.width && n.height)
        style.image = "canvas:" + n.uid + ":" + n._revision;
      if (!hidden && n.attrs["aria-label"]) {
        style.role = "img";
        style.label = n.attrs["aria-label"];
      }
    }
    if (n.localName === "svg") {
      style.width ??= n.attrs.width || "24";
      style.height ??= n.attrs.height || "24";
      const markup = n.outerHTML
        .replace(
          /^<svg(?=[ >])/,
          n.attrs.xmlns ? "<svg" : '<svg xmlns="http://www.w3.org/2000/svg"',
        )
        .replace(/currentColor/g, style.color || "#000000");
      if (markup.length <= 262144) style.image = "svg:" + markup;
      if (!hidden && n.attrs["aria-label"]) {
        style.role = "img";
        style.label = n.attrs["aria-label"];
      }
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
      if (n._preedit) previewComposition(n, style);
    }
    if (
      !hidden &&
      ["button", "a", "input", "textarea", "img", "select", "option"].includes(
        n.localName,
      )
    ) {
      style.role =
        isToggle(n) || n.type === "range"
          ? n.type
          : n.localName === "option" ||
              (n.localName === "input" && style.choice)
            ? "button"
            : n.localName;
      style.label =
        n.attrs["aria-label"] ||
        n.attrs.alt ||
        style.choice ||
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
    for (const child of isField(n) ||
    (n.localName === "select" && !n._expanded && !n.multiple) ||
    n.localName === "svg" ||
    n.localName === "canvas"
      ? []
      : flowChildren(n, style)) {
      const id = visit(
        child,
        style,
        horizontal,
        hidden || n.localName === "button",
        changed,
      );
      if (id) children.push(id);
    }
    if (children.some((id) => next.get(id).style.order))
      children.sort(
        (a, b) =>
          (+next.get(a).style.order || 0) - (+next.get(b).style.order || 0),
      );
    const text =
      n.nodeType === 3
        ? n.runs
          ? n.nodeValue
          : caseText(normalizeText(n.nodeValue, parent.whiteSpace), parent)
        : "";
    if (
      ([
        "button",
        "input",
        "textarea",
        "a",
        "option",
        "select",
        "label",
      ].includes(n.localName) ||
        n.attrs.tabindex != null ||
        n.attrs.role === "button" ||
        (n !== root &&
          n !== document.body &&
          (n.onclick || n.events.click?.length))) &&
      !n.disabled &&
      style.pointerEvents !== "none" &&
      style.visibility !== "hidden"
    ) {
      buttons.set(n.uid, n);
      style.button = "1";
      if (n === focused) style.focused = "1";
    }
    if (n.attrs["data-drag"] != null) {
      buttons.set(n.uid, n);
      style.button = "1";
    }
    if (row) style.rowChild = "1";
    if (
      !refresh &&
      last &&
      (last.children.length !== children.length ||
        children.some((id, i) => id !== last.children[i]))
    ) {
      const keep = new Set(children);
      for (const child of last.children)
        if (!keep.has(child)) detached.push(child);
    }
    if (
      !last ||
      last.text !== text ||
      children.length !== last.children.length ||
      children.some((id, i) => id !== last.children[i]) ||
      Object.keys(style).length !== Object.keys(last.style).length ||
      Object.keys(style).some((k) => last.style[k] !== style[k])
    ) {
      if (last || !instantiate(n, parent, style, text, children))
        nativeNode(n.uid, style, text, children);
    }
    if (last?.style.button !== style.button) focusOrder = undefined;
    const indexed =
      n.childNodes.length >= 12 &&
      !style.role &&
      !n._paragraph &&
      n.childNodes.length === children.length &&
      n.childNodes.every((c) => c.nodeType === 1);
    touched.add(n.uid);
    next.set(n.uid, {
      node: n,
      style,
      text,
      children,
      horizontal,
      hidden,
      indexed,
    });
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
  visit(container, document.baseStyle);
  stylePass = undefined;
  const stale = [];
  if (refresh) {
    for (const id of retained.keys()) if (!next.has(id)) stale.push(id);
  } else {
    // Wait until reparenting has finished. A moved node can be reachable
    // through both the old parent's stale child list and the new parent.
    while (detached.length) {
      const id = detached.pop(),
        old = retained.get(id);
      if (!old || touched.has(id)) continue;
      for (const child of old.children) detached.push(child);
      movingNodes.delete(old.node);
      buttons.delete(id);
      retained.delete(id);
      stale.push(id);
    }
  }
  if (stale.length) focusOrder = undefined;
  if (buildOrder) {
    focusOrder = buildOrder.filter(
      (n) =>
        n._computed.button &&
        n.attrs["data-drag"] == null &&
        !(+n.attrs.tabindex < 0),
    );
    if (focusOrder.some((n) => +n.attrs.tabindex > 0)) {
      const priority = (n) =>
        +n.attrs.tabindex > 0 ? +n.attrs.tabindex : Infinity;
      focusOrder.sort((a, b) => priority(a) - priority(b));
    }
  }
  retained = next;
  retainedButtons = buttons;
  document._branch =
    document.body._branch =
    document.documentElement._branch =
      false;
  document.body._changedChildren = document.documentElement._changedChildren =
    undefined;
  if (window.traceLayout)
    print(
      "visit_ms " +
        (nativeNow() - started) +
        " " +
        touched.size +
        " " +
        retained.size,
    );
  return commitFrame(container.uid, w, buttons, stale);
}
function commitFrame(container, w, buttons, stale = []) {
  const start = window.traceLayout ? nativeNow() : 0;
  const rects = nativeCommit(container, w, stale);
  const layout = window.traceLayout ? nativeNow() : 0;
  boxes = [];
  scrolls = [];
  for (let i = 0; i < rects.length; i += 14) {
    const n = buttons.get(rects[i]);
    if (rects[i + 5] >= 0) {
      n._offset = rects[i + 6];
      n._maxScroll = rects[i + 5];
      n._offsetX = rects[i + 10];
      n._maxScrollX = rects[i + 9];
    }
    (rects[i + 5] >= 0 ? scrolls : boxes).push({
      rawY: rects[i + 7],
      rawHeight: rects[i + 8],
      rawX: rects[i + 11],
      rawWidth: rects[i + 12],
      mapped: !!rects[i + 13],
      maxX: rects[i + 9],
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
  if (focused && !retained.get(focused.uid)?.style.button) focusNode(null);
  focusIndex = boxes.findIndex((b) => b.n === focused);
  if (focused?.reveal && focusIndex >= 0) {
    const b = boxes[focusIndex];
    focused.reveal = false;
    for (let el = focused.parentNode; el; el = el.parentNode) {
      const sc = scrolls.find((v) => v.n === el);
      if (!sc || (!sc.max && !sc.maxX)) continue;
      const delta =
        b.rawY < sc.y
          ? b.rawY - sc.y
          : Math.max(0, b.rawY + b.rawHeight - sc.y - sc.h);
      const horizontal =
        b.rawX < sc.x
          ? b.rawX - sc.x
          : Math.max(0, b.rawX + b.rawWidth - sc.x - sc.w);
      if ((delta && sc.max) || (horizontal && sc.maxX)) {
        el.scrollTop = Math.min(sc.max, el.scrollTop + delta);
        el.scrollLeft = Math.min(sc.maxX, el.scrollLeft + horizontal);
        break;
      }
    }
  }

  window.reportLayout?.();
  if (window.traceLayout)
    print(
      "layout_ms " +
        (layout - start) +
        " " +
        (nativeNow() - layout) +
        " " +
        rects.length / 14,
    );
  return true;
}
function nextWake() {
  if (dirty || globalThis.motionReady || visualUpdates.size) return 0;
  const now = clockNow();
  let ms = document.hidden ? 2147483647 : Math.min(2147483647, frameDue - now);
  for (const t of timers.values()) ms = Math.min(ms, t.due - now);
  return Math.max(0, Math.ceil(ms));
}

// HTML entity tables and browser-targeted packages use binary strings.
window.atob = (input) => {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let data = String(input).replace(/[\t\n\f\r ]/g, "");
  if (data.length % 4 === 0) data = data.replace(/==?$/, "");
  if (data.length % 4 === 1) throw new TypeError("Invalid base64");
  let bits = 0,
    value = 0,
    output = "";
  for (const c of data) {
    const index = alphabet.indexOf(c);
    if (index < 0) throw new TypeError("Invalid base64");
    value = (value << 6) | index;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output += String.fromCharCode((value >> bits) & 255);
    }
  }
  return output;
};
