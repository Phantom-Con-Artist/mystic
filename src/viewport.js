// Window scrolling is backed by the root scroll container in the native scene.
const root = document.body.firstChild;
window.Window = class Window {
  static [Symbol.hasInstance](v) {
    return v === window;
  }
};
for (const [type, name] of Object.entries({
  HTMLInputElement: "input",
  HTMLTextAreaElement: "textarea",
  HTMLSelectElement: "select",
  HTMLAnchorElement: "a",
  HTMLCanvasElement: "canvas",
  HTMLImageElement: "img",
  HTMLButtonElement: "button",
  HTMLFormElement: "form",
})) {
  window[type] = class {
    static [Symbol.hasInstance](v) {
      return v?.localName === name;
    }
  };
}
Object.assign(window, {
  scrollTo(arg, y) {
    const { left, top } = typeof arg === "object" ? arg : { left: arg, top: y };
    const value = (v, initial, limit) =>
      v == null ? initial : Math.max(0, Math.min(+v || 0, limit ?? Infinity));
    const x = value(left, root.scrollLeft, root._maxScrollX);
    const next = value(top, root.scrollTop, root._maxScroll);
    if (x !== root.scrollLeft || next !== root.scrollTop) {
      root.scrollTo(x, next);
      window.dispatchEvent(new Event("scroll"));
    }
  },
  scrollBy(arg, y) {
    const { left, top } = typeof arg === "object" ? arg : { left: arg, top: y };
    window.scrollTo(
      root.scrollLeft + (+left || 0),
      root.scrollTop + (+top || 0),
    );
  },
  WheelEvent: class WheelEvent extends Event {
    constructor(type, options = {}) {
      super(type, { deltaX: 0, deltaY: 0, deltaMode: 0, ...options });
    }
  },
});
window.scroll = window.scrollTo;
for (const key of ["scrollX", "pageXOffset"])
  Object.defineProperty(window, key, { get: () => root.scrollLeft });
for (const key of ["scrollY", "pageYOffset"])
  Object.defineProperty(window, key, { get: () => root.scrollTop });
Object.defineProperty(Node.prototype, "offsetParent", {
  get() {
    return this.parentElement;
  },
});
Object.defineProperties(document.documentElement, {
  clientWidth: { get: () => innerWidth },
  clientHeight: { get: () => innerHeight },
  scrollWidth: { get: () => innerWidth + (root._maxScrollX || 0) },
  scrollLeft: {
    get: () => root.scrollLeft,
    set: (v) => window.scrollTo({ left: v }),
  },
  scrollHeight: { get: () => innerHeight + (root._maxScroll || 0) },
  scrollTop: {
    get: () => root.scrollTop,
    set: (v) => window.scrollTo({ top: v }),
  },
});
document.scrollingElement = document.documentElement;
