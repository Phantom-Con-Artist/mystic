const isField = (n) =>
  (n?.localName === "input" &&
    !isToggle(n) &&
    !["range", "submit", "button", "reset", "hidden"].includes(n.type)) ||
  n?.localName === "textarea";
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
  stateChanged(n);
}
function updateComposition(n, text) {
  if (!n._preedit) {
    if (!text) return;
    const { lo, hi } = selection(n);
    n._preedit = { lo, hi, text: "" };
    activate(n, "compositionstart", { data: "" });
  }
  n._preedit.text = text;
  activate(n, "compositionupdate", { data: text });
  n.follow = true;
  invalidateNode(n, false);
}
function completeComposition(n, text) {
  const pre = n._preedit;
  if (pre) {
    n._preedit = null;
    if (text) place(n, pre.hi, pre.lo);
    activate(n, "compositionend", { data: text });
    invalidateNode(n, false);
  }
  if (text)
    edit(n, "text:" + text, pre ? "insertCompositionText" : "insertText");
}
function previewComposition(n, style) {
  const { text, lo, hi } = n._preedit;
  const chars = selection(n).chars,
    count = graphemes(text).length;
  const shown = chars.slice(0, lo).join("") + text + chars.slice(hi).join("");
  style.field =
    n.type === "password"
      ? "•".repeat(chars.length + count - (hi - lo))
      : shown;
  style.caret = String(lo + count);
  style.anchor = String(lo);
  style.preedit = "1";
}
function edit(n, key, kind) {
  const inputType =
    kind ||
    {
      undo: "historyUndo",
      redo: "historyRedo",
      cut: "deleteByCut",
      backspace: "deleteContentBackward",
      delete: "deleteContentForward",
      paste: "insertFromPaste",
      enter: "insertLineBreak",
    }[key] ||
    "insertText";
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
    if (!activate(n, "beforeinput", { inputType, data: null })) return;
    const target = key === "undo" ? "future" : "past";
    (n[target] ??= []).push([n.value, caret, anchor]);
    const [v, c, a] = stack.pop();
    n._value = v;
    place(n, c, a);
    n.changed = true;
    activate(n, "input", { inputType, data: null, cancelable: false });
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
  const data = add.length ? add.join("") : null;
  if (!activate(n, "beforeinput", { inputType, data, isComposing: false }))
    return;
  if (n.type !== "password") {
    (n.past ??= []).push([n.value, caret, anchor]);
    if (n.past.length > 40) n.past.shift();
    n.future = [];
  }
  n._value = chars.slice(0, lo).concat(add, chars.slice(hi)).join("");
  n.changed = true;
  place(n, lo + add.length);
  activate(n, "input", {
    inputType,
    data,
    isComposing: false,
    cancelable: false,
  });
}
function pointer(key, x, y) {
  if (key === "release") {
    if (drag?.kind === "range" && drag.initial !== drag.box.n.value)
      activate(drag.box.n, "change");
    drag = null;
    return true;
  }
  if (drag && key === "move") {
    if (x < 0) return true;
    if (drag.kind === "range") {
      window.sliderMove(drag.box, x);
      return true;
    }
    if (drag.kind === "thumb") {
      const b = drag.box;
      const { axis, max, start, offset, travel } = drag;
      b.n[axis] = Math.max(
        0,
        Math.min(
          max,
          offset + (((axis === "scrollLeft" ? x : y) - start) * max) / travel,
        ),
      );
      notifyScroll(b.n);
    } else {
      const n = drag.n;
      place(n, fieldHit(n.uid, x, y, "point", 0), drag.anchor);
    }
    return true;
  }
  if (x < 0 || key === "move" || key.startsWith("wheel:")) return false;
  for (const b of [...scrolls].reverse()) {
    for (const horizontal of [false, true]) {
      const axis = horizontal ? "scrollLeft" : "scrollTop";
      const max = horizontal ? b.maxX : b.max;
      const [at, start, size, across, edge] = horizontal
        ? [x, b.x, b.w, y, b.y + b.h]
        : [y, b.y, b.h, x, b.x + b.w];
      if (
        !max ||
        size <= 12 ||
        across < edge - 10 ||
        across >= edge ||
        at < start ||
        at >= start + size
      )
        continue;
      const thumb = Math.max(12, (size * size) / (size + max));
      const travel = size - thumb;
      const a = start + (b.n[axis] / max) * travel;
      if (at < a || at > a + thumb) {
        b.n[axis] = Math.min(
          max,
          Math.max(0, ((at - start - thumb / 2) * max) / travel),
        );
        notifyScroll(b.n);
      }
      drag = {
        kind: "thumb",
        axis,
        box: b,
        offset: b.n[axis],
        max,
        start: at,
        travel,
      };
      return true;
    }
  }
  return false;
}
