import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { compile } from "./css.mjs";

// Compare the retained DOM/style state with a fresh cascade after each edit.
// The Rust frame comparator independently checks pixel damage and compositing.
const rules = compile(
  ".item { --ink: #111; color: var(--ink); height: 22px }" +
    ".item:nth-child(even) { background: #abc } .item.active { --ink: olive; }" +
    ".item.active > span { color: #fa0 } .hidden { display:none }",
);
const sent = new Set(),
  live = new Set();
const env = {
  mysticRules: rules,
  structuralSelectors: true,
  print() {},
  nativeNode(id, style, text, children) {
    for (const child of children)
      assert.ok(live.has(child), "unknown child " + child);
    sent.add(id);
    live.add(id);
  },
  nativeCommit(root, w, stale) {
    for (const id of stale) assert.ok(live.delete(id), "unknown stale " + id);
    return [];
  },
  nativeVisual() {},
};
runInNewContext(
  ["host", "edit", "styles"]
    .map((name) => readFileSync("src/" + name + ".js", "utf8"))
    .join("\n") +
    "\nglobalThis.entries=()=>Array.from(retained,([id,{text,style,children}])=>[id,text,{...style},[...children]]).sort((a,b)=>a[0]-b[0]);",
  env,
);
const d = env.document,
  root = d.body.firstChild;
const put = (parent, name, klass = "") => {
  const n = parent.appendChild(d.createElement(name));
  if (klass) n.className = klass;
  return n;
};
const first = put(root, "section"),
  second = put(root, "section");
const items = Array.from({ length: 40 }, (_, i) => {
  const el = put(first, "div", "item");
  put(el, "span").textContent = "Record " + i;
  put(el, "button").textContent = "View";
  return el;
});
const p = put(second, "p");
p.appendChild(d.createTextNode("Hello "));
const inline = put(p, "strong");
inline.textContent = "World";
function verify(name, max = Infinity) {
  env.frame(680, 440, -1, -1, "");
  const partial = env.entries();
  assert.equal(live.size, partial.length, name);
  assert.ok(
    sent.size <= max,
    "excess update count for " + name + " " + sent.size,
  );
  sent.clear();
  env.invalidateDOM();
  env.frame(680, 440, -1, -1, "");
  assert.deepEqual(env.entries(), partial, name);
  assert.equal(sent.size, 0, "stale native props after " + name);
}
verify("initial");
items[10].firstChild.firstChild.nodeValue = "Updated";
verify("single leaf", 1);
items[14].className = "item active";
verify("row cascade", 5);
items[13].className = "hidden";
verify("display none");
items[13].className = "item";
verify("display restore");
first.insertBefore(items[14], items[4]);
verify("reordering");
second.appendChild(items[5]);
verify("move across subtrees");
first.appendChild(items[5]);
verify("move to index");
items[19].style.order = "-1";
verify("order");
items[2].style.color = "blue";
items[3].style.color = "red";
verify("multiple sibling edits");
items[4].lastChild.textContent = "More";
verify("button label");
items[3].firstChild.firstChild.nodeValue = "";
verify("empty");
items[3].firstChild.firstChild.nodeValue = "Again";
verify("newly nonempty");
inline.firstChild.nodeValue = "one";
verify("inline text");
inline.firstChild.nodeValue = "two";
verify("repeat inline text");
p.removeChild(inline);
verify("inline becomes plain");
items[8].style.transform = "translate(10px, 0px)";
verify("visual only");
items[8].style.transform = "";
verify("clear transform");
items[14].style.opacity = "0.7";
items[3].style.color = "green";
verify("visual plus cascade");
first.removeChild(items[8]);
verify("remove subtree");
console.log(
  "Incremental cascade and full style resolution match for mutations, reorders, visibility and reparenting",
);
