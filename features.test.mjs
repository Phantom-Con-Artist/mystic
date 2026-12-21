import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
const run = promisify(execFile);
mkdirSync("target", { recursive: true });
const dir = mkdtempSync("target/features-");
const server = createServer((req, res) => req.pipe(res));
const sockets = new WebSocketServer({ server });
sockets.on("connection", (ws) =>
  ws.on("message", (msg, binary) => ws.send(msg, { binary })),
);
try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  writeFileSync(
    dir + "/app.json",
    JSON.stringify({
      id: "features.test",
      base,
      origins: [base, base.replace("http", "ws")],
    }),
  );
  await run(process.execPath, [
    "build.mjs",
    "tests/features.ts",
    dir + "/app.json",
  ]);
  await run("cargo", ["build", "--release", "--locked"]);
  for (const state of ["created", "reopened"]) {
    const { stdout } = await run(
      "target/release/mystic" + (process.platform === "win32" ? ".exe" : ""),
      [
        "--snapshot",
        "target/features.png",
        "--passive",
        "--inspect",
        "--wait-ms=850",
        "--event=point:40,128",
        "--event=release",
        "--event=down",
        "--event=point:330,164",
        "--event=release",
      ],
      { env: { ...process.env, MYSTIC_DATA_DIR: dir } },
    );
    console.log(stdout.slice(0, 550));
    assert.doesNotMatch(stdout, /^FAIL /m, stdout);
    assert.ok(stdout.includes("DATABASE " + state), stdout);
    assert.ok(stdout.includes("NETWORK passed"), stdout);
    assert.ok(stdout.includes("CANVAS passed"));
    assert.ok(stdout.includes("GRID 204 50"));
    assert.ok(stdout.includes("FORMS passed"));
    assert.match(stdout, /kind: "select", label: "Team", value: "b"/);
    assert.match(stdout, /kind: "range", label: "Progress", value: "50"/);
  }
} finally {
  for (const ws of sockets.clients) ws.terminate();
  sockets.close();
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
