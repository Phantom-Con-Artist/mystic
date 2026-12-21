const identity = [1, 0, 0, 1, 0, 0];
const defaults = {
  fillStyle: "#000000",
  strokeStyle: "#000000",
  lineWidth: 1,
  lineCap: "butt",
  lineJoin: "miter",
  globalAlpha: 1,
  globalCompositeOperation: "source-over",
  font: "10px sans-serif",
  textAlign: "start",
  textBaseline: "alphabetic",
};
class ImageData {
  constructor(data, width, height) {
    if (typeof data === "number") {
      height = width;
      width = data;
      data = null;
    }
    height ??= data?.length / (4 * width);
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      width * height > 8388608
    )
      throw new RangeError("Invalid image size");
    if (
      data &&
      (!(data instanceof Uint8ClampedArray) ||
        data.length !== 4 * width * height)
    )
      throw new TypeError("Invalid RGBA array");
    this.width = width;
    this.height = height;
    this.data = data ?? new Uint8ClampedArray(4 * width * height);
  }
}
class CanvasGradient {
  stops = [];
  constructor(points) {
    this.points = points;
  }
  addColorStop(offset, color) {
    if (!Number.isFinite(+offset) || offset < 0 || offset > 1)
      throw new RangeError("Invalid offset");
    this.stops.push([+offset, String(color)]);
    this.stops.sort((a, b) => a[0] - b[0]);
  }
}
class CanvasRenderingContext2D {
  constructor(canvas) {
    this.canvas = canvas;
    this.reset();
  }
  reset() {
    Object.assign(this, defaults);
    this.stack = [];
    this.clips = [];
    this.beginPath();
    this.resetTransform();
    const c = this.canvas;
    this.png = canvasCreate(c.uid, c.width, c.height);
    if (c.width && c.height && !this.png)
      throw new RangeError("Canvas pixel limit exceeded");
    this.changed();
  }
  changed() {
    this.canvas._revision = (this.canvas._revision || 0) + 1;
    if (this.canvas.isConnected) invalidateCanvas(this.canvas);
  }
  save() {
    const state = { matrix: this.matrix, clips: this.clips };
    for (const k in defaults) state[k] = this[k];
    this.stack.push(state);
  }
  restore() {
    if (this.stack.length) Object.assign(this, this.stack.pop());
  }
  resetTransform() {
    this.matrix = identity;
  }
  setTransform(a = 1, b = 0, c = 0, d = 1, e = 0, f = 0) {
    if (typeof a === "object") {
      const m = a;
      return this.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
    }
    this.matrix = [a, b, c, d, e, f];
  }
  transform(a, b, c, d, e, f) {
    const [A, B, C, D, E, F] = this.matrix;
    this.matrix = [
      A * a + C * b,
      B * a + D * b,
      A * c + C * d,
      B * c + D * d,
      A * e + C * f + E,
      B * e + D * f + F,
    ];
  }
  getTransform() {
    const [a, b, c, d, e, f] = this.matrix;
    return { a, b, c, d, e, f };
  }
  translate(x, y) {
    this.transform(1, 0, 0, 1, x, y);
  }
  rotate(r) {
    const c = Math.cos(r),
      s = Math.sin(r);
    this.transform(c, s, -s, c, 0, 0);
  }
  scale(x, y) {
    this.transform(x, 0, 0, y, 0, 0);
  }
  point(x, y) {
    const [a, b, c, d, e, f] = this.matrix;
    return [x * a + y * c + e, x * b + y * d + f];
  }
  beginPath() {
    this.path = [];
  }
  moveTo(x, y) {
    this.path.push(0, ...this.point(x, y));
  }
  lineTo(x, y) {
    this.path.push(this.path.length ? 1 : 0, ...this.point(x, y));
  }
  quadraticCurveTo(x, y, a, b) {
    this.path.push(2, ...this.point(x, y), ...this.point(a, b));
  }
  bezierCurveTo(x, y, a, b, u, v) {
    this.path.push(
      3,
      ...this.point(x, y),
      ...this.point(a, b),
      ...this.point(u, v),
    );
  }
  closePath() {
    if (this.path.length) this.path.push(4);
  }
  rectangle(x, y, w, h) {
    return [
      0,
      ...this.point(x, y),
      1,
      ...this.point(x + w, y),
      1,
      ...this.point(x + w, y + h),
      1,
      ...this.point(x, y + h),
      4,
    ];
  }
  rect(...args) {
    this.path.push(...this.rectangle(...args));
  }
  arc(x, y, r, start, end, ccw) {
    this.ellipse(x, y, r, r, 0, start, end, ccw);
  }
  ellipse(x, y, rx, ry, angle, start, end, ccw = false) {
    if (rx < 0 || ry < 0) throw new RangeError("Negative radius");
    const turn = 2 * Math.PI,
      dir = ccw ? -1 : 1;
    let delta = (end - start) * dir;
    delta = dir * (delta >= turn ? turn : ((delta % turn) + turn) % turn);
    const count = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2)));
    const step = delta / count,
      k = (4 / 3) * Math.tan(step / 4);
    const pt = (a, t) => {
      const u = rx * (Math.cos(a) - t * Math.sin(a)),
        v = ry * (Math.sin(a) + t * Math.cos(a));
      return [
        x + u * Math.cos(angle) - v * Math.sin(angle),
        y + u * Math.sin(angle) + v * Math.cos(angle),
      ];
    };
    this.lineTo(...pt(start, 0));
    for (let i = 0; i < count; i++) {
      const a = start + step * i;
      this.bezierCurveTo(...pt(a, k), ...pt(a + step, -k), ...pt(a + step, 0));
    }
  }
  clip() {
    this.clips = [...this.clips, this.path.slice()];
  }
  createLinearGradient(x, y, u, v) {
    return new CanvasGradient([...this.point(x, y), ...this.point(u, v)]);
  }
  paint(kind, path, rule) {
    if (!path.length || !this.png) return;
    const style = kind === "stroke" ? this.strokeStyle : this.fillStyle;
    const args = [
      this.globalAlpha,
      this.lineWidth * Math.hypot(this.matrix[0], this.matrix[1]),
      rule === "evenodd" ? 1 : 0,
    ];
    const strings = [
      typeof style === "string" ? style : "transparent",
      this.lineCap,
      this.lineJoin,
      this.globalCompositeOperation,
    ];
    if (style instanceof CanvasGradient) {
      args.push(...style.points);
      for (const [pos, c] of style.stops) {
        args.push(pos);
        strings.push(c);
      }
    }
    canvasPaint(this.canvas.uid, kind, path, args, strings, this.clips);
    this.changed();
  }
  fill(rule) {
    this.paint("fill", this.path, rule);
  }
  stroke() {
    this.paint("stroke", this.path);
  }
  fillRect(...args) {
    this.paint("fill", this.rectangle(...args));
  }
  strokeRect(...args) {
    this.paint("stroke", this.rectangle(...args));
  }
  clearRect(...args) {
    this.paint("clear", this.rectangle(...args));
  }
  text(id, value, x, y) {
    const size = +(this.font.match(/([\d.]+)px/)?.[1] || 10);
    return canvasText(
      id,
      String(value),
      [...this.matrix, x, y, size, this.globalAlpha],
      [String(this.fillStyle), this.textAlign, this.textBaseline, this.font],
      this.clips,
    );
  }
  fillText(value, x, y) {
    this.text(this.canvas.uid, value, x, y);
    this.changed();
  }
  measureText(value) {
    return { width: this.text(0, value, 0, 0) };
  }
  createImageData(w, h) {
    return typeof w === "object"
      ? new ImageData(w.width, w.height)
      : new ImageData(w, h);
  }
  getImageData(x, y, w, h) {
    const result = new ImageData(w, h);
    result.data.set(canvasRead(this.canvas.uid, x, y, w, h));
    return result;
  }
  putImageData(img, x, y) {
    canvasWrite(
      this.canvas.uid,
      x,
      y,
      img.width,
      new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength),
    );
    this.changed();
  }
  drawImage(img, ...args) {
    const src = img.localName === "canvas" ? "canvas:" + img.uid : img.src;
    const dims = window.imageSizes?.[src.split(":")[1]];
    const crop = args.length === 8 ? args.splice(0, 4) : [0, 0, 0, 0];
    const [x, y, w = dims?.[0] ?? img.width, h = dims?.[1] ?? img.height] =
      args;
    canvasImage(
      this.canvas.uid,
      src,
      [...this.matrix, x, y, w, h, this.globalAlpha, ...crop],
      this.clips,
    );
    this.changed();
  }
}
for (const [key, fallback] of [
  ["width", 300],
  ["height", 150],
]) {
  Object.defineProperty(Node.prototype, key, {
    get() {
      const v = this.getAttribute(key);
      return v != null && /^\d+$/.test(v)
        ? Math.min(+v, 8388608)
        : this.localName === "canvas"
          ? fallback
          : 0;
    },
    set(v) {
      this.setAttribute(key, v);
    },
  });
}
Object.assign(Node.prototype, {
  getContext(type) {
    if (this.localName !== "canvas" || type !== "2d") return null;
    return (this._ctx ??= new CanvasRenderingContext2D(this));
  },
  toDataURL() {
    const f = this.getContext("2d")?.png;
    return f ? "data:image/png;base64," + canvasBase64(f()) : "data:,";
  },
  toBlob(fn) {
    const f = this.getContext("2d")?.png;
    const blob = f ? new Blob([f()], { type: "image/png" }) : null;
    setTimeout(() => fn(blob), 0);
  },
});
Object.assign(window, {
  CanvasRenderingContext2D,
  CanvasGradient,
  ImageData,
  Image: class extends Node {
    constructor(width, height) {
      super("img");
      if (width != null) this.width = width;
      if (height != null) this.height = height;
    }
  },
});
