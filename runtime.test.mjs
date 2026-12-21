import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
const run = promisify(execFile);
mkdirSync("target", { recursive: true });
const dir = mkdtempSync("target/runtime-");
const posts = [];
const server = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  if (req.method === "POST") {
    posts.push(JSON.parse(body));
    res.statusCode = 201;
  }
  res.setHeader("X-Test", "ok");
  res.end(JSON.stringify({ title: "Inbox" }));
});
try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  writeFileSync(
    dir + "/app.json",
    JSON.stringify({ id: "runtime.test", base, origins: [base] }),
  );
  await run(process.execPath, [
    "build.mjs",
    "tests/runtime.ts",
    dir + "/app.json",
  ]);
  await run("cargo", ["build", "--release", "--locked"]);
  for (const last of [null, "Inbox"]) {
    const { stdout } = await run(
      "target/release/mystic" + (process.platform === "win32" ? ".exe" : ""),
      [
        "--snapshot",
        dir + "/test.png",
        "--passive",
        "--inspect",
        "--wait-ms=450",
      ],
      { env: { ...process.env, MYSTIC_DATA_DIR: dir } },
    );
    const result = stdout.split("\n").find((l) => l.startsWith("RESULT "));
    assert.ok(result, stdout);
    assert.deepEqual(JSON.parse(result.slice(7)), {
      height: 60,
      last,
      temp: null,
      denied: true,
      aborted: true,
      mutation: true,
      resize: true,
      submitted: true,
      events: ["capture", "bubble", "capture", "bubble"],
      q: "A B",
      path: "/",
      status: 201,
      header: "ok",
    });
  }
  assert.deepEqual(posts, Array(2).fill({ title: "A & B", done: "yes" }));
  console.log("Native HTTP, persistence, DOM, forms and history passed");
} finally {
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
