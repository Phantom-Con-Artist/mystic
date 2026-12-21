import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
const binary =
  process.argv[2] ||
  "target/release/mystic" + (process.platform === "win32" ? ".exe" : "");
function run(...events) {
  const text = execFileSync(
    binary,
    [
      "--snapshot",
      "target/input.png",
      "--passive",
      "--inspect",
      "--verify-frames",
      "--frame-ms=16.666667",
      ...events.map((e) => "--event=" + e),
    ],
    { encoding: "utf8", timeout: 10000 },
  );
  return {
    text,
    samples: Array.from(text.matchAll(/^INPUT (.*)$/gm), (m) =>
      JSON.parse(m[1]),
    ),
  };
}
const pointer = run(
  "point:56,25",
  "F2",
  "point:450,100,move",
  "release",
  "F2",
  "point:51,27",
  "release",
  "F2",
  "point:55,222,move",
  "F2",
);
const [down, canceled, up, hover] = pointer.samples;
assert.equal(down.active, "#119977");
assert.equal(down.at, "span");
assert.deepEqual(down.events, ["pointerdown", "gotpointercapture"]);
assert.deepEqual(canceled.events, [
  "pointerdown",
  "gotpointercapture",
  "move:450",
  "pointerup",
  "lostpointercapture",
]);
assert.equal(canceled.active, "#334455");
assert.equal(up.events.filter((e) => e === "click").length, 1);
assert.equal(hover.hover, "#ffddee");
assert.equal(hover.interval, 1);
assert.equal(hover.stamp.length, 3);
assert.equal(hover.stamp[0], hover.stamp[1]);
assert.ok(hover.stamp[2] > hover.stamp[1]);
const keyboard = run(
  "tab",
  "F2",
  "tab",
  "F2",
  "text:Re",
  "preedit:ñ",
  "F2",
  "commit:ñ",
  "text:!",
  "F2",
  "tab",
  "F2",
  "backtab",
  "F2",
  "hidden",
  "visible",
  "close-request",
  "F2",
);
const [first, input, preedit, committed, last, back, end] = keyboard.samples;
assert.equal(first.focus, "first");
assert.equal(input.focus, "input");
assert.equal(preedit.value, "Re");
assert.equal(committed.value, "Reñ");
assert.ok(committed.events.includes("beforeinput-!"));
assert.ok(!committed.events.includes("input-!"));
assert.deepEqual(
  committed.events.filter((e) => e.startsWith("composition")),
  ["compositionstart-", "compositionupdate-ñ", "compositionend-ñ"],
);
assert.equal(last.focus, "last");
assert.equal(back.focus, "input");
assert.deepEqual(end.events.slice(-3), ["hidden", "visible", "closing"]);
assert.doesNotMatch(keyboard.text, /window .*"close"/);
assert.match(
  run("tab", "tab", "preedit:Hola").text,
  /kind: "input".*?value: "Hola"/,
);
assert.match(
  run("tab", "tab", "preedit:Hola", "escape").text,
  /kind: "input".*?value: ""/,
);
console.log(
  "Pointer capture, canceled click, tab order, beforeinput, composition, frame timing and lifecycle passed",
);
