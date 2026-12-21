import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
const exe =
  process.argv[2] ||
  "target/release/mystic" + (process.platform === "win32" ? ".exe" : "");
const rounds = Number(process.env.MYSTIC_SAMPLES || 12);
assert.ok(Number.isInteger(rounds) && rounds >= 1 && rounds <= 200);
const events = [];
const kinds = ["mount"];
function sample(kind, input, count = rounds) {
  for (let i = 0; i < count; i++) {
    events.push("--event=" + (typeof input === "function" ? input(i) : input));
    kinds.push(kind);
  }
}
sample("text", "text:n");
sample("style", "text:s");
sample("hover", (i) => "point:875," + (i % 2 ? 180 : 132) + ",move");
sample("scroll", "point:50,140,wheel:144");
sample("focus", "tab", 1);
sample("edit", "text:q");
sample("probe", "text:m", 1);
const start = performance.now();
const out = execFileSync(
  exe,
  [
    "--snapshot",
    "target/workload.png",
    "--passive",
    "--inspect",
    "--timing",
    ...events,
  ],
  { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 180000 },
);
const elapsed = performance.now() - start;
const state = JSON.parse(out.match(/^SAMPLE (.*)$/m)[1]);
assert.equal(state.changes, rounds);
assert.equal(state.count, 500);
assert.equal(state.query, "q".repeat(rounds));
assert.equal(state.y, Math.min(144 * rounds, 23424));
assert.equal(state.last, 64 + 499 * 48 - state.y);
const timings = Array.from(out.matchAll(/^tick_us (\d+) (\d+)$/gm), (m) => [
  +m[1],
  +m[2],
]);
assert.equal(timings.length, kinds.length, JSON.stringify(timings));
const summary = {};
for (const kind of new Set(kinds)) {
  const group = timings.filter((_, i) => kinds[i] === kind);
  const quantile = (measure, p = 0.5) =>
    group.map(measure).sort((a, b) => a - b)[Math.ceil(p * group.length) - 1] /
    1000;
  summary[kind] = {
    count: group.length,
    host: quantile(([a]) => a),
    paint: quantile(([, b]) => b),
    median: quantile(([a, b]) => a + b),
    p95: quantile(([a, b]) => a + b, 0.95),
  };
}
console.log(JSON.stringify({ unit: "ms", elapsed, summary }, null, 2));
