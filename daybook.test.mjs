import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import sharp from "sharp";
const exe =
  "target/apps/mystic.daybook/mystic" +
  (process.platform === "win32" ? ".exe" : "");
const dir = mkdtempSync("target/daybook-");
function run(name, ...events) {
  const logs = execFileSync(
    exe,
    [
      "--snapshot",
      "target/" + name + ".png",
      "--passive",
      "--inspect",
      ...events.map((e) => "--event=" + e),
    ],
    { encoding: "utf8", env: { ...process.env, MYSTIC_DATA_DIR: dir } },
  );
  const line = logs.split("\n").find((l) => l.startsWith("semantics "));
  assert.ok(line, logs);
  return line;
}
try {
  const first = run("daybook");
  assert.match(first, /3 TASKS/);
  // Verify the inline Lucide Layers icon has non-background pixels.
  const pixels = await sharp("target/daybook.png")
    .extract({ left: 30, top: 36, width: 28, height: 28 })
    .removeAlpha()
    .raw()
    .toBuffer();
  assert.ok(pixels.some((v) => v > 160));
  const add = run(
    "daybook-add",
    "point:385,140",
    "release",
    "text:Verify Mystic",
    "enter",
  );
  assert.match(add, /kind: "checkbox", label: "Verify Mystic", value: "off"/);
  const search = run(
    "daybook-search",
    "point:750,56",
    "release",
    "text:Verify",
  );
  assert.match(search, /1 TASK"/);
  assert.doesNotMatch(search, /Review the new/);
  const done = run(
    "daybook-completed",
    "point:296,269",
    "release",
    "point:84,231",
    "release",
  );
  assert.match(done, /kind: "checkbox", label: "Verify Mystic", value: "on"/);
  assert.match(done, /Archive last/);
  const removed = run(
    "daybook-deleted",
    "point:84,231",
    "release",
    "point:847,268",
    "release",
  );
  assert.doesNotMatch(removed, /Verify Mystic/);
  assert.match(run("daybook-reopen", "point:80,284", "release"), /4 TASKS/);
  console.log(
    "Packaged Daybook passed React Router, SVG, search, create, toggle, delete and restart checks",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
