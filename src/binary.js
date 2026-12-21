export function bytes(v) {
  if (v instanceof Blob) return v._bytes;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (ArrayBuffer.isView(v))
    return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  return utf8Bytes(String(v));
}
class TextEncoder {
  encoding = "utf-8";
  encode(v = "") {
    return utf8Bytes(String(v));
  }
  encodeInto(text, dest) {
    let read = 0,
      written = 0;
    for (const c of text) {
      const data = this.encode(c);
      if (written + data.length > dest.length) break;
      dest.set(data, written);
      written += data.length;
      read += c.length;
    }
    return { read, written };
  }
}
class TextDecoder {
  encoding = "utf-8";
  constructor(label = "utf-8", { fatal = false, ignoreBOM = false } = {}) {
    if (!/^utf-?8$/i.test(label))
      throw new RangeError("Only UTF-8 is supported");
    Object.assign(this, { fatal, ignoreBOM });
  }
  decode(data = new Uint8Array(), options = {}) {
    if (options.stream) throw new TypeError("Streaming decoder unavailable");
    const source = bytes(data);
    const text = utf8String(source);
    if (this.fatal && text.includes("\ufffd")) {
      const encoded = utf8Bytes(text);
      if (
        encoded.length !== source.length ||
        encoded.some((v, i) => v !== source[i])
      )
        throw new TypeError("Invalid UTF-8");
    }
    return this.ignoreBOM ? text : text.replace(/^\ufeff/, "");
  }
}
class Blob {
  constructor(parts = [], { type = "" } = {}) {
    const chunks = Array.from(parts, bytes);
    this.type = String(type).toLowerCase();
    this.size = chunks.reduce((s, c) => s + c.length, 0);
    this._bytes = new Uint8Array(this.size);
    let offset = 0;
    for (const chunk of chunks) {
      this._bytes.set(chunk, offset);
      offset += chunk.length;
    }
  }
  slice(start, end, type) {
    return new Blob([this._bytes.subarray(start, end)], { type });
  }
  async arrayBuffer() {
    return this._bytes.slice().buffer;
  }
  async bytes() {
    return this._bytes.slice();
  }
  async text() {
    return new TextDecoder().decode(this._bytes);
  }
}
class File extends Blob {
  constructor(parts, name, opts = {}) {
    super(parts, opts);
    this.name = String(name);
    this.lastModified = opts.lastModified ?? Date.now();
  }
}
class DOMException extends Error {
  constructor(message = "", name = "Error") {
    super(message);
    this.name = name;
  }
}
Object.assign(window, { TextEncoder, TextDecoder, Blob, File, DOMException });
