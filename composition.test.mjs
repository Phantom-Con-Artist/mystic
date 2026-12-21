import { execFileSync, spawnSync } from "node:child_process";
import { strict as assert } from "node:assert";
import sharp from "sharp";

const binary =
  process.argv[2] ||
  "target/release/mystic" + (process.platform === "win32" ? ".exe" : "");
const run = async (name, flags = [], ...events) => {
  const file = "target/" + name + ".png";
  const text = execFileSync(
    binary,
    [
      "--snapshot",
      file,
      "--passive",
      "--inspect",
      "--verify-frames",
      "--stats",
      "--frame-ms=16.666667",
      ...flags,
      ...events.map((e) => "--event=" + e),
    ],
    { encoding: "utf8", timeout: 15000 },
  );
  const samples = Array.from(text.matchAll(/^COMPOSITION (.*)$/gm), (m) =>
    JSON.parse(m[1]),
  );
  const frames = Array.from(
    text.matchAll(/^render_stats .*pixels=(\d+)/gm),
    (m) => Number(m[1]),
  );
  const { data, info } = await sharp(file)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const px = (x, y) => [
    ...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3),
  ];
  return { samples, frames, info, px, data };
};
const approx = (a, b, tol = 1) =>
  assert.ok(Math.abs(a - b) <= tol, a + " != " + b);
const plain = await run("composition", [], "text:m");
const [state] = plain.samples;
assert.deepEqual(state.offset, [60, 60]);
approx(state.rotate[0], 315 - Math.sqrt(2) * 30, 0.01);
approx(state.rotate[1], 70 - Math.sqrt(2) * 30, 0.01);
assert.deepEqual(state.fixed, [570, 410, 50, 50]);
assert.deepEqual(state.sticky, [250, 150, 120, 20]);
assert.equal(state.width, 450);
assert.deepEqual(plain.px(22, 22), [255, 255, 255]);
assert.deepEqual(plain.px(68, 72), [17, 172, 237]);
const left = plain.px(160, 70),
  right = plain.px(210, 70);
approx(left[0], 127);
approx(left[1], 127);
approx(left[2], 255);
approx(right[0], 255);
approx(right[1], 127);
approx(right[2], 127);
assert.ok(plain.px(440, 70)[1] > 245);
assert.ok(plain.px(392, 22)[0] > 250 && plain.px(487, 117)[2] > 250);
assert.ok(plain.px(560, 70)[0] > 245 && plain.px(602, 70)[0] < 110);
assert.deepEqual(plain.px(392, 152), [255, 255, 255]);
assert.deepEqual(plain.px(487, 152), [254, 168, 0]);
assert.deepEqual(plain.px(518, 149), [255, 255, 255]);
assert.deepEqual(plain.px(548, 187), [206, 128, 238]);
const changed = await run(
  "composition-interactive",
  ["--scale=1.25"],
  "point:22,22",
  "release",
  "point:274,30",
  "release",
  "text:m",
  "point:65,60",
  "release",
  "point:316,70",
  "release",
  "text:m",
  "text:j",
  "text:m",
  "text:k",
  "text:m",
  "text:z",
  "text:m",
  "text:w",
  "text:m",
  "resize:470x370@1.5",
  "text:m",
);
const [outside, inside, scrolled, scaled, skewed, fixed, resized] =
  changed.samples;
assert.deepEqual(outside.events, []);
assert.deepEqual(inside.events, ["round", "rotate"]);
assert.equal(inside.ratio, 1.25);
assert.deepEqual([scrolled.x, scrolled.y], [75, 65]);
assert.deepEqual(scrolled.sticky, state.sticky);
assert.deepEqual(scaled.rotate, [285, 31, 90, 90]);
assert.equal(scaled.matrix, "matrix(1.5, 0, 0, 1.5, 15, 6)");
assert.deepEqual(skewed.rotate, [295, 27.5, 60, 75]);
assert.deepEqual(fixed.fixed, state.fixed);
assert.deepEqual(resized.fixed, [400, 300, 50, 50]);
assert.equal(resized.adaptive[2], 376);
assert.equal(resized.ratio, 1.5);
assert.equal(resized.passes, 2);
assert.deepEqual([changed.info.width, changed.info.height], [705, 555]);
assert.ok(changed.frames.some((n) => n > 0 && n < 640 * 480));
const drag = await run(
  "composition-drag",
  [],
  "point:55,195,wheel:0,70",
  "text:m",
  "point:65,228",
  "point:95,228,move",
  "release",
  "text:m",
);
assert.equal(drag.samples[0].x, 70);
assert.ok(drag.samples[1].x > 130 && drag.samples[1].x < 142);
for (const flag of [
  "--size=0x5",
  "--size=8192x8192",
  "--scale=NaN",
  "--event=point:x,y",
  "--bad-flag",
]) {
  const result = spawnSync(
    binary,
    ["--snapshot", "target/invalid-test.png", flag],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Mystic:/);
  assert.doesNotMatch(result.stderr, /panic/);
}
console.log(
  "Composition passed rounded clipping, alpha groups, gradients, transforms, hit testing, 2D scroll, sticky and fixed positioning, DPI and resizing",
);
