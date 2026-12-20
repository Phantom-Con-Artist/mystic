import { execFileSync } from "node:child_process";
import { strict as assert } from "node:assert";
import sharp from "sharp";
execFileSync(process.execPath, ["build.mjs", "examples/gallery.tsx"], {
  stdio: "inherit",
});
execFileSync("cargo", ["build", "--locked", "--release"], { stdio: "inherit" });
const binary =
  "target/release/mystic" + (process.platform === "win32" ? ".exe" : "");
function run(name, ...keys) {
  const log = execFileSync(
    binary,
    [
      "--snapshot",
      "target/" + name + ".png",
      "--inspect",
      ...keys.map((k) => "--event=" + k),
    ],
    { encoding: "utf8" },
  );
  return log.split("semantics ").at(-1);
}
const before = run("gallery");
assert.match(before, /kind: "input", label: "Filter trails".*?focused: true/);
assert.match(before, /kind: "img", label: "Mystic"/);
assert.match(
  before,
  /kind: "button", label: "Juniper Ridge", value: "", rect: \[24.0, 150.0, 218.0, 44.0\]/,
);
const after = run("scrolled", "wheel:90");
assert.match(
  after,
  /label: "Juniper Ridge", value: "", rect: \[24.0, 150.0, 218.0, 0.0\]/,
);
const filtered = run(
  "filter",
  "text:Lae",
  "left",
  "text:k",
  "end",
  "text:é",
  "backspace",
);
assert.match(filtered, /value: "Lake"/);
assert.match(filtered, /kind: "button", label: "Heron Lake"/);
assert.doesNotMatch(filtered, /kind: "button", label: "Juniper Ridge"/);
const pix = await sharp("target/gallery.png").removeAlpha().raw().toBuffer();
const rgb = (x, y) =>
  Array.from(pix.subarray((y * 660 + x) * 3, (y * 660 + x) * 3 + 3));
assert.deepEqual(rgb(32, 36), [22, 59, 51]);
assert.notDeepEqual(rgb(340, 120), rgb(340, 245));
console.log("Gallery passed");
