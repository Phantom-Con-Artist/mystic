import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import sharp from "sharp";
const exe =
  "target/release/mystic" + (process.platform === "win32" ? ".exe" : "");
function inspect(name, ...events) {
  const response = execFileSync(
    exe,
    [
      "--snapshot",
      "target/" + name + ".png",
      "--inspect",
      ...events.map((v) => "--event=" + v),
    ],
    { encoding: "utf8" },
  );
  const line = response.split("\n").find((s) => s.startsWith("semantics "));
  const match = line.match(
    /kind: "textarea", label: "Note body", value: ("(?:[^"\\]|\\.)*")/,
  );
  assert.ok(match, "Missing editor");
  return {
    value: JSON.parse(match[1]),
    tree: line,
    actions: response.split("window ").at(-1).trim(),
  };
}
const initial = inspect("studio");
assert.match(initial.value, /We reached the ridge/);
const click = "point:320,325";
const select = inspect("selection", click, "point:515,347,move", "release");
assert.equal(select.value, initial.value);
const rgb = await sharp("target/selection.png").removeAlpha().raw().toBuffer();
let selected = 0;
for (let i = 0; i < rgb.length; i += 3)
  if (rgb[i] === 169 && rgb[i + 1] === 212 && rgb[i + 2] === 255) selected++;
assert(selected > 300, "Missing selection highlight");
const edit = (...args) =>
  inspect("editing", click, "release", "all", ...args).value;
assert.equal(
  edit(
    "text:First",
    "enter",
    "text:Last",
    "home",
    "shift:end",
    "cut",
    "paste",
    "end",
    "enter",
    "paste",
  ),
  "First\nLast\nLast",
);
assert.equal(
  edit(
    "text:first",
    "enter",
    "text:second",
    "up",
    "home",
    "shift:end",
    "copy",
    "down",
    "end",
    "paste",
  ),
  "first\nsecondfirst",
);
assert.equal(edit("text:abc", "shift:left", "text:Z", "undo", "redo"), "abZ");
assert.equal(edit("text:abc", "shift:left", "text:Z", "undo"), "abc");
const scrolled = inspect(
  "dragged",
  "point:209,250",
  "point:209,367,move",
  "release",
);
assert.match(
  scrolled.tree,
  /label: "Juniper Ridge", value: "", rect: \[26.0, 209.0, 190.0, 0.0\]|label: "Juniper Ridge", value: "", rect: \[[^\]]+, 0.0\]/,
);
for (const [x, cmd] of [
  [780, "minimize"],
  [828, "maximize"],
  [876, "close"],
  [365, "drag"],
]) {
  const result = inspect("control", "point:" + x + ",23", "release");
  assert.equal(result.actions, JSON.stringify([cmd]));
}
assert.match(inspect("restore", "maximized").tree, /label: "Restore"/);
console.log("Studio passed");
