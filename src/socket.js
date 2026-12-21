import { bytes } from "./binary.js";
class MessageEvent extends Event {}
class CloseEvent extends Event {}
const active = new Map();
let next = 1;
const states = { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 };
function pump() {
  try {
    for (const [id, kind, code, data] of socketEvents()) {
      const socket = active.get(id);
      if (!socket) continue;
      if (kind === "sent") {
        socket.bufferedAmount = Math.max(0, socket.bufferedAmount - code);
        continue;
      }
      if (kind === "open") {
        if (socket.readyState !== 0) continue;
        socket.protocol = utf8String(data);
        socket.readyState = 1;
        socket.dispatchEvent(new Event("open"));
      } else if (kind === "close") {
        active.delete(id);
        socket.readyState = 3;
        if (code === 1006) socket.dispatchEvent(new Event("error"));
        socket.dispatchEvent(
          new CloseEvent("close", {
            wasClean: code !== 1006,
            code,
            reason: utf8String(data),
          }),
        );
      } else if (socket.readyState === 1) {
        socket.dispatchEvent(
          new MessageEvent("message", {
            origin: new URL(socket.url).origin,
            data:
              kind === "text"
                ? utf8String(data)
                : socket.binaryType === "arraybuffer"
                  ? data.buffer
                  : new Blob([data]),
          }),
        );
      }
    }
  } finally {
    if (active.size) setTimeout(pump, 12);
  }
}
class WebSocket extends EventTarget {
  binaryType = "blob";
  readyState = 0;
  bufferedAmount = 0;
  extensions = "";
  protocol = "";
  constructor(url, protocols = []) {
    super();
    const parsed = new URL(url, location.href);
    const target = parsed.href.replace(/^http/, "ws");
    const names =
      typeof protocols === "string" ? [protocols] : Array.from(protocols);
    if (
      new Set(names).size !== names.length ||
      names.some((n) => !/^[-!#$%&'*+.^_\x60|~0-9A-Za-z]+$/.test(n))
    )
      throw new DOMException("Invalid protocols", "SyntaxError");
    this.url = target;
    this._id = next++;
    if (!openSocket(this._id, target, names.join(", ")))
      throw new DOMException(
        "Invalid WebSocket URL, undeclared origin or socket limit",
        "SecurityError",
      );
    if (!active.size) setTimeout(pump, 1);
    active.set(this._id, this);
  }
  send(value) {
    if (this.readyState === 0)
      throw new DOMException("Connecting", "InvalidStateError");
    if (this.readyState !== 1) return;
    const data = bytes(value);
    if (
      this.bufferedAmount + data.length > 4194304 ||
      !sendSocket(
        this._id,
        typeof value === "string" ? "text" : "binary",
        0,
        data,
      )
    )
      throw new DOMException("Send buffer full", "QuotaExceededError");
    this.bufferedAmount += data.length;
  }
  close(code = 1000, reason = "") {
    if (
      !Number.isInteger(code) ||
      (code !== 1000 && (code < 3000 || code > 4999)) ||
      bytes(reason).length > 123
    )
      throw new DOMException("Invalid close", "InvalidAccessError");
    if (this.readyState >= 2) return;
    if (!sendSocket(this._id, "close", code, bytes(reason)))
      throw new DOMException("Send buffer full", "QuotaExceededError");
    this.readyState = 2;
  }
}
Object.assign(WebSocket, states);
Object.assign(WebSocket.prototype, states);
Object.assign(window, { WebSocket, MessageEvent, CloseEvent });
