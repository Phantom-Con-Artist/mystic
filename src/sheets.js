import { parse as stylesheet } from "rrweb-cssom";
import { parse as selectors } from "css-what";
import { compile } from "css-select";
import { options } from "./dom.js";
const bundled = window.mysticRules;
const sheets = new WeakMap();
let pending = false;
function schedule() {
  if (!pending) {
    pending = true;
    queueMicrotask(refresh);
  }
}
function sheetFor(node) {
  const text = node.textContent;
  const old = sheets.get(node);
  if (old?.text === text) return old.sheet;
  let sheet;
  try {
    sheet = stylesheet(text);
  } catch {
    sheet = stylesheet("");
  }
  sheet.ownerNode = node;
  for (const method of ["insertRule", "deleteRule"]) {
    const fn = sheet[method].bind(sheet);
    sheet[method] = (...args) => {
      const result = fn(...args);
      schedule();
      return result;
    };
  }
  sheets.set(node, { sheet, text });
  return sheet;
}
Object.defineProperty(Node.prototype, "sheet", {
  get() {
    return this.localName === "style" ? sheetFor(this) : null;
  },
});
Object.defineProperty(document, "styleSheets", {
  get() {
    return document.querySelectorAll("style").map(sheetFor);
  },
});
function compare(a, b) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}
function specificity(tokens) {
  const score = [0, 0, 0];
  for (const t of tokens) {
    if (t.type === "tag") score[2]++;
    if (t.type === "attribute")
      score[t.name === "id" && t.ignoreCase === "quirks" ? 0 : 1]++;
    if (t.type === "pseudo" && t.name !== "where") {
      if (Array.isArray(t.data)) {
        const max = t.data.map(specificity).sort(compare).at(-1);
        max.forEach((v, i) => (score[i] += v));
      } else score[1]++;
    }
  }
  return score;
}
function mediaMatches(query) {
  return query.split(",").some((branch) =>
    branch
      .toLowerCase()
      .split(/\s+and\s+/)
      .every((test) => {
        test = test.trim();
        if (["", "screen", "all"].includes(test)) return true;
        const m = test.match(/^\((min|max)-(width|height):\s*([\d.]+)px\)$/);
        if (!m) return false;
        const v = m[2] === "width" ? innerWidth : innerHeight;
        return m[1] === "min" ? v >= +m[3] : v <= +m[3];
      }),
  );
}
function refresh() {
  pending = false;
  const rules = [...bundled];
  function walk(list) {
    for (const rule of list) {
      if (rule.media && mediaMatches(rule.media.mediaText)) walk(rule.cssRules);
      if (!rule.selectorText) continue;
      const decls = Array.from(rule.style, (k) => [
        k,
        rule.style.getPropertyValue(k),
        !!rule.style.getPropertyPriority(k),
      ]);
      try {
        for (const tokens of selectors(rule.selectorText)) {
          const score = specificity(tokens);
          const test = compile([tokens], options);
          rules.push({ test, score, decls, media: [] });
        }
      } catch {
        console.warn("Skipped selector", rule.selectorText);
      }
    }
  }
  for (const sheet of document.styleSheets)
    if (mediaMatches(sheet.ownerNode.getAttribute("media") || ""))
      walk(sheet.cssRules);
  window.mysticRules = rules.sort((a, b) => compare(a.score, b.score));
  // Runtime css-select rules can include relational selectors such as :has().
  if (rules.length > bundled.length) {
    window.externalSelectors =
      window.structuralSelectors =
      window.focusWithin =
        true;
  }
  window.invalidateDOM();
}
// Track style descendants as nodes move. Ordinary updates never scan subtrees.
window.sheetMutation = (target, type, info) => {
  let delta = 0;
  for (const n of info.addedNodes || [])
    delta += n.localName === "style" ? 1 : n._sheets || 0;
  for (const n of info.removedNodes || [])
    delta -= n.localName === "style" ? 1 : n._sheets || 0;
  if (delta)
    for (let p = target; p; p = p.parentNode)
      p._sheets = (p._sheets || 0) + delta;
  if (
    (delta ||
      target.localName === "style" ||
      target.parentNode?.localName === "style") &&
    target.isConnected
  )
    schedule();
};
const watching = new Set();
window.matchMedia = (media) => {
  const result = new EventTarget();
  result.media = String(media);
  Object.defineProperty(result, "matches", {
    get: () => mediaMatches(result.media),
  });
  result.last = result.matches;
  result.addListener = (fn) => result.addEventListener("change", fn);
  result.removeListener = (fn) => result.removeEventListener("change", fn);
  const add = result.addEventListener.bind(result),
    remove = result.removeEventListener.bind(result);
  result.addEventListener = (...args) => {
    add(...args);
    watching.add(result);
  };
  result.removeEventListener = (...args) => {
    remove(...args);
    if (!result.events.change?.length) watching.delete(result);
  };
  return result;
};
window.addEventListener("resize", () => {
  if (document._sheets) schedule();
  for (const item of watching)
    if (item.last !== item.matches) {
      item.last = item.matches;
      item.dispatchEvent(
        new Event("change", { matches: item.matches, media: item.media }),
      );
    }
});
