import { bytes as toBytes } from "./binary.js";
// Native bindings are captured once so installed bundles use the public APIs.
const {
  resolveURL,
  formEncode,
  formDecode,
  beginRequest,
  takeReplies,
  saveStorage,
  storageInitial,
  appConfig,
} = globalThis;
class URLSearchParams {
  constructor(value = "") {
    if (typeof value === "string") {
      const p = formDecode(value.replace(/^\?/, ""));
      this.pairs = [];
      for (let i = 0; i < p.length; i += 2) this.pairs.push([p[i], p[i + 1]]);
    } else
      this.pairs = Array.from(
        value[Symbol.iterator] ? value : Object.entries(value),
        ([k, v]) => [String(k), String(v)],
      );
  }
  get size() {
    return this.pairs.length;
  }
  append(k, v) {
    this.pairs.push([String(k), String(v)]);
    this.notify?.();
  }
  delete(k) {
    this.pairs = this.pairs.filter((p) => p[0] !== String(k));
    this.notify?.();
  }
  set(k, v) {
    k = String(k);
    const i = this.pairs.findIndex((p) => p[0] === k);
    this.pairs = this.pairs.filter((p) => p[0] !== k);
    this.pairs.splice(i < 0 ? this.size : i, 0, [k, String(v)]);
    this.notify?.();
  }
  get(k) {
    return this.pairs.find((p) => p[0] === String(k))?.[1] ?? null;
  }
  getAll(k) {
    return this.pairs.filter((p) => p[0] === String(k)).map((p) => p[1]);
  }
  has(k) {
    return this.get(k) !== null;
  }
  sort() {
    this.pairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    this.notify?.();
  }
  entries() {
    return this.pairs[Symbol.iterator]();
  }
  [Symbol.iterator]() {
    return this.entries();
  }
  *keys() {
    for (const [k] of this) yield k;
  }
  *values() {
    for (const [, v] of this) yield v;
  }
  forEach(fn, scope) {
    for (const [k, v] of this) fn.call(scope, v, k, this);
  }
  toString() {
    return this.pairs
      .map(([k, v]) => formEncode(k) + "=" + formEncode(v))
      .join("&");
  }
}
class URL {
  constructor(value, base = "") {
    this.assignURL(value, base);
  }
  assignURL(value, base = "") {
    const parts = resolveURL(String(value), String(base));
    if (!parts.length) throw new TypeError("Invalid URL");
    [
      this._href,
      this.origin,
      this.protocol,
      this.hostname,
      this.port,
      this._path,
      this._search,
      this._hash,
    ] = parts;
    this.host = this.hostname + (this.port ? ":" + this.port : "");
    const params = new URLSearchParams(this._search);
    this.searchParams = params;
    params.notify = () => {
      this._search = params.size ? "?" + params : "";
      this._href = this.origin + this.pathname + this.search + this.hash;
    };
  }
  get href() {
    return this._href;
  }
  set href(v) {
    this.assignURL(v);
  }
  get pathname() {
    return this._path;
  }
  set pathname(v) {
    this.assignURL(
      this.origin +
        "/" +
        String(v).replace(/^\//, "") +
        this.search +
        this.hash,
    );
  }
  get hash() {
    return this._hash;
  }
  set hash(v) {
    this.assignURL(
      this.href.split("#")[0] + (v ? "#" + String(v).replace(/^#/, "") : ""),
    );
  }
  get search() {
    return this._search;
  }
  set search(v) {
    this.assignURL(
      this.origin +
        this.pathname +
        (v ? "?" + String(v).replace(/^\?/, "") : "") +
        this.hash,
    );
  }
  toString() {
    return this.href;
  }
  toJSON() {
    return this.href;
  }
  static canParse(v, b) {
    try {
      new URL(v, b);
      return true;
    } catch {
      return false;
    }
  }
}
const entries = [{ url: new URL(appConfig.base), state: null }];
let index = 0;
const here = () => entries[index].url;
function change(value, state, replace) {
  const url = new URL(value ?? here(), here());
  if (url.origin !== entries[0].url.origin)
    throw new Error("External navigation is unsupported");
  if (!replace) {
    entries.length = ++index;
  }
  entries[index] = { url, state };
}
function navigate(v, replace = false) {
  const oldURL = here().href,
    oldHash = here().hash;
  change(v, null, replace);
  window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  if (oldHash !== here().hash)
    window.dispatchEvent(
      new Event("hashchange", { oldURL, newURL: here().href }),
    );
}
const location = {
  assign: navigate,
  replace: (v) => navigate(v, true),
  toString: () => here().href,
};
for (const k of [
  "href",
  "origin",
  "protocol",
  "host",
  "hostname",
  "port",
  "pathname",
  "search",
  "hash",
])
  Object.defineProperty(location, k, {
    get: () => here()[k],
    set: (v) => {
      if (k === "href") navigate(v);
      else {
        const u = new URL(here());
        u[k] = v;
        navigate(u);
      }
    },
  });
const history = {
  get state() {
    return entries[index].state;
  },
  get length() {
    return entries.length;
  },
  pushState: (state, _, url) => change(url, state, false),
  replaceState: (state, _, url) => change(url, state, true),
  back: () => history.go(-1),
  forward: () => history.go(1),
  go(delta) {
    const dest = index + Number(delta);
    if (!entries[dest] || dest === index) return;
    const oldURL = here().href,
      oldHash = here().hash;
    index = dest;
    window.dispatchEvent(
      new PopStateEvent("popstate", { state: history.state }),
    );
    if (oldHash !== here().hash)
      window.dispatchEvent(
        new Event("hashchange", { oldURL, newURL: here().href }),
      );
  },
};
class Storage {
  constructor(data, save) {
    try {
      const entries = JSON.parse(data);
      if (
        !Array.isArray(entries) ||
        entries.some(
          (e) =>
            !Array.isArray(e) ||
            e.length !== 2 ||
            e.some((v) => typeof v !== "string"),
        )
      )
        throw Error("Invalid storage");
      this.map = new Map(entries);
    } catch {
      console.error(
        "Mystic storage is corrupt. Writes disabled to preserve the original file.",
      );
      this.map = new Map();
      save = () => false;
    }
    this.save = save;
  }
  get length() {
    return this.map.size;
  }
  key(i) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k) {
    return this.map.get(String(k)) ?? null;
  }
  commit(next) {
    if (!this.save(JSON.stringify([...next])))
      throw new Error("Storage write failed or quota exceeded");
    this.map = next;
  }
  setItem(k, v) {
    if (this.getItem(k) !== String(v))
      this.commit(new Map(this.map).set(String(k), String(v)));
  }
  removeItem(k) {
    const next = new Map(this.map);
    if (next.delete(String(k))) this.commit(next);
  }
  clear() {
    this.commit(new Map());
  }
}
class Headers {
  constructor(init = {}) {
    this.map = new Map();
    for (const [k, v] of init[Symbol.iterator] ? init : Object.entries(init))
      this.append(k, v);
  }
  append(k, v) {
    this.set(k, this.has(k) ? this.get(k) + ", " + v : v);
  }
  set(k, v) {
    this.map.set(String(k).toLowerCase(), String(v).trim());
  }
  get(k) {
    return this.map.get(String(k).toLowerCase()) ?? null;
  }
  has(k) {
    return this.get(k) !== null;
  }
  delete(k) {
    this.map.delete(String(k).toLowerCase());
  }
  entries() {
    return this.map.entries();
  }
  keys() {
    return this.map.keys();
  }
  values() {
    return this.map.values();
  }
  [Symbol.iterator]() {
    return this.entries();
  }
  forEach(cb, arg) {
    this.map.forEach((v, k) => cb.call(arg, v, k, this));
  }
}
class Body {
  bodyUsed = false;
  async bytes() {
    if (this.bodyUsed) throw new TypeError("Body already consumed");
    this.bodyUsed = true;
    return this.data.slice();
  }
  async text() {
    return new TextDecoder().decode(await this.bytes());
  }
  async arrayBuffer() {
    return (await this.bytes()).buffer;
  }
  async blob() {
    return new Blob([await this.bytes()], {
      type: this.headers.get("content-type") || "",
    });
  }
  async json() {
    return JSON.parse(await this.text());
  }
}
class Response extends Body {
  constructor(body = "", init = {}) {
    super();
    this.data = toBytes(body ?? "").slice();
    this.status = init.status ?? 200;
    this.statusText = init.statusText ?? "";
    this.url = init.url ?? "";
    this.headers = new Headers(init.headers);
  }
  get ok() {
    return this.status >= 200 && this.status < 300;
  }
  clone() {
    if (this.bodyUsed) throw new TypeError("Body already consumed");
    return new Response(this.data, this);
  }
  static json(data, init = {}) {
    return new Response(JSON.stringify(data), {
      ...init,
      headers: { "content-type": "application/json", ...init.headers },
    });
  }
}
class Request extends Body {
  constructor(resource, init = {}) {
    super();
    this.url = new URL(resource.url ?? resource, location.href).href;
    this.headers = new Headers(init.headers ?? resource.headers);
    this.method = String(init.method ?? resource.method ?? "GET").toUpperCase();
    this.signal = init.signal ?? resource.signal;
    const body =
      init.body ??
      (resource instanceof Request && resource.hasBody ? resource.data : null);
    this.hasBody = body != null;
    if (body != null && ["HEAD", "GET"].includes(this.method))
      throw new TypeError("GET and HEAD do not accept bodies");
    if (body != null && !this.headers.has("content-type")) {
      if (body instanceof URLSearchParams)
        this.headers.set(
          "content-type",
          "application/x-www-form-urlencoded;charset=UTF-8",
        );
      else if (typeof body === "string")
        this.headers.set("content-type", "text/plain;charset=UTF-8");
      else if (body instanceof Blob && body.type)
        this.headers.set("content-type", body.type);
    }
    if (
      body != null &&
      !(
        body instanceof Blob ||
        body instanceof ArrayBuffer ||
        ArrayBuffer.isView(body) ||
        typeof body === "string" ||
        body instanceof URLSearchParams
      )
    )
      throw new TypeError("Unsupported body");
    this.data = toBytes(body ?? "").slice();
  }
  clone() {
    return new Request(this);
  }
}
class AbortSignal extends EventTarget {
  aborted = false;
  throwIfAborted() {
    if (this.aborted) throw this.reason;
  }
  static timeout(ms) {
    const c = new AbortController();
    setTimeout(
      () =>
        c.abort(
          Object.assign(new Error("Timed out"), { name: "TimeoutError" }),
        ),
      ms,
    );
    return c.signal;
  }
}
class AbortController {
  signal = new AbortSignal();
  abort(reason = Object.assign(new Error("Aborted"), { name: "AbortError" })) {
    if (!this.signal.aborted) {
      this.signal.reason = reason;
      this.signal.aborted = true;
      this.signal.dispatchEvent(new Event("abort"));
    }
  }
}
let requestID = 0,
  polling = false;
const jobs = new Map();
function poll() {
  for (const [id, status, data, raw] of takeReplies()) {
    const job = jobs.get(+id);
    if (!job) continue;
    jobs.delete(+id);
    const { req, resolve, reject, abort } = job;
    req.signal?.removeEventListener("abort", abort);
    if (!+status) {
      reject(new TypeError(utf8String(data)));
      continue;
    }
    const headers = new Headers();
    for (let i = 0; i < raw.length; i += 2) headers.append(raw[i], raw[i + 1]);
    resolve(new Response(data, { status: +status, url: req.url, headers }));
  }
  polling = jobs.size > 0;
  if (polling) setTimeout(poll, 10);
}
function fetch(resource, init) {
  return new Promise((resolve, reject) => {
    const req = new Request(resource, init);
    req.signal?.throwIfAborted();
    const id = ++requestID;
    const error = beginRequest(
      id,
      req.url,
      req.method,
      Object.fromEntries(req.headers),
      req.data,
    );
    if (error) throw new TypeError(error);
    const abort = () => reject(req.signal.reason);
    req.signal?.addEventListener("abort", abort, { once: true });
    jobs.set(id, { resolve, reject, req, abort });
    if (!polling) {
      polling = true;
      setTimeout(poll, 1);
    }
  });
}
const start = Date.now();
Object.assign(window, {
  URL,
  URLSearchParams,
  history,
  location,
  Storage,
  localStorage: new Storage(storageInitial, saveStorage),
  sessionStorage: new Storage("[]", () => true),
  fetch,
  Headers,
  Response,
  Request,
  AbortSignal,
  AbortController,
  performance: { now: nativeNow, timeOrigin: start - nativeNow() },
});
document.location = location;
for (const key of ["baseURI", "URL"])
  Object.defineProperty(document, key, { get: () => location.href });
