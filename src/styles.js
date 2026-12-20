let focused = null,
  hovered = null;
function matches(n, parts, i = parts.length - 1) {
  if (!n || n.nodeType !== 1) return false;
  for (const [kind, v, key, op] of parts[i][0]) {
    if (kind === "id" && n.attrs.id !== v) return false;
    if (kind === "class" && !n.className.split(/\s+/).includes(v)) return false;
    if (kind === "tag" && n.localName !== v) return false;
    if (
      kind === "group" &&
      key.some((parts) => matches(n, parts)) === (v === ":not")
    )
      return false;
    if (kind === "nth") {
      const i =
        n.parentNode?.childNodes.filter((x) => x.nodeType === 1).indexOf(n) + 1;
      const formula = v === "odd" ? "2n+1" : v === "even" ? "2n" : v;
      const m = formula.match(/^([+-]?\d*)n([+-]\d+)?$/);
      const a = m
          ? Number(m[1] === "-" ? -1 : m[1] === "+" || !m[1] ? 1 : m[1])
          : 0,
        b = m ? +(m[2] || 0) : +formula;
      if (a === 0 ? i !== b : !Number.isInteger((i - b) / a) || (i - b) / a < 0)
        return false;
    }
    if (kind === "attribute") {
      const a = n.getAttribute(key);
      if (a == null) return false;
      if (
        op &&
        !(op === "="
          ? a === v
          : op === "~="
            ? a.split(/\s+/).includes(v)
            : op === "^="
              ? a.startsWith(v)
              : op === "$="
                ? a.endsWith(v)
                : op === "*="
                  ? a.includes(v)
                  : a === v || a.startsWith(v + "-"))
      )
        return false;
    }
    if (kind === "pseudo") {
      if (
        v === ":empty" &&
        n.childNodes.some(
          (c) => c.nodeType === 1 || (c.nodeType === 3 && c.nodeValue),
        )
      )
        return false;
      if (
        v === ":enabled" &&
        (!["input", "textarea", "button"].includes(n.localName) || n.disabled)
      )
        return false;
      if (
        v === ":only-child" &&
        n.parentNode?.childNodes.filter((c) => c.nodeType === 1).length !== 1
      )
        return false;
      if (v === ":focus-within") {
        let p = focused;
        while (p && p !== n) p = p.parentNode;
        if (!p) return false;
      }
      if (v === ":read-only" && !(n.readOnly || n.attrs.readonly != null))
        return false;
      if (v === ":placeholder-shown" && (!n.placeholder || n.value))
        return false;
      if (v === ":root" && n !== document.documentElement) return false;
      if (v === ":focus" && n !== focused) return false;
      if (v === ":hover" && n !== hovered) return false;
      if (v === ":disabled" && n.getAttribute("disabled") === null)
        return false;
      if (
        (v === ":first-child" || v === ":last-child") &&
        n.parentNode?.childNodes
          .filter((c) => c.nodeType === 1)
          .at(v === ":first-child" ? 0 : -1) !== n
      )
        return false;
    }
  }
  if (!i) return true;
  if (["+", "~"].includes(parts[i - 1][1])) {
    const siblings = n.parentNode.childNodes.filter((c) => c.nodeType === 1);
    for (let j = siblings.indexOf(n) - 1; j >= 0; j--) {
      if (matches(siblings[j], parts, i - 1)) return true;
      if (parts[i - 1][1] === "+") break;
    }
    return false;
  }
  for (let p = n.parentNode; p; p = p.parentNode) {
    if (matches(p, parts, i - 1)) return true;
    if (parts[i - 1][1] === ">") break;
  }
  return false;
}
function assignStyle(out, k, v) {
  if (k.startsWith("--")) {
    out[k] = v;
    return;
  }
  k = k.replace(/-([a-z])/g, (_, l) => l.toUpperCase());
  if (k === "background") k = "backgroundColor";
  if (k === "gap") {
    const [row, column = row] = splitList(v, true);
    out.rowGap = row;
    out.columnGap = column;
    return;
  }
  if (k === "inset") {
    const [top, right = top, bottom = top, left = right] = splitList(v, true);
    Object.assign(out, { top, right, bottom, left });
    return;
  }
  if (k === "placeItems") {
    const [a, b = a] = splitList(v, true);
    out.alignItems = a;
    out.justifyItems = b;
    return;
  }
  if (k === "gridTemplateColumns" || k === "gridTemplateRows")
    v = v
      .replace(/repeat\((\d+),\s*((?:[^()]|\([^()]*\))+)\)/g, (_, n, t) =>
        Array(Math.min(128, +n)).fill(t).join(" "),
      )
      .replace(/minmax\(([^,]+),\s*/g, "minmax($1,");
  if (k === "margin" || k === "padding") {
    const [t, r = t, b = t, l = r] = splitList(v, true);
    Object.assign(out, {
      [k + "Top"]: t,
      [k + "Right"]: r,
      [k + "Bottom"]: b,
      [k + "Left"]: l,
    });
  } else if (k === "flex") {
    const [grow, shrink = "1", basis = "0px"] = v.split(/\s+/);
    Object.assign(out, {
      flexGrow: grow,
      flexShrink: shrink,
      flexBasis: basis,
    });
  } else out[k] = v;
}
function computed(n, parent = {}) {
  const raw = {},
    important = [];
  for (const rule of mysticRules) {
    if (rule.tag && rule.tag !== n.localName) continue;
    if (
      !rule.media.every(([op, k, v]) =>
        op === "min"
          ? (k === "width" ? innerWidth : innerHeight) >= +v
          : (k === "width" ? innerWidth : innerHeight) <= +v,
      )
    )
      continue;
    if (!matches(n, rule.parts)) continue;
    for (const [k, v, imp] of rule.decls)
      if (imp) important.push([k, v]);
      else assignStyle(raw, k, v);
  }
  for (const [k, v] of Object.entries(n.style))
    if (typeof v !== "function" && v != null && v !== "")
      assignStyle(raw, k, String(v));
  for (const [k, v] of important) assignStyle(raw, k, v);
  const out = {
    color: parent.color || "#17231f",
    fontSize: parent.fontSize || "16",
    textAlign: parent.textAlign || "left",
  };
  for (const k in parent) if (k.startsWith("--")) out[k] = parent[k];
  for (const k in raw) if (k.startsWith("--")) out[k] = raw[k];
  const resolve = (v, depth = 0) =>
    depth >= 12
      ? ""
      : v.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (_, k, f) =>
          resolve(out[k] ?? f ?? "", depth + 1),
        );
  const unit = (v, em) =>
    v.replace(/^(-?[\d.]+)(rem|em|vw|vh)$/, (_, a, u) =>
      String(
        a * { rem: 16, em, vw: innerWidth / 100, vh: innerHeight / 100 }[u],
      ),
    );
  const em = parseFloat(out.fontSize);
  if (raw.fontSize)
    out.fontSize = String(
      Math.min(
        256,
        Math.max(1, parseFloat(unit(resolve(raw.fontSize), em)) || em),
      ),
    );
  for (const k in raw)
    if (!k.startsWith("--") && k !== "fontSize") {
      const v = resolve(raw[k]);
      if (v === "inherit") {
        if (parent[k] != null) out[k] = parent[k];
      } else out[k] = unit(v, +out.fontSize);
    }
  for (const k in out)
    if (/^(calc|min|max|clamp)\(/.test(out[k]))
      out[k] = mathValue(out[k], +out.fontSize);
  motion(n, out);
  if (out.border) {
    const m = out.border.match(/^([.\d]+)px solid (.+)$/);
    if (m) {
      out.borderWidth = m[1];
      out.borderColor ??= m[2];
    }
  }
  if (out.transform) {
    for (const m of out.transform.matchAll(/translate([XY])\((-?[.\d]+)px\)/g))
      out["shift" + m[1]] = m[2];
    const both = out.transform.match(
      /translate\((-?[.\d]+)px,\s*(-?[.\d]+)px\)/,
    );
    if (both) {
      out.shiftX = both[1];
      out.shiftY = both[2];
    }
  }
  return out;
}
function mix(a, b, t) {
  if (
    a &&
    b &&
    a.includes("(") &&
    a.replace(/-?[.\d]+/g, "#") === b.replace(/-?[.\d]+/g, "#")
  ) {
    const end = b.match(/-?[.\d]+/g);
    let i = 0;
    return a.replace(/-?[.\d]+/g, (v) => String(+v + (end[i++] - v) * t));
  }
  const tr = /^(translate[XY])\((-?[.\d]+)px\)$/;
  const start = a?.match(tr),
    end = b?.match(tr);
  if (start && end && start[1] === end[1])
    return start[1] + "(" + (+start[2] + (end[2] - start[2]) * t) + "px)";

  const num = /^(-?[\d.]+)(px|%|deg)?$/;
  const x = a?.match(num),
    y = b?.match(num);
  if (x && y && x[2] === y[2])
    return String(+x[1] + (y[1] - x[1]) * t) + (x[2] || "");
  if (/^#[0-9a-f]{6}$/i.test(a) && /^#[0-9a-f]{6}$/i.test(b))
    return (
      "#" +
      [1, 3, 5]
        .map((i) =>
          Math.round(
            parseInt(a.slice(i, i + 2), 16) * (1 - t) +
              parseInt(b.slice(i, i + 2), 16) * t,
          )
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")
    );
  return t < 0.5 ? a : b;
}
// Split lists without breaking function arguments such as cubic-bezier().
function splitList(value, space = false) {
  let depth = 0,
    start = 0,
    items = [];
  for (let i = 0; i <= value.length; i++) {
    const c = value[i];
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (i === value.length || (!depth && (space ? /\s/.test(c) : c === ","))) {
      const part = value.slice(start, i).trim();
      if (part) items.push(part);
      start = i + 1;
    }
  }
  return items;
}
function easing(v, x) {
  const presets = {
    ease: [0.25, 0.1, 0.25, 1],
    "ease-in": [0.42, 0, 1, 1],
    "ease-out": [0, 0, 0.58, 1],
    "ease-in-out": [0.42, 0, 0.58, 1],
  };
  const steps = v.match(
    /^steps\((\d+)(?:,\s*(start|end|jump-start|jump-end))?\)$/,
  );
  if (steps) {
    const n = Math.max(1, +steps[1]);
    return Math.min(
      1,
      (Math.floor(x * n) + (steps[2]?.endsWith("start") ? 1 : 0)) / n,
    );
  }
  const c =
    presets[v] ||
    v
      .match(/^cubic-bezier\((.+)\)$/)?.[1]
      .split(",")
      .map(Number);
  if (
    !Array.isArray(c) ||
    c.length !== 4 ||
    !c.every(Number.isFinite) ||
    x === 0 ||
    x === 1
  )
    return x;
  const curve = (t, a, b) =>
    3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t * t * b + t ** 3;
  let l = 0,
    r = 1;
  for (let i = 0; i < 18; i++) {
    const t = (l + r) / 2;
    if (curve(t, c[0], c[2]) < x) l = t;
    else r = t;
  }
  return curve((l + r) / 2, c[1], c[3]);
}
const milliseconds = (v) => parseFloat(v) * (v?.endsWith("ms") ? 1 : 1000) || 0;
function timing(spec, s, p, i) {
  const tokens = splitList(spec, true);
  const times = tokens.filter((v) => /^-?[\d.]+m?s$/.test(v));
  const value = (k, def) => {
    const arr = splitList(s[p + k] || "");
    return arr[i % arr.length] ?? def;
  };
  return {
    tokens,
    value,
    d: milliseconds(value("Duration", times[0])),
    delay: milliseconds(value("Delay", times[1])),
    ease: value(
      "TimingFunction",
      tokens.find((v) => /^(ease|steps\(|cubic-bezier\(|linear)/.test(v)) ||
        "linear",
    ),
  };
}
const camel = (k) => k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
function motion(n, s) {
  const now = Date.now(),
    anims = splitList(s.animation || s.animationName || "");
  let active = false;
  const states = (n.animations ??= []);
  states.length = anims.length;
  anims.forEach((spec, i) => {
    const { tokens, value, d, delay, ease } = timing(spec, s, "animation", i);
    const name = tokens.find((t) =>
      Object.hasOwn(globalThis.framesCSS || {}, t),
    );
    const seq = globalThis.framesCSS?.[name];
    if (!seq?.length || !d) return;
    if (states[i]?.name !== name) states[i] = { name, start: now };
    const state = states[i];
    const paused =
      value("PlayState", tokens.includes("paused") ? "paused" : "running") ===
      "paused";
    if (paused) state.pause ??= now;
    else if (state.pause != null) {
      state.start += now - state.pause;
      state.pause = null;
    }
    const time = (state.pause ?? now) - state.start - delay;
    const count = value(
      "IterationCount",
      tokens.find((t) => t === "infinite" || /^[\d.]+$/.test(t)) || "1",
    );
    const total = count === "infinite" ? Infinity : Math.max(0, +count);
    const fill = value(
      "FillMode",
      tokens.find((t) => ["both", "forwards", "backwards"].includes(t)),
    );
    const dir = value(
      "Direction",
      tokens.find((t) =>
        ["reverse", "alternate", "alternate-reverse"].includes(t),
      ) || "normal",
    );
    const done = time >= d * total;
    if (!done && !paused) active = true;
    if (
      (done && !["both", "forwards"].includes(fill)) ||
      (time < 0 && !["both", "backwards"].includes(fill))
    )
      return;
    const cycles = Math.max(0, Math.min(time / d, total));
    const iteration = done
      ? Math.max(0, Math.ceil(cycles) - 1)
      : Math.floor(cycles);
    let f = cycles - iteration;
    if (
      dir.includes("reverse") !==
      !!(dir.startsWith("alternate") && iteration % 2)
    )
      f = 1 - f;
    for (const prop of new Set(
      seq.flatMap(([, props]) => Object.keys(props)),
    )) {
      const keys = seq
        .filter(([, props]) => prop in props)
        .map(([at, props]) => [at, props[prop]]);
      const base = s[camel(prop)] ?? (prop === "opacity" ? "1" : keys[0][1]);
      if (keys[0][0] !== 0) keys.unshift([0, base]);
      if (keys.at(-1)[0] !== 1) keys.push([1, base]);
      const j = Math.max(
        1,
        keys.findIndex(([at]) => at >= f),
      );
      const [l, a] = keys[j - 1],
        [r, b] = keys[j];
      assignStyle(
        s,
        prop,
        mix(
          a,
          b,
          easing(ease, Math.min(1, Math.max(0, (f - l) / (r - l || 1)))),
        ),
      );
    }
  });
  const transitions = splitList(s.transition || s.transitionProperty || "");
  if (transitions.length) {
    const next = {};
    transitions.forEach((spec, i) => {
      const { tokens, d, delay, ease } = timing(spec, s, "transition", i);
      if (!d) return;
      const target = camel(tokens[0]);
      for (const k of target === "all" ? Object.keys(s) : [target]) {
        if (s[k] == null || k.startsWith("transition")) continue;
        const prev = n.transitions?.[k];
        const st =
          prev?.to === s[k]
            ? prev
            : { from: prev?.shown, to: s[k], since: now };
        const t = (now - st.since - delay) / d;
        if (st.from != null && t < 1) {
          active = true;
          s[k] = mix(st.from, st.to, easing(ease, Math.max(0, t)));
        }
        st.shown = s[k];
        next[k] = st;
      }
    });
    n.transitions = next;
  } else n.transitions = null;
  n.moving = active;
  if (active && !globalThis.motionPending) {
    globalThis.motionPending = true;
    setTimeout(() => {
      globalThis.motionReady = true;
      globalThis.motionPending = false;
    }, 16);
  }
}
// Recursive descent for finite absolute CSS lengths. Never evaluate CSS as script.
function mathValue(src, em) {
  const tokens = src.match(
    /\d*\.?\d+(?:px|vw|vh|rem|em|vmin|vmax)?|[a-z]+|[^\s]/g,
  );
  let i = 0;
  function atom() {
    const t = tokens[i++];
    if (t === "-") return -atom();
    if (t === "+") return atom();
    if (["calc", "clamp", "min", "max", "("].includes(t)) {
      if (t !== "(" && tokens[i++] !== "(") return NaN;
      const args = [expr()];
      while (tokens[i] === ",") {
        i++;
        args.push(expr());
      }
      if (tokens[i++] !== ")") return NaN;
      if (t === "min") return Math.min(...args);
      if (t === "max") return Math.max(...args);
      if (t === "clamp") return Math.max(args[0], Math.min(args[1], args[2]));
      return args[0];
    }
    const unit = t?.match(/[a-z]+$/)?.[0] || "px";
    return (
      parseFloat(t) *
      {
        px: 1,
        vw: innerWidth / 100,
        vh: innerHeight / 100,
        em,
        rem: 16,
        vmin: Math.min(innerWidth, innerHeight) / 100,
        vmax: Math.max(innerWidth, innerHeight) / 100,
      }[unit]
    );
  }
  function term() {
    let v = atom();
    while (["*", "/"].includes(tokens[i]))
      v = tokens[i++] === "*" ? v * atom() : v / atom();
    return v;
  }
  function expr() {
    let v = term();
    while (["+", "-"].includes(tokens[i]))
      v = tokens[i++] === "+" ? v + term() : v - term();
    return v;
  }
  const result = expr();
  return Number.isFinite(result) && i === tokens.length ? String(result) : src;
}
