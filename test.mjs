import "./styles.test.mjs";
import "./gallery.test.mjs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
for (const entry of ["plain.js", "vue.ts", "react.tsx"]) {
  execFileSync(process.execPath, ["build.mjs", "examples/" + entry], {
    stdio: "inherit",
  });
  const png = "target/" + entry + ".png";
  const logs = execFileSync(
    "cargo",
    [
      "run",
      "--locked",
      "--release",
      "--",
      "--snapshot",
      png,
      "--click",
      "55",
      entry === "plain.js" ? "140" : "330",
    ],
    { encoding: "utf8" },
  );
  for (const [phase, value] of [
    ["before", "00"],
    ["after", "01"],
    ["pointer", "02"],
  ]) {
    const line = logs.split("\n").find((l) => l.startsWith(phase + " "));
    assert(line, logs);
    assert(
      JSON.parse(line.slice(phase.length + 1)).some((text) => text === value),
      logs,
    );
  }
  assert.equal(readFileSync(png).readUInt32BE(), 0x89504e47);
  console.log(entry, "passed");
}
