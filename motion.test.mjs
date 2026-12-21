import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
const exe =
  "target/release/mystic" + (process.platform === "win32" ? ".exe" : "");
function capture(name, wait, ...events) {
  const out = execFileSync(
    exe,
    [
      "--snapshot",
      "target/" + name + ".png",
      "--passive",
      "--inspect",
      "--timing",
      "--wait-ms=" + wait,
      ...events.map((e) => "--event=" + e),
    ],
    { encoding: "utf8" },
  );
  assert.match(out, /LIBS 3\.\d+\.\d+ 1\.\d+\.\d+/);
  assert.doesNotMatch(out, /Invalid property|GSAP target .*not found/);
  const samples = Array.from(out.matchAll(/^MOTION (.+)$/gm), (m) =>
    JSON.parse(m[1]),
  );
  const costs = Array.from(
    out.matchAll(/^tick_us (\d+) (\d+)$/gm),
    (m) => (+m[1] + +m[2]) / 1000,
  ).sort((a, b) => a - b);
  console.log(
    name,
    JSON.stringify({
      samples,
      count: costs.length,
      median: costs[Math.floor(costs.length * 0.5)],
      p95: costs[Math.floor(costs.length * 0.95)],
      max: costs.at(-1),
    }),
  );
  return samples;
}
const [mid, still] = capture(
  "motion-mid",
  500,
  "text:h",
  "wait:60",
  "text:m",
  "wait:60",
  "text:m",
);
assert.equal(mid.progress, 0.32);
assert.deepEqual(still.card, mid.card);
assert.ok(+mid.opacity > 0 && +mid.opacity < 1);
const [end] = capture("motion", 2700, "text:m");
assert.equal(end.progress, 1);
assert.ok(end.frames > 4);
assert.equal(+end.trackAlpha, 1);
assert.ok(
  Math.abs(
    end.card[2] - 228 * (Math.cos(Math.PI / 30) + Math.sin(Math.PI / 30)),
  ) < 0.1,
);
assert.notDeepEqual(mid.card, end.card);
const px = await sharp("target/motion.png").removeAlpha().raw().toBuffer();
const at = (x, y) => [...px.subarray((y * 900 + x) * 3, (y * 900 + x) * 3 + 3)];
assert.deepEqual(at(65, 314), [197, 245, 117]);
assert.deepEqual(at(70, 480), [29, 34, 38]);
assert.deepEqual(at(550, 144), [197, 245, 117]);
const [wheel, program] = capture(
  "motion-scroll",
  2400,
  "point:128,468,wheel:310",
  "wait:1800",
  "text:m",
  "text:s",
  "wait:1200",
  "text:m",
);
assert.ok(wheel.scrolls > 2 && wheel.limit > 310);
assert.ok(Math.abs(wheel.y - 310) < 1);
assert.ok(Math.abs(wheel.card[1] - end.card[1] + 310) < 1);
assert.ok(Math.abs(program.y - 260) < 1 && program.scrolls > wheel.scrolls);
console.log(
  "GSAP timeline, stagger, pause, transform pixels and Lenis scrolling passed",
);
