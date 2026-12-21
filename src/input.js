// Pointer hit tests use the actual scene order, ancestor clips and inverse
// transforms. Focus targets and activated controls are resolved separately.
let pressed = null,
  capture = null,
  pointerX = -1,
  pointerY = -1;
document.elementFromPoint = (x, y) =>
  x < 0 || y < 0 || x >= innerWidth || y >= innerHeight
    ? null
    : retained.get(nativeElementAt(+x, +y))?.node || null;
document.hidden = false;
window.keyboardMode = false;
window.lifecycleInput = (key) => {
  if (key === "hidden" || key === "visible") {
    const hidden = key === "hidden";
    if (hidden === document.hidden) return true;
    document.hidden = hidden;
    document.visibilityState = key;
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    if (!hidden && frameQueue.size) frameDue = clockNow();
    return true;
  }
  if (key === "windowblur" || key === "windowfocus") {
    const active = key === "windowfocus";
    document.hasFocus = () => active;
    if (!active) {
      pointerInput("cancel", -1, -1);
      if (focused?._preedit) completeComposition(focused, "");
    }
    window.dispatchEvent(new Event(active ? "focus" : "blur"));
    return true;
  }
  if (key === "close-request") {
    if (window.dispatchEvent(new Event("beforeunload", { cancelable: true }))) {
      window.dispatchEvent(new Event("pagehide", { persisted: false }));
      window.dispatchEvent(new Event("unload"));
      nativeWindow("close");
    }
    return true;
  }
  if (key.startsWith("preedit:") || key.startsWith("commit:")) {
    if (isField(focused) && !focused.readOnly) {
      if (key.startsWith("commit:")) completeComposition(focused, key.slice(7));
      else updateComposition(focused, key.slice(8));
    }
    return true;
  }
  if (key.startsWith("keyup:")) {
    activate(focused || document.body, "keyup", {
      key: key.slice(6),
      isComposing: !!focused?._preedit,
    });
    return true;
  }
  return false;
};
function notifyScroll(n) {
  if (n === root) window.dispatchEvent(new Event("scroll"));
  else n.dispatchEvent(new Event("scroll"));
}
function cursorAt(n) {
  let cursor = n?._computed?.cursor;
  if (!cursor || cursor === "auto")
    cursor = isField(n) ? "text" : n?.localName === "a" ? "pointer" : "default";
  if (cursor !== window._lastCursor) {
    window._lastCursor = cursor;
    nativeWindow("cursor:" + cursor);
  }
}
function pointerControl(n) {
  for (let p = n; p && p !== document; p = p.parentNode) {
    if (p.disabled) return null;
    if (retained.get(p.uid)?.style.button) return p;
  }
  return null;
}
function coords(x, y, buttons) {
  return {
    clientX: x,
    clientY: y,
    x,
    y,
    pageX: x + (window.scrollX || 0),
    pageY: y + (window.scrollY || 0),
    button: 0,
    buttons,
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
  };
}
Object.assign(Node.prototype, {
  hasPointerCapture(id) {
    return id === 1 && capture === this;
  },
  setPointerCapture(id) {
    if (id !== 1 || !pressed) throw Error("No active pointer");
    if (capture === this) return;
    capture?.releasePointerCapture(1);
    capture = this;
    activate(this, "gotpointercapture", coords(pointerX, pointerY, 1));
  },
  releasePointerCapture(id) {
    if (id !== 1 || capture !== this) return;
    capture = null;
    activate(this, "lostpointercapture", coords(pointerX, pointerY, 0));
  },
});
function pointerState(n, state, value) {
  if (!n || n.nodeType !== 1) return;
  n[state] = value;
  // The pseudo can also occur on an ancestor in a descendant selector.
  if (
    globalThis.externalSelectors ||
    rulesFor(n.localName).some((item) => item.rule.test) ||
    stateSelectorMatches(n, state === "_hovered" ? ":hover" : ":active")
  )
    stateChanged(n);
}
function updateHover(node, x, y) {
  if (hovered === node) return;
  const old = hovered;
  hovered = node;
  const args = coords(x, y, pressed ? 1 : 0);
  if (old) {
    const leave = { ...args, relatedTarget: node };
    activate(old, "pointerout", leave);
    activate(old, "mouseout", leave);
    for (
      let p = old;
      p && p.nodeType === 1 && !p.contains(node);
      p = p.parentNode
    ) {
      pointerState(p, "_hovered", false);
      activate(p, "pointerleave", leave);
      activate(p, "mouseleave", leave);
    }
  }
  if (node) {
    const enter = { ...args, relatedTarget: old };
    const path = [];
    for (
      let p = node;
      p && p.nodeType === 1 && !p.contains(old);
      p = p.parentNode
    )
      path.push(p);
    for (const p of path) pointerState(p, "_hovered", true);
    activate(node, "pointerover", enter);
    activate(node, "mouseover", enter);
    for (const p of path.reverse()) {
      activate(p, "pointerenter", enter);
      activate(p, "mouseenter", enter);
    }
  }
  cursorAt(node);
}
function pointerInput(key, x, y) {
  const end = key === "release" || key === "cancel";
  if (end && x < 0) {
    x = pointerX;
    y = pointerY;
  }
  pointerX = x;
  pointerY = y;
  const hit = document.elementFromPoint(x, y);
  const target = capture || hit;
  const control = pointerControl(hit);
  if (end) {
    const down = pressed;
    pressed = null;
    if (down) {
      for (const p of down.path) pointerState(p, "_active", false);
      const up = target || down.target;
      const data = coords(x, y, 0);
      if (key === "cancel") activate(up, "pointercancel", data);
      else {
        activate(up, "pointerup", data);
        activate(up, "mouseup", data);
      }
      capture?.releasePointerCapture(1);
      pointer("release", x, y);
      if (
        key === "release" &&
        hit &&
        !down.prevented &&
        down.target.isConnected &&
        (hit === down.target || (control && control === down.control))
      ) {
        const dispatch = hit === down.target ? hit : control;
        activate(control || dispatch, "click", data, dispatch);
      }
    } else pointer("release", x, y);
    return;
  }
  if (key === "move") {
    if (!capture) updateHover(hit, x, y);
    if (target) {
      const data = coords(x, y, pressed ? 1 : 0);
      activate(target, "pointermove", data);
      activate(target, "mousemove", data);
    }
    pointer(key, x, y);
    return;
  }
  if (pointer(key, x, y)) return;
  if (window.keyboardMode && focused) stateChanged(focused);
  window.keyboardMode = false;
  if (control?.attrs["data-drag"] != null) {
    nativeWindow("drag");
    return;
  }
  if (!target) {
    focusNode(null);
    return;
  }
  const data = { ...coords(x, y, 1), shiftKey: key === "extend" };
  const path = [];
  for (let p = hit; p && p.nodeType === 1; p = p.parentNode) {
    path.push(p);
    pointerState(p, "_active", true);
  }
  pressed = { target, control, path, prevented: false };
  if (
    !activate(target, "pointerdown", data) ||
    !activate(target, "mousedown", data)
  ) {
    pressed.prevented = true;
    return;
  }
  focusNode(control);
  if (control?.type === "range") {
    const box = boxes.find((b) => b.n === control);
    if (box) {
      drag = { kind: "range", box, initial: control.value };
      window.sliderMove(box, x);
    }
  }
  if (isField(control)) {
    const i = fieldHit(control.uid, x, y, "point", 0);
    const anchor = key === "extend" ? selection(control).anchor : i;
    place(control, i, anchor);
    drag = { kind: "select", n: control, anchor };
  }
}
