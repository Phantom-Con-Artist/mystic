const isField = (n) => n?.localName === "input" || n?.localName === "textarea";
let drag = null;
function selection(n) {
  if (n.segmented !== n.value) {
    n.segmented = n.value;
    n.segments = graphemes(n.value);
  }
  const chars = n.segments;
  const caret = Math.min(n.caret ?? chars.length, chars.length);
  const anchor = Math.min(n.anchor ?? caret, chars.length);
  return {
    chars,
    caret,
    anchor,
    lo: Math.min(anchor, caret),
    hi: Math.max(anchor, caret),
  };
}
function place(n, caret, anchor = caret) {
  n.caret = caret;
  n.anchor = anchor;
  n.follow = true;
  n.updateCSS = true;
  dirty = true;
}
function edit(n, key) {
  if (!key || key === "move" || key === "tab" || key === "backtab") return;
  let { chars, caret, anchor, lo, hi } = selection(n);
  const extend = key.startsWith("shift:");
  if (extend) key = key.slice(6);
  if (key === "all") return place(n, chars.length, 0);
  if (["left", "right", "up", "down", "home", "end"].includes(key)) {
    const dest =
      key === "left"
        ? !extend && lo !== hi
          ? lo
          : Math.max(0, caret - 1)
        : key === "right"
          ? !extend && lo !== hi
            ? hi
            : Math.min(chars.length, caret + 1)
          : fieldHit(n.uid, 0, 0, key, caret);
    return place(n, dest, extend ? anchor : dest);
  }
  if (key === "copy" || key === "cut") {
    if (
      n.type === "password" ||
      lo === hi ||
      !clipboardWrite(chars.slice(lo, hi).join("")) ||
      key === "copy"
    )
      return;
  }
  if (n.attrs.readonly != null || n.readOnly) return;
  if (key === "undo" || key === "redo") {
    const stack = key === "undo" ? n.past : n.future;
    if (!stack?.length) return;
    const target = key === "undo" ? "future" : "past";
    (n[target] ??= []).push([n.value, caret, anchor]);
    const [v, c, a] = stack.pop();
    n._value = v;
    place(n, c, a);
    n.changed = true;
    activate(n, "input");
    return;
  }
  if (key === "paste") {
    const v = clipboardRead();
    if (!v) return;
    key = "text:" + v;
  }
  if (key === "enter" && n.localName === "textarea") key = "text:\n";
  let add = [];
  if (key === "backspace") {
    if (lo === hi && lo) lo--;
  } else if (key === "delete") {
    if (lo === hi && hi < chars.length) hi++;
  } else if (key.startsWith("text:")) {
    let v = key.slice(5).replace(/\r\n?/g, "\n");
    if (n.localName !== "textarea") v = v.replace(/\n/g, "");
    if (!v) return;
    add = graphemes(v);
    if (
      chars.length - hi + lo + add.length >
      Number(n.attrs.maxlength ?? 65536)
    )
      return;
  } else if (key !== "cut") return;
  if (lo === hi && !add.length) return;
  if (n.type !== "password") {
    (n.past ??= []).push([n.value, caret, anchor]);
    if (n.past.length > 40) n.past.shift();
    n.future = [];
  }
  n._value = chars.slice(0, lo).concat(add, chars.slice(hi)).join("");
  n.changed = true;
  place(n, lo + add.length);
  activate(n, "input");
}
function pointer(key, x, y) {
  if (key === "release") {
    drag = null;
    return true;
  }
  if (drag && key === "move") {
    if (x < 0) return true;
    if (drag.kind === "thumb") {
      const b = drag.box;
      b.n.scrollTop = Math.max(
        0,
        Math.min(b.max, drag.offset + ((y - drag.y) * b.max) / drag.travel),
      );
      activate(b.n, "scroll");
    } else {
      const n = drag.n;
      place(n, fieldHit(n.uid, x, y, "point", 0), drag.anchor);
    }
    return true;
  }
  if (x < 0 || key === "move" || key.startsWith("wheel:")) return false;
  for (const b of [...scrolls].reverse()) {
    if (
      !b.max ||
      b.h <= 12 ||
      x < b.x + b.w - 10 ||
      x >= b.x + b.w ||
      y < b.y ||
      y >= b.y + b.h
    )
      continue;
    const thumb = Math.max(12, (b.h * b.h) / (b.h + b.max));
    const travel = b.h - thumb;
    const top = b.y + (b.n.scrollTop / b.max) * travel;
    if (y < top || y > top + thumb)
      b.n.scrollTop = Math.min(
        b.max,
        Math.max(0, ((y - b.y - thumb / 2) * b.max) / travel),
      );
    drag = { kind: "thumb", box: b, offset: b.n.scrollTop, y, travel };
    return true;
  }
  return false;
}
