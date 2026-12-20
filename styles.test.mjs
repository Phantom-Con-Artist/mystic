import { compile } from "./css.mjs";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";

const updates = [];
const env = {
  print: () => {},
  nativeNode: (...args) => updates.push(args),
  nativeCommit: () => [],
  mysticRules: compile(`
 :root {--accent:teal}
 main > .item {color:var(--accent); margin:2px 4px}
 #app .item {background:red}
 .item {background:blue; color:pink}
 .item[data-v-test] {font-size:1.5rem !important}
 @media (max-width:480px){main > .item{color:orange}}
 `),
};
const [host, styles] = ["host", "styles"].map((n) =>
  readFileSync("src/" + n + ".js", "utf8"),
);
runInNewContext(
  host +
    "\n" +
    readFileSync("src/edit.js", "utf8") +
    "\n" +
    styles +
    `
 const container=root.appendChild(document.createElement("main"))
 const item=container.appendChild(document.createElement("div"))
 item.className="item"
 item.setAttribute("data-v-test","")
 item.style.fontSize="12px"
 item.textContent="A"
 globalThis.item=item
 frame(660,440,-1,-1,"")
`,
  env,
);
const props = () => updates.find(([id]) => id === env.item.uid)[1];
assert.equal(props().color, "teal");
assert.equal(props().backgroundColor, "red");
assert.equal(props().marginLeft, "4px");
assert.equal(props().fontSize, "24");
updates.length = 0;
env.frame(360, 440, -1, -1, "");
assert.equal(props().color, "orange");
updates.length = 0;
env.item.firstChild.nodeValue = "B";
env.frame(360, 440, -1, -1, "");
assert.equal(updates.length, 1);
assert.equal(updates[0][2], "B");
console.log("CSS and mutation checks passed");
let time = 0;
const keys = {};
const animated = {
  innerWidth: 660,
  innerHeight: 440,
  Date: { now: () => time },
  setTimeout: () => {},
  mysticRules: compile(
    `
div + button{left:calc(2rem + 8px);animation:grow 2s infinite alternate}
@keyframes grow{from{width:20%}to{width:80%}}
`,
    keys,
  ),
  framesCSS: keys,
};
runInNewContext(
  styles +
    `
const first={nodeType:1,localName:"div"}
const button={nodeType:1,localName:"button",style:{}}
button.parentNode={childNodes:[first,button]}
globalThis.current=()=>computed(button)
`,
  animated,
);
assert.equal(animated.current().width, "20%");
assert.equal(animated.current().left, "40");
time = 1000;
assert.equal(animated.current().width, "50%");
time = 2000;
assert.equal(animated.current().width, "80%");
time = 3500;
assert.equal(animated.current().width, "35%");

const rich = {};
const scene = {
  innerWidth: 900,
  innerHeight: 620,
  Date: { now: () => time },
  setTimeout: () => {},
  mysticRules: compile(
    `
:is(div,button):not(.off):nth-child(2n)[data-kind^="trail"] {
 width:clamp(100px,calc(50vw / 2 + 5px),500px);
 grid-template-columns:repeat(2,minmax(0px, 1fr));
 animation:slide 1s 200ms 2 alternate both steps(4,end),fade 2s cubic-bezier(0,0,1,1) forwards
}
@keyframes slide{from{left:0px}to{left:100px}}
@keyframes fade{from{opacity:0}to{opacity:1}}
`,
    rich,
  ),
  framesCSS: rich,
};
time = 0;
runInNewContext(
  styles +
    `
const target={nodeType:1,localName:"button",className:"",getAttribute:k=>k==="data-kind"?"trail-1":null,style:{}}
target.parentNode={childNodes:[{nodeType:1},target]}
globalThis.current=()=>computed(target)
`,
  scene,
);
assert.equal(scene.current().width, "230");
assert.equal(
  scene.current().gridTemplateColumns,
  "minmax(0px,1fr) minmax(0px,1fr)",
);
assert.equal(scene.current().left, "0px");
time = 800;
assert.equal(scene.current().left, "50px");
assert(Math.abs(+scene.current().opacity - 0.4) < 0.0001);
time = 2300;
assert.equal(scene.current().left, "0px");
assert.equal(scene.current().opacity, "1");
console.log("Advanced CSS and animation checks passed");
